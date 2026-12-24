import hashlib
import hmac
import re
import secrets
from datetime import datetime, timedelta, timezone
from flask import Blueprint, current_app, jsonify, request, session
from werkzeug.security import check_password_hash, generate_password_hash
from config import is_demo_admin_enabled
from db import DB_INTEGRITY_ERRORS, get_db, serialize_user
from services.email_service import send_password_reset_otp_email

OTP_EXPIRY_SECONDS = 600  # 10 minutes
OTP_RESEND_COOLDOWN_SECONDS = 60
OTP_MAX_PER_HOUR = 5
OTP_MAX_ATTEMPTS = 5
EMAIL_RE = re.compile(r"^[^@\s]+@[^@\s]+\.[^@\s]+$")


def _is_valid_email(email):
    return bool(email and len(email) <= 254 and EMAIL_RE.match(email))


def _hash_otp(email, otp):
    """Return keyed SHA-256 hash of normalized email + OTP using app secret."""
    secret = str(current_app.secret_key or "dev-secret").encode("utf-8")
    msg = f"{(email or '').strip().lower()}:{(otp or '').strip()}".encode("utf-8")
    return hmac.new(secret, msg, hashlib.sha256).hexdigest()


def _parse_utc_ts(raw_val):
    if isinstance(raw_val, datetime):
        return raw_val if raw_val.tzinfo else raw_val.replace(tzinfo=timezone.utc)
    return datetime.strptime(str(raw_val)[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)


def _format_utc_ts(dt):
    return dt.astimezone(timezone.utc).strftime("%Y-%m-%d %H:%M:%S")


def _validate_latest_otp(db, email, otp):
    """Validate latest unused OTP for email.

    Returns (otp_row, error_response_tuple).
    """
    if not _is_valid_email(email):
        return None, (jsonify({"error": "Please enter a valid email address."}), 400)
    if not re.fullmatch(r"\d{6}", otp or ""):
        return None, (jsonify({"error": "Please enter a valid 6-digit OTP code."}), 400)

    row = db.execute(
        "SELECT * FROM password_reset_otps WHERE LOWER(email) = ? AND used = 0 ORDER BY id DESC LIMIT 1",
        (email,),
    ).fetchone()
    if not row:
        return None, (jsonify({"error": "No active OTP found. Please request a new code."}), 400)

    exp_dt = _parse_utc_ts(row["expires_at"])
    if datetime.now(timezone.utc) > exp_dt:
        db.execute("UPDATE password_reset_otps SET used = 1 WHERE id = ?", (row["id"],))
        db.commit()
        return None, (jsonify({"error": "This OTP has expired. Please request a new code."}), 400)

    attempts = int(row["attempts"] or 0)
    if attempts >= OTP_MAX_ATTEMPTS:
        db.execute("UPDATE password_reset_otps SET used = 1 WHERE id = ?", (row["id"],))
        db.commit()
        return None, (jsonify({"error": "Too many incorrect attempts. Please request a new OTP."}), 429)

    expected_hash = _hash_otp(email, otp)
    if not hmac.compare_digest(str(row["otp_hash"] or ""), expected_hash):
        new_attempts = attempts + 1
        if new_attempts >= OTP_MAX_ATTEMPTS:
            db.execute(
                "UPDATE password_reset_otps SET attempts = ?, used = 1 WHERE id = ?",
                (new_attempts, row["id"]),
            )
            db.commit()
            return None, (jsonify({"error": "Too many incorrect attempts. Please request a new OTP."}), 429)
        db.execute(
            "UPDATE password_reset_otps SET attempts = ? WHERE id = ?",
            (new_attempts, row["id"]),
        )
        db.commit()
        attempts_left = max(0, OTP_MAX_ATTEMPTS - new_attempts)
        return None, (
            jsonify({"error": "Invalid OTP code.", "attempts_left": attempts_left}),
            400,
        )

    return row, None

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
    if not _is_valid_email(email):
        return jsonify({"error": "Please enter a valid email address."}), 400

    db = get_db()
    user = db.execute("SELECT id, email FROM users WHERE LOWER(email) = ?", (email,)).fetchone()
    if not user:
        return jsonify({"error": "No ShopEase account found with this email address."}), 404

    now = datetime.now(timezone.utc)
    hour_ago = _format_utc_ts(now - timedelta(hours=1))
    recent = db.execute(
        "SELECT id, created_at FROM password_reset_otps WHERE LOWER(email) = ? AND created_at >= ? ORDER BY id DESC",
        (email, hour_ago),
    ).fetchall()

    if recent:
        latest_dt = _parse_utc_ts(recent[0]["created_at"])
        elapsed = (now - latest_dt).total_seconds()
        if elapsed < OTP_RESEND_COOLDOWN_SECONDS:
            retry_after = max(1, int(round(OTP_RESEND_COOLDOWN_SECONDS - elapsed)))
            return jsonify(
                {
                    "error": f"Please wait {retry_after}s before requesting another code.",
                    "retry_after": retry_after,
                }
            ), 429

    if len(recent) >= OTP_MAX_PER_HOUR:
        return jsonify(
            {
                "error": "Too many OTP requests. Please try again in an hour.",
                "retry_after": 3600,
            }
        ), 429

    otp = f"{secrets.randbelow(1000000):06d}"
    otp_hash = _hash_otp(email, otp)
    created_at = _format_utc_ts(now)
    expires_at = _format_utc_ts(now + timedelta(seconds=OTP_EXPIRY_SECONDS))

    db.execute("UPDATE password_reset_otps SET used = 1 WHERE user_id = ? AND used = 0", (user["id"],))
    cur = db.execute(
        """
        INSERT INTO password_reset_otps (user_id, email, otp_hash, expires_at, attempts, used, created_at)
        VALUES (?, ?, ?, ?, 0, 0, ?)
        RETURNING id
        """,
        (user["id"], email, otp_hash, expires_at, created_at),
    )
    otp_id = cur.fetchone()["id"]
    db.commit()

    ok, err_msg, status_code = send_password_reset_otp_email(user["email"], otp)
    if not ok:
        db.execute("DELETE FROM password_reset_otps WHERE id = ?", (otp_id,))
        db.commit()
        return jsonify({"error": err_msg}), status_code

    return jsonify(
        {
            "ok": True,
            "message": "A 6-digit OTP has been sent to your email.",
            "expires_in": OTP_EXPIRY_SECONDS,
            "resend_after": OTP_RESEND_COOLDOWN_SECONDS,
        }
    ), 200


@auth_bp.route("/verify-reset-otp", methods=["POST"])
def verify_reset_otp():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    otp = (data.get("otp") or "").strip()

    db = get_db()
    _row, err_resp = _validate_latest_otp(db, email, otp)
    if err_resp:
        return err_resp

    return jsonify({"ok": True, "verified": True}), 200


@auth_bp.route("/reset-password", methods=["POST"])
def reset_password():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    otp = (data.get("otp") or "").strip()
    new_password = data.get("new_password") or ""

    if len(new_password) < 6:
        return jsonify({"error": "New password must be at least 6 characters."}), 400

    db = get_db()
    row, err_resp = _validate_latest_otp(db, email, otp)
    if err_resp:
        return err_resp

    db.execute(
        "UPDATE users SET password_hash = ? WHERE id = ?",
        (generate_password_hash(new_password), row["user_id"]),
    )
    db.execute("UPDATE password_reset_otps SET used = 1 WHERE user_id = ? AND used = 0", (row["user_id"],))
    db.commit()
    return jsonify({"ok": True, "message": "Password updated successfully. You can now sign in."}), 200
