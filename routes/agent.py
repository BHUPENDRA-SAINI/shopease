"""HTTP routes for ShopEase Ops Desk AI Agent (Phase 1)."""

import hmac

from flask import Blueprint, current_app, jsonify, request, session
from auth_utils import get_current_user, require_admin, require_seller_or_admin
from config import get_agent_config
from db import DEFAULT_DB_PATH, get_db
from services.agent import repository
from services.agent.applier import apply_approved_product_patch, apply_approved_seller_decision
from services.agent.orchestrator import (
    execute_queued_daily_digest_task,
    execute_queued_draft_task,
    prepare_async_daily_digest_task,
    prepare_async_draft_task,
    run_daily_digest_task,
    run_draft_task,
    run_order_risk_task,
    run_seller_triage_task,
)
from services.agent.worker import get_worker_stats, submit_agent_job
from services.agent.schemas import (
    SchemaValidationError,
    VALID_SKILLS,
    validate_decision_input,
)

agent_bp = Blueprint("agent", __name__, url_prefix="/api/agent")

DEMO_ADMIN_EMAIL = "admin@shopease.demo"
_VALID_TASK_STATUSES = (
    "pending",
    "draft_ready",
    "approved",
    "edited_approved",
    "rejected",
    "escalated",
    "fallback_manual",
    "failed",
)


def is_demo_admin_user(user):
    """Return True if the authenticated session belongs to the portfolio Demo Admin."""
    if not user:
        return False
    if session.get("is_demo_admin"):
        return True
    email = (user["email"] or "").strip().lower()
    return email == DEMO_ADMIN_EMAIL


def _seller_owns_product(db, user, product_id):
    if product_id is None:
        return False
    row = db.execute("SELECT seller_id FROM products WHERE id = ?", (product_id,)).fetchone()
    if not row:
        return False
    return row["seller_id"] == user["id"]


@agent_bp.route("/tasks/draft", methods=["POST"])
@require_seller_or_admin
def create_draft_task():
    """Draft SEO copy or policy review for a product. NEVER mutates catalog rows."""
    user = get_current_user()
    role = (user["role"] or "customer")
    is_admin = role == "admin"
    is_demo = is_demo_admin_user(user)

    data = request.get_json(silent=True)
    if not isinstance(data, dict):
        return jsonify({"error": "Invalid JSON body."}), 400

    raw_product_id = data.get("product_id")
    try:
        product_id = int(raw_product_id)
        if product_id <= 0:
            raise ValueError()
    except (TypeError, ValueError):
        return jsonify({"error": "A valid product_id is required."}), 400

    db = get_db()
    product = db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    if not product:
        return jsonify({"error": "Product not found."}), 404

    if not is_admin and product["seller_id"] != user["id"]:
        return jsonify({"error": "You can only draft AI reviews for your own products."}), 403

    cfg = get_agent_config()
    if not is_demo:
        recent_count = repository.count_user_requests_last_hour(db, user["id"])
        if recent_count >= cfg["max_requests_per_user_hour"]:
            return jsonify(
                {
                    "error": f"Hourly AI draft limit reached ({cfg['max_requests_per_user_hour']}/hour). Try again later."
                }
            ), 429

    requested_skill = (data.get("skill") or "listing_seo").strip()
    if requested_skill not in ("listing_seo", "listing_policy", "auto"):
        return jsonify({"error": "skill must be listing_seo, listing_policy, or auto."}), 400

    instruction = data.get("instruction") or ""
    if not isinstance(instruction, str):
        return jsonify({"error": "instruction must be a string."}), 400

    idem_key = (request.headers.get("Idempotency-Key") or data.get("idempotency_key") or "").strip()
    if len(idem_key) > 128:
        return jsonify({"error": "idempotency_key exceeds 128 characters."}), 400

    use_async = data["async"] if isinstance(data.get("async"), bool) else bool(cfg.get("async_default", False))
    if use_async:
        if is_demo:
            return jsonify({"error": "Demo Admin lockdown: async AI drafts are disabled on the demo account."}), 403
        if not cfg.get("enabled"):
            return jsonify({"error": "AI Agent is disabled (AGENT_ENABLED=false)."}), 503
        force_refresh = bool(data.get("force_refresh", False))
        prep = prepare_async_draft_task(
            db,
            config=cfg,
            product_row=product,
            requested_skill=requested_skill,
            requested_by=user["id"],
            requested_role=role,
            force_refresh=force_refresh,
            instruction=instruction[:400],
            idempotency_key=idem_key or None,
        )
        task_payload = prep["task"]
        if prep["needs_dispatch"]:
            db_path = current_app.config.get("DB_PATH", DEFAULT_DB_PATH)
            database_url = current_app.config.get("DATABASE_URL", "")
            submit_agent_job(
                prep["task_id"],
                execute_queued_draft_task,
                db_path,
                database_url,
                cfg,
                prep["task_id"],
                product_id,
                requested_skill,
                instruction[:400],
                role,
                max_workers=cfg.get("async_max_workers", 2),
            )
        http_code = 200 if prep["reused"] and task_payload.get("status") != "pending" else 202
        return jsonify(
            {
                "task": task_payload,
                "reused": prep["reused"],
                "async": True,
                "poll_url": f"/api/agent/tasks/{task_payload['id']}",
            }
        ), http_code

    task_payload, http_status, reused = run_draft_task(
        db,
        user=user,
        product_row=product,
        requested_skill=requested_skill,
        instruction=instruction[:400],
        idempotency_key=idem_key or None,
        allow_llm=not is_demo,
    )
    return jsonify({"task": task_payload, "reused": reused}), http_status


