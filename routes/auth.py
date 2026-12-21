import hashlib
import json
import os
import secrets
import urllib.error
import urllib.request
from datetime import datetime, timedelta, timezone
from flask import Blueprint, current_app, jsonify, request, session
from werkzeug.security import check_password_hash, generate_password_hash
from config import get_resend_config, is_demo_admin_enabled
from db import DB_INTEGRITY_ERRORS, get_db, serialize_user


def _hash_reset_token(token):
    return hashlib.sha256(token.encode("utf-8")).hexdigest()


def _send_reset_email(to_email, reset_url, api_key, mail_from):
    """Send password reset email via Resend REST API using stdlib urllib."""
    payload = json.dumps(
        {
            "from": mail_from,
            "to": [to_email],
            "subject": "Reset your ShopEase password",
            "html": (
                f"<p>You requested a password reset for your ShopEase account.</p>"
                f"<p><a href='{reset_url}'>Click here to reset your password</a> (expires in 30 minutes).</p>"
                f"<p>If you did not request this, you can safely ignore this email.</p>"
            ),
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.resend.com/emails",
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Bearer {api_key}",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=10) as resp:
        return resp.status in (200, 201, 202)

auth_bp = Blueprint("auth", __name__, url_prefix="/api/auth")


@auth_bp.route("/me", methods=["GET"])
def auth_me():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"user": None})
    user = get_db().execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return jsonify({"user": serialize_user(user)})


@auth_bp.route("/signup", methods=["POST"])
def auth_signup():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    phone = (data.get("phone") or "").strip()

    if not name or not email or len(password) < 6:
        return jsonify({"error": "Name, valid email, and password (6+ chars) are required"}), 400

    db = get_db()
    if db.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone():
        return jsonify({"error": "An account with this email already exists"}), 409

    try:
        cur = db.execute(
            "INSERT INTO users (name, email, password_hash, phone, role) VALUES (?, ?, ?, ?, 'customer') RETURNING id",
            (name, email, generate_password_hash(password), phone),
        )
        user_id = cur.fetchone()["id"]
        db.commit()
    except DB_INTEGRITY_ERRORS:
        db.rollback()
        return jsonify({"error": "An account with this email already exists"}), 409

    session["user_id"] = user_id
    user = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return jsonify({"user": serialize_user(user)}), 201


@auth_bp.route("/login", methods=["POST"])
def auth_login():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    user = get_db().execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if not user or not check_password_hash(user["password_hash"], password):
        return jsonify({"error": "Invalid email or password"}), 401

    session["user_id"] = user["id"]
    return jsonify({"user": serialize_user(user)})


@auth_bp.route("/demo", methods=["POST"])
def auth_demo():
    user = get_db().execute("SELECT * FROM users WHERE email = ?", ("aarav@shopease.demo",)).fetchone()
    if not user:
        return jsonify({"error": "Demo account unavailable"}), 404
    session["user_id"] = user["id"]
    return jsonify({"user": serialize_user(user)})


@auth_bp.route("/demo-admin", methods=["POST"])
def auth_demo_admin():
    if not is_demo_admin_enabled():
        return jsonify({"error": "Demo admin login is disabled in production"}), 403
    user = get_db().execute("SELECT * FROM users WHERE email = ?", ("admin@shopease.demo",)).fetchone()
    if not user:
        return jsonify({"error": "Demo admin account unavailable"}), 404
    session["user_id"] = user["id"]
    return jsonify({"user": serialize_user(user)})


@auth_bp.route("/profile", methods=["PUT"])
def update_profile():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Not logged in"}), 401

    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    email = (data.get("email") or "").strip().lower()
    if not name or not email:
        return jsonify({"error": "Name and email are required"}), 400

    db = get_db()
    try:
        db.execute(
            """
            UPDATE users
            SET name = ?, email = ?, phone = ?, street = ?, city = ?, pin = ?
            WHERE id = ?
            """,
            (
                name,
                email,
                (data.get("phone") or "").strip(),
                (data.get("street") or "").strip(),
                (data.get("city") or "").strip(),
                (data.get("pin") or "").strip(),
                user_id,
            ),
        )
        db.commit()
    except DB_INTEGRITY_ERRORS:
        db.rollback()
        return jsonify({"error": "Email is already in use"}), 409

    user = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return jsonify({"user": serialize_user(user)})


@auth_bp.route("/logout", methods=["POST"])
def auth_logout():
    session.pop("user_id", None)
    return jsonify({"ok": True})


@auth_bp.route("/forgot-password", methods=["POST"])
def forgot_password():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    generic_msg = "If an account exists with that email, a password reset link has been sent."

    if not email:
        return jsonify({"message": generic_msg}), 200

    db = get_db()
    user = db.execute("SELECT id, email FROM users WHERE email = ?", (email,)).fetchone()
    if not user:
        return jsonify({"message": generic_msg}), 200

    raw_token = secrets.token_urlsafe(32)
    token_hash = _hash_reset_token(raw_token)
    expires_at = (datetime.now(timezone.utc) + timedelta(minutes=30)).strftime("%Y-%m-%d %H:%M:%S")

    db.execute(
        "INSERT INTO password_reset_tokens (user_id, token_hash, expires_at, used) VALUES (?, ?, ?, 0)",
        (user["id"], token_hash, expires_at),
    )
    db.commit()

    resend_cfg = get_resend_config()
    reset_url = f"{resend_cfg['app_base_url']}/reset-password?token={raw_token}"

    if resend_cfg["enabled"]:
        try:
            _send_reset_email(user["email"], reset_url, resend_cfg["api_key"], resend_cfg["mail_from"])
        except (urllib.error.URLError, urllib.error.HTTPError, OSError):
            current_app.logger.warning("Failed to send password reset email via Resend")
        return jsonify({"message": generic_msg}), 200

    current_app.logger.info("Password reset URL for %s: %s", email, reset_url)
    is_prod = bool(os.environ.get("RENDER") or os.environ.get("PRODUCTION") == "1")
    resp = {"message": generic_msg}
    if not is_prod:
        resp["devResetUrl"] = reset_url
    return jsonify(resp), 200


@auth_bp.route("/reset-password", methods=["POST"])
def reset_password():
    data = request.get_json(silent=True) or {}
    raw_token = (data.get("token") or "").strip()
    new_password = data.get("new_password") or ""

    if not raw_token or len(new_password) < 6:
        return jsonify({"error": "Valid reset token and password (6+ chars) are required"}), 400

    token_hash = _hash_reset_token(raw_token)
    db = get_db()
    row = db.execute(
        "SELECT * FROM password_reset_tokens WHERE token_hash = ?", (token_hash,)
    ).fetchone()

    if not row or row["used"]:
        return jsonify({"error": "Invalid or already used reset token"}), 400

    raw_exp = row["expires_at"]
    if isinstance(raw_exp, datetime):
        exp_dt = raw_exp if raw_exp.tzinfo else raw_exp.replace(tzinfo=timezone.utc)
    else:
        exp_dt = datetime.strptime(str(raw_exp)[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)

    if datetime.now(timezone.utc) > exp_dt:
        return jsonify({"error": "Reset token has expired"}), 400

    db.execute(
        "UPDATE users SET password_hash = ? WHERE id = ?",
        (generate_password_hash(new_password), row["user_id"]),
    )
    db.execute("UPDATE password_reset_tokens SET used = 1 WHERE user_id = ? AND used = 0", (row["user_id"],))
    db.commit()
    return jsonify({"ok": True, "message": "Password updated successfully. You can now sign in."}), 200
