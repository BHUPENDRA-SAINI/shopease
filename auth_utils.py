from functools import wraps
from flask import jsonify, session
from db import get_db


def get_current_user():
    """Return the logged-in user row from the database, or None."""
    user_id = session.get("user_id")
    if not user_id:
        return None
    return get_db().execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()


def require_auth(fn):
    """Require any authenticated user."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user = get_current_user()
        if not user:
            return jsonify({"error": "Authentication required"}), 401
        return fn(*args, **kwargs)

    return wrapper


def require_seller_or_admin(fn):
    """Require an authenticated user with role in ('seller', 'admin')."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user = get_current_user()
        if not user:
            return jsonify({"error": "Authentication required"}), 401
        if (user["role"] or "customer") not in ("seller", "admin"):
            return jsonify({"error": "Seller or admin access required"}), 403
        return fn(*args, **kwargs)

    return wrapper


def require_admin(fn):
    """Require an authenticated user with role == 'admin'."""
    @wraps(fn)
    def wrapper(*args, **kwargs):
        user = get_current_user()
        if not user:
            return jsonify({"error": "Authentication required"}), 401
        if (user["role"] or "customer") != "admin":
            return jsonify({"error": "Admin access required"}), 403
        return fn(*args, **kwargs)

    return wrapper
