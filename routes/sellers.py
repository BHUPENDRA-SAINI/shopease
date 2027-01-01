import json
import re
from flask import Blueprint, jsonify, request
from auth_utils import get_current_user, require_admin, require_auth, require_seller_or_admin
from db import get_db, serialize_seller_profile

sellers_bp = Blueprint("sellers", __name__)

FSSAI_PATTERN = re.compile(r"^\d{14}$")


def _normalize_bool_int(val, default=1):
    if val is None:
        return default
    if isinstance(val, bool):
        return 1 if val else 0
    if isinstance(val, (int, float)):
        return 1 if val else 0
    if isinstance(val, str):
        lowered = val.strip().lower()
        if lowered in ("1", "true", "yes", "on"):
            return 1
        if lowered in ("0", "false", "no", "off"):
            return 0
    return default


@sellers_bp.route("/api/seller/apply", methods=["POST"])
@require_auth
def apply_seller():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    store_name = (data.get("store_name") or "").strip()
    description = (data.get("description") or "").strip()
    phone = (data.get("phone") or "").strip()
    pickup_address = (data.get("pickup_address") or "").strip()

    sells_groceries = _normalize_bool_int(data.get("sells_groceries"), default=1) if "sells_groceries" in data else 1
    raw_fssai = data.get("fssai_number")
    fssai_number = "" if raw_fssai is None else str(raw_fssai).strip()
    if fssai_number:
        fssai_clean = re.sub(r"[\s-]+", "", fssai_number)
        if not FSSAI_PATTERN.match(fssai_clean):
            return jsonify({"error": "FSSAI number must be exactly 14 digits"}), 400
        fssai_number = fssai_clean

    if not store_name or not phone or not pickup_address:
        return jsonify({"error": "Store name, phone, and pickup address are required"}), 400

    db = get_db()
    existing = db.execute("SELECT * FROM seller_profiles WHERE user_id = ?", (user["id"],)).fetchone()
    if existing and existing["status"] == "approved":
        return jsonify({"error": "Your seller account is already approved"}), 409

    if existing:
        db.execute(
            """
            UPDATE seller_profiles
            SET store_name = ?, description = ?, phone = ?, pickup_address = ?, sells_groceries = ?, fssai_number = ?, status = 'pending', reviewed_at = NULL
            WHERE user_id = ?
            """,
            (store_name, description, phone, pickup_address, sells_groceries, fssai_number, user["id"]),
        )
    else:
        db.execute(
            """
            INSERT INTO seller_profiles (user_id, store_name, description, phone, pickup_address, sells_groceries, fssai_number, status, commission_rate)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'pending', 10.0)
            """,
            (user["id"], store_name, description, phone, pickup_address, sells_groceries, fssai_number),
        )
    db.commit()
    profile = db.execute("SELECT * FROM seller_profiles WHERE user_id = ?", (user["id"],)).fetchone()
    return jsonify({"profile": serialize_seller_profile(profile)}), 201 if not existing else 200


@sellers_bp.route("/api/seller/status", methods=["GET"])
@require_auth
def seller_status():
    user = get_current_user()
    db = get_db()
    profile = db.execute("SELECT * FROM seller_profiles WHERE user_id = ?", (user["id"],)).fetchone()
    return jsonify(
        {
            "role": user["role"] or "customer",
            "profile": serialize_seller_profile(profile),
        }
    )


@sellers_bp.route("/api/admin/seller-applications", methods=["GET"])
@require_admin
def list_seller_applications():
    status_filter = (request.args.get("status") or "").strip().lower()
    db = get_db()
    base_sql = """
        SELECT sp.*, u.name AS user_name, u.email AS user_email, u.role AS user_role
        FROM seller_profiles sp
        JOIN users u ON u.id = sp.user_id
    """
    params = []
    if status_filter in ("pending", "approved", "rejected", "suspended"):
        base_sql += " WHERE sp.status = ?"
        params.append(status_filter)
    base_sql += " ORDER BY sp.created_at DESC, sp.id DESC"
    rows = db.execute(base_sql, params).fetchall()

    results = []
    for r in rows:
        item = serialize_seller_profile(r)
        item["user_name"] = r["user_name"]
        item["user_email"] = r["user_email"]
        item["user_role"] = r["user_role"] or "customer"
        results.append(item)
    return jsonify(results)


@sellers_bp.route("/api/admin/seller-applications/<int:profile_id>/approve", methods=["POST"])
@require_admin
def approve_seller_application(profile_id):
    db = get_db()
    profile = db.execute("SELECT * FROM seller_profiles WHERE id = ?", (profile_id,)).fetchone()
    if not profile:
        return jsonify({"error": "Seller application not found"}), 404

    db.execute(
        "UPDATE seller_profiles SET status = 'approved', reviewed_at = CURRENT_TIMESTAMP WHERE id = ?",
        (profile_id,),
    )
    target_user = db.execute("SELECT id, role FROM users WHERE id = ?", (profile["user_id"],)).fetchone()
    if target_user and (target_user["role"] or "customer") != "admin":
        db.execute("UPDATE users SET role = 'seller' WHERE id = ?", (profile["user_id"],))
    db.commit()

    updated = db.execute("SELECT * FROM seller_profiles WHERE id = ?", (profile_id,)).fetchone()
    return jsonify({"profile": serialize_seller_profile(updated)})


