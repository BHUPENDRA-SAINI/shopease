from unittest.mock import patch

from db import get_db

TEST_GOOGLE_CLIENT_ID = "123456789-testclient.apps.googleusercontent.com"


def test_config_exposes_google_client_id(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    assert client.get("/api/config").get_json()["google_client_id"] == ""

    monkeypatch.setenv("GOOGLE_CLIENT_ID", f'  "{TEST_GOOGLE_CLIENT_ID}"  ')
    assert client.get("/api/config").get_json()["google_client_id"] == TEST_GOOGLE_CLIENT_ID


def test_google_auth_missing_client_id_returns_503(client, monkeypatch):
    monkeypatch.delenv("GOOGLE_CLIENT_ID", raising=False)
    resp = client.post("/api/auth/google", json={"credential": "fake.jwt.token"})
    assert resp.status_code == 503


def test_google_auth_missing_credential_returns_400(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", TEST_GOOGLE_CLIENT_ID)
    resp = client.post("/api/auth/google", json={})
    assert resp.status_code == 400


def test_google_auth_new_user_creates_customer_and_ignores_body_role(app, client, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", TEST_GOOGLE_CLIENT_ID)
    fake_idinfo = {
        "sub": "google-sub-new-001",
        "email": "NewBuyer@Example.com",
        "email_verified": True,
        "name": "New Buyer",
        "picture": "https://lh3.googleusercontent.com/a/avatar1",
    }

    with patch("google.oauth2.id_token.verify_oauth2_token", return_value=fake_idinfo) as mock_verify:
        resp = client.post(
            "/api/auth/google",
            json={
                "credential": "valid.jwt.token",
                "email": "attacker@evil.com",
                "name": "Evil",
                "role": "admin",
            },
        )

    assert resp.status_code == 200
    assert mock_verify.call_args.kwargs.get("clock_skew_in_seconds") == 10
    assert mock_verify.call_args.args[2] == TEST_GOOGLE_CLIENT_ID

    data = resp.get_json()
    assert data["ok"] is True
    assert data["is_new_user"] is True
    assert data["user"]["email"] == "newbuyer@example.com"
    assert data["user"]["name"] == "New Buyer"
    assert data["user"]["role"] == "customer"
    assert data["user"]["avatar_url"] == "https://lh3.googleusercontent.com/a/avatar1"

    # Session cookie authenticates /api/auth/me
    me = client.get("/api/auth/me").get_json()["user"]
    assert me["email"] == "newbuyer@example.com"

    with app.app_context():
        row = get_db().execute("SELECT * FROM users WHERE google_sub = ?", ("google-sub-new-001",)).fetchone()
        assert row is not None
        assert row["password_hash"]


def test_google_auth_links_existing_user_and_preserves_role(app, client, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", TEST_GOOGLE_CLIENT_ID)

    # Sign in as seeded admin to confirm admin role is preserved after Google link
    assert client.post("/api/auth/demo-admin").status_code == 200
    admin_email = client.get("/api/auth/me").get_json()["user"]["email"]
    client.post("/api/auth/logout")

    fake_idinfo = {
        "sub": "google-sub-admin-999",
        "email": admin_email,
        "email_verified": True,
        "name": "Changed Name Ignored",
        "picture": "https://lh3.googleusercontent.com/a/admin-pic",
    }

    with patch("google.oauth2.id_token.verify_oauth2_token", return_value=fake_idinfo):
        resp = client.post("/api/auth/google", json={"credential": "admin.jwt.token"})

    assert resp.status_code == 200
    data = resp.get_json()
    assert data["is_new_user"] is False
    assert data["user"]["role"] == "admin"
    assert data["user"]["email"] == admin_email

    with app.app_context():
        rows = get_db().execute("SELECT * FROM users WHERE LOWER(email) = ?", (admin_email,)).fetchall()
        assert len(rows) == 1
        assert rows[0]["google_sub"] == "google-sub-admin-999"
        assert rows[0]["role"] == "admin"


def test_google_auth_returning_user_matches_by_sub_no_duplicate(app, client, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", TEST_GOOGLE_CLIENT_ID)
    fake_idinfo = {
        "sub": "google-sub-repeat-777",
        "email": "repeat@example.com",
        "email_verified": True,
        "name": "Repeat Buyer",
        "picture": "https://lh3.googleusercontent.com/a/repeat",
    }

    with patch("google.oauth2.id_token.verify_oauth2_token", return_value=fake_idinfo):
        first = client.post("/api/auth/google", json={"credential": "jwt.one"})
        client.post("/api/auth/logout")
        second = client.post("/api/auth/google", json={"credential": "jwt.two"})

    assert first.status_code == 200
    assert first.get_json()["is_new_user"] is True
    assert second.status_code == 200
    assert second.get_json()["is_new_user"] is False
    assert second.get_json()["user"]["id"] == first.get_json()["user"]["id"]

    with app.app_context():
        cnt = get_db().execute("SELECT COUNT(*) AS c FROM users WHERE google_sub = ?", ("google-sub-repeat-777",)).fetchone()["c"]
        assert cnt == 1


def test_google_auth_unverified_email_returns_401(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", TEST_GOOGLE_CLIENT_ID)
    fake_idinfo = {
        "sub": "google-sub-unverified",
        "email": "unverified@example.com",
        "email_verified": False,
        "name": "Unverified",
    }
    with patch("google.oauth2.id_token.verify_oauth2_token", return_value=fake_idinfo):
        resp = client.post("/api/auth/google", json={"credential": "jwt.unverified"})
    assert resp.status_code == 401


def test_google_auth_invalid_token_returns_401(client, monkeypatch):
    monkeypatch.setenv("GOOGLE_CLIENT_ID", TEST_GOOGLE_CLIENT_ID)
    with patch("google.oauth2.id_token.verify_oauth2_token", side_effect=ValueError("Token expired")):
        resp = client.post("/api/auth/google", json={"credential": "jwt.expired"})
    assert resp.status_code == 401
