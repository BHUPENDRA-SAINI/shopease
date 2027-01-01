"""Admin-controlled Coupons & Promo Visibility routes (dual-DB SQLite + PostgreSQL safe)."""

import re
from datetime import datetime, timezone
from flask import Blueprint, jsonify, request
from auth_utils import require_admin
from db import DB_INTEGRITY_ERRORS, get_db, get_public_coupons, serialize_coupon

coupons_bp = Blueprint("coupons", __name__)

COUPON_CODE_RE = re.compile(r"^[A-Z0-9]{3,20}$")


def _parse_strict_int(value, allow_none=False):
    if value is None or (isinstance(value, str) and value.strip() == ""):
        return None if allow_none else False
    if isinstance(value, bool) or isinstance(value, float):
        return False
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        try:
            return int(value.strip())
        except ValueError:
            return False
    return False


def _parse_discount_value(value):
    if value is None or isinstance(value, bool):
        return None
    if isinstance(value, (int, float)):
        val = float(value)
    elif isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return None
        try:
            val = float(stripped)
        except ValueError:
            return None
    else:
        return None
    return val if val == val else None


def _parse_expiry_iso(raw_value):
    """Validate optional ISO-8601 expiry timestamp and normalize to UTC Z string."""
    if raw_value is None:
        return None, None
    if not isinstance(raw_value, str):
        return None, "Invalid expires_at timestamp."
    cleaned = raw_value.strip()
    if not cleaned:
        return None, None
    try:
        iso = cleaned[:-1] + "+00:00" if cleaned.endswith("Z") else cleaned
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z"), None
    except ValueError:
        return None, "Invalid expires_at timestamp. Use ISO-8601 format."


def _parse_bool_flag(val, default=True):
    if val is None:
        return 1 if default else 0
    if isinstance(val, bool):
        return 1 if val else 0
    if isinstance(val, int) and val in (0, 1):
        return val
    if isinstance(val, str):
        lowered = val.strip().lower()
        if lowered in ("1", "true", "yes", "on"):
            return 1
        if lowered in ("0", "false", "no", "off"):
            return 0
    return 1 if default else 0


def _get_json_dict():
    raw = request.get_json(silent=True)
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        return None
    return raw


def _get_redemption_counts(db):
    rows = db.execute(
        """
        SELECT UPPER(coupon_code) AS code, COUNT(*) AS cnt
        FROM orders
        WHERE COALESCE(coupon_code, '') != ''
          AND status != 'Cancelled'
          AND LOWER(COALESCE(refund_status, '')) != 'refunded'
        GROUP BY UPPER(coupon_code)
        """
    ).fetchall()
    return {r["code"]: int(r["cnt"] or 0) for r in rows}


def _validate_discount_fields(discount_type, discount_value):
    if discount_type not in ("percent", "flat"):
        return "discount_type must be 'percent' or 'flat'."
    if discount_value is None:
        return "discount_value must be a positive number."
    if discount_type == "percent" and not (1 <= discount_value <= 90):
        return "Percentage discount_value must be between 1 and 90."
    if discount_type == "flat" and discount_value <= 0:
        return "Flat discount_value must be greater than 0."
    return None


@coupons_bp.route("/api/coupons", methods=["GET"])
def list_public_coupons():
    """Public storefront endpoint: active, visible, non-expired coupons only."""
    db = get_db()
    return jsonify({"coupons": get_public_coupons(db)})


@coupons_bp.route("/api/admin/coupons", methods=["GET"])
@require_admin
def list_admin_coupons():
    """Admin-only list of all coupons with live redemption counts."""
    db = get_db()
    rows = db.execute(
        """
        SELECT *
        FROM coupons
        ORDER BY CASE WHEN code = 'FLASH15' THEN 0 WHEN code = 'SAVE10' THEN 1 ELSE 2 END, created_at DESC, code ASC
        """
    ).fetchall()
    counts = _get_redemption_counts(db)
    coupons = [serialize_coupon(r, redemptions=counts.get(r["code"].upper(), 0)) for r in rows]
    return jsonify({"coupons": coupons})


