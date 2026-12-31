"""Dual-DB (PostgreSQL JSONB/TIMESTAMPTZ & SQLite TEXT) repository for agent tasks/runs."""

import json
from datetime import datetime, timedelta, timezone

DECIDABLE_STATUSES = ("draft_ready", "escalated", "fallback_manual")


def now_utc_iso():
    return datetime.now(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")


def _today_utc_prefix():
    return datetime.now(timezone.utc).strftime("%Y-%m-%d")


def _json_dumps(value):
    return json.dumps(value, ensure_ascii=False)


def _json_loads(value, default):
    if value is None:
        return default
    if isinstance(value, (dict, list)):
        return value
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return default
        try:
            return json.loads(raw)
        except (TypeError, ValueError):
            return default
    return default


def _format_ts(val):
    if val is None:
        return ""
    if isinstance(val, datetime):
        dt = val if val.tzinfo else val.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).strftime("%Y-%m-%dT%H:%M:%SZ")
    return str(val)


def create_task(db, *, idempotency_key, entity_type, entity_id, skill, requested_by, requested_role, input_snapshot, status="pending"):
    ts = now_utc_iso()
    cur = db.execute(
        """
        INSERT INTO agent_tasks (
            idempotency_key, entity_type, entity_id, skill, status,
            requested_by, requested_role, input_snapshot_json,
            proposed_patch_json, applied_patch_json, output_json, flags_json,
            review_note, error_message, created_at, updated_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, '', '', ?, ?)
        RETURNING id
        """,
        (
            idempotency_key,
            entity_type,
            entity_id,
            skill,
            status,
            requested_by,
            requested_role,
            _json_dumps(input_snapshot or {}),
            _json_dumps({}),
            _json_dumps({}),
            _json_dumps({}),
            _json_dumps([]),
            ts,
            ts,
        ),
    )
    task_id = cur.fetchone()["id"]
    db.commit()
    return get_task_by_id(db, task_id)


def get_task_by_id(db, task_id):
    return db.execute("SELECT * FROM agent_tasks WHERE id = ?", (task_id,)).fetchone()


def get_task_by_idempotency_key(db, idempotency_key):
    if not idempotency_key:
        return None
    return db.execute("SELECT * FROM agent_tasks WHERE idempotency_key = ?", (idempotency_key,)).fetchone()