@agent_bp.route("/orders/<order_id>/triage", methods=["POST"])
@require_admin
def triage_cod_order(order_id):
    """Admin-only deterministic-first COD order risk triage. Never mutates orders or products."""
    user = get_current_user()
    is_demo = is_demo_admin_user(user)
    clean_order_id = str(order_id or "").strip()
    if not clean_order_id or len(clean_order_id) > 64:
        return jsonify({"error": "Invalid order_id."}), 400

    db = get_db()
    order_row = db.execute("SELECT * FROM orders WHERE order_id = ?", (clean_order_id,)).fetchone()
    if not order_row:
        return jsonify({"error": "Order not found."}), 404

    payment_method = str(order_row["payment_method"] or "").strip().lower()
    if payment_method != "cod":
        return jsonify(
            {"error": "Order risk triage is only supported for Cash on Delivery (COD) orders."}
        ), 400

    cfg = get_agent_config()
    if not is_demo:
        recent_count = repository.count_user_requests_last_hour(db, user["id"])
        if recent_count >= cfg["max_requests_per_user_hour"]:
            return jsonify(
                {
                    "error": f"Hourly AI draft limit reached ({cfg['max_requests_per_user_hour']}/hour). Try again later."
                }
            ), 429

    body = request.get_json(silent=True) or {}
    idem_key = (request.headers.get("Idempotency-Key") or (body.get("idempotency_key") if isinstance(body, dict) else "") or "").strip()
    if len(idem_key) > 128:
        return jsonify({"error": "idempotency_key exceeds 128 characters."}), 400

    task_payload, http_status, reused = run_order_risk_task(
        db,
        user=user,
        order_row=order_row,
        idempotency_key=idem_key or None,
        allow_llm=not is_demo,
    )
    return jsonify({"task": task_payload, "reused": reused}), http_status