@coupons_bp.route("/api/admin/coupons", methods=["POST"])
@require_admin
def create_admin_coupon():
    """Admin-only coupon creation with strict validation."""
    data = _get_json_dict()
    if data is None:
        return jsonify({"error": "Invalid JSON body."}), 400

    code = str(data.get("code") or "").strip().upper()
    if not COUPON_CODE_RE.match(code):
        return jsonify({"error": "Coupon code must be 3–20 uppercase letters or digits."}), 400

    title = str(data.get("title") or "").strip()[:80]
    if not title:
        return jsonify({"error": "Coupon title is required."}), 400
    description = str(data.get("description") or "").strip()[:240]

    discount_type = str(data.get("discount_type") or "percent").strip().lower()
    discount_value = _parse_discount_value(data.get("discount_value"))
    val_err = _validate_discount_fields(discount_type, discount_value)
    if val_err:
        return jsonify({"error": val_err}), 400

    min_order_raw = _parse_strict_int(data.get("min_order_amount", 0), allow_none=True)
    if min_order_raw is False or (min_order_raw is not None and min_order_raw < 0):
        return jsonify({"error": "min_order_amount must be a non-negative integer."}), 400
    min_order_amount = int(min_order_raw or 0)

    max_discount_raw = _parse_strict_int(data.get("max_discount"), allow_none=True)
    if max_discount_raw is False or (max_discount_raw is not None and max_discount_raw <= 0):
        return jsonify({"error": "max_discount must be a positive integer or empty."}), 400
    max_discount = max_discount_raw if discount_type == "percent" else None

    expires_at, exp_err = _parse_expiry_iso(data.get("expires_at"))
    if exp_err:
        return jsonify({"error": exp_err}), 400

    is_active = _parse_bool_flag(data.get("is_active"), default=True)
    show_to_customers = _parse_bool_flag(data.get("show_to_customers"), default=False)

    db = get_db()
    if db.execute("SELECT code FROM coupons WHERE UPPER(code) = ?", (code,)).fetchone():
        return jsonify({"error": f"Coupon '{code}' already exists."}), 409

    try:
        db.execute(
            """
            INSERT INTO coupons
                (code, title, description, discount_type, discount_value, min_order_amount, max_discount, is_active, show_to_customers, expires_at)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
            """,
            (
                code,
                title,
                description,
                discount_type,
                discount_value,
                min_order_amount,
                max_discount,
                is_active,
                show_to_customers,
                expires_at,
            ),
        )
        db.commit()
    except DB_INTEGRITY_ERRORS:
        db.rollback()
        return jsonify({"error": f"Coupon '{code}' already exists."}), 409

    row = db.execute("SELECT * FROM coupons WHERE code = ?", (code,)).fetchone()
    return jsonify({"coupon": serialize_coupon(row, redemptions=0), "public_coupons": get_public_coupons(db)}), 201


