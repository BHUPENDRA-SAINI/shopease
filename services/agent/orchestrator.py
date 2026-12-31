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
from datetime import datetime, timedelta, timezone
from urllib.parse import urlparse
from config import get_agent_config
from db import _connect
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
from services.agent.skills.daily_digest import build_deterministic_digest_output
from services.agent.skills.order_risk import evaluate_cod_rules
from services.agent.skills.seller_triage import evaluate_seller_rules
from services.email_service import render_ops_digest_email, send_ops_digest_email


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


def _execute_draft_pipeline(
    db,
    *,
    task_id,
    snapshot,
    normalized_requested,
    injection_flags,
    untrusted_fields,
    is_admin,
    cfg,
    llm_client=None,
    allow_llm=True,
):
    """Shared draft/policy execution pipeline used by both sync and async runners."""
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
    # Escalate non-product / unsupported skills to human review cleanly
    if chosen_skill_name not in ("listing_seo", "listing_policy"):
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


def _mark_worker_task_failed(db, task_id, exc):
    """Safely transition a crashed background task out of 'pending' without leaking secrets."""
    safe_msg = "Background worker failed while executing AI task. Please retry."
    try:
        db.rollback()
    except Exception:
        pass
    try:
        row = repository.get_task_by_id(db, task_id)
        if not row or row["status"] != "pending":
            return
        flags = repository._json_loads(row["flags_json"], [])
        if not isinstance(flags, list):
            flags = []
        if "worker_error" not in flags:
            flags.append("worker_error")
        repository.update_task_result(
            db,
            task_id,
            status="failed",
            confidence=None,
            risk_level=row["risk_level"] or "medium",
            proposed_patch=repository._json_loads(row["proposed_patch_json"], {}),
            output={"error": safe_msg, "error_type": type(exc).__name__},
            flags=flags,
            error_message=safe_msg,
        )
    except Exception:
        pass


def prepare_async_draft_task(
    db,
    config,
    product_row,
    requested_skill,
    requested_by,
    requested_role,
    force_refresh=False,
    instruction="",
    idempotency_key=None,
):
    """Create or reuse a 'pending' draft task for background execution."""
    cfg = config if isinstance(config, dict) else get_agent_config()
    repository.reap_stale_pending_tasks(db, stale_after_seconds=cfg.get("stale_pending_seconds", 120))

    normalized_requested = (requested_skill or "listing_seo").strip()
    if normalized_requested not in ("listing_seo", "listing_policy", "auto"):
        normalized_requested = "listing_seo"
    initial_skill = normalized_requested if normalized_requested in IMPLEMENTED_SKILLS else "listing_seo"
    product_id = int(product_row["id"])
    is_admin = (requested_role or "customer") == "admin"

    clean_idem = (idempotency_key or "").strip()
    base_idem = clean_idem or f"async-draft:{product_id}:{normalized_requested}"

    if not force_refresh:
        existing = repository.get_task_by_idempotency_key(db, base_idem)
        if existing and existing["status"] in ("pending", "draft_ready", "escalated", "fallback_manual"):
            runs = repository.get_runs_for_task(db, existing["id"])
            return {
                "task": repository.serialize_task(existing, runs=runs, include_internal=is_admin),
                "reused": True,
                "needs_dispatch": False,
            }
        if not clean_idem:
            active_row = db.execute(
                """
                SELECT * FROM agent_tasks
                WHERE entity_type = 'product' AND entity_id = ? AND skill = ?
                  AND status IN ('pending', 'draft_ready', 'escalated', 'fallback_manual')
                ORDER BY id DESC LIMIT 1
                """,
                (product_id, initial_skill),
            ).fetchone()
            if active_row:
                runs = repository.get_runs_for_task(db, active_row["id"])
                return {
                    "task": repository.serialize_task(active_row, runs=runs, include_internal=is_admin),
                    "reused": True,
                    "needs_dispatch": False,
                }

    idem_key = f"{base_idem}:{secrets.token_hex(4)}" if force_refresh else base_idem
    if repository.get_task_by_idempotency_key(db, idem_key):
        idem_key = f"{base_idem}:{secrets.token_hex(6)}"

    snapshot = build_product_snapshot(product_row)
    task_row = repository.create_task(
        db,
        idempotency_key=idem_key,
        entity_type="product",
        entity_id=product_id,
        skill=initial_skill,
        requested_by=requested_by,
        requested_role=requested_role or "admin",
        input_snapshot=snapshot,
        status="pending",
    )
    return {
        "task": repository.serialize_task(task_row, runs=[], include_internal=is_admin),
        "reused": False,
        "needs_dispatch": True,
        "task_id": task_row["id"],
        "snapshot": snapshot,
    }


