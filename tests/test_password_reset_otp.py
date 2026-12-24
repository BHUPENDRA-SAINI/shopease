import json
import re
from datetime import datetime, timedelta, timezone
from unittest.mock import MagicMock, patch

from db import get_db


def _create_user(client, email="otp@example.com", password="oldpassword123", name="OTP User"):
    resp = client.post(
        "/api/auth/signup",
        json={"name": name, "email": email, "password": password},
    )
    assert resp.status_code == 201
    client.post("/api/auth/logout")


def _fake_urlopen_response(status=201, body='{"messageId":"abc"}'):
    mock_resp = MagicMock()
    mock_resp.status = status
    mock_resp.read.return_value = body.encode("utf-8")
    mock_resp.__enter__.return_value = mock_resp
    mock_resp.__exit__.return_value = False
    return mock_resp


def test_request_otp_calls_brevo_and_stores_hashed_otp(app, client, monkeypatch):
    _create_user(client)
    monkeypatch.setenv("BREVO_API_KEY", ' "xkeysib-test-secret-123" ')
    monkeypatch.setenv("MAIL_FROM_EMAIL", "noreply@shopease.test")
    monkeypatch.setenv("MAIL_FROM_NAME", "ShopEase Test")
    monkeypatch.delenv("RENDER", raising=False)

    captured_requests = []

    def fake_urlopen(req, timeout=10):
        captured_requests.append((req, timeout))
        return _fake_urlopen_response(201)

    with patch("services.email_service.urllib.request.urlopen", side_effect=fake_urlopen):
        resp = client.post("/api/auth/forgot-password", json={"email": "OTP@EXAMPLE.COM"})

    assert resp.status_code == 200
    data = resp.get_json()
    assert data["ok"] is True
    assert data["expires_in"] == 600
    assert data["resend_after"] == 60

    assert len(captured_requests) == 1
    req, timeout = captured_requests[0]
    assert req.full_url == "https://api.brevo.com/v3/smtp/email"
    assert timeout == 10
    assert req.headers.get("Api-key") == "xkeysib-test-secret-123"

    payload = json.loads(req.data.decode("utf-8"))
    assert payload["sender"] == {"name": "ShopEase Test", "email": "noreply@shopease.test"}
    assert payload["to"] == [{"email": "otp@example.com"}]
    match = re.search(r"\b(\d{6})\b", payload["subject"])
    assert match is not None
    raw_otp = match.group(1)

    with app.app_context():
        row = get_db().execute("SELECT * FROM password_reset_otps WHERE email = ?", ("otp@example.com",)).fetchone()
        assert row is not None
        assert row["otp_hash"] != raw_otp
        assert raw_otp not in row["otp_hash"]
        assert len(row["otp_hash"]) == 64


def test_request_otp_unregistered_email_returns_404(client):
    resp = client.post("/api/auth/forgot-password", json={"email": "missing@example.com"})
    assert resp.status_code == 404
    assert "no shopease account" in resp.get_json()["error"].lower()


def test_request_otp_cooldown_returns_429(client, monkeypatch):
    _create_user(client)
    monkeypatch.setenv("BREVO_API_KEY", "xkeysib-cooldown-key")
    monkeypatch.setenv("MAIL_FROM_EMAIL", "noreply@shopease.test")

    with patch("services.email_service.urllib.request.urlopen", return_value=_fake_urlopen_response(201)):
        first = client.post("/api/auth/forgot-password", json={"email": "otp@example.com"})
        second = client.post("/api/auth/forgot-password", json={"email": "otp@example.com"})

    assert first.status_code == 200
    assert second.status_code == 429
    assert second.get_json()["retry_after"] > 0


def test_wrong_otp_increments_attempts_and_locks_after_5(app, client, monkeypatch):
    _create_user(client)
    monkeypatch.setenv("BREVO_API_KEY", "xkeysib-lockout-key")
    monkeypatch.setenv("MAIL_FROM_EMAIL", "noreply@shopease.test")

    sent_otps = []

    def fake_urlopen(req, timeout=10):
        payload = json.loads(req.data.decode("utf-8"))
        sent_otps.append(re.search(r"\b(\d{6})\b", payload["subject"]).group(1))
        return _fake_urlopen_response(201)

    with patch("services.email_service.urllib.request.urlopen", side_effect=fake_urlopen):
        assert client.post("/api/auth/forgot-password", json={"email": "otp@example.com"}).status_code == 200

    real_otp = sent_otps[0]
    wrong_otp = "000000" if real_otp != "000000" else "999999"

    for expected_left in (4, 3, 2, 1):
        resp = client.post("/api/auth/verify-reset-otp", json={"email": "otp@example.com", "otp": wrong_otp})
        assert resp.status_code == 400
        assert resp.get_json()["attempts_left"] == expected_left

    fifth = client.post("/api/auth/verify-reset-otp", json={"email": "otp@example.com", "otp": wrong_otp})
    assert fifth.status_code == 429

    # Even the real OTP can no longer be used after lockout
    after_lock = client.post("/api/auth/verify-reset-otp", json={"email": "otp@example.com", "otp": real_otp})
    assert after_lock.status_code == 400