def _attach_seller_context(task_dict):
    """Attach safe, non-PII seller_context to serialized seller_triage tasks."""
    if not isinstance(task_dict, dict):
        return task_dict
    if task_dict.get("skill") != "seller_triage" and task_dict.get("entity_type") != "seller":
        return task_dict
    snap = task_dict.get("input_snapshot") if isinstance(task_dict.get("input_snapshot"), dict) else {}
    task_dict["seller_context"] = {
        "seller_profile_id": snap.get("seller_profile_id", task_dict.get("entity_id")),
        "store_name": str(snap.get("store_name") or ""),
        "current_status": str(snap.get("current_status") or ""),
        "sells_groceries": bool(snap.get("sells_groceries")),
        "has_valid_fssai": bool(snap.get("has_valid_fssai")),
        "has_valid_phone": bool(snap.get("has_valid_phone")),
        "pickup_address_length": int(snap.get("pickup_address_length") or 0),
    }
    return task_dict


def _attach_digest_context(task_dict):
    """Attach safe, non-PII digest_metrics to serialized daily_digest tasks."""
    if not isinstance(task_dict, dict):
        return task_dict
    if task_dict.get("skill") != "daily_digest" and task_dict.get("entity_type") != "digest":
        return task_dict
    snap = task_dict.get("input_snapshot") if isinstance(task_dict.get("input_snapshot"), dict) else {}
    task_dict["digest_metrics"] = snap
    applied = task_dict.get("applied_patch") if isinstance(task_dict.get("applied_patch"), dict) else {}
    if isinstance(applied.get("email_delivery"), dict):
        task_dict["email_delivery"] = applied["email_delivery"]
    return task_dict


def _enrich_task_payload(task_dict):
    return _attach_digest_context(_attach_seller_context(task_dict))


def _parse_digest_window_hours(raw_value):
    if raw_value is None or raw_value == "":
        return 24
    try:
        parsed = int(raw_value)
    except (TypeError, ValueError):
        return 24
    return max(1, min(168, parsed))


@agent_bp.route("/digest/run", methods=["POST"])
@require_admin
def run_digest_admin():
    """Admin-only Daily Ops Digest trigger (Demo Admin -> HTTP 403)."""
    user = get_current_user()
    if is_demo_admin_user(user):
        return jsonify({"error": "Demo Admin lockdown: daily digest runs are disabled on the demo account."}), 403

    cfg = get_agent_config()
    if not cfg.get("enabled"):
        return jsonify({"error": "AI Agent is disabled (AGENT_ENABLED=false)."}), 503

    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        body = {}
    send_email = bool(body.get("send_email", False))
    force_refresh = bool(body.get("force_refresh", False))
    window_hours = _parse_digest_window_hours(body.get("window_hours", 24))

    db = get_db()
    use_async = body["async"] if isinstance(body.get("async"), bool) else bool(cfg.get("async_default", False))
    if use_async:
        prep = prepare_async_daily_digest_task(
            db,
            config=cfg,
            requested_by=user["id"],
            requested_role=user["role"] or "admin",
            force_refresh=force_refresh,
            send_email=send_email,
            window_hours=window_hours,
        )
        task_payload = _enrich_task_payload(prep["task"])
        if prep["needs_dispatch"]:
            db_path = current_app.config.get("DB_PATH", DEFAULT_DB_PATH)
            database_url = current_app.config.get("DATABASE_URL", "")
            submit_agent_job(
                prep["task_id"],
                execute_queued_daily_digest_task,
                db_path,
                database_url,
                cfg,
                prep["task_id"],
                send_email,
                window_hours,
                None,
                max_workers=cfg.get("async_max_workers", 2),
            )
        http_code = 200 if prep["reused"] and task_payload.get("status") != "pending" else 202
        return jsonify(
            {
                "task": task_payload,
                "reused": prep["reused"],
                "async": True,
                "poll_url": f"/api/agent/tasks/{task_payload['id']}",
            }
        ), http_code

    task_payload, http_status, reused, email_delivery = run_daily_digest_task(
        db,
        llm_client=None,
        config=cfg,
        requested_by=user["id"],
        requested_role=user["role"] or "admin",
        force_refresh=force_refresh,
        send_email=send_email,
        window_hours=window_hours,
    )
    _enrich_task_payload(task_payload)
    return jsonify({"task": task_payload, "reused": reused, "email_delivery": email_delivery}), http_status


