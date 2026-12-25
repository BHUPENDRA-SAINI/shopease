"""Orchestrator for Phase 1 draft-only Ops Desk AI Agent tasks.

Guarantees:
- Never mutates `products` table (writes ONLY to `agent_tasks` and `agent_runs`).
- Graceful degradation on disabled flag, missing key, budget cap, timeout, 429, bad JSON.
- PII redaction + random-nonce XML wrapping + prompt-injection heuristics before LLM calls.
"""

import ipaddress
import json
import re
import secrets
from urllib.parse import urlparse
from config import get_agent_config
from services.agent import repository
from services.agent.llm_client import LLMClientError, OpenRouterClient
from services.agent.router import route_task, safe_extract_router_error
from services.agent.sanitizer import detect_prompt_injection, sanitize_and_wrap_untrusted
from services.agent.schemas import (
    IMPLEMENTED_SKILLS,
    SchemaValidationError,
    extract_strict_json,
)
from services.agent.skills import get_skill
from services.agent.skills.order_risk import evaluate_cod_rules


def _is_safe_public_https_url(raw_url):
    """Allow only public https:// image URLs with a non-empty hostname (SSRF guard)."""
    if not isinstance(raw_url, str):
        return False
    url = raw_url.strip()
    if not url or len(url) > 1000:
        return False
    try:
        parsed = urlparse(url)
    except ValueError:
        return False
    if parsed.scheme.lower() != "https":
        return False
    host = (parsed.hostname or "").strip().lower().rstrip(".")
    if not host:
        return False
    if host == "localhost" or host.endswith(".localhost") or host in ("0.0.0.0", "::1"):
        return False
    if host.startswith(("127.", "10.", "192.168.", "169.254.")):
        return False
    try:
        addr = ipaddress.ip_address(host)
        if addr.is_private or addr.is_loopback or addr.is_link_local or addr.is_unspecified or addr.is_reserved:
            return False
    except ValueError:
        pass
    return True


def _extract_safe_image_urls(product_row, max_images=2):
    """Collect up to `max_images` deduplicated safe public https:// image URLs."""
    keys = product_row.keys()
    candidates = []

    if "image" in keys and product_row["image"]:
        candidates.append(product_row["image"])

    raw_images = product_row["images"] if "images" in keys else None
    if isinstance(raw_images, (list, tuple)):
        candidates.extend(raw_images)
    elif isinstance(raw_images, str):
        stripped = raw_images.strip()
        if stripped:
            loaded = None
            if stripped.startswith("["):
                try:
                    loaded = json.loads(stripped)
                except (TypeError, ValueError):
                    loaded = None
            if isinstance(loaded, list):
                candidates.extend(loaded)
            else:
                candidates.extend(part.strip() for part in stripped.split(",") if part.strip())

    safe_urls = []
    seen = set()
    for item in candidates:
        if not isinstance(item, str):
            continue
        url = item.strip()
        if not _is_safe_public_https_url(url) or url in seen:
            continue
        seen.add(url)
        safe_urls.append(url)
        if len(safe_urls) >= max_images:
            break
    return safe_urls


def build_product_snapshot(product_row):
    """Extract only safe copy/catalog context from a `products` DB row."""
    keys = product_row.keys()
    specs = []
    if "specs_json" in keys and product_row["specs_json"]:
        try:
            loaded = json.loads(product_row["specs_json"])
            if isinstance(loaded, list):
                specs = [str(s) for s in loaded[:12]]
        except (TypeError, ValueError):
            specs = []
    variants = []
    if "variants_json" in keys and product_row["variants_json"]:
        try:
            loaded = json.loads(product_row["variants_json"])
            if isinstance(loaded, list):
                variants = [str(v) for v in loaded[:12]]
        except (TypeError, ValueError):
            variants = []

    return {
        "product_id": product_row["id"],
        "name": product_row["name"] or "",
        "category": product_row["category"] or "",
        "brand": (product_row["brand"] if "brand" in keys and product_row["brand"] else ""),
        "tags": (product_row["tags"] if "tags" in keys and product_row["tags"] else ""),
        "description": product_row["description"] or "",
        "specs": specs,
        "variants": variants,
        "image_urls": _extract_safe_image_urls(product_row, max_images=2),
    }


