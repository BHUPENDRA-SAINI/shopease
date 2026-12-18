from flask import Blueprint, jsonify, request, session
from werkzeug.security import check_password_hash, generate_password_hash
from config import is_demo_admin_enabled
from db import DB_INTEGRITY_ERRORS, get_db, serialize_user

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

    if not name or not email or len(password) < 4:
        return jsonify({"error": "Name, valid email, and password (4+ chars) are required"}), 400

    db = get_db()
    if db.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone():
        return jsonify({"error": "An account with this email already exists"}), 409

    cur = db.execute(
        "INSERT INTO users (name, email, password_hash, phone, role) VALUES (?, ?, ?, ?, 'customer') RETURNING id",
        (name, email, generate_password_hash(password), phone),
    )
    user_id = cur.fetchone()["id"]
    db.commit()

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
