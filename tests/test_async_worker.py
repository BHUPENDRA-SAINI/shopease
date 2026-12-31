"""Offline deterministic tests for Phase 3C.1 async background worker, reaping, and RBAC."""

import json
import threading
import urllib.request
from datetime import datetime, timedelta, timezone

import requests
from werkzeug.security import generate_password_hash

from db import _connect
from services.agent import repository
from services.agent.orchestrator import execute_queued_draft_task, prepare_async_draft_task
from services.agent.worker import submit_agent_job, wait_for_agent_jobs


def _enable_agent(monkeypatch):
    monkeypatch.setenv("AGENT_ENABLED", "true")
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-test-fake-key")
    monkeypatch.setenv("AGENT_DAILY_COST_CAP_USD", "1.00")
    monkeypatch.setenv("AGENT_ASYNC_DEFAULT", "false")
    monkeypatch.setenv("AGENT_STALE_PENDING_SECONDS", "120")


def _seed_user(app, email, role="customer", name="Test User", password="password123"):
    db = _connect(db_path=app.config["DB_PATH"], database_url=app.config["DATABASE_URL"])
    existing = db.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone()
    if existing:
        db.close()
        return existing["id"]
    cur = db.execute(
        "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, ?) RETURNING id",
        (name, email, generate_password_hash(password), role),
    )
    uid = cur.fetchone()["id"]
    db.commit()
    db.close()
    return uid


def _login_client(app, email, password="password123"):
    client = app.test_client()
    res = client.post("/api/auth/login", json={"email": email, "password": password})
    assert res.status_code == 200, res.get_json()
    return client


def _valid_seo_json():
    return json.dumps({
        "seo_title": "SoundCore Pro ANC Wireless Headphones - 30h Battery",
        "seo_description": "Active noise cancellation over-ear headphones with 40mm dynamic drivers, 30-hour playback, and Bluetooth 5.3.",
        "seo_tags": ["wireless", "headphones", "anc", "bluetooth"],
        "seo_summary": "Improved title and grounded specs.",
        "confidence": 0.91,
        "risk_flags": [],
        "notes": "All claims grounded in catalog snapshot.",
    })


def _valid_digest_json():
    return json.dumps({
        "headline": "Async Daily Ops Brief: Healthy Mall & Minutes",
        "executive_summary": "Last 24h snapshot processed asynchronously with zero critical compliance or stockout alerts.",
        "top_priorities": ["Continue routine fulfillment monitoring."],
        "risk_alerts": [],
        "recommended_actions": ["Maintain standard daily ops checks."],
        "confidence": 0.93,
        "notes": "Generated in background worker.",
    })


def test_async_draft_returns_202_pending_then_completes_and_reuses(app, monkeypatch):
    _enable_agent(monkeypatch)
    _seed_user(app, "asyncadmin@shopease.test", role="admin", name="Async Admin")
    admin = _login_client(app, "asyncadmin@shopease.test")

    gate = threading.Event()
    calls = []

    class FakeResp:
        status_code = 200

        def json(self):
            return {
                "model": "google/gemini-2.0-flash-001",
                "choices": [{"message": {"content": _valid_seo_json()}}],
                "usage": {"prompt_tokens": 80, "completion_tokens": 60, "cost": 0.0002},
            }

        @property
        def text(self):
            return json.dumps(self.json())

    def fake_post(url, headers=None, json=None, timeout=None, **kwargs):
        calls.append(url)
        assert gate.wait(timeout=5.0)
        return FakeResp()

    monkeypatch.setattr(requests, "post", fake_post)

    res = admin.post("/api/agent/tasks/draft", json={"product_id": 1, "skill": "listing_seo", "async": True})
    assert res.status_code == 202, res.get_json()
    body = res.get_json()
    assert body["async"] is True
    assert body["reused"] is False
    task_id = body["task"]["id"]
    assert body["task"]["status"] == "pending"
    assert body["poll_url"] == f"/api/agent/tasks/{task_id}"

    # Duplicate submission while in-flight reuses the pending task with zero extra LLM calls
    dup = admin.post("/api/agent/tasks/draft", json={"product_id": 1, "skill": "listing_seo", "async": True})
    assert dup.status_code == 202
    assert dup.get_json()["reused"] is True
    assert dup.get_json()["task"]["id"] == task_id

    # Release worker and deterministically wait
    gate.set()
    wait_for_agent_jobs(timeout=10.0)

    poll = admin.get(f"/api/agent/tasks/{task_id}")
    assert poll.status_code == 200
    done_task = poll.get_json()["task"]
    assert done_task["status"] == "draft_ready"
    assert done_task["output"]["seo_title"].startswith("SoundCore")
    assert len(calls) == 1

    # Duplicate submission after completion reuses finished task (200) without calling LLM again
    dup_after = admin.post("/api/agent/tasks/draft", json={"product_id": 1, "skill": "listing_seo", "async": True})
    assert dup_after.status_code == 200
    assert dup_after.get_json()["reused"] is True
    assert dup_after.get_json()["task"]["id"] == task_id
    assert len(calls) == 1