def _fallback_manual_patch(snapshot):
    """Return a non-destructive empty patch marker for manual review."""
    return {
        "name": snapshot.get("name", ""),
        "description": snapshot.get("description", ""),
        "tags": snapshot.get("tags", ""),
    }


def run_draft_task(
    db,
    *,
    user,
    product_row,
    requested_skill="listing_seo",
    instruction="",
    idempotency_key=None,
    llm_client=None,
    allow_llm=True,
):
    """Create and execute a draft-only agent task.

    Returns tuple: (task_dict, http_status_code, reused_bool)
    """
    idem_key = (idempotency_key or "").strip() or f"draft-{product_row['id']}-{secrets.token_hex(8)}"
    existing = repository.get_task_by_idempotency_key(db, idem_key)
    if existing:
        runs = repository.get_runs_for_task(db, existing["id"])
        is_admin = (user["role"] or "customer") == "admin"
        http_code = 200 if existing["status"] == "draft_ready" else 202
        return repository.serialize_task(existing, runs=runs, include_internal=is_admin), http_code, True

    normalized_requested = (requested_skill or "listing_seo").strip()
    if normalized_requested not in ("listing_seo", "listing_policy", "auto"):
        normalized_requested = "listing_seo"

    initial_skill = normalized_requested if normalized_requested in IMPLEMENTED_SKILLS else "listing_seo"
    snapshot = build_product_snapshot(product_row)
    user_role = (user["role"] or "customer")
    is_admin = user_role == "admin"

    task_row = repository.create_task(
        db,
        idempotency_key=idem_key,
        entity_type="product",
        entity_id=product_row["id"],
        skill=initial_skill,
        requested_by=user["id"],
        requested_role=user_role,
        input_snapshot=snapshot,
        status="pending",
    )
    task_id = task_row["id"]

    # Detect potential prompt injection early on untrusted product text & caller instruction
    untrusted_fields = dict(snapshot)
    if instruction:
        untrusted_fields["caller_instruction"] = str(instruction)[:400]
    injection_flags = detect_prompt_injection(untrusted_fields)

    cfg = get_agent_config()

    def _finish_fallback(run_stage, run_status, error_code, detail, task_status="fallback_manual", flags=None):
        repository.record_run(
            db,
            task_id=task_id,
            stage=run_stage,
            model="",
            status=run_status,
            error_code=error_code,
            error_detail=detail,
        )
        all_flags = list(flags or [])
        for f in injection_flags:
            if f not in all_flags:
                all_flags.append(f)
        updated = repository.update_task_result(
            db,
            task_id,
            status=task_status,
            confidence=None,
            risk_level="high" if injection_flags else ("medium" if task_status == "escalated" else "low"),
            proposed_patch=_fallback_manual_patch(snapshot),
            output={"fallback_reason": error_code, "message": detail},
            flags=all_flags,
            error_message=detail,
        )
        runs = repository.get_runs_for_task(db, task_id)
        return repository.serialize_task(updated, runs=runs, include_internal=is_admin), 202, False

    # Graceful degradation gates (zero paid LLM calls)
    if not allow_llm:
        return _finish_fallback(
            "fallback",
            "skipped",
            "demo_admin_lockdown",
            "Demo Admin cannot trigger paid LLM calls. Review or edit listing manually.",
        )

    if not cfg["enabled"]:
        return _finish_fallback(
            "fallback",
            "disabled",
            "agent_disabled",
            "AI Agent is currently disabled (AGENT_ENABLED=false). Manual review required.",
        )

    if not cfg["openrouter_api_key"]:
        return _finish_fallback(
            "fallback",
            "missing_key",
            "missing_api_key",
            "OPENROUTER_API_KEY is not configured. Manual review required.",
        )

    daily_cost = repository.get_daily_cost_usd(db)
    if daily_cost >= cfg["daily_cost_cap_usd"]:
        return _finish_fallback(
            "fallback",
            "budget_exceeded",
            "daily_budget_exceeded",
            f"Daily AI spend cap reached (${daily_cost:.4f} / ${cfg['daily_cost_cap_usd']:.2f}).",
        )

    client = llm_client or OpenRouterClient(
        api_key=cfg["openrouter_api_key"],
        base_url=cfg["openrouter_base_url"],
        timeout_seconds=cfg["timeout_seconds"],
    )

    wrapped_xml, nonce = sanitize_and_wrap_untrusted(untrusted_fields)

    # Step 1: HERO Router (bypassed when caller explicitly requests listing_seo or listing_policy)
    if normalized_requested in ("listing_seo", "listing_policy"):
        route_decision = {
            "skill": normalized_requested,
            "confidence": 1.0,
            "escalate": bool(injection_flags),
            "escalate_to_reasoning": bool(injection_flags),
            "escalate_task_status": bool(injection_flags),
            "reason": f"Explicitly requested skill '{normalized_requested}' (router bypassed).",
        }
    else:
        try:
            route_decision, router_meta = route_task(
                client,
                router_model=cfg["router_model"],
                confidence_min=cfg["router_confidence_min"],
                requested_skill=normalized_requested,
                wrapped_untrusted=wrapped_xml,
                nonce=nonce,
                injection_flags=injection_flags,
            )
            repository.record_run(
                db,
                task_id=task_id,
                stage="router",
                model=router_meta["model"],
                status="ok",
                prompt_tokens=router_meta["prompt_tokens"],
                completion_tokens=router_meta["completion_tokens"],
                estimated_cost_usd=router_meta["estimated_cost_usd"],
                latency_ms=router_meta["latency_ms"],
            )
        except (LLMClientError, SchemaValidationError) as exc:
            err_status, err_detail = safe_extract_router_error(exc)
            repository.record_run(
                db,
                task_id=task_id,
                stage="router",
                model=cfg["router_model"],
                status=err_status if err_status in ("timeout", "rate_limited", "bad_json", "missing_key", "error") else "error",
                latency_ms=int(getattr(exc, "latency_ms", 0) or 0),
                error_code=err_status,
                error_detail=err_detail,
            )
            updated = repository.update_task_result(
                db,
                task_id,
                status="fallback_manual",
                confidence=None,
                risk_level="high" if injection_flags else "medium",
                proposed_patch=_fallback_manual_patch(snapshot),
                output={"fallback_reason": err_status, "message": err_detail},
                flags=list(injection_flags),
                error_message=err_detail,
            )
            runs = repository.get_runs_for_task(db, task_id)
            return repository.serialize_task(updated, runs=runs, include_internal=is_admin), 202, False

    chosen_skill_name = route_decision["skill"]
    # Escalate unsupported/unknown skills to human review cleanly
    if chosen_skill_name not in IMPLEMENTED_SKILLS:
        updated = repository.update_task_result(
            db,
            task_id,
            skill=chosen_skill_name if chosen_skill_name in ("seller_triage", "order_risk", "daily_digest", "unknown") else "unknown",
            status="escalated",
            confidence=route_decision["confidence"],
            risk_level="high" if injection_flags else "medium",
            proposed_patch=_fallback_manual_patch(snapshot),
            output={
                "router_reason": route_decision["reason"],
                "message": f"Skill '{chosen_skill_name}' requires human escalation or Phase 2 support.",
            },
            flags=list(injection_flags) + [f"escalated_skill:{chosen_skill_name}"],
        )
        runs = repository.get_runs_for_task(db, task_id)
        return repository.serialize_task(updated, runs=runs, include_internal=is_admin), 202, False

    skill = get_skill(chosen_skill_name)

    # Check budget again before secondary model call
    if repository.get_daily_cost_usd(db) >= cfg["daily_cost_cap_usd"]:
        return _finish_fallback(
            "fallback",
            "budget_exceeded",
            "daily_budget_exceeded",
            "Daily AI spend cap reached before draft generation.",
        )

    use_reasoning = bool(route_decision["escalate_to_reasoning"] or skill.default_tier == "reasoning")
    exec_model = cfg["reasoning_model"] if use_reasoning else cfg["draft_model"]
    exec_stage = "reasoning" if use_reasoning else ("policy" if chosen_skill_name == "listing_policy" else "draft")

    image_urls = snapshot.get("image_urls") or []
    has_images = chosen_skill_name == "listing_policy" and bool(image_urls)
    used_vision_fallback = False
    vision_degraded_to_text = False
    fallback_model = (cfg.get("vision_fallback_model") or "").strip()

    def _record_exec_failure(failed_model, exc, stage_override=None):
        err_status = getattr(exc, "status_code", "error")
        err_detail = str(exc)[:300]
        repository.record_run(
            db,
            task_id=task_id,
            stage=stage_override or exec_stage,
            model=failed_model,
            status=err_status if err_status in ("timeout", "rate_limited", "bad_json", "missing_key", "error") else "error",
            latency_ms=int(getattr(exc, "latency_ms", 0) or 0),
            error_code=err_status,
            error_detail=err_detail,
        )
        return err_status, err_detail

    def _finish_exec_fallback(err_status, err_detail):
        updated = repository.update_task_result(
            db,
            task_id,
            skill=chosen_skill_name,
            status="fallback_manual",
            confidence=route_decision["confidence"],
            risk_level="high" if injection_flags else "medium",
            proposed_patch=_fallback_manual_patch(snapshot),
            output={"fallback_reason": err_status, "message": err_detail},
            flags=list(injection_flags),
            error_message=err_detail,
        )
        runs = repository.get_runs_for_task(db, task_id)
        return repository.serialize_task(updated, runs=runs, include_internal=is_admin), 202, False

    messages = skill.build_messages(snapshot, wrapped_xml, nonce)
    exec_res = None
    try:
        exec_res = client.chat_json(model=exec_model, messages=messages, max_tokens=4000, temperature=0.1)
    except LLMClientError as exc:
        last_status, last_detail = _record_exec_failure(exec_model, exc)
        if not has_images:
            return _finish_exec_fallback(last_status, last_detail)

        can_try_vision_fallback = (
            bool(fallback_model)
            and fallback_model != exec_model
            and repository.get_daily_cost_usd(db) < cfg["daily_cost_cap_usd"]
        )
        if can_try_vision_fallback:
            try:
                exec_res = client.chat_json(model=fallback_model, messages=messages, max_tokens=4000, temperature=0.1)
                used_vision_fallback = True
            except LLMClientError as fb_exc:
                last_status, last_detail = _record_exec_failure(fallback_model, fb_exc)

        if exec_res is None:
            if repository.get_daily_cost_usd(db) >= cfg["daily_cost_cap_usd"]:
                return _finish_exec_fallback(last_status, last_detail)
            text_only_snapshot = {**snapshot, "image_urls": []}
            text_only_messages = skill.build_messages(text_only_snapshot, wrapped_xml, nonce)
            text_model = cfg["draft_model"]
            exec_stage = "policy"
            try:
                exec_res = client.chat_json(model=text_model, messages=text_only_messages, max_tokens=4000, temperature=0.1)
                vision_degraded_to_text = True
            except LLMClientError as txt_exc:
                txt_status, txt_detail = _record_exec_failure(text_model, txt_exc, stage_override="policy")
                return _finish_exec_fallback(txt_status, txt_detail)

    try:
        raw_obj = extract_strict_json(exec_res["content"])
        validated = skill.validate_output(raw_obj)
    except SchemaValidationError as exc:
        err_detail = str(exc)[:300]
        repository.record_run(
            db,
            task_id=task_id,
            stage=exec_stage,
            model=exec_res["model"],
            status="bad_json",
            prompt_tokens=exec_res["prompt_tokens"],
            completion_tokens=exec_res["completion_tokens"],
            estimated_cost_usd=exec_res["estimated_cost_usd"],
            latency_ms=exec_res["latency_ms"],
            error_code="schema_validation_failed",
            error_detail=err_detail,
        )
        updated = repository.update_task_result(
            db,
            task_id,
            skill=chosen_skill_name,
            status="fallback_manual",
            confidence=route_decision["confidence"],
            risk_level="high" if injection_flags else "medium",
            proposed_patch=_fallback_manual_patch(snapshot),
            output={"fallback_reason": "schema_validation_failed", "message": err_detail},
            flags=list(injection_flags) + ["bad_json"],
            error_message=err_detail,
        )
        runs = repository.get_runs_for_task(db, task_id)
        return repository.serialize_task(updated, runs=runs, include_internal=is_admin), 202, False

    repository.record_run(
        db,
        task_id=task_id,
        stage=exec_stage,
        model=exec_res["model"],
        status="ok",
        prompt_tokens=exec_res["prompt_tokens"],
        completion_tokens=exec_res["completion_tokens"],
        estimated_cost_usd=exec_res["estimated_cost_usd"],
        latency_ms=exec_res["latency_ms"],
    )

    proposed_patch = skill.build_proposed_patch(validated, snapshot)
    combined_flags = list(skill.extract_flags(validated))
    for f in injection_flags:
        if f not in combined_flags:
            combined_flags.append(f)
    if route_decision["escalate_to_reasoning"] and use_reasoning and "routed_reasoning" not in combined_flags:
        combined_flags.append("routed_reasoning")
    if used_vision_fallback and "vision_fallback_used" not in combined_flags:
        combined_flags.append("vision_fallback_used")
    if vision_degraded_to_text and "vision_unavailable_text_only" not in combined_flags:
        combined_flags.append("vision_unavailable_text_only")
    if chosen_skill_name == "listing_policy" and not image_urls and "no_product_image" not in combined_flags:
        combined_flags.append("no_product_image")

    risk_level = skill.compute_risk_level(validated, extra_flags=injection_flags)
    final_status = "draft_ready"
    if (
        risk_level == "high"
        or bool(injection_flags)
        or (chosen_skill_name == "listing_policy" and validated.get("policy_status") in ("warn", "block"))
        or (validated.get("confidence", 1.0) < cfg["router_confidence_min"] and bool(combined_flags))
    ):
        final_status = "escalated"

    output_envelope = dict(validated)
    output_envelope["router"] = {
        "skill": route_decision["skill"],
        "confidence": route_decision["confidence"],
        "reason": route_decision["reason"],
        "used_reasoning_model": use_reasoning,
        "model": exec_res["model"],
        "images_audited": 0 if vision_degraded_to_text else len(image_urls),
        "used_vision_fallback": used_vision_fallback,
        "vision_degraded_to_text": vision_degraded_to_text,
    }

    updated = repository.update_task_result(
        db,
        task_id,
        skill=chosen_skill_name,
        status=final_status,
        confidence=validated["confidence"],
        risk_level=risk_level,
        proposed_patch=proposed_patch,
        output=output_envelope,
        flags=combined_flags,
    )
    runs = repository.get_runs_for_task(db, task_id)
    http_code = 201 if final_status == "draft_ready" else 202
    return repository.serialize_task(updated, runs=runs, include_internal=is_admin), http_code, False