@sellers_bp.route("/api/admin/seller-applications/<int:profile_id>/reject", methods=["POST"])
@require_admin
def reject_seller_application(profile_id):
    db = get_db()
    profile = db.execute("SELECT * FROM seller_profiles WHERE id = ?", (profile_id,)).fetchone()
    if not profile:
        return jsonify({"error": "Seller application not found"}), 404

    db.execute(
        "UPDATE seller_profiles SET status = 'rejected', reviewed_at = CURRENT_TIMESTAMP WHERE id = ?",
        (profile_id,),
    )
    db.commit()

    updated = db.execute("SELECT * FROM seller_profiles WHERE id = ?", (profile_id,)).fetchone()
    return jsonify({"profile": serialize_seller_profile(updated)})


@sellers_bp.route("/api/admin/sellers/<int:profile_id>/suspend", methods=["POST"])
@require_admin
def suspend_seller(profile_id):
    db = get_db()
    profile = db.execute("SELECT * FROM seller_profiles WHERE id = ?", (profile_id,)).fetchone()
    if not profile:
        return jsonify({"error": "Seller profile not found"}), 404

    db.execute(
        "UPDATE seller_profiles SET status = 'suspended', reviewed_at = CURRENT_TIMESTAMP WHERE id = ?",
        (profile_id,),
    )
    target_user = db.execute("SELECT id, role FROM users WHERE id = ?", (profile["user_id"],)).fetchone()
    if target_user and (target_user["role"] or "customer") != "admin":
        db.execute("UPDATE users SET role = 'customer' WHERE id = ?", (profile["user_id"],))
    db.commit()

    updated = db.execute("SELECT * FROM seller_profiles WHERE id = ?", (profile_id,)).fetchone()
    return jsonify({"profile": serialize_seller_profile(updated)})


@sellers_bp.route("/api/seller/earnings", methods=["GET"])
@require_seller_or_admin
def seller_earnings():
    user = get_current_user()
    role = user["role"] or "customer"
    db = get_db()

    # Fetch only relevant product/profile rows and active (non-cancelled, non-refunded) orders
    if role == "admin":
        product_rows = db.execute("SELECT id, seller_id, stock FROM products").fetchall()
        profile_rows = db.execute("SELECT user_id, commission_rate FROM seller_profiles").fetchall()
    else:
        product_rows = db.execute(
            "SELECT id, seller_id, stock FROM products WHERE seller_id = ?", (user["id"],)
        ).fetchall()
        profile_rows = db.execute(
            "SELECT user_id, commission_rate FROM seller_profiles WHERE user_id = ?", (user["id"],)
        ).fetchall()
    product_seller = {p["id"]: p["seller_id"] for p in product_rows}
    active_listings = len(product_rows)
    low_stock_count = sum(
        1 for p in product_rows if (p["stock"] if "stock" in p.keys() and p["stock"] is not None else 15) <= 5
    )
    commission_by_seller = {
        r["user_id"]: (float(r["commission_rate"]) if r["commission_rate"] is not None else 10.0)
        for r in profile_rows
    }

    valid_orders = db.execute(
        """
        SELECT order_id, status, items_json
        FROM orders
        WHERE status != 'Cancelled'
          AND LOWER(COALESCE(refund_status, '')) != 'refunded'
        """
    ).fetchall()

    if role == "admin":
        gross_sales = 0.0
        platform_fee = 0.0
        matching_orders = set()
        pending_orders = set()
        for o in valid_orders:
            try:
                items = json.loads(o["items_json"])
            except (TypeError, ValueError):
                items = []
            is_pending = (o["status"] or "") not in ("Delivered", "Cancelled")
            for item in items:
                pid = item.get("id")
                line_total = float(item.get("price", 0) or 0) * int(item.get("qty", 1) or 1)
                seller_id = product_seller.get(pid)
                rate = commission_by_seller.get(seller_id, 10.0)
                gross_sales += line_total
                platform_fee += line_total * (rate / 100.0)
                matching_orders.add(o["order_id"])
                if is_pending:
                    pending_orders.add(o["order_id"])
        gross_sales = round(gross_sales, 2)
        platform_fee = round(platform_fee, 2)
        net_payout = round(gross_sales - platform_fee, 2)
        return jsonify(
            {
                "scope": "platform",
                "commission_rate": 10.0,
                "orders_count": len(matching_orders),
                "pending_orders_count": len(pending_orders),
                "active_listings": active_listings,
                "low_stock_count": low_stock_count,
                "gross_sales": gross_sales,
                "platform_fee": platform_fee,
                "platform_commission_earned": platform_fee,
                "net_payout": net_payout,
            }
        )

    rate = commission_by_seller.get(user["id"], 10.0)
    gross_sales = 0.0
    matching_orders = set()
    pending_orders = set()
    for o in valid_orders:
        try:
            items = json.loads(o["items_json"])
        except (TypeError, ValueError):
            items = []
        is_pending = (o["status"] or "") not in ("Delivered", "Cancelled")
        for item in items:
            pid = item.get("id")
            if product_seller.get(pid) == user["id"]:
                line_total = float(item.get("price", 0) or 0) * int(item.get("qty", 1) or 1)
                gross_sales += line_total
                matching_orders.add(o["order_id"])
                if is_pending:
                    pending_orders.add(o["order_id"])
    gross_sales = round(gross_sales, 2)
    platform_fee = round(gross_sales * (rate / 100.0), 2)
    net_payout = round(gross_sales - platform_fee, 2)
    return jsonify(
        {
            "scope": "seller",
            "commission_rate": rate,
            "orders_count": len(matching_orders),
            "pending_orders_count": len(pending_orders),
            "active_listings": active_listings,
            "low_stock_count": low_stock_count,
            "gross_sales": gross_sales,
            "platform_fee": platform_fee,
            "net_payout": net_payout,
        }
    )
