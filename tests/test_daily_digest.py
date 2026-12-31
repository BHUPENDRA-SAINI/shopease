"""Offline tests for Phase 3B.1 daily_digest skill, zero-PII metrics, Brevo email, RBAC, and cron webhook."""

import json
import urllib.request
import requests
from werkzeug.security import generate_password_hash

from db import _connect
from services.agent.llm_client import LLMTimeoutError
from services.agent.orchestrator import run_daily_digest_task


def _enable_agent(monkeypatch):
    monkeypatch.setenv("AGENT_ENABLED", "true")
    monkeypatch.setenv("OPENROUTER_API_KEY", "sk-test-fake-key")
    monkeypatch.setenv("AGENT_DAILY_COST_CAP_USD", "1.00")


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


def _seed_ops_data_with_pii(app):
    """Seed recognizable PII across user/order/seller + Mall & Minutes low stock + open return."""
    db = _connect(db_path=app.config["DB_PATH"], database_url=app.config["DATABASE_URL"])
    cur = db.execute(
        "INSERT INTO users (name, email, password_hash, phone, role) VALUES (?, ?, ?, ?, ?) RETURNING id",
        ("Priya SecretCustomer", "priya.secret@example.test", generate_password_hash("pw123456"), "9811122233", "customer"),
    )
    cust_uid = cur.fetchone()["id"]

    cur2 = db.execute(
        "INSERT INTO users (name, email, password_hash, phone, role) VALUES (?, ?, ?, ?, ?) RETURNING id",
        ("Rohan SecretSeller", "rohan.seller@example.test", generate_password_hash("pw123456"), "9822233344", "customer"),
    )
    seller_uid = cur2.fetchone()["id"]

    db.execute(
        """
        INSERT INTO seller_profiles (user_id, store_name, description, phone, pickup_address, status, sells_groceries, fssai_number)
        VALUES (?, ?, ?, ?, ?, 'pending', 1, ?)
        """,
        (seller_uid, "Secret Spice Mart", "Fresh groceries and spices.", "9822233344", "77 Secret Lane, Mumbai 400001", "12345"),
    )

    # Low stock Mall & perishable Minutes products
    db.execute("UPDATE products SET stock = 2 WHERE store_section = 'mall' AND id = 1")
    db.execute("UPDATE products SET stock = 1, is_perishable = 1 WHERE store_section = 'minutes' AND id = (SELECT id FROM products WHERE store_section = 'minutes' ORDER BY id ASC LIMIT 1)")

    # Order with recognizable address/phone/email
    addr = json.dumps({
        "name": "Priya SecretCustomer",
        "phone": "9811122233",
        "street": "42 Confidential Residency, Indiranagar",
        "city": "Bengaluru",
        "pin": "560038",
    })
    db.execute(
        """
        INSERT INTO orders (order_id, user_id, date, items_json, total, payment_method, stage_index, status, address_json, payment_status)
        VALUES ('SE-DIGEST-1', ?, '2027-01-01', '[]', 2400, 'COD', 0, 'Confirmed', ?, 'cod_pending')
        """,
        (cust_uid, addr),
    )
    db.execute(
        """
        INSERT INTO return_requests (order_id, user_id, reason, details, status, refund_amount)
        VALUES ('SE-DIGEST-1', ?, 'Damaged item', 'Box crushed near 42 Confidential Residency', 'requested', 2400)
        """,
        (cust_uid,),
    )
    db.commit()
    db.close()


def _valid_llm_digest_json():
    return json.dumps({
        "headline": "Daily Ops Alert: Perishable low stock & FSSAI gap",
        "executive_summary": "Last 24h logged 1 COD order worth ₹2,400, 1 open return, 1 pending grocery seller missing a valid 14-digit FSSAI license, and low-stock Mall/Minutes SKUs.",
        "top_priorities": [
            "Restock perishable Minutes inventory before stockout.",
            "Collect valid 14-digit FSSAI number for the pending grocery seller.",
        ],
        "risk_alerts": [
            "1 perishable Minutes SKU is critically low on stock.",
            "1 grocery seller is missing a valid 14-digit FSSAI license.",
        ],
        "recommended_actions": [
            "Replenish low-stock perishable items and hold unverified grocery seller onboarding.",
        ],
        "confidence": 0.92,
        "notes": "Mocked AI brief from aggregate metrics.",
    })