_IN_PIN_RE = re.compile(r"^[1-9]\d{5}$")
_IN_PHONE_10_RE = re.compile(r"^(?:\+?91|0)?[6-9]\d{9}$")


def build_order_risk_snapshot(order_row, prior_stats=None):
    """Extract strictly non-PII COD risk signals from an `orders` row.

    NEVER includes raw customer name, phone, street, or email.
    """
    keys = order_row.keys()
    raw_items = order_row["items_json"] if "items_json" in keys else "[]"
    try:
        items = json.loads(raw_items) if isinstance(raw_items, str) else (raw_items or [])
        if not isinstance(items, list):
            items = []
    except (TypeError, ValueError):
        items = []

    item_count = len(items)
    total_qty = 0
    for it in items:
        if isinstance(it, dict):
            try:
                total_qty += max(1, int(it.get("qty", 1) or 1))
            except (TypeError, ValueError):
                total_qty += 1

    raw_addr = order_row["address_json"] if "address_json" in keys else "{}"
    try:
        addr = json.loads(raw_addr) if isinstance(raw_addr, str) else (raw_addr or {})
        if not isinstance(addr, dict):
            addr = {}
    except (TypeError, ValueError):
        addr = {}

    name_str = str(addr.get("name") or "").strip()
    phone_digits = re.sub(r"[\s\-()]", "", str(addr.get("phone") or "").strip())
    pin_str = str(addr.get("pin") or addr.get("pincode") or "").strip()
    city_str = str(addr.get("city") or "").strip()[:60]
    street_str = str(addr.get("street") or addr.get("address") or "").strip()

    stats = prior_stats if isinstance(prior_stats, dict) else {}
    return {
        "order_id": str(order_row["order_id"] or ""),
        "total": int(order_row["total"] or 0),
        "payment_method": str(order_row["payment_method"] or ""),
        "payment_status": str(order_row["payment_status"] if "payment_status" in keys and order_row["payment_status"] else ""),
        "status": str(order_row["status"] if "status" in keys and order_row["status"] else ""),
        "item_count": item_count,
        "total_qty": total_qty,
        "has_name": bool(name_str),
        "has_valid_phone": bool(_IN_PHONE_10_RE.fullmatch(phone_digits)),
        "has_valid_pin": bool(_IN_PIN_RE.fullmatch(pin_str)),
        "has_city": bool(city_str),
        "city": city_str,
        "street_length": len(street_str),
        "prior_order_count": max(0, int(stats.get("prior_order_count") or 0)),
        "prior_cancelled_count": max(0, int(stats.get("prior_cancelled_count") or 0)),
        "created_at": str(order_row["created_at"] if "created_at" in keys and order_row["created_at"] else ""),
    }