@agent_bp.route("/digest/cron", methods=["POST"])
def run_digest_cron():
    """Server-to-server cron/n8n webhook authenticated via X-Cron-Secret header."""
    cfg = get_agent_config()
    configured_secret = cfg.get("digest_cron_secret") or ""
    if not configured_secret:
        return jsonify({"error": "OPS_DIGEST_CRON_SECRET is not configured."}), 503

    provided_secret = (request.headers.get("X-Cron-Secret") or "").strip()
    if not provided_secret or not hmac.compare_digest(provided_secret, configured_secret):
        return jsonify({"error": "Invalid or missing X-Cron-Secret header."}), 401

    if not cfg.get("enabled"):
        return jsonify({"error": "AI Agent is disabled (AGENT_ENABLED=false)."}), 503

    body = request.get_json(silent=True) or {}
    if not isinstance(body, dict):
        body = {}
    send_email = bool(body.get("send_email", True))
    force_refresh = bool(body.get("force_refresh", False))
    window_hours = _parse_digest_window_hours(body.get("window_hours", 24))

    db = get_db()
    task_payload, http_status, reused, email_delivery = run_daily_digest_task(
        db,
        llm_client=None,
        config=cfg,
        requested_by=None,
        requested_role="system",
        force_refresh=force_refresh,
        send_email=send_email,
        window_hours=window_hours,
    )
    _enrich_task_payload(task_payload)
    return jsonify({"task": task_payload, "reused": reused, "email_delivery": email_delivery}), http_status


@agent_bp.route("/sellers/<int:profile_id>/triage", methods=["POST"])
@require_admin
def triage_seller_application(profile_id):
    """Admin-only deterministic-first seller application triage. Demo Admin -> HTTP 403."""
    user = get_current_user()
    if is_demo_admin_user(user):
        return jsonify({"error": "Demo Admin lockdown: seller triage is disabled on the demo account."}), 403

    db = get_db()
    seller_row = db.execute("SELECT * FROM seller_profiles WHERE id = ?", (profile_id,)).fetchone()
    if not seller_row:
        return jsonify({"error": "Seller profile not found."}), 404

    cfg = get_agent_config()
    recent_count = repository.count_user_requests_last_hour(db, user["id"])
    if recent_count >= cfg["max_requests_per_user_hour"]:
        return jsonify(
            {
                "error": f"Hourly AI draft limit reached ({cfg['max_requests_per_user_hour']}/hour). Try again later."
            }
        ), 429

    body = request.get_json(silent=True) or {}
    force_refresh = bool(body.get("force_refresh")) if isinstance(body, dict) else False

    task_payload, http_status, reused = run_seller_triage_task(
        db,
        llm_client=None,
        config=cfg,
        seller_row=seller_row,
        requested_by=user["id"],
        requested_role=user["role"] or "admin",
        force_refresh=force_refresh,
        allow_llm=True,
    )
    _attach_seller_context(task_payload)
    return jsonify({"task": task_payload, "reused": reused}), http_status


@agent_bp.route("/tasks", methods=["GET"])
@require_admin
def list_agent_tasks():
    """Admin-only queue view with status, skill, limit, and offset filters."""
    status = (request.args.get("status") or "").strip()
    if status and status not in _VALID_TASK_STATUSES:
        return jsonify({"error": f"Invalid status filter: {status}"}), 400

    skill = (request.args.get("skill") or "").strip()
    if skill and skill not in VALID_SKILLS:
        return jsonify({"error": f"Invalid skill filter: {skill}"}), 400

    try:
        limit = max(1, min(100, int(request.args.get("limit", 25))))
    except (TypeError, ValueError):
        return jsonify({"error": "limit must be an integer."}), 400
    try:
        offset = max(0, int(request.args.get("offset", 0)))
    except (TypeError, ValueError):
        return jsonify({"error": "offset must be an integer."}), 400

    db = get_db()
    repository.reap_stale_pending_tasks(db, stale_after_seconds=get_agent_config().get("stale_pending_seconds", 120))
    rows, total = repository.list_tasks(db, status=status or None, skill=skill or None, limit=limit, offset=offset)
    tasks = [_enrich_task_payload(repository.serialize_task(r, include_internal=True)) for r in rows]
    return jsonify({"tasks": tasks, "total": total, "limit": limit, "offset": offset})


