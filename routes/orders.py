import json
import random
from datetime import datetime
from flask import Blueprint, jsonify, request, session
from auth_utils import get_current_user, require_admin
from config import COUPONS, DELIVERY_FEE, FREE_SHIPPING_THRESHOLD, ORDER_STAGES
from db import get_db, serialize_order

orders_bp = Blueprint("orders", __name__, url_prefix="/api/orders")


def _can_access_order(order_row):
    user = get_current_user()
    if user and (user["role"] or "customer") == "admin":
        return True
    user_id = session.get("user_id")
    guest_ids = session.get("guest_order_ids", [])
    return (user_id and order_row["user_id"] == user_id) or (order_row["order_id"] in guest_ids)


@orders_bp.route("", methods=["GET"])
def list_orders():
    db = get_db()
    user = get_current_user()
    user_id = session.get("user_id")
    guest_ids = session.get("guest_order_ids", [])

    if user and (user["role"] or "customer") == "admin":
        rows = db.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall()
    elif user_id and guest_ids:
        placeholders = ",".join("?" * len(guest_ids))
        rows = db.execute(
            f"SELECT * FROM orders WHERE user_id = ? OR order_id IN ({placeholders}) ORDER BY created_at DESC",
            [user_id, *guest_ids],
        ).fetchall()
    elif user_id:
        rows = db.execute(
            "SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC", (user_id,)
        ).fetchall()
    elif guest_ids:
        placeholders = ",".join("?" * len(guest_ids))
        rows = db.execute(
            f"SELECT * FROM orders WHERE order_id IN ({placeholders}) ORDER BY created_at DESC",
            guest_ids,
        ).fetchall()
    else:
        rows = []

    return jsonify([serialize_order(r) for r in rows])


@orders_bp.route("", methods=["POST"])
def create_order():
    data = request.get_json(silent=True) or {}
    cart_items = data.get("items") or []
    address = data.get("address") or {}
    payment_method = (data.get("paymentMethod") or "COD").strip()
    payment_id = data.get("paymentId")
    coupon_code = (data.get("coupon") or "").strip().upper()

    if not cart_items:
        return jsonify({"error": "Cart is empty"}), 400

    db = get_db()
    verified_items = []
    subtotal = 0

    for item in cart_items:
        pid = item.get("id")
        qty = max(1, int(item.get("qty", 1)))
        variant = (item.get("variant") or "Standard").strip()
        p = db.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
        if not p:
            continue
        subtotal += p["price"] * qty
        verified_items.append(
            {
                "id": p["id"],
                "name": p["name"],
                "variant": variant,
                "price": p["price"],
                "qty": qty,
                "image": p["image"],
                "fallback": p["fallback"],
            }
        )

    if not verified_items:
        return jsonify({"error": "No valid products in cart"}), 400

    discount = 0
    if coupon_code in COUPONS:
        c = COUPONS[coupon_code]
        if subtotal >= c["minOrder"]:
            discount = round(subtotal * (c["value"] / 100)) if c["type"] == "percent" else c["value"]

    shipping = 0 if subtotal >= FREE_SHIPPING_THRESHOLD else DELIVERY_FEE
    total = max(0, subtotal - discount + shipping)

    order_id = f"SE-{random.randint(100000, 999999)}"
    date_str = datetime.now().strftime("%d %b %Y")
    user_id = session.get("user_id")

    db.execute(
        """
        INSERT INTO orders
            (order_id, user_id, payment_id, date, items_json, total, payment_method, stage_index, status, address_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'Confirmed', ?)
        """,
        (
            order_id,
            user_id,
            payment_id,
            date_str,
            json.dumps(verified_items),
            total,
            payment_method,
            json.dumps(address),
        ),
    )

    if user_id:
        db.execute(
            "UPDATE users SET name = ?, phone = ?, street = ?, city = ?, pin = ? WHERE id = ?",
            (
                address.get("name", ""),
                address.get("phone", ""),
                address.get("street", ""),
                address.get("city", ""),
                address.get("pin", ""),
                user_id,
            ),
        )
    else:
        guest_ids = session.get("guest_order_ids", [])
        guest_ids.append(order_id)
        session["guest_order_ids"] = guest_ids

    db.commit()
    new_order = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    return jsonify(serialize_order(new_order)), 201


@orders_bp.route("/<order_id>/advance", methods=["PATCH"])
@require_admin
def advance_order(order_id):
    db = get_db()
    order = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    if not order:
        return jsonify({"error": "Order not found"}), 404
    if order["status"] == "Cancelled":
        return jsonify({"error": "Cannot advance a cancelled order"}), 400

    next_idx = min(len(ORDER_STAGES) - 1, order["stage_index"] + 1)
    next_status = ORDER_STAGES[next_idx]
    db.execute(
        "UPDATE orders SET stage_index = ?, status = ? WHERE order_id = ?",
        (next_idx, next_status, order_id),
    )
    db.commit()
    updated = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    return jsonify(serialize_order(updated))


@orders_bp.route("/<order_id>/cancel", methods=["PATCH"])
def cancel_order(order_id):
    db = get_db()
    order = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    if not order or not _can_access_order(order):
        return jsonify({"error": "Order not found"}), 404
    if order["stage_index"] >= 2:
        return jsonify({"error": "Shipped or delivered orders cannot be cancelled"}), 400

    db.execute("UPDATE orders SET status = 'Cancelled' WHERE order_id = ?", (order_id,))
    db.commit()
    updated = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    return jsonify(serialize_order(updated))