@coupons_bp.route("/api/admin/coupons/<code>", methods=["PATCH"])
@require_admin
def update_admin_coupon(code):
    """Admin-only partial update (toggle visibility/active or edit fields)."""
    clean_code = (code or "").strip().upper()
    db = get_db()
    existing = db.execute("SELECT * FROM coupons WHERE UPPER(code) = ?", (clean_code,)).fetchone()
    if not existing:
        return jsonify({"error": "Coupon not found."}), 404

    data = _get_json_dict()
    if data is None:
        return jsonify({"error": "Invalid JSON body."}), 400

    original_code = existing["code"]
    if "code" in data or "new_code" in data:
        raw_new_code = data.get("code") if "code" in data else data.get("new_code")
        new_code = str(raw_new_code or "").strip().upper()
        if not COUPON_CODE_RE.match(new_code):
            return jsonify({"error": "Coupon code must be 3–20 uppercase letters or digits."}), 400
    else:
        new_code = original_code

    if new_code != original_code:
        conflict = db.execute("SELECT code FROM coupons WHERE UPPER(code) = ?", (new_code,)).fetchone()
        if conflict:
            return jsonify({"error": f"Coupon code '{new_code}' already exists."}), 409

    title = str(data.get("title") if "title" in data else existing["title"]).strip()[:80]
    if not title:
        return jsonify({"error": "Coupon title cannot be empty."}), 400

    description = str(data.get("description") if "description" in data else (existing["description"] or "")).strip()[:240]

    discount_type = str(data.get("discount_type") if "discount_type" in data else existing["discount_type"]).strip().lower()
    if "discount_value" in data:
        discount_value = _parse_discount_value(data.get("discount_value"))
    else:
        discount_value = float(existing["discount_value"])
    val_err = _validate_discount_fields(discount_type, discount_value)
    if val_err:
        return jsonify({"error": val_err}), 400

    if "min_order_amount" in data:
        min_order_raw = _parse_strict_int(data.get("min_order_amount"), allow_none=True)
        if min_order_raw is False or (min_order_raw is not None and min_order_raw < 0):
            return jsonify({"error": "min_order_amount must be a non-negative integer."}), 400
        min_order_amount = int(min_order_raw or 0)
    else:
        min_order_amount = int(existing["min_order_amount"] or 0)

    if "max_discount" in data:
        max_disc_raw = _parse_strict_int(data.get("max_discount"), allow_none=True)
        if max_disc_raw is False or (max_disc_raw is not None and max_disc_raw <= 0):
            return jsonify({"error": "max_discount must be a positive integer or empty."}), 400
        max_discount = max_disc_raw if discount_type == "percent" else None
    else:
        max_discount = existing["max_discount"] if discount_type == "percent" else None

    if "expires_at" in data:
        expires_at, exp_err = _parse_expiry_iso(data.get("expires_at"))
        if exp_err:
            return jsonify({"error": exp_err}), 400
    else:
        expires_at = existing["expires_at"]

    is_active = _parse_bool_flag(data.get("is_active"), default=bool(existing["is_active"])) if "is_active" in data else int(bool(existing["is_active"]))
    show_to_customers = _parse_bool_flag(data.get("show_to_customers"), default=bool(existing["show_to_customers"])) if "show_to_customers" in data else int(bool(existing["show_to_customers"]))

    try:
        db.execute(
            """
            UPDATE coupons
            SET code = ?, title = ?, description = ?, discount_type = ?, discount_value = ?,
                min_order_amount = ?, max_discount = ?, is_active = ?, show_to_customers = ?,
                expires_at = ?, updated_at = CURRENT_TIMESTAMP
            WHERE code = ?
            """,
            (
                new_code,
                title,
                description,
                discount_type,
                discount_value,
                min_order_amount,
                max_discount,
                is_active,
                show_to_customers,
                expires_at,
                original_code,
            ),
        )
        db.commit()
    except DB_INTEGRITY_ERRORS:
        db.rollback()
        return jsonify({"error": f"Coupon code '{new_code}' already exists."}), 409

    updated = db.execute("SELECT * FROM coupons WHERE code = ?", (new_code,)).fetchone()
    counts = _get_redemption_counts(db)
    return jsonify(
        {
            "coupon": serialize_coupon(updated, redemptions=counts.get(new_code.upper(), 0)),
            "public_coupons": get_public_coupons(db),
        }
    )


@coupons_bp.route("/api/admin/coupons/<code>", methods=["DELETE"])
@require_admin
def delete_admin_coupon(code):
    """Admin-only coupon deletion."""
    clean_code = (code or "").strip().upper()
    db = get_db()
    existing = db.execute("SELECT code FROM coupons WHERE UPPER(code) = ?", (clean_code,)).fetchone()
    if not existing:
        return jsonify({"error": "Coupon not found."}), 404

    db.execute("DELETE FROM coupons WHERE code = ?", (existing["code"],))
    db.commit()
    return jsonify({"ok": True, "code": existing["code"], "public_coupons": get_public_coupons(db)})