@agent_bp.route("/tasks/<int:task_id>", methods=["GET"])
@require_seller_or_admin
def get_agent_task(task_id):
    """Fetch a single task (admin sees runs/audit fields; owning seller gets preview)."""
    user = get_current_user()
    is_admin = (user["role"] or "customer") == "admin"
    db = get_db()
    repository.reap_stale_pending_tasks(db, stale_after_seconds=get_agent_config().get("stale_pending_seconds", 120))

    task_row = repository.get_task_by_id(db, task_id)
    if not task_row:
        return jsonify({"error": "Agent task not found."}), 404

    if not is_admin:
        if task_row["entity_type"] != "product" or not _seller_owns_product(db, user, task_row["entity_id"]):
            return jsonify({"error": "You can only view AI drafts for your own products."}), 403
        return jsonify({"task": repository.serialize_task(task_row, include_internal=False)})

    runs = repository.get_runs_for_task(db, task_id)
    payload = _enrich_task_payload(repository.serialize_task(task_row, runs=runs, include_internal=True))
    return jsonify({"task": payload})


@agent_bp.route("/tasks/<int:task_id>", methods=["DELETE"])
@require_admin
def delete_agent_task(task_id):
    """Admin-only single task delete. Demo Admin receives HTTP 403."""
    user = get_current_user()
    if is_demo_admin_user(user):
        return jsonify({"error": "Demo Admin is read-only and cannot delete AI tasks."}), 403

    db = get_db()
    deleted = repository.delete_task(db, task_id)
    if not deleted:
        return jsonify({"error": "Agent task not found."}), 404
    return jsonify({"deleted": True, "task_id": task_id}), 200


@agent_bp.route("/tasks", methods=["DELETE"])
@require_admin
def clear_agent_tasks():
    """Admin-only bulk clear ('resolved' or 'all'). Demo Admin receives HTTP 403."""
    user = get_current_user()
    if is_demo_admin_user(user):
        return jsonify({"error": "Demo Admin is read-only and cannot delete AI tasks."}), 403

    scope = (request.args.get("scope") or "resolved").strip().lower()
    if scope not in ("resolved", "all"):
        return jsonify({"error": "scope must be 'resolved' or 'all'."}), 400

    db = get_db()
    deleted_count = repository.clear_tasks(db, status_filter=scope)
    return jsonify({"deleted_count": deleted_count, "scope": scope}), 200