def test_digest_run_collects_metrics_calls_llm_once_and_leaks_zero_pii(app, monkeypatch):
    _enable_agent(monkeypatch)
    _seed_user(app, "digestadmin@shopease.test", role="admin", name="Digest Admin")
    _seed_ops_data_with_pii(app)
    admin = _login_client(app, "digestadmin@shopease.test")

    captured_payloads = []

    class FakeResp:
        status_code = 200

        def json(self):
            return {
                "model": "google/gemini-2.0-flash-001",
                "choices": [{"message": {"content": _valid_llm_digest_json()}}],
                "usage": {"prompt_tokens": 120, "completion_tokens": 90, "cost": 0.0004},
            }

        @property
        def text(self):
            return json.dumps(self.json())

    def fake_post(url, headers=None, json=None, timeout=None, **kwargs):
        captured_payloads.append(json)
        return FakeResp()

    monkeypatch.setattr(requests, "post", fake_post)

    res = admin.post("/api/agent/digest/run", json={"send_email": False, "force_refresh": False})
    assert res.status_code == 201, res.get_json()
    body = res.get_json()
    assert body["reused"] is False
    assert body["email_delivery"]["requested"] is False
    assert body["email_delivery"]["sent"] is False
    assert len(captured_payloads) == 1

    task = body["task"]
    assert task["skill"] == "daily_digest"
    assert task["entity_type"] == "digest"
    assert task["status"] == "draft_ready"
    assert task["digest_metrics"]["orders"]["total_24h"] == 1
    assert task["digest_metrics"]["orders"]["revenue_24h"] == 2400
    assert task["digest_metrics"]["orders"]["cod_count_24h"] == 1
    assert task["digest_metrics"]["inventory"]["mall_low_stock_count"] >= 1
    assert task["digest_metrics"]["inventory"]["perishable_low_stock_count"] >= 1
    assert task["digest_metrics"]["sellers"]["pending_applications"] == 1
    assert task["digest_metrics"]["sellers"]["grocery_missing_fssai_count"] == 1
    assert task["digest_metrics"]["returns"]["open_returns_count"] == 1

    # Zero PII across outbound LLM payload, API response, agent_tasks, and agent_runs
    db = _connect(db_path=app.config["DB_PATH"], database_url=app.config["DATABASE_URL"])
    task_row = dict(db.execute("SELECT * FROM agent_tasks WHERE id = ?", (task["id"],)).fetchone())
    run_rows = [dict(r) for r in db.execute("SELECT * FROM agent_runs WHERE task_id = ?", (task["id"],)).fetchall()]
    db.close()

    assert any(r["stage"] == "draft" for r in run_rows)
    haystack = json.dumps({"llm": captured_payloads, "api": body, "task_row": task_row, "runs": run_rows})
    for secret in (
        "Priya SecretCustomer",
        "priya.secret@example.test",
        "rohan.seller@example.test",
        "Rohan SecretSeller",
        "9811122233",
        "9822233344",
        "42 Confidential Residency",
        "77 Secret Lane",
        "12345",
    ):
        assert secret not in haystack, f"PII leaked: {secret}"

    # Reusing same day digest without force_refresh returns 200 reused=True and 0 extra LLM calls
    res2 = admin.post("/api/agent/digest/run", json={"send_email": False, "force_refresh": False})
    assert res2.status_code == 200
    assert res2.get_json()["reused"] is True
    assert len(captured_payloads) == 1