def execute_queued_draft_task(
    db_path,
    database_url,
    config,
    task_id,
    product_id,
    requested_skill,
    instruction="",
    requested_role="admin",
    llm_client=None,
):
    """Background worker entrypoint for draft/policy tasks. Always opens & closes its own DB connection."""
    cfg = config if isinstance(config, dict) else get_agent_config()
    db = _connect(db_path=db_path, database_url=database_url)
    try:
        task_row = repository.get_task_by_id(db, task_id)
        if not task_row or task_row["status"] != "pending":
            return None
        product_row = db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
        if not product_row:
            raise LookupError(f"Product #{product_id} not found for queued task #{task_id}.")

        normalized_requested = (requested_skill or "listing_seo").strip()
        if normalized_requested not in ("listing_seo", "listing_policy", "auto"):
            normalized_requested = "listing_seo"

        snapshot = repository._json_loads(task_row["input_snapshot_json"], None)
        if not isinstance(snapshot, dict) or not snapshot:
            snapshot = build_product_snapshot(product_row)

        untrusted_fields = dict(snapshot)
        if instruction:
            untrusted_fields["caller_instruction"] = str(instruction)[:400]
        injection_flags = detect_prompt_injection(untrusted_fields)

        return _execute_draft_pipeline(
            db,
            task_id=task_id,
            snapshot=snapshot,
            normalized_requested=normalized_requested,
            injection_flags=injection_flags,
            untrusted_fields=untrusted_fields,
            is_admin=(requested_role or "customer") == "admin",
            cfg=cfg,
            llm_client=llm_client,
            allow_llm=True,
        )
    except Exception as exc:
        _mark_worker_task_failed(db, task_id, exc)
        return None
    finally:
        db.close()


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
    """Create and execute a draft-only agent task synchronously.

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

    return _execute_draft_pipeline(
        db,
        task_id=task_id,
        snapshot=snapshot,
        normalized_requested=normalized_requested,
        injection_flags=injection_flags,
        untrusted_fields=untrusted_fields,
        is_admin=is_admin,
        cfg=get_agent_config(),
        llm_client=llm_client,
        allow_llm=allow_llm,
    )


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


_FSSAI_14_RE = re.compile(r"^\d{14}$")
_IN_PIN_SEARCH_RE = re.compile(r"\b[1-9]\d{5}\b")
_RAW_EMAIL_RE = re.compile(r"\b[A-Za-z0-9._%+\-]+@[A-Za-z0-9.\-]+\.[A-Za-z]{2,}\b")
_RAW_PHONE_RE = re.compile(r"(?:\+?91[\s\-]?)?[6-9]\d{9}\b")
_RAW_URL_RE = re.compile(r"(?:https?://|www\.)\S+", re.IGNORECASE)
_OFF_PLATFORM_KW_RE = re.compile(r"\b(?:whatsapp|telegram|dm me|direct transfer|call me|text me|wa\.me)\b", re.IGNORECASE)
_SUSPICIOUS_CLAIMS_RE = re.compile(
    r"\b(?:counterfeit|replica|first[\s\-]?copy|1st[\s\-]?copy|master[\s\-]?copy|miracle[\s\-]?cure|cures?\s+(?:cancer|diabetes|arthritis)|guaranteed\s+cure)\b",
    re.IGNORECASE,
)


def _redact_profile_text(text, max_len=400):
    """Remove accidental phone/email/URL PII before storing preview text or sending to LLM."""
    cleaned = _RAW_EMAIL_RE.sub("[redacted-email]", str(text or ""))
    cleaned = _RAW_PHONE_RE.sub("[redacted-phone]", cleaned)
    cleaned = _RAW_URL_RE.sub("[redacted-url]", cleaned)
    return cleaned.strip()[:max_len]


def build_seller_triage_snapshot(seller_row, catalog_stats=None):
    """Extract strictly non-PII signals from a `seller_profiles` row.

    NEVER includes raw `phone`, `pickup_address`, `fssai_number`, user `email`, or user `name`.
    """
    keys = seller_row.keys() if hasattr(seller_row, "keys") else seller_row
    raw_store_name = str(seller_row["store_name"] or "").strip() if "store_name" in keys else ""
    raw_description = str(seller_row["description"] or "").strip() if "description" in keys else ""
    raw_phone = str(seller_row["phone"] or "").strip() if "phone" in keys else ""
    raw_address = str(seller_row["pickup_address"] or "").strip() if "pickup_address" in keys else ""
    raw_fssai = str(seller_row["fssai_number"] or "").strip() if "fssai_number" in keys else ""
    raw_status = str(seller_row["status"] or "pending").strip() if "status" in keys else "pending"
    sells_groceries = bool(seller_row["sells_groceries"]) if "sells_groceries" in keys and seller_row["sells_groceries"] is not None else False

    phone_digits = re.sub(r"[\s\-()]", "", raw_phone)
    fssai_digits = re.sub(r"[\s\-]", "", raw_fssai)
    combined_profile_text = f"{raw_store_name}\n{raw_description}"

    has_off_platform_contact = bool(
        _RAW_EMAIL_RE.search(combined_profile_text)
        or _RAW_PHONE_RE.search(combined_profile_text)
        or _RAW_URL_RE.search(combined_profile_text)
        or _OFF_PLATFORM_KW_RE.search(combined_profile_text)
    )
    has_suspicious_claims = bool(_SUSPICIOUS_CLAIMS_RE.search(combined_profile_text))
    injection_flags = detect_prompt_injection(
        {"store_name": raw_store_name, "description": raw_description}
    )

    stats = catalog_stats if isinstance(catalog_stats, dict) else {}
    return {
        "seller_profile_id": int(seller_row["id"]) if "id" in keys and seller_row["id"] is not None else 0,
        "store_name": _redact_profile_text(raw_store_name, max_len=120),
        "description": _redact_profile_text(raw_description, max_len=400),
        "current_status": raw_status,
        "sells_groceries": sells_groceries,
        "has_valid_fssai": bool(_FSSAI_14_RE.fullmatch(fssai_digits)),
        "has_valid_phone": bool(_IN_PHONE_10_RE.fullmatch(phone_digits)),
        "pickup_address_length": len(raw_address),
        "has_valid_pincode_in_address": bool(_IN_PIN_SEARCH_RE.search(raw_address)),
        "description_length": len(raw_description),
        "has_off_platform_contact": has_off_platform_contact,
        "has_suspicious_claims": has_suspicious_claims,
        "has_prompt_injection": bool(injection_flags),
        "products_count": max(0, int(stats.get("products_count") or 0)),
        "minutes_products_count": max(0, int(stats.get("minutes_products_count") or 0)),
    }


def _fetch_seller_catalog_stats(db, seller_user_id):
    if seller_user_id is None:
        return {"products_count": 0, "minutes_products_count": 0}
    row = db.execute(
        """
        SELECT COUNT(*) AS products_count,
               COALESCE(SUM(CASE WHEN store_section = 'minutes' THEN 1 ELSE 0 END), 0) AS minutes_products_count
        FROM products
        WHERE seller_id = ?
        """,
        (seller_user_id,),
    ).fetchone()
    if not row:
        return {"products_count": 0, "minutes_products_count": 0}
    return {
        "products_count": int(row["products_count"] or 0),
        "minutes_products_count": int(row["minutes_products_count"] or 0),
    }


def _find_active_seller_triage_task(db, profile_id):
    return db.execute(
        """
        SELECT * FROM agent_tasks
        WHERE entity_type = 'seller'
          AND entity_id = ?
          AND skill = 'seller_triage'
          AND status IN ('pending', 'draft_ready', 'escalated', 'fallback_manual')
        ORDER BY id DESC
        LIMIT 1
        """,
        (profile_id,),
    ).fetchone()


def run_seller_triage_task(
    db,
    llm_client=None,
    config=None,
    seller_row=None,
    requested_by=None,
    requested_role="admin",
    force_refresh=False,
    allow_llm=True,
):
    """Deterministic-first seller onboarding triage & FSSAI compliance review.

    Never mutates `seller_profiles` or `users` (writes ONLY to `agent_tasks` and `agent_runs`).
    Returns tuple: (task_dict, http_status_code, reused_bool)
    """
    profile_id = int(seller_row["id"])
    is_admin = (requested_role or "customer") == "admin"

    if not force_refresh:
        existing = _find_active_seller_triage_task(db, profile_id)
        if existing:
            runs = repository.get_runs_for_task(db, existing["id"])
            http_code = 200 if existing["status"] == "draft_ready" else 202
            return repository.serialize_task(existing, runs=runs, include_internal=is_admin), http_code, True

    catalog_stats = _fetch_seller_catalog_stats(
        db, seller_row["user_id"] if "user_id" in seller_row.keys() else None
    )
    snapshot = build_seller_triage_snapshot(seller_row, catalog_stats=catalog_stats)
    idem_key = f"seller-triage-{profile_id}-{secrets.token_hex(6)}"

    task_row = repository.create_task(
        db,
        idempotency_key=idem_key,
        entity_type="seller",
        entity_id=profile_id,
        skill="seller_triage",
        requested_by=requested_by,
        requested_role=requested_role or "admin",
        input_snapshot=snapshot,
        status="pending",
    )
    task_id = task_row["id"]

    rule_result = evaluate_seller_rules(snapshot)
    base_flags = list(rule_result["triggered_rules"])
    proposed_meta = {
        "seller_profile_id": profile_id,
        "recommended_action": rule_result["recommended_action"],
    }

    # Clear low / high bands complete deterministically with zero LLM calls
    if not rule_result["needs_llm"]:
        repository.record_run(
            db,
            task_id=task_id,
            stage="policy",
            model="deterministic_rules",
            provider="deterministic",
            status="ok",
            prompt_tokens=0,
            completion_tokens=0,
            estimated_cost_usd=0.0,
            latency_ms=0,
        )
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
            "compliance_flags": rule_result["compliance_flags"],
            "notes": f"Deterministic seller triage evaluated ({rule_result['band']}). No LLM call required.",
            "deterministic_rules": rule_result["triggered_rules"],
            "deterministic": rule_result,
        }
        updated = repository.update_task_result(
            db,
            task_id,
            skill="seller_triage",
            status="draft_ready",
            confidence=0.95,
            risk_level=rule_result["risk_level"],
            proposed_patch=proposed_meta,
            output=output_payload,
            flags=base_flags,
        )
        runs = repository.get_runs_for_task(db, task_id)
        return repository.serialize_task(updated, runs=runs, include_internal=is_admin), 201, False

    # Borderline band: apply graceful degradation gates before invoking LLM
    cfg = config if isinstance(config, dict) else get_agent_config()

    def _finish_seller_fallback(run_status, error_code, detail, latency_ms=0):
        repository.record_run(
            db,
            task_id=task_id,
            stage="fallback",
            model="",
            provider="deterministic",
            status=run_status,
            latency_ms=latency_ms,
            error_code=error_code,
            error_detail=detail,
        )
        fallback_flags = list(base_flags)
        if "action_hold_for_review" not in fallback_flags:
            fallback_flags.append("action_hold_for_review")
        output_payload = {
            "mode": "deterministic_fallback",
            "fallback_reason": error_code,
            "message": detail,
            "risk_score": rule_result["score"],
            "risk_level": rule_result["risk_level"],
            "recommended_action": "hold_for_review",
            "confidence": 0.5,
            "reasons": rule_result["reasons"],
            "compliance_flags": rule_result["compliance_flags"],
            "notes": detail,
            "deterministic_rules": rule_result["triggered_rules"],
            "deterministic": rule_result,
        }
        updated = repository.update_task_result(
            db,
            task_id,
            skill="seller_triage",
            status="fallback_manual",
            confidence=0.5,
            risk_level=rule_result["risk_level"],
            proposed_patch={"seller_profile_id": profile_id, "recommended_action": "hold_for_review"},
            output=output_payload,
            flags=fallback_flags,
            error_message=detail,
        )
        runs = repository.get_runs_for_task(db, task_id)
        return repository.serialize_task(updated, runs=runs, include_internal=is_admin), 202, False

    if not allow_llm:
        return _finish_seller_fallback(
            "skipped",
            "demo_admin_lockdown",
            "Demo Admin cannot trigger paid LLM calls for borderline seller triage. Review manually.",
        )
    if not cfg.get("enabled"):
        return _finish_seller_fallback(
            "disabled",
            "agent_disabled",
            "AI Agent is disabled (AGENT_ENABLED=false). Manual review required for borderline seller application.",
        )
    if not cfg.get("openrouter_api_key"):
        return _finish_seller_fallback(
            "missing_key",
            "missing_api_key",
            "OPENROUTER_API_KEY is not configured. Manual review required for borderline seller application.",
        )
    daily_cost = repository.get_daily_cost_usd(db)
    if daily_cost >= cfg.get("daily_cost_cap_usd", 0.5):
        return _finish_seller_fallback(
            "budget_exceeded",
            "daily_budget_exceeded",
            f"Daily AI spend cap reached (${daily_cost:.4f} / ${cfg.get('daily_cost_cap_usd', 0.5):.2f}).",
        )

    client = llm_client or OpenRouterClient(
        api_key=cfg["openrouter_api_key"],
        base_url=cfg["openrouter_base_url"],
        timeout_seconds=cfg["timeout_seconds"],
    )
    skill = get_skill("seller_triage")
    untrusted_payload = {
        "seller_snapshot": snapshot,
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
        return _finish_seller_fallback(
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
        if "action_hold_for_review" not in fallback_flags:
            fallback_flags.append("action_hold_for_review")
        updated = repository.update_task_result(
            db,
            task_id,
            skill="seller_triage",
            status="fallback_manual",
            confidence=0.5,
            risk_level=rule_result["risk_level"],
            proposed_patch={"seller_profile_id": profile_id, "recommended_action": "hold_for_review"},
            output={
                "mode": "deterministic_fallback",
                "fallback_reason": "schema_validation_failed",
                "message": err_detail,
                "risk_score": rule_result["score"],
                "risk_level": rule_result["risk_level"],
                "recommended_action": "hold_for_review",
                "confidence": 0.5,
                "reasons": rule_result["reasons"],
                "compliance_flags": rule_result["compliance_flags"],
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

    extra = ["prompt_injection_attempt"] if snapshot.get("has_prompt_injection") else None
    risk_level = skill.compute_risk_level(validated, extra_flags=extra)
    final_status = "draft_ready"

    output_payload = dict(validated)
    output_payload["mode"] = "borderline_llm"
    output_payload["deterministic_rules"] = rule_result["triggered_rules"]
    output_payload["deterministic"] = rule_result
    output_payload["router"] = {
        "skill": "seller_triage",
        "model": exec_res["model"],
    }

    updated = repository.update_task_result(
        db,
        task_id,
        skill="seller_triage",
        status=final_status,
        confidence=validated["confidence"],
        risk_level=risk_level,
        proposed_patch={"seller_profile_id": profile_id, "recommended_action": validated["recommended_action"]},
        output=output_payload,
        flags=combined_flags,
    )
    runs = repository.get_runs_for_task(db, task_id)
    return repository.serialize_task(updated, runs=runs, include_internal=is_admin), 201, False


_DIGEST_FSSAI_RE = re.compile(r"^\d{14}$")


def _window_cutoff_clause(db, column, window_hours):
    """Return dual-DB safe (sql_expr, param) matching repository.count_user_requests_last_hour."""
    cutoff_dt = datetime.now(timezone.utc) - timedelta(hours=window_hours)
    cutoff_iso = cutoff_dt.strftime("%Y-%m-%dT%H:%M:%SZ")
    if db.is_postgres:
        return f"{column} >= ?", cutoff_iso
    cutoff_space = cutoff_iso.replace("T", " ").rstrip("Z")
    return f"replace(substr({column}, 1, 19), 'T', ' ') >= ?", cutoff_space


def collect_daily_ops_metrics(db, config=None, window_hours=24):
    """Collect strictly non-PII aggregate Mall + Minutes metrics for the daily ops digest."""
    cfg = config if isinstance(config, dict) else get_agent_config()
    safe_hours = max(1, min(168, int(window_hours or 24)))
    digest_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")

    ord_clause, ord_cutoff = _window_cutoff_clause(db, "created_at", safe_hours)
    ord_rows = db.execute(
        f"""
        SELECT total, payment_method, status
        FROM orders
        WHERE {ord_clause}
        """,
        (ord_cutoff,),
    ).fetchall()

    total_24h = len(ord_rows)
    revenue_24h = 0
    cod_count_24h = 0
    prepaid_count_24h = 0
    cancelled_24h = 0
    for r in ord_rows:
        status_lower = str(r["status"] or "").strip().lower()
        pm_lower = str(r["payment_method"] or "").strip().lower()
        if status_lower == "cancelled":
            cancelled_24h += 1
        else:
            revenue_24h += int(r["total"] or 0)
        if pm_lower == "cod":
            cod_count_24h += 1
        else:
            prepaid_count_24h += 1

    pd_row = db.execute(
        "SELECT COUNT(*) AS cnt FROM orders WHERE LOWER(COALESCE(status, '')) NOT IN ('delivered', 'cancelled')"
    ).fetchone()
    pending_dispatch_count = int(pd_row["cnt"] if pd_row else 0)

    inv_row = db.execute(
        """
        SELECT
            COUNT(*) AS total_products,
            SUM(CASE WHEN COALESCE(store_section, 'mall') != 'minutes' AND COALESCE(stock, 0) <= 5 THEN 1 ELSE 0 END) AS mall_low,
            SUM(CASE WHEN COALESCE(store_section, 'mall') = 'minutes' AND COALESCE(stock, 0) <= 5 THEN 1 ELSE 0 END) AS minutes_low,
            SUM(CASE WHEN COALESCE(is_perishable, 0) = 1 AND COALESCE(stock, 0) <= 5 THEN 1 ELSE 0 END) AS perish_low
        FROM products
        """
    ).fetchone()

    sample_rows = db.execute(
        """
        SELECT id, name, store_section, stock, is_perishable
        FROM products
        WHERE COALESCE(stock, 0) <= 5
        ORDER BY COALESCE(is_perishable, 0) DESC, COALESCE(stock, 0) ASC, id ASC
        LIMIT 6
        """
    ).fetchall()
    low_stock_samples = [
        {
            "id": int(r["id"]),
            "name": str(r["name"] or "")[:80],
            "store_section": str(r["store_section"] or "mall"),
            "stock": int(r["stock"] or 0),
            "is_perishable": bool(r["is_perishable"]),
        }
        for r in sample_rows
    ]

    seller_rows = db.execute(
        "SELECT status, sells_groceries, fssai_number FROM seller_profiles"
    ).fetchall()
    pending_applications = 0
    approved_sellers = 0
    grocery_missing_fssai_count = 0
    for sr in seller_rows:
        st = str(sr["status"] or "").strip().lower()
        if st == "pending":
            pending_applications += 1
        elif st == "approved":
            approved_sellers += 1
        if bool(sr["sells_groceries"]) and st in ("pending", "approved"):
            cleaned_fssai = re.sub(r"[\s\-]+", "", str(sr["fssai_number"] or ""))
            if not _DIGEST_FSSAI_RE.match(cleaned_fssai):
                grocery_missing_fssai_count += 1

    ret_row = db.execute(
        "SELECT COUNT(*) AS cnt FROM return_requests WHERE LOWER(COALESCE(status, '')) IN ('requested', 'approved')"
    ).fetchone()
    open_returns_count = int(ret_row["cnt"] if ret_row else 0)

    task_clause, task_cutoff = _window_cutoff_clause(db, "created_at", safe_hours)
    tasks_row = db.execute(
        f"SELECT COUNT(*) AS cnt FROM agent_tasks WHERE {task_clause}",
        (task_cutoff,),
    ).fetchone()

    return {
        "digest_date": digest_date,
        "window_hours": safe_hours,
        "orders": {
            "total_24h": total_24h,
            "revenue_24h": revenue_24h,
            "cod_count_24h": cod_count_24h,
            "prepaid_count_24h": prepaid_count_24h,
            "cancelled_24h": cancelled_24h,
            "pending_dispatch_count": pending_dispatch_count,
        },
        "inventory": {
            "total_products": int(inv_row["total_products"] or 0) if inv_row else 0,
            "mall_low_stock_count": int(inv_row["mall_low"] or 0) if inv_row else 0,
            "minutes_low_stock_count": int(inv_row["minutes_low"] or 0) if inv_row else 0,
            "perishable_low_stock_count": int(inv_row["perish_low"] or 0) if inv_row else 0,
            "low_stock_samples": low_stock_samples,
        },
        "sellers": {
            "pending_applications": pending_applications,
            "grocery_missing_fssai_count": grocery_missing_fssai_count,
            "approved_sellers": approved_sellers,
        },
        "returns": {
            "open_returns_count": open_returns_count,
        },
        "ai_ops": {
            "pending_review_count": repository.count_pending_review(db),
            "daily_cost_usd": repository.get_daily_cost_usd(db),
            "daily_cost_cap_usd": float(cfg.get("daily_cost_cap_usd", 0.5)),
            "tasks_24h": int(tasks_row["cnt"] if tasks_row else 0),
        },
    }


def _deliver_digest_email(metrics, output_payload, target_email):
    mode_label = "AI Brief" if output_payload.get("mode") == "ai_brief" else "Deterministic Brief"
    digest_date = str(metrics.get("digest_date") or datetime.now(timezone.utc).strftime("%Y-%m-%d"))
    subject, html_body, text_body = render_ops_digest_email(
        digest_date, metrics, output_payload, mode_label=mode_label
    )
    ok, err_msg, status_code = send_ops_digest_email(target_email, subject, html_body, text_body)
    return {
        "requested": True,
        "sent": bool(ok),
        "status_code": status_code,
        "error": err_msg or "",
    }


def _store_digest_email_delivery(db, task_id, email_delivery):
    """Persist non-PII email_delivery status inside applied_patch_json (dual-DB safe)."""
    row = repository.get_task_by_id(db, task_id)
    if not row:
        return
    patch = repository._json_loads(row["applied_patch_json"], {})
    if not isinstance(patch, dict):
        patch = {}
    patch["email_delivery"] = email_delivery
    db.execute(
        "UPDATE agent_tasks SET applied_patch_json = ?, updated_at = ? WHERE id = ?",
        (repository._json_dumps(patch), repository.now_utc_iso(), task_id),
    )
    db.commit()


def _execute_daily_digest_pipeline(
    db,
    *,
    task_id,
    metrics,
    digest_date,
    safe_hours,
    is_admin_view,
    cfg,
    llm_client=None,
    send_email=False,
    target_email="",
):
    """Shared daily_digest execution pipeline used by both sync and async runners."""
    det_output = build_deterministic_digest_output(metrics)
    skill = get_skill("daily_digest")

    def _finish_fallback(run_status, error_code, detail, model="", latency_ms=0, p_tok=0, c_tok=0, cost=0.0):
        repository.record_run(
            db,
            task_id=task_id,
            stage="fallback",
            model=model,
            provider="deterministic" if not model else "openrouter",
            status=run_status,
            prompt_tokens=p_tok,
            completion_tokens=c_tok,
            estimated_cost_usd=cost,
            latency_ms=latency_ms,
            error_code=error_code,
            error_detail=detail,
        )
        out = dict(det_output)
        out["mode"] = "deterministic_fallback"
        out["fallback_reason"] = error_code
        flags = list(skill.extract_flags(det_output))
        if "deterministic_fallback" not in flags:
            flags.append("deterministic_fallback")
        risk_level = skill.compute_risk_level(det_output)
        updated = repository.update_task_result(
            db,
            task_id,
            skill="daily_digest",
            status="fallback_manual",
            confidence=det_output["confidence"],
            risk_level=risk_level,
            proposed_patch={"digest_date": digest_date, "window_hours": safe_hours},
            output=out,
            flags=flags,
            error_message=detail,
        )
        email_delivery = {"requested": False, "sent": False, "status_code": None, "error": ""}
        if send_email:
            email_delivery = _deliver_digest_email(metrics, out, target_email)
            _store_digest_email_delivery(db, task_id, email_delivery)
            updated = repository.get_task_by_id(db, task_id)
        serialized = repository.serialize_task(
            updated, runs=repository.get_runs_for_task(db, task_id), include_internal=is_admin_view
        )
        return serialized, 201, False, email_delivery

    if not cfg.get("enabled"):
        return _finish_fallback(
            "disabled",
            "agent_disabled",
            "AI Agent is disabled; generated deterministic daily digest.",
        )
    if not cfg.get("openrouter_api_key"):
        return _finish_fallback(
            "missing_key",
            "missing_api_key",
            "OPENROUTER_API_KEY is not configured; generated deterministic daily digest.",
        )
    daily_cost = repository.get_daily_cost_usd(db)
    if daily_cost >= float(cfg.get("daily_cost_cap_usd", 0.5)):
        return _finish_fallback(
            "budget_exceeded",
            "daily_budget_exceeded",
            f"Daily AI spend cap reached (${daily_cost:.4f} / ${float(cfg.get('daily_cost_cap_usd', 0.5)):.2f}).",
        )

    client = llm_client or OpenRouterClient(
        api_key=cfg["openrouter_api_key"],
        base_url=cfg["openrouter_base_url"],
        timeout_seconds=cfg["timeout_seconds"],
    )
    wrapped_xml, nonce = sanitize_and_wrap_untrusted(metrics)
    messages = skill.build_messages(metrics, wrapped_xml, nonce)
    exec_model = cfg["draft_model"]

    try:
        exec_res = client.chat_json(model=exec_model, messages=messages, max_tokens=1500, temperature=0.1)
    except LLMClientError as exc:
        err_status = getattr(exc, "status_code", "error")
        return _finish_fallback(
            err_status if err_status in ("timeout", "rate_limited", "bad_json", "missing_key", "error") else "error",
            err_status,
            str(exc)[:300],
            latency_ms=int(getattr(exc, "latency_ms", 0) or 0),
        )

    try:
        raw_obj = extract_strict_json(exec_res["content"])
        validated = skill.validate_output(raw_obj)
    except SchemaValidationError as exc:
        return _finish_fallback(
            "bad_json",
            "schema_validation_failed",
            str(exc)[:300],
            model=exec_res.get("model", ""),
            latency_ms=exec_res.get("latency_ms", 0),
            p_tok=exec_res.get("prompt_tokens", 0),
            c_tok=exec_res.get("completion_tokens", 0),
            cost=exec_res.get("estimated_cost_usd", 0.0),
        )

    repository.record_run(
        db,
        task_id=task_id,
        stage="draft",
        model=exec_res["model"],
        status="ok",
        prompt_tokens=exec_res["prompt_tokens"],
        completion_tokens=exec_res["completion_tokens"],
        estimated_cost_usd=exec_res["estimated_cost_usd"],
        latency_ms=exec_res["latency_ms"],
    )

    output_payload = dict(validated)
    output_payload["mode"] = "ai_brief"
    output_payload["router"] = {"skill": "daily_digest", "model": exec_res["model"]}
    flags = skill.extract_flags(validated)
    risk_level = skill.compute_risk_level(validated)

    updated = repository.update_task_result(
        db,
        task_id,
        skill="daily_digest",
        status="draft_ready",
        confidence=validated["confidence"],
        risk_level=risk_level,
        proposed_patch={"digest_date": digest_date, "window_hours": safe_hours},
        output=output_payload,
        flags=flags,
    )
    email_delivery = {"requested": False, "sent": False, "status_code": None, "error": ""}
    if send_email:
        email_delivery = _deliver_digest_email(metrics, output_payload, target_email)
        _store_digest_email_delivery(db, task_id, email_delivery)
        updated = repository.get_task_by_id(db, task_id)
    serialized = repository.serialize_task(
        updated, runs=repository.get_runs_for_task(db, task_id), include_internal=is_admin_view
    )
    return serialized, 201, False, email_delivery


def prepare_async_daily_digest_task(
    db,
    config,
    requested_by,
    requested_role,
    force_refresh=False,
    send_email=False,
    window_hours=24,
    recipient_email=None,
):
    """Create or reuse a 'pending' daily_digest task for background execution."""
    cfg = config if isinstance(config, dict) else get_agent_config()
    repository.reap_stale_pending_tasks(db, stale_after_seconds=cfg.get("stale_pending_seconds", 120))

    safe_hours = max(1, min(168, int(window_hours or 24)))
    digest_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    entity_id = int(digest_date.replace("-", ""))
    base_idem_key = f"daily_digest:{digest_date}:w{safe_hours}"
    is_admin_view = (requested_role or "admin") in ("admin", "system")

    if not force_refresh:
        existing = repository.get_task_by_idempotency_key(db, base_idem_key)
        if existing and existing["status"] in ("pending", "draft_ready", "fallback_manual"):
            serialized = repository.serialize_task(
                existing, runs=repository.get_runs_for_task(db, existing["id"]), include_internal=is_admin_view
            )
            return {"task": serialized, "reused": True, "needs_dispatch": False}

    idem_key = f"{base_idem_key}:{secrets.token_hex(4)}" if force_refresh else base_idem_key
    if repository.get_task_by_idempotency_key(db, idem_key):
        idem_key = f"{base_idem_key}:{secrets.token_hex(6)}"

    metrics = collect_daily_ops_metrics(db, cfg, window_hours=safe_hours)
    task_row = repository.create_task(
        db,
        idempotency_key=idem_key,
        entity_type="digest",
        entity_id=entity_id,
        skill="daily_digest",
        requested_by=requested_by,
        requested_role=requested_role or "admin",
        input_snapshot=metrics,
        status="pending",
    )
    return {
        "task": repository.serialize_task(task_row, runs=[], include_internal=is_admin_view),
        "reused": False,
        "needs_dispatch": True,
        "task_id": task_row["id"],
        "metrics": metrics,
    }


def execute_queued_daily_digest_task(
    db_path,
    database_url,
    config,
    task_id,
    send_email=False,
    window_hours=24,
    recipient_email=None,
    llm_client=None,
):
    """Background worker entrypoint for daily_digest tasks. Always opens & closes its own DB connection."""
    cfg = config if isinstance(config, dict) else get_agent_config()
    safe_hours = max(1, min(168, int(window_hours or 24)))
    target_email = (recipient_email or cfg.get("digest_recipient_email") or "").strip()
    db = _connect(db_path=db_path, database_url=database_url)
    try:
        task_row = repository.get_task_by_id(db, task_id)
        if not task_row or task_row["status"] != "pending":
            return None
        metrics = repository._json_loads(task_row["input_snapshot_json"], None)
        if not isinstance(metrics, dict) or not metrics:
            metrics = collect_daily_ops_metrics(db, cfg, window_hours=safe_hours)
        digest_date = str(metrics.get("digest_date") or datetime.now(timezone.utc).strftime("%Y-%m-%d"))
        return _execute_daily_digest_pipeline(
            db,
            task_id=task_id,
            metrics=metrics,
            digest_date=digest_date,
            safe_hours=safe_hours,
            is_admin_view=True,
            cfg=cfg,
            llm_client=llm_client,
            send_email=bool(send_email),
            target_email=target_email,
        )
    except Exception as exc:
        _mark_worker_task_failed(db, task_id, exc)
        return None
    finally:
        db.close()


def run_daily_digest_task(
    db,
    llm_client=None,
    config=None,
    requested_by=None,
    requested_role="admin",
    force_refresh=False,
    send_email=False,
    window_hours=24,
    recipient_email=None,
):
    """Generate (or reuse) a non-PII daily Mall + Minutes ops digest synchronously and optionally email it.

    Returns tuple: (task_dict, http_status_code, reused_bool, email_delivery_dict)
    """
    cfg = config if isinstance(config, dict) else get_agent_config()
    safe_hours = max(1, min(168, int(window_hours or 24)))
    digest_date = datetime.now(timezone.utc).strftime("%Y-%m-%d")
    entity_id = int(digest_date.replace("-", ""))
    base_idem_key = f"daily_digest:{digest_date}:w{safe_hours}"
    is_admin_view = (requested_role or "admin") in ("admin", "system")
    target_email = (recipient_email or cfg.get("digest_recipient_email") or "").strip()

    if not force_refresh:
        existing = repository.get_task_by_idempotency_key(db, base_idem_key)
        if existing:
            serialized = repository.serialize_task(
                existing, runs=repository.get_runs_for_task(db, existing["id"]), include_internal=is_admin_view
            )
            email_delivery = {"requested": False, "sent": False, "status_code": None, "error": ""}
            if send_email:
                email_delivery = _deliver_digest_email(
                    serialized.get("input_snapshot") or {},
                    serialized.get("output") or {},
                    target_email,
                )
            return serialized, 200, True, email_delivery

    idem_key = f"{base_idem_key}:{secrets.token_hex(4)}" if force_refresh else base_idem_key
    metrics = collect_daily_ops_metrics(db, cfg, window_hours=safe_hours)

    task_row = repository.create_task(
        db,
        idempotency_key=idem_key,
        entity_type="digest",
        entity_id=entity_id,
        skill="daily_digest",
        requested_by=requested_by,
        requested_role=requested_role or "admin",
        input_snapshot=metrics,
        status="pending",
    )
    return _execute_daily_digest_pipeline(
        db,
        task_id=task_row["id"],
        metrics=metrics,
        digest_date=digest_date,
        safe_hours=safe_hours,
        is_admin_view=is_admin_view,
        cfg=cfg,
        llm_client=llm_client,
        send_email=send_email,
        target_email=target_email,
    )