@agent_bp.route("/tasks/<int:task_id>/decision", methods=["POST"])
@require_admin
def decide_agent_task(task_id):
    """Admin-only approval gate. Demo Admin ALWAYS receives HTTP 403.

    Atomic status guard prevents double-apply and returns HTTP 409 on repeat decisions.
    """
    user = get_current_user()
    if is_demo_admin_user(user):
        return jsonify({"error": "Demo Admin lockdown: decisions are disabled on the demo account."}), 403

    data = request.get_json(silent=True)
    try:
        decision = validate_decision_input(data)
    except SchemaValidationError as exc:
        return jsonify({"error": str(exc)}), 400

    db = get_db()
    task_row = repository.get_task_by_id(db, task_id)
    if not task_row:
        return jsonify({"error": "Agent task not found."}), 404

    if task_row["status"] not in repository.DECIDABLE_STATUSES:
        return jsonify(
            {
                "error": f"Task #{task_id} has already been decided (status={task_row['status']}).",
                "status": task_row["status"],
            }
        ), 409

    action = decision["action"]
    is_order_task = task_row["entity_type"] == "order" or task_row["skill"] == "order_risk"
    is_seller_task = task_row["entity_type"] == "seller" or task_row["skill"] == "seller_triage"

    if is_seller_task:
        if action == "reject":
            new_status = "rejected"
            applied_patch = {}
            try:
                transitioned = repository.atomic_decide_task(
                    db,
                    task_id=task_id,
                    new_status=new_status,
                    reviewed_by=user["id"],
                    review_note=decision["review_note"],
                    applied_patch=applied_patch,
                )
                if not transitioned:
                    db.rollback()
                    return jsonify({"error": "Task was already decided by another request."}), 409
                db.commit()
            except Exception:
                db.rollback()
                raise
            repository.record_run(
                db,
                task_id=task_id,
                stage="decision",
                model="",
                provider="human",
                status="ok",
                error_code="rejected",
                error_detail=decision["review_note"][:200] or "Seller triage rejected (no mutation).",
            )
        else:
            output_obj = repository._json_loads(task_row["output_json"], {})
            seller_action = decision.get("seller_action") or output_obj.get("recommended_action") or "hold_for_review"
            new_status = "approved"
            try:
                transitioned = repository.atomic_decide_task(
                    db,
                    task_id=task_id,
                    new_status=new_status,
                    reviewed_by=user["id"],
                    review_note=decision["review_note"],
                    applied_patch={},
                )
                if not transitioned:
                    db.rollback()
                    return jsonify({"error": "Task was already decided by another request."}), 409

                applied_patch = apply_approved_seller_decision(
                    db,
                    profile_id=task_row["entity_id"],
                    seller_action=seller_action,
                )
                db.execute(
                    "UPDATE agent_tasks SET applied_patch_json = ?, updated_at = ? WHERE id = ?",
                    (repository._json_dumps(applied_patch), repository.now_utc_iso(), task_id),
                )
                db.commit()
            except ValueError as exc:
                db.rollback()
                return jsonify({"error": str(exc)}), 400
            except Exception:
                db.rollback()
                raise

            repository.record_run(
                db,
                task_id=task_id,
                stage="decision",
                model="",
                provider="human",
                status="ok",
                error_code=seller_action,
                error_detail=decision["review_note"][:200] or f"Seller decision: {seller_action}",
            )
    elif is_order_task:
        if action == "edit_and_approve":
            return jsonify({"error": "edit_and_approve is not supported for order_risk tasks."}), 400
        if action == "approve":
            new_status = "approved"
            ops_decision = "approve_dispatch"
        else:
            new_status = "rejected"
            ops_decision = "hold_and_verify"
        snapshot = repository._json_loads(task_row["input_snapshot_json"], {})
        applied_patch = {
            "order_id": snapshot.get("order_id"),
            "ops_decision": ops_decision,
        }
        try:
            transitioned = repository.atomic_decide_task(
                db,
                task_id=task_id,
                new_status=new_status,
                reviewed_by=user["id"],
                review_note=decision["review_note"],
                applied_patch=applied_patch,
            )
            if not transitioned:
                db.rollback()
                return jsonify({"error": "Task was already decided by another request."}), 409
            db.commit()
            repository.record_run(
                db,
                task_id=task_id,
                stage="decision",
                model="",
                provider="human",
                status="ok",
                error_code=ops_decision,
                error_detail=decision["review_note"][:200] or f"Order decision: {ops_decision}",
            )
        except Exception:
            db.rollback()
            raise
    elif action == "reject":
        new_status = "rejected"
        applied_patch = {}
        try:
            transitioned = repository.atomic_decide_task(
                db,
                task_id=task_id,
                new_status=new_status,
                reviewed_by=user["id"],
                review_note=decision["review_note"],
                applied_patch=applied_patch,
            )
            if not transitioned:
                db.rollback()
                return jsonify({"error": "Task was already decided by another request."}), 409
            repository.record_run(
                db,
                task_id=task_id,
                stage="decision",
                model="",
                provider="human",
                status="ok",
                error_code="rejected",
                error_detail=decision["review_note"][:200],
            )
        except Exception:
            db.rollback()
            raise
    else:
        new_status = "edited_approved" if action == "edit_and_approve" else "approved"
        proposed_patch = repository._json_loads(task_row["proposed_patch_json"], {})
        edits = decision["edits"] if action == "edit_and_approve" else None
        if action == "edit_and_approve" and not edits:
            return jsonify({"error": "edits object with copy fields is required for edit_and_approve."}), 400

        try:
            # Atomic status transition FIRST, then apply allowlisted product copy patch inside same transaction.
            transitioned = repository.atomic_decide_task(
                db,
                task_id=task_id,
                new_status=new_status,
                reviewed_by=user["id"],
                review_note=decision["review_note"],
                applied_patch={},
            )
            if not transitioned:
                db.rollback()
                return jsonify({"error": "Task was already decided by another request."}), 409

            applied_patch = apply_approved_product_patch(
                db,
                product_id=task_row["entity_id"],
                proposed_patch=proposed_patch,
                edits=edits,
            )
            db.execute(
                "UPDATE agent_tasks SET applied_patch_json = ?, updated_at = ? WHERE id = ?",
                (repository._json_dumps(applied_patch), repository.now_utc_iso(), task_id),
            )
            db.commit()
        except ValueError as exc:
            db.rollback()
            return jsonify({"error": str(exc)}), 400
        except LookupError as exc:
            db.rollback()
            return jsonify({"error": str(exc)}), 404
        except Exception:
            db.rollback()
            raise

        repository.record_run(
            db,
            task_id=task_id,
            stage="decision",
            model="",
            provider="human",
            status="ok",
            error_code=new_status,
            error_detail=f"Applied columns: {', '.join(sorted(applied_patch.keys()))}",
        )

    updated = repository.get_task_by_id(db, task_id)
    runs = repository.get_runs_for_task(db, task_id)
    return jsonify(
        {
            "task": _enrich_task_payload(repository.serialize_task(updated, runs=runs, include_internal=True)),
            "applied_patch": applied_patch,
        }
    ), 200