def test_async_worker_unexpected_exception_marks_task_failed(app, monkeypatch):
    _enable_agent(monkeypatch)
    uid = _seed_user(app, "crashadmin@shopease.test", role="admin", name="Crash Admin")

    db = _connect(db_path=app.config["DB_PATH"], database_url=app.config["DATABASE_URL"])
    product = db.execute("SELECT * FROM products WHERE id = 1").fetchone()
    prep = prepare_async_draft_task(
        db,
        config={"enabled": True, "openrouter_api_key": "sk-fake", "stale_pending_seconds": 120},
        product_row=product,
        requested_skill="listing_seo",
        requested_by=uid,
        requested_role="admin",
        force_refresh=True,
    )
    task_id = prep["task_id"]
    db.close()

    def boom_pipeline(*args, **kwargs):
        raise RuntimeError("secret-token-should-not-leak unexpected crash")

    monkeypatch.setattr("services.agent.orchestrator._execute_draft_pipeline", boom_pipeline)

    submit_agent_job(
        task_id,
        execute_queued_draft_task,
        app.config["DB_PATH"],
        app.config["DATABASE_URL"],
        {"enabled": True, "openrouter_api_key": "sk-fake", "stale_pending_seconds": 120},
        task_id,
        1,
        "listing_seo",
    )
    wait_for_agent_jobs(timeout=10.0)

    db = _connect(db_path=app.config["DB_PATH"], database_url=app.config["DATABASE_URL"])
    row = repository.get_task_by_id(db, task_id)
    db.close()

    assert row["status"] == "failed"
    assert "worker_error" in json.loads(row["flags_json"])
    assert "secret-token-should-not-leak" not in row["error_message"]


def test_reap_stale_pending_tasks_marks_failed_on_poll(app, monkeypatch):
    _enable_agent(monkeypatch)
    monkeypatch.setenv("AGENT_STALE_PENDING_SECONDS", "60")
    uid = _seed_user(app, "staleadmin@shopease.test", role="admin", name="Stale Admin")
    admin = _login_client(app, "staleadmin@shopease.test")

    old_ts = (datetime.now(timezone.utc) - timedelta(seconds=300)).strftime("%Y-%m-%dT%H:%M:%SZ")
    db = _connect(db_path=app.config["DB_PATH"], database_url=app.config["DATABASE_URL"])
    cur = db.execute(
        """
        INSERT INTO agent_tasks (
            idempotency_key, entity_type, entity_id, skill, status,
            requested_by, requested_role, input_snapshot_json,
            proposed_patch_json, applied_patch_json, output_json, flags_json,
            review_note, error_message, created_at, updated_at
        )
        VALUES ('stale-test-1', 'product', 1, 'listing_seo', 'pending', ?, 'admin', '{}', '{}', '{}', '{}', '[]', '', '', ?, ?)
        RETURNING id
        """,
        (uid, old_ts, old_ts),
    )
    task_id = cur.fetchone()["id"]
    db.commit()
    db.close()

    poll = admin.get(f"/api/agent/tasks/{task_id}")
    assert poll.status_code == 200
    task = poll.get_json()["task"]
    assert task["status"] == "failed"
    assert "worker_interrupted" in task["flags"]
    assert "timed out or restarted" in task["output"]["error"].lower()