def _fetch_prior_order_stats(db, order_row):
    keys = order_row.keys()
    user_id = order_row["user_id"] if "user_id" in keys else None
    order_id = str(order_row["order_id"] or "")
    if user_id is None:
        return {"prior_order_count": 0, "prior_cancelled_count": 0}
    row = db.execute(
        """
        SELECT COUNT(*) AS total_orders,
               COALESCE(SUM(CASE WHEN LOWER(status) = 'cancelled' THEN 1 ELSE 0 END), 0) AS cancelled_orders
        FROM orders
        WHERE user_id = ? AND order_id != ?
        """,
        (user_id, order_id),
    ).fetchone()
    if not row:
        return {"prior_order_count": 0, "prior_cancelled_count": 0}
    return {
        "prior_order_count": int(row["total_orders"] or 0),
        "prior_cancelled_count": int(row["cancelled_orders"] or 0),
    }


def run_order_risk_task(
    db,
    *,
    user,
    order_row,
    idempotency_key=None,
    llm_client=None,
    allow_llm=True,
):
    """Deterministic-first COD order risk triage. Never mutates `orders` or `products`.

    Returns tuple: (task_dict, http_status_code, reused_bool)
    """
    order_id = str(order_row["order_id"] or "")
    idem_key = (idempotency_key or "").strip() or f"order-risk-{order_id}-{secrets.token_hex(6)}"
    existing = repository.get_task_by_idempotency_key(db, idem_key)
    if existing:
        runs = repository.get_runs_for_task(db, existing["id"])
        is_admin = (user["role"] or "customer") == "admin"
        http_code = 200 if existing["status"] == "draft_ready" else 202
        return repository.serialize_task(existing, runs=runs, include_internal=is_admin), http_code, True

    prior_stats = _fetch_prior_order_stats(db, order_row)
    snapshot = build_order_risk_snapshot(order_row, prior_stats=prior_stats)
    user_role = (user["role"] or "customer")
    is_admin = user_role == "admin"

    task_row = repository.create_task(
        db,
        idempotency_key=idem_key,
        entity_type="order",
        entity_id=None,  # order_id is TEXT; keep INTEGER entity_id NULL for Postgres safety
        skill="order_risk",
        requested_by=user["id"],
        requested_role=user_role,
        input_snapshot=snapshot,
        status="pending",
    )
    task_id = task_row["id"]

    rule_result = evaluate_cod_rules(snapshot)
    base_flags = list(rule_result["triggered_rules"])
    proposed_meta = {
        "order_id": order_id,
        "recommended_action": rule_result["recommended_action"],
    }

    # Clear low / high bands complete deterministically with zero LLM calls
    if not rule_result["needs_llm"]:
        repository.record_run(
            db,
            task_id=task_id,
            stage="policy",
            model="deterministic_rules",
            provider="internal",
            status="ok",
            prompt_tokens=0,
            completion_tokens=0,
            estimated_cost_usd=0.0,
            latency_ms=0,
        )
        final_status = "escalated" if rule_result["recommended_action"] == "hold_and_verify" else "draft_ready"
        action_flag = f"action_{rule_result['recommended_action']}"
        if action_flag not in base_flags:
            base_flags.append(action_flag)
        output_payload = {
            "mode": "deterministic",
            "risk_score": rule_result["score"],
            "risk_level": rule_result["risk_level"],
            "recommended_action": rule_result["recommended_action"],
            "confidence": 0.95,
            "reasons": rule_result["reasons"],
            "notes": f"Deterministic COD rules evaluated ({rule_result['band']}). No LLM call required.",
            "deterministic_rules": rule_result["triggered_rules"],
            "deterministic": rule_result,
        }
        updated = repository.update_task_result(
            db,
            task_id,
            skill="order_risk",
            status=final_status,
            confidence=0.95,
            risk_level=rule_result["risk_level"],
            proposed_patch=proposed_meta,
            output=output_payload,
            flags=base_flags,
        )
        runs = repository.get_runs_for_task(db, task_id)
        http_code = 201 if final_status == "draft_ready" else 202
        return repository.serialize_task(updated, runs=runs, include_internal=is_admin), http_code, False

    # Borderline band: apply graceful degradation gates before invoking LLM
    cfg = get_agent_config()

    def _finish_borderline_fallback(run_status, error_code, detail, latency_ms=0):
        repository.record_run(
            db,
            task_id=task_id,
            stage="fallback",
            model="",
            status=run_status,
            latency_ms=latency_ms,
            error_code=error_code,
            error_detail=detail,
        )
        fallback_flags = list(base_flags)
        if "action_hold_and_verify" not in fallback_flags:
            fallback_flags.append("action_hold_and_verify")
        output_payload = {
            "mode": "deterministic_fallback",
            "fallback_reason": error_code,
            "message": detail,
            "risk_score": rule_result["score"],
            "risk_level": rule_result["risk_level"],
            "recommended_action": "hold_and_verify",
            "confidence": 0.5,
            "reasons": rule_result["reasons"],
            "notes": detail,
            "deterministic_rules": rule_result["triggered_rules"],
            "deterministic": rule_result,
        }
        updated = repository.update_task_result(
            db,
            task_id,
            skill="order_risk",
            status="fallback_manual",
            confidence=0.5,
            risk_level=rule_result["risk_level"],
            proposed_patch={"order_id": order_id, "recommended_action": "hold_and_verify"},
            output=output_payload,
            flags=fallback_flags,
            error_message=detail,
        )
        runs = repository.get_runs_for_task(db, task_id)
        return repository.serialize_task(updated, runs=runs, include_internal=is_admin), 202, False

    if not allow_llm:
        return _finish_borderline_fallback(
            "skipped",
            "demo_admin_lockdown",
            "Demo Admin cannot trigger paid LLM calls for borderline COD triage. Review manually.",
        )
    if not cfg["enabled"]:
        return _finish_borderline_fallback(
            "disabled",
            "agent_disabled",
            "AI Agent is disabled (AGENT_ENABLED=false). Manual review required for borderline COD order.",
        )
    if not cfg["openrouter_api_key"]:
        return _finish_borderline_fallback(
            "missing_key",
            "missing_api_key",
            "OPENROUTER_API_KEY is not configured. Manual review required for borderline COD order.",
        )
    daily_cost = repository.get_daily_cost_usd(db)
    if daily_cost >= cfg["daily_cost_cap_usd"]:
        return _finish_borderline_fallback(
            "budget_exceeded",
            "daily_budget_exceeded",
            f"Daily AI spend cap reached (${daily_cost:.4f} / ${cfg['daily_cost_cap_usd']:.2f}).",
        )

    client = llm_client or OpenRouterClient(
        api_key=cfg["openrouter_api_key"],
        base_url=cfg["openrouter_base_url"],
        timeout_seconds=cfg["timeout_seconds"],
    )
    skill = get_skill("order_risk")
    untrusted_payload = {
        "order_snapshot": snapshot,
        "deterministic_rules": rule_result,
    }
    wrapped_xml, nonce = sanitize_and_wrap_untrusted(untrusted_payload)
    messages = skill.build_messages(untrusted_payload, wrapped_xml, nonce)
    exec_model = cfg["draft_model"]

    try:
        exec_res = client.chat_json(model=exec_model, messages=messages, max_tokens=1500, temperature=0.1)
    except LLMClientError as exc:
        err_status = getattr(exc, "status_code", "error")
        err_detail = str(exc)[:300]
        return _finish_borderline_fallback(
            err_status if err_status in ("timeout", "rate_limited", "bad_json", "missing_key", "error") else "error",
            err_status,
            err_detail,
            latency_ms=int(getattr(exc, "latency_ms", 0) or 0),
        )

    try:
        raw_obj = extract_strict_json(exec_res["content"])
        validated = skill.validate_output(raw_obj)
    except SchemaValidationError as exc:
        err_detail = str(exc)[:300]
        repository.record_run(
            db,
            task_id=task_id,
            stage="policy",
            model=exec_res["model"],
            status="bad_json",
            prompt_tokens=exec_res["prompt_tokens"],
            completion_tokens=exec_res["completion_tokens"],
            estimated_cost_usd=exec_res["estimated_cost_usd"],
            latency_ms=exec_res["latency_ms"],
            error_code="schema_validation_failed",
            error_detail=err_detail,
        )
        fallback_flags = list(base_flags) + ["bad_json"]
        if "action_hold_and_verify" not in fallback_flags:
            fallback_flags.append("action_hold_and_verify")
        updated = repository.update_task_result(
            db,
            task_id,
            skill="order_risk",
            status="fallback_manual",
            confidence=0.5,
            risk_level=rule_result["risk_level"],
            proposed_patch={"order_id": order_id, "recommended_action": "hold_and_verify"},
            output={
                "mode": "deterministic_fallback",
                "fallback_reason": "schema_validation_failed",
                "message": err_detail,
                "risk_score": rule_result["score"],
                "risk_level": rule_result["risk_level"],
                "recommended_action": "hold_and_verify",
                "confidence": 0.5,
                "reasons": rule_result["reasons"],
                "notes": err_detail,
                "deterministic_rules": rule_result["triggered_rules"],
                "deterministic": rule_result,
            },
            flags=fallback_flags,
            error_message=err_detail,
        )
        runs = repository.get_runs_for_task(db, task_id)
        return repository.serialize_task(updated, runs=runs, include_internal=is_admin), 202, False

    repository.record_run(
        db,
        task_id=task_id,
        stage="policy",
        model=exec_res["model"],
        status="ok",
        prompt_tokens=exec_res["prompt_tokens"],
        completion_tokens=exec_res["completion_tokens"],
        estimated_cost_usd=exec_res["estimated_cost_usd"],
        latency_ms=exec_res["latency_ms"],
    )

    combined_flags = list(base_flags)
    for flag in skill.extract_flags(validated):
        if flag not in combined_flags:
            combined_flags.append(flag)

    risk_level = skill.compute_risk_level(validated)
    final_status = (
        "escalated"
        if validated["recommended_action"] == "hold_and_verify" or risk_level == "high"
        else "draft_ready"
    )

    output_payload = dict(validated)
    output_payload["mode"] = "borderline_llm"
    output_payload["deterministic_rules"] = rule_result["triggered_rules"]
    output_payload["deterministic"] = rule_result
    output_payload["router"] = {
        "skill": "order_risk",
        "model": exec_res["model"],
    }

    updated = repository.update_task_result(
        db,
        task_id,
        skill="order_risk",
        status=final_status,
        confidence=validated["confidence"],
        risk_level=risk_level,
        proposed_patch={"order_id": order_id, "recommended_action": validated["recommended_action"]},
        output=output_payload,
        flags=combined_flags,
    )
    runs = repository.get_runs_for_task(db, task_id)
    http_code = 201 if final_status == "draft_ready" else 202
    return repository.serialize_task(updated, runs=runs, include_internal=is_admin), http_code, False