def test_expired_otp_returns_400(app, client, monkeypatch):
    _create_user(client)
    monkeypatch.setenv("BREVO_API_KEY", "xkeysib-expire-key")
    monkeypatch.setenv("MAIL_FROM_EMAIL", "noreply@shopease.test")

    sent_otps = []

    def fake_urlopen(req, timeout=10):
        payload = json.loads(req.data.decode("utf-8"))
        sent_otps.append(re.search(r"\b(\d{6})\b", payload["subject"]).group(1))
        return _fake_urlopen_response(201)

    with patch("services.email_service.urllib.request.urlopen", side_effect=fake_urlopen):
        assert client.post("/api/auth/forgot-password", json={"email": "otp@example.com"}).status_code == 200

    with app.app_context():
        db = get_db()
        past = (datetime.now(timezone.utc) - timedelta(minutes=11)).strftime("%Y-%m-%d %H:%M:%S")
        db.execute("UPDATE password_reset_otps SET expires_at = ?", (past,))
        db.commit()

    resp = client.post("/api/auth/verify-reset-otp", json={"email": "otp@example.com", "otp": sent_otps[0]})
    assert resp.status_code == 400
    assert "expired" in resp.get_json()["error"].lower()


def test_complete_otp_reset_happy_path_and_no_reuse(client, monkeypatch):
    _create_user(client, password="oldpassword123")
    monkeypatch.setenv("BREVO_API_KEY", "xkeysib-happy-key")
    monkeypatch.setenv("MAIL_FROM_EMAIL", "noreply@shopease.test")

    sent_otps = []

    def fake_urlopen(req, timeout=10):
        payload = json.loads(req.data.decode("utf-8"))
        sent_otps.append(re.search(r"\b(\d{6})\b", payload["subject"]).group(1))
        return _fake_urlopen_response(201)

    with patch("services.email_service.urllib.request.urlopen", side_effect=fake_urlopen):
        req_resp = client.post("/api/auth/forgot-password", json={"email": "otp@example.com"})
        assert req_resp.status_code == 200

    otp = sent_otps[0]
    verify_resp = client.post("/api/auth/verify-reset-otp", json={"email": "otp@example.com", "otp": otp})
    assert verify_resp.status_code == 200
    assert verify_resp.get_json() == {"ok": True, "verified": True}

    reset_resp = client.post(
        "/api/auth/reset-password",
        json={"email": "otp@example.com", "otp": otp, "new_password": "newpassword456"},
    )
    assert reset_resp.status_code == 200
    assert reset_resp.get_json()["ok"] is True

    # OTP cannot be reused
    reuse_resp = client.post(
        "/api/auth/reset-password",
        json={"email": "otp@example.com", "otp": otp, "new_password": "thirdpassword789"},
    )
    assert reuse_resp.status_code == 400

    # Old password fails; new password succeeds
    assert client.post("/api/auth/login", json={"email": "otp@example.com", "password": "oldpassword123"}).status_code == 401
    assert client.post("/api/auth/login", json={"email": "otp@example.com", "password": "newpassword456"}).status_code == 200


def test_missing_email_env_in_render_returns_503(app, client, monkeypatch):
    _create_user(client)
    monkeypatch.setenv("RENDER", "true")
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.delenv("RESEND_API_KEY", raising=False)
    monkeypatch.delenv("MAIL_FROM_EMAIL", raising=False)

    resp = client.post("/api/auth/forgot-password", json={"email": "otp@example.com"})
    assert resp.status_code == 503
    assert "BREVO_API_KEY" in resp.get_json()["error"]

    # Unsent OTP row is rolled back/removed so retry works immediately once configured
    with app.app_context():
        cnt = get_db().execute("SELECT COUNT(*) AS c FROM password_reset_otps").fetchone()["c"]
        assert cnt == 0


def test_admin_email_status_endpoint(client, monkeypatch):
    # Unauthenticated -> 401
    assert client.get("/api/admin/email-status").status_code == 401

    monkeypatch.setenv("BREVO_API_KEY", "xkeysib-never-leak-this")
    monkeypatch.setenv("MAIL_FROM_EMAIL", "noreply@shopease.test")
    assert client.post("/api/auth/demo-admin").status_code == 200

    resp = client.get("/api/admin/email-status")
    assert resp.status_code == 200
    body = resp.get_json()
    assert body == {
        "provider": "brevo",
        "configured": True,
        "from_email": "noreply@shopease.test",
        "missing_vars": [],
    }
    assert "xkeysib-never-leak-this" not in json.dumps(body)