@agent_bp.route("/health", methods=["GET"])
@require_admin
def agent_health():
    """Admin-only health/config snapshot. NEVER exposes API keys or secrets."""
    cfg = get_agent_config()
    db = get_db()

    tables_ready = True
    daily_cost_usd = 0.0
    pending_review_count = 0
    try:
        daily_cost_usd = repository.get_daily_cost_usd(db)
        pending_review_count = repository.count_pending_review(db)
    except Exception:
        tables_ready = False

    api_key_configured = bool(cfg["openrouter_api_key"])
    if not tables_ready:
        overall = "tables_missing"
    elif not cfg["enabled"]:
        overall = "disabled"
    elif not api_key_configured:
        overall = "missing_key"
    elif daily_cost_usd >= cfg["daily_cost_cap_usd"]:
        overall = "budget_exceeded"
    else:
        overall = "ready"

    return jsonify(
        {
            "status": overall,
            "enabled": cfg["enabled"],
            "api_key_configured": api_key_configured,
            "base_url": cfg["openrouter_base_url"],
            "models": {
                "router": cfg["router_model"],
                "draft": cfg["draft_model"],
                "reasoning": cfg["reasoning_model"],
            },
            "daily_cost_cap_usd": cfg["daily_cost_cap_usd"],
            "daily_cost_usd": daily_cost_usd,
            "router_confidence_min": cfg["router_confidence_min"],
            "max_requests_per_user_hour": cfg["max_requests_per_user_hour"],
            "database": "postgresql" if db.is_postgres else "sqlite",
            "tables_ready": tables_ready,
            "pending_review_count": pending_review_count,
            "demo_admin_lockdown": is_demo_admin_user(get_current_user()),
            "async_workers": get_worker_stats(),
            "async_default": bool(cfg.get("async_default", False)),
        }
    )