def update_task_result(
    db,
    task_id,
    *,
    skill=None,
    status,
    confidence=None,
    risk_level="low",
    proposed_patch=None,
    output=None,
    flags=None,
    error_message="",
):
    ts = now_utc_iso()
    if skill is not None:
        db.execute(
            """
            UPDATE agent_tasks
            SET skill = ?, status = ?, confidence = ?, risk_level = ?,
                proposed_patch_json = ?, output_json = ?, flags_json = ?,
                error_message = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                skill,
                status,
                confidence,
                risk_level,
                _json_dumps(proposed_patch or {}),
                _json_dumps(output or {}),
                _json_dumps(flags or []),
                str(error_message or "")[:500],
                ts,
                task_id,
            ),
        )
    else:
        db.execute(
            """
            UPDATE agent_tasks
            SET status = ?, confidence = ?, risk_level = ?,
                proposed_patch_json = ?, output_json = ?, flags_json = ?,
                error_message = ?, updated_at = ?
            WHERE id = ?
            """,
            (
                status,
                confidence,
                risk_level,
                _json_dumps(proposed_patch or {}),
                _json_dumps(output or {}),
                _json_dumps(flags or []),
                str(error_message or "")[:500],
                ts,
                task_id,
            ),
        )
    db.commit()
    return get_task_by_id(db, task_id)


def record_run(
    db,
    *,
    task_id,
    stage,
    model="",
    provider="openrouter",
    status="ok",
    prompt_tokens=0,
    completion_tokens=0,
    estimated_cost_usd=0.0,
    latency_ms=0,
    error_code="",
    error_detail="",
):
    ts = now_utc_iso()
    db.execute(
        """
        INSERT INTO agent_runs (
            task_id, stage, model, provider, status,
            prompt_tokens, completion_tokens, estimated_cost_usd,
            latency_ms, error_code, error_detail, created_at
        )
        VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
        """,
        (
            task_id,
            stage,
            str(model or "")[:120],
            str(provider or "openrouter")[:40],
            status,
            max(0, int(prompt_tokens or 0)),
            max(0, int(completion_tokens or 0)),
            max(0.0, float(estimated_cost_usd or 0.0)),
            max(0, int(latency_ms or 0)),
            str(error_code or "")[:60],
            str(error_detail or "")[:400],
            ts,
        ),
    )
    db.commit()


def get_runs_for_task(db, task_id):
    return db.execute(
        "SELECT * FROM agent_runs WHERE task_id = ? ORDER BY id ASC",
        (task_id,),
    ).fetchall()


def list_tasks(db, status=None, skill=None, limit=25, offset=0):
    clauses = []
    params = []
    if status:
        clauses.append("status = ?")
        params.append(status)
    if skill:
        clauses.append("skill = ?")
        params.append(skill)
    where_sql = f"WHERE {' AND '.join(clauses)}" if clauses else ""

    count_row = db.execute(f"SELECT COUNT(*) AS cnt FROM agent_tasks {where_sql}", params).fetchone()
    total = int(count_row["cnt"] if count_row else 0)

    safe_limit = max(1, min(100, int(limit or 25)))
    safe_offset = max(0, int(offset or 0))
    rows = db.execute(
        f"SELECT * FROM agent_tasks {where_sql} ORDER BY id DESC LIMIT ? OFFSET ?",
        [*params, safe_limit, safe_offset],
    ).fetchall()
    return rows, total


def get_daily_cost_usd(db):
    today_prefix = _today_utc_prefix()
    if db.is_postgres:
        start_ts = f"{today_prefix}T00:00:00Z"
        row = db.execute(
            "SELECT COALESCE(SUM(estimated_cost_usd), 0.0) AS total_cost FROM agent_runs WHERE created_at >= ?",
            (start_ts,),
        ).fetchone()
    else:
        row = db.execute(
            "SELECT COALESCE(SUM(estimated_cost_usd), 0.0) AS total_cost FROM agent_runs WHERE substr(created_at, 1, 10) = ?",
            (today_prefix,),
        ).fetchone()
    return round(float(row["total_cost"] if row and row["total_cost"] is not None else 0.0), 6)


def count_user_requests_last_hour(db, user_id):
    cutoff = (datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%dT%H:%M:%SZ")
    if db.is_postgres:
        row = db.execute(
            "SELECT COUNT(*) AS cnt FROM agent_tasks WHERE requested_by = ? AND created_at >= ?",
            (user_id, cutoff),
        ).fetchone()
    else:
        # Compare ISO-8601 strings; also handle SQLite space-separated timestamps cleanly
        cutoff_space = cutoff.replace("T", " ").rstrip("Z")
        row = db.execute(
            "SELECT COUNT(*) AS cnt FROM agent_tasks WHERE requested_by = ? AND replace(substr(created_at, 1, 19), 'T', ' ') >= ?",
            (user_id, cutoff_space),
        ).fetchone()
    return int(row["cnt"] if row else 0)


def count_pending_review(db):
    row = db.execute(
        "SELECT COUNT(*) AS cnt FROM agent_tasks WHERE status IN ('draft_ready', 'escalated', 'fallback_manual')"
    ).fetchone()
    return int(row["cnt"] if row else 0)


def reap_stale_pending_tasks(db, stale_after_seconds=120):
    """Recover agent_tasks stuck in 'pending' beyond stale_after_seconds (dual-DB safe).

    Transitions stale rows to status='failed' with flag 'worker_interrupted' so
    clients see a clean retryable failure after a worker restart or timeout.
    Returns count of reaped tasks.
    """
    safe_seconds = max(1, int(stale_after_seconds or 120))
    cutoff_iso = (datetime.now(timezone.utc) - timedelta(seconds=safe_seconds)).strftime("%Y-%m-%dT%H:%M:%SZ")
    if db.is_postgres:
        stale_rows = db.execute(
            "SELECT id, flags_json FROM agent_tasks WHERE status = 'pending' AND created_at < ?",
            (cutoff_iso,),
        ).fetchall()
    else:
        cutoff_space = cutoff_iso.replace("T", " ").rstrip("Z")
        stale_rows = db.execute(
            "SELECT id, flags_json FROM agent_tasks WHERE status = 'pending' AND replace(substr(created_at, 1, 19), 'T', ' ') < ?",
            (cutoff_space,),
        ).fetchall()

    if not stale_rows:
        return 0

    msg = "Background worker timed out or restarted before completion. Please retry."
    ts = now_utc_iso()
    reaped = 0
    for row in stale_rows:
        flags = _json_loads(row["flags_json"], [])
        if not isinstance(flags, list):
            flags = []
        if "worker_interrupted" not in flags:
            flags.append("worker_interrupted")
        cur = db.execute(
            """
            UPDATE agent_tasks
            SET status = 'failed', flags_json = ?, output_json = ?, error_message = ?, updated_at = ?
            WHERE id = ? AND status = 'pending'
            """,
            (
                _json_dumps(flags),
                _json_dumps({"error": msg}),
                msg,
                ts,
                row["id"],
            ),
        )
        if getattr(cur, "rowcount", 0) == 1:
            reaped += 1
    if reaped > 0:
        db.commit()
    return reaped


def atomic_decide_task(db, *, task_id, new_status, reviewed_by, review_note, applied_patch):
    """Atomically transition a task out of decidable state without committing yet.

    Returns True iff exactly one row transitioned (False means already decided / race).
    """
    ts = now_utc_iso()
    cur = db.execute(
        """
        UPDATE agent_tasks
        SET status = ?, reviewed_by = ?, reviewed_at = ?, review_note = ?,
            applied_patch_json = ?, updated_at = ?
        WHERE id = ? AND status IN ('draft_ready', 'escalated', 'fallback_manual')
        """,
        (
            new_status,
            reviewed_by,
            ts,
            str(review_note or "")[:500],
            _json_dumps(applied_patch or {}),
            ts,
            task_id,
        ),
    )
    return cur.rowcount == 1


RESOLVED_STATUSES = ("approved", "edited_approved", "rejected", "fallback_manual", "failed")


def delete_task(db, task_id):
    """Delete a single agent task and its child runs (dual-DB safe).

    Returns True if deleted, False if task did not exist.
    """
    existing = db.execute("SELECT id FROM agent_tasks WHERE id = ?", (task_id,)).fetchone()
    if not existing:
        return False
    db.execute("DELETE FROM agent_runs WHERE task_id = ?", (task_id,))
    db.execute("DELETE FROM agent_tasks WHERE id = ?", (task_id,))
    db.commit()
    return True


def clear_tasks(db, status_filter=None):
    """Clear agent tasks and matching child runs (dual-DB safe).

    status_filter:
      - "resolved": deletes tasks in RESOLVED_STATUSES
      - None or "all": deletes all tasks and all runs
    Returns integer count of deleted tasks.
    """
    if status_filter == "resolved":
        placeholders = ", ".join("?" for _ in RESOLVED_STATUSES)
        db.execute(
            f"DELETE FROM agent_runs WHERE task_id IN (SELECT id FROM agent_tasks WHERE status IN ({placeholders}))",
            RESOLVED_STATUSES,
        )
        cur = db.execute(
            f"DELETE FROM agent_tasks WHERE status IN ({placeholders})",
            RESOLVED_STATUSES,
        )
        deleted = int(cur.rowcount or 0)
    elif status_filter is None or status_filter == "all":
        db.execute("DELETE FROM agent_runs")
        cur = db.execute("DELETE FROM agent_tasks")
        deleted = int(cur.rowcount or 0)
    else:
        raise ValueError(f"Invalid status_filter: {status_filter}")
    db.commit()
    return deleted


def serialize_run(row):
    return {
        "id": row["id"],
        "task_id": row["task_id"],
        "stage": row["stage"],
        "model": row["model"] or "",
        "provider": row["provider"] or "openrouter",
        "status": row["status"],
        "prompt_tokens": int(row["prompt_tokens"] or 0),
        "completion_tokens": int(row["completion_tokens"] or 0),
        "estimated_cost_usd": float(row["estimated_cost_usd"] or 0.0),
        "latency_ms": int(row["latency_ms"] or 0),
        "error_code": row["error_code"] or "",
        "error_detail": row["error_detail"] or "",
        "created_at": _format_ts(row["created_at"]),
    }


def _parse_string_list(value, max_items=12):
    if isinstance(value, str):
        raw = value.strip()
        if not raw:
            return []
        try:
            value = json.loads(raw)
        except (TypeError, ValueError):
            return []
    if not isinstance(value, list):
        return []
    items = []
    for entry in value:
        text = str(entry).strip() if entry is not None else ""
        if text:
            items.append(text[:120])
        if len(items) >= max_items:
            break
    return items


def extract_grounding_context(snapshot):
    """Extract only safe, read-only catalog grounding facts (never PII)."""
    snap = snapshot if isinstance(snapshot, dict) else {}
    brand = str(snap.get("brand") or "").strip()[:120]
    category = str(snap.get("category") or "").strip()[:120]
    specs = _parse_string_list(snap.get("specs") if "specs" in snap else snap.get("specs_json"))
    variants = _parse_string_list(snap.get("variants") if "variants" in snap else snap.get("variants_json"))
    return {
        "brand": brand,
        "category": category,
        "specs": specs,
        "variants": variants,
    }


def serialize_task(row, runs=None, include_internal=True):
    if not row:
        return None
    input_snapshot = _json_loads(row["input_snapshot_json"], {})
    payload = {
        "id": row["id"],
        "entity_type": row["entity_type"],
        "entity_id": row["entity_id"],
        "skill": row["skill"],
        "status": row["status"],
        "requested_by": row["requested_by"],
        "requested_role": row["requested_role"],
        "reviewed_by": row["reviewed_by"],
        "reviewed_at": _format_ts(row["reviewed_at"]),
        "confidence": float(row["confidence"]) if row["confidence"] is not None else None,
        "risk_level": row["risk_level"] or "low",
        "input_snapshot": input_snapshot,
        "grounding_context": extract_grounding_context(input_snapshot),
        "proposed_patch": _json_loads(row["proposed_patch_json"], {}),
        "applied_patch": _json_loads(row["applied_patch_json"], {}),
        "output": _json_loads(row["output_json"], {}),
        "flags": _json_loads(row["flags_json"], []),
        "review_note": row["review_note"] or "",
        "created_at": _format_ts(row["created_at"]),
        "updated_at": _format_ts(row["updated_at"]),
    }
    if include_internal:
        payload["idempotency_key"] = row["idempotency_key"]
        payload["error_message"] = row["error_message"] or ""
        if runs is not None:
            payload["runs"] = [serialize_run(r) for r in runs]
    return payload