def test_async_daily_digest_with_brevo_email(app, monkeypatch):
    _enable_agent(monkeypatch)
    monkeypatch.setenv("BREVO_API_KEY", "xkeysib-fake-key")
    monkeypatch.setenv("MAIL_FROM_EMAIL", "ops@shopease.test")
    monkeypatch.setenv("OPS_DIGEST_RECIPIENT_EMAIL", "founder@shopease.test")
    _seed_user(app, "asyncdigest@shopease.test", role="admin", name="Async Digest")
    admin = _login_client(app, "asyncdigest@shopease.test")

    class FakeLLMResp:
        status_code = 200

        def json(self):
            return {
                "model": "google/gemini-2.0-flash-001",
                "choices": [{"message": {"content": _valid_digest_json()}}],
                "usage": {"prompt_tokens": 90, "completion_tokens": 60, "cost": 0.0002},
            }

        @property
        def text(self):
            return json.dumps(self.json())

    monkeypatch.setattr(requests, "post", lambda *a, **kw: FakeLLMResp())

    brevo_calls = []

    class FakeUrllibResp:
        status = 201

        def __enter__(self):
            return self

        def __exit__(self, *args):
            return False

        def read(self):
            return b'{"messageId":"<async@brevo>"}'

    def fake_urlopen(req, timeout=10):
        brevo_calls.append(req.full_url)
        return FakeUrllibResp()

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)

    res = admin.post("/api/agent/digest/run", json={"async": True, "send_email": True})
    assert res.status_code == 202, res.get_json()
    body = res.get_json()
    assert body["async"] is True
    task_id = body["task"]["id"]
    assert body["poll_url"] == f"/api/agent/tasks/{task_id}"

    wait_for_agent_jobs(timeout=10.0)

    poll = admin.get(f"/api/agent/tasks/{task_id}")
    assert poll.status_code == 200
    done = poll.get_json()["task"]
    assert done["status"] == "draft_ready"
    assert done["skill"] == "daily_digest"
    assert done["email_delivery"]["requested"] is True
    assert done["email_delivery"]["sent"] is True
    assert len(brevo_calls) == 1
    assert "api.brevo.com" in brevo_calls[0]


def test_async_rbac_and_demo_admin_403_and_health_stats(app, monkeypatch):
    _enable_agent(monkeypatch)
    _seed_user(app, "async_cust@shopease.test", role="customer", name="Cust")
    _seed_user(app, "async_admin_h@shopease.test", role="admin", name="Admin H")
    cust = _login_client(app, "async_cust@shopease.test")
    admin = _login_client(app, "async_admin_h@shopease.test")
    demo_admin = app.test_client()
    assert demo_admin.post("/api/auth/demo-admin").status_code == 200

    assert cust.post("/api/agent/tasks/draft", json={"product_id": 1, "skill": "listing_seo", "async": True}).status_code == 403
    assert cust.post("/api/agent/digest/run", json={"async": True}).status_code == 403
    assert demo_admin.post("/api/agent/tasks/draft", json={"product_id": 1, "skill": "listing_seo", "async": True}).status_code == 403
    assert demo_admin.post("/api/agent/digest/run", json={"async": True}).status_code == 403

    health = admin.get("/api/agent/health")
    assert health.status_code == 200
    hbody = health.get_json()
    assert "async_workers" in hbody
    assert "max_workers" in hbody["async_workers"]
    assert "in_flight" in hbody["async_workers"]
    assert hbody["async_default"] is False