def test_digest_send_email_dispatches_brevo_post(app, monkeypatch):
    _enable_agent(monkeypatch)
    monkeypatch.setenv("BREVO_API_KEY", "xkeysib-fake-brevo-key")
    monkeypatch.setenv("MAIL_FROM_EMAIL", "ops@shopease.test")
    monkeypatch.setenv("OPS_DIGEST_RECIPIENT_EMAIL", "founder@shopease.test")
    _seed_user(app, "emailadmin@shopease.test", role="admin", name="Email Admin")
    _seed_ops_data_with_pii(app)
    admin = _login_client(app, "emailadmin@shopease.test")

    class FakeLLMResp:
        status_code = 200

        def json(self):
            return {
                "model": "google/gemini-2.0-flash-001",
                "choices": [{"message": {"content": _valid_llm_digest_json()}}],
                "usage": {"prompt_tokens": 100, "completion_tokens": 80, "cost": 0.0003},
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
            return b'{"messageId":"<fake@brevo>"}'

    def fake_urlopen(req, timeout=10):
        brevo_calls.append((req.full_url, json.loads(req.data.decode("utf-8"))))
        return FakeUrllibResp()

    monkeypatch.setattr(urllib.request, "urlopen", fake_urlopen)

    res = admin.post("/api/agent/digest/run", json={"send_email": True})
    assert res.status_code == 201, res.get_json()
    delivery = res.get_json()["email_delivery"]
    assert delivery["requested"] is True
    assert delivery["sent"] is True
    assert delivery["status_code"] == 200
    assert len(brevo_calls) == 1
    url, payload = brevo_calls[0]
    assert "api.brevo.com" in url
    assert payload["to"] == [{"email": "founder@shopease.test"}]
    assert "ShopEase Daily Ops Digest —" in payload["subject"]
    assert "2,400" in payload["htmlContent"]
    assert "FSSAI" in payload["textContent"]


def test_digest_graceful_when_brevo_unconfigured(app, monkeypatch):
    _enable_agent(monkeypatch)
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.setenv("OPS_DIGEST_RECIPIENT_EMAIL", "founder@shopease.test")
    _seed_user(app, "nobrevoadmin@shopease.test", role="admin", name="No Brevo Admin")
    admin = _login_client(app, "nobrevoadmin@shopease.test")

    class FakeLLMResp:
        status_code = 200

        def json(self):
            return {
                "model": "google/gemini-2.0-flash-001",
                "choices": [{"message": {"content": _valid_llm_digest_json()}}],
                "usage": {"prompt_tokens": 80, "completion_tokens": 60, "cost": 0.0002},
            }

        @property
        def text(self):
            return json.dumps(self.json())

    monkeypatch.setattr(requests, "post", lambda *a, **kw: FakeLLMResp())

    res = admin.post("/api/agent/digest/run", json={"send_email": True})
    assert res.status_code == 201, res.get_json()
    body = res.get_json()
    assert body["task"]["status"] == "draft_ready"
    assert body["email_delivery"]["requested"] is True
    assert body["email_delivery"]["sent"] is False
    assert body["email_delivery"]["status_code"] == 503


def test_digest_llm_failure_falls_back_to_deterministic_output(app, monkeypatch):
    _enable_agent(monkeypatch)
    admin_uid = _seed_user(app, "fbadmin@shopease.test", role="admin", name="FB Admin")
    _seed_ops_data_with_pii(app)

    class FailingClient:
        def chat_json(self, **kwargs):
            raise LLMTimeoutError("OpenRouter timed out", latency_ms=250)

    db = _connect(db_path=app.config["DB_PATH"], database_url=app.config["DATABASE_URL"])
    task, status_code, reused, email_delivery = run_daily_digest_task(
        db,
        llm_client=FailingClient(),
        config={"enabled": True, "openrouter_api_key": "sk-fake", "daily_cost_cap_usd": 1.0, "draft_model": "m"},
        requested_by=admin_uid,
        requested_role="admin",
        force_refresh=True,
        send_email=False,
    )
    run_rows = [dict(r) for r in db.execute("SELECT * FROM agent_runs WHERE task_id = ?", (task["id"],)).fetchall()]
    db.close()

    assert reused is False
    assert status_code == 201
    assert email_delivery["sent"] is False
    assert task["status"] == "fallback_manual"
    assert task["entity_type"] == "digest"
    assert task["output"]["mode"] == "deterministic_fallback"
    assert task["output"]["fallback_reason"] == "timeout"
    assert len(task["output"]["top_priorities"]) >= 1
    assert any(r["stage"] == "fallback" for r in run_rows)


def test_digest_rbac_customer_seller_and_demo_admin_403(app, monkeypatch):
    _enable_agent(monkeypatch)
    _seed_user(app, "custd@shopease.test", role="customer", name="Customer D")
    _seed_user(app, "selld@shopease.test", role="seller", name="Seller D")

    cust = _login_client(app, "custd@shopease.test")
    seller = _login_client(app, "selld@shopease.test")
    demo_admin = app.test_client()
    assert demo_admin.post("/api/auth/demo-admin").status_code == 200

    assert cust.post("/api/agent/digest/run").status_code == 403
    assert seller.post("/api/agent/digest/run").status_code == 403
    assert demo_admin.post("/api/agent/digest/run").status_code == 403


def test_digest_cron_webhook_secret_guards(app, monkeypatch):
    _enable_agent(monkeypatch)
    client = app.test_client()

    # 503 when OPS_DIGEST_CRON_SECRET is unset
    monkeypatch.delenv("OPS_DIGEST_CRON_SECRET", raising=False)
    assert client.post("/api/agent/digest/cron").status_code == 503

    # 401 when secret missing or wrong
    monkeypatch.setenv("OPS_DIGEST_CRON_SECRET", "super-secret-cron-token")
    assert client.post("/api/agent/digest/cron").status_code == 401
    assert client.post("/api/agent/digest/cron", headers={"X-Cron-Secret": "wrong-token"}).status_code == 401

    # 201 on valid X-Cron-Secret (no browser session cookie required)
    class FakeLLMResp:
        status_code = 200

        def json(self):
            return {
                "model": "google/gemini-2.0-flash-001",
                "choices": [{"message": {"content": _valid_llm_digest_json()}}],
                "usage": {"prompt_tokens": 90, "completion_tokens": 70, "cost": 0.0002},
            }

        @property
        def text(self):
            return json.dumps(self.json())

    monkeypatch.setattr(requests, "post", lambda *a, **kw: FakeLLMResp())
    monkeypatch.delenv("BREVO_API_KEY", raising=False)

    res = client.post(
        "/api/agent/digest/cron",
        headers={"X-Cron-Secret": "super-secret-cron-token"},
        json={"send_email": False},
    )
    assert res.status_code == 201, res.get_json()
    body = res.get_json()
    assert body["task"]["skill"] == "daily_digest"
    assert body["task"]["entity_type"] == "digest"
    assert body["reused"] is False
