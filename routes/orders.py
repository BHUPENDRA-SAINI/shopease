import base64
import hashlib
import hmac
import json
import random
import secrets
import urllib.error
import urllib.request
from datetime import datetime
from flask import Blueprint, jsonify, request, session
from auth_utils import get_current_user, require_admin, require_seller_or_admin
from config import COUPONS, DELIVERY_FEE, FREE_SHIPPING_THRESHOLD, ORDER_STAGES, get_razorpay_config
from db import DB_INTEGRITY_ERRORS, get_db, serialize_order, serialize_return_request

orders_bp = Blueprint("orders", __name__, url_prefix="/api/orders")
webhooks_bp = Blueprint("webhooks", __name__, url_prefix="/api/webhooks")


def _can_access_order(order_row):
    user = get_current_user()
    if user and (user["role"] or "customer") == "admin":
        return True
    user_id = session.get("user_id")
    guest_ids = session.get("guest_order_ids", [])
    return (user_id and order_row["user_id"] == user_id) or (order_row["order_id"] in guest_ids)


class StockError(ValueError):
    """Raised when requested order quantity exceeds available product stock or item input is invalid."""


def _parse_strict_int(value):
    """Parse an integer strictly (rejecting booleans, floats, and non-integer strings)."""
    if isinstance(value, bool) or isinstance(value, float) or value is None:
        return None
    if isinstance(value, int):
        return value
    if isinstance(value, str):
        stripped = value.strip()
        if not stripped:
            return None
        try:
            return int(stripped)
        except ValueError:
            return None
    return None


def _get_json_dict():
    """Return request JSON as dict, {} if empty/None, or None if non-dict JSON."""
    raw = request.get_json(silent=True)
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        return None
    return raw


def _calculate_order_pricing(db, cart_items, coupon_code):
    """Verify cart items against database prices, variants & stock, and compute authoritative totals."""
    if not isinstance(cart_items, list):
        raise StockError("Cart items must be a list")

    parsed_items = []
    candidate_pids = set()
    for item in cart_items:
        if not isinstance(item, dict):
            raise StockError("Each cart item must be an object")
        pid = _parse_strict_int(item.get("id"))
        if pid is None or pid <= 0:
            continue
        if "qty" in item:
            qty = _parse_strict_int(item.get("qty"))
        elif "quantity" in item:
            qty = _parse_strict_int(item.get("quantity"))
        else:
            qty = 1
        if qty is None or qty <= 0:
            raise StockError("Item quantity must be a positive integer")
        raw_variant = str(item.get("variant") or "").strip()
        candidate_pids.add(pid)
        parsed_items.append((pid, qty, raw_variant))

    products_by_id = {}
    if candidate_pids:
        pid_list = sorted(candidate_pids)
        placeholders = ", ".join("?" for _ in pid_list)
        rows = db.execute(
            f"SELECT id, name, price, stock, variants_json, image, fallback, store_section FROM products WHERE id IN ({placeholders})",
            tuple(pid_list),
        ).fetchall()
        products_by_id = {r["id"]: r for r in rows}

    verified_items = []
    subtotal = 0
    requested_by_product = {}

    for pid, qty, raw_variant in parsed_items:
        p = products_by_id.get(pid)
        if not p:
            continue

        try:
            valid_variants = json.loads(p["variants_json"]) if p["variants_json"] else []
        except (TypeError, ValueError):
            valid_variants = []
        if not isinstance(valid_variants, list):
            valid_variants = []
        if raw_variant:
            if valid_variants and raw_variant not in valid_variants and raw_variant != "Standard":
                raise StockError(f"Invalid variant '{raw_variant}' for {p['name']}")
            variant = raw_variant
        else:
            variant = valid_variants[0] if valid_variants else "Standard"

        available = p["stock"] if "stock" in p.keys() and p["stock"] is not None else 15
        total_requested = requested_by_product.get(p["id"], 0) + qty
        if available <= 0:
            raise StockError(f"{p['name']} is out of stock")
        if available < total_requested:
            raise StockError(f"Only {available} left in stock for {p['name']}")
        requested_by_product[p["id"]] = total_requested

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
                "store_section": (p["store_section"] if "store_section" in p.keys() and p["store_section"] else "mall"),
            }
        )

    discount = 0
    applied_coupon = ""
    if coupon_code in COUPONS:
        c = COUPONS[coupon_code]
        if subtotal >= c["minOrder"]:
            discount = round(subtotal * (c["value"] / 100)) if c["type"] == "percent" else c["value"]
            applied_coupon = coupon_code

    shipping = 0 if (subtotal == 0 or subtotal >= FREE_SHIPPING_THRESHOLD) else DELIVERY_FEE
    total = max(0, subtotal - discount + shipping)
    return verified_items, subtotal, discount, shipping, total, applied_coupon


def _save_order(
    db,
    verified_items,
    total,
    address,
    payment_method,
    payment_id,
    razorpay_order_id="",
    payment_status="paid",
    subtotal=0,
    discount=0,
    shipping=0,
    coupon_code="",
):
    """Insert an order row with atomic conditional stock deduction and return serialized dict."""
    date_str = datetime.now().strftime("%d %b %Y")
    user_id = session.get("user_id")

    rzp_payment_id = (
        (payment_id or "").strip()
        if (razorpay_order_id or "razorpay" in (payment_method or "").lower())
        else ""
    )

    order_id = None
    for _ in range(5):
        candidate = f"SE-{secrets.randbelow(900000) + 100000}"
        try:
            db.execute(
                """
                INSERT INTO orders
                    (order_id, user_id, payment_id, date, items_json, total, payment_method, stage_index, status, address_json, razorpay_order_id, razorpay_payment_id, payment_status, subtotal, discount, shipping, coupon_code)
                VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'Confirmed', ?, ?, ?, ?, ?, ?, ?, ?)
                """,
                (
                    candidate,
                    user_id,
                    payment_id,
                    date_str,
                    json.dumps(verified_items),
                    total,
                    payment_method,
                    json.dumps(address),
                    razorpay_order_id or "",
                    rzp_payment_id,
                    payment_status or "paid",
                    subtotal,
                    discount,
                    shipping,
                    coupon_code or "",
                ),
            )
            order_id = candidate
            break
        except DB_INTEGRITY_ERRORS:
            db.rollback()
    if not order_id:
        raise RuntimeError("Could not generate unique order ID")

    # Atomically deduct ordered quantities from product stock in SQL
    for item in verified_items:
        qty = int(item["qty"])
        cur = db.execute(
            "UPDATE products SET stock = COALESCE(stock, 15) - ? WHERE id = ? AND COALESCE(stock, 15) >= ?",
            (qty, item["id"], qty),
        )
        if cur.rowcount == 0:
            db.rollback()
            raise StockError(f"Insufficient stock for {item['name']}")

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
        db.execute("DELETE FROM cart_items WHERE user_id = ?", (user_id,))
    else:
        guest_ids = session.get("guest_order_ids", [])
        guest_ids.append(order_id)
        session["guest_order_ids"] = guest_ids

    db.commit()
    new_order = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    return serialize_order(new_order)


def _verify_razorpay_signature(order_id, payment_id, signature, key_secret):
    """Verify Razorpay HMAC-SHA256 payment signature in constant time."""
    if not order_id or not payment_id or not signature or not key_secret:
        return False
    expected = hmac.new(
        key_secret.encode("utf-8"),
        f"{order_id}|{payment_id}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()
    return hmac.compare_digest(expected, signature)


def _create_razorpay_gateway_order(key_id, key_secret, amount_paise, receipt):
    """Create a Razorpay order via the REST API using HTTP Basic Auth."""
    auth_token = base64.b64encode(f"{key_id}:{key_secret}".encode("utf-8")).decode("ascii")
    payload = json.dumps(
        {
            "amount": amount_paise,
            "currency": "INR",
            "receipt": receipt,
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        "https://api.razorpay.com/v1/orders",
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Basic {auth_token}",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=15) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _serialize_orders_with_returns(db, rows):
    if not rows:
        return []
    order_ids = [r["order_id"] for r in rows]
    placeholders = ",".join("?" * len(order_ids))
    ret_rows = db.execute(
        f"SELECT * FROM return_requests WHERE order_id IN ({placeholders}) ORDER BY id DESC",
        order_ids,
    ).fetchall()
    latest_by_order = {}
    for rr in ret_rows:
        if rr["order_id"] not in latest_by_order:
            latest_by_order[rr["order_id"]] = serialize_return_request(rr)
    return [serialize_order(r, return_request=latest_by_order.get(r["order_id"])) for r in rows]


@orders_bp.route("", methods=["GET"])
def list_orders():
    db = get_db()
    user = get_current_user()
    user_id = session.get("user_id")
    guest_ids = session.get("guest_order_ids", [])
    scope = (request.args.get("scope") or "").strip().lower()

    if user and (user["role"] or "customer") == "admin":
        rows = db.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall()
        return jsonify(_serialize_orders_with_returns(db, rows))

    if scope == "seller" and user and (user["role"] or "customer") == "seller":
        seller_product_ids = {
            r["id"] for r in db.execute("SELECT id FROM products WHERE seller_id = ?", (user["id"],)).fetchall()
        }
        if not seller_product_ids:
            return jsonify([])
        rows = db.execute("SELECT * FROM orders ORDER BY created_at DESC").fetchall()
        scoped = []
        for data in _serialize_orders_with_returns(db, rows):
            all_items = data["items"]
            seller_items = [it for it in all_items if it.get("id") in seller_product_ids]
            if seller_items:
                is_mixed = len(seller_items) < len(all_items)
                data["items"] = seller_items
                data["sellerSubtotal"] = sum(int(it.get("price", 0)) * int(it.get("qty", 1)) for it in seller_items)
                data["isMixedSeller"] = is_mixed
                data["canAdvance"] = (not is_mixed) and data.get("status") != "Cancelled" and (data.get("stageIndex") or 0) < len(ORDER_STAGES) - 1
                scoped.append(data)
        return jsonify(scoped)

    if user_id and guest_ids:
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

    return jsonify(_serialize_orders_with_returns(db, rows))


@orders_bp.route("", methods=["POST"])
def create_order():
    data = _get_json_dict()
    if data is None:
        return jsonify({"error": "Invalid JSON body"}), 400
    cart_items = data.get("items")
    if not cart_items or not isinstance(cart_items, list):
        return jsonify({"error": "Cart is empty"}), 400
    address = data.get("address")
    if address is None:
        address = {}
    if not isinstance(address, dict):
        return jsonify({"error": "Invalid address payload"}), 400
    payment_method = str(data.get("paymentMethod") or "COD").strip()
    payment_id = data.get("paymentId")
    coupon_code = str(data.get("coupon") or "").strip().upper()
    pm_lower = payment_method.lower()

    if pm_lower not in ("razorpay", "cod"):
        return jsonify({"error": "Unsupported payment method. Use Razorpay or Cash on Delivery."}), 400

    if get_razorpay_config()["enabled"] and pm_lower != "cod":
        return jsonify({"error": "Online payments must be verified via Razorpay"}), 400

    db = get_db()
    try:
        verified_items, subtotal, discount, shipping, total, applied_coupon = _calculate_order_pricing(
            db, cart_items, coupon_code
        )
    except StockError as exc:
        return jsonify({"error": str(exc)}), 400
    if not verified_items:
        return jsonify({"error": "No valid products in cart"}), 400

    initial_status = "cod_pending" if pm_lower == "cod" else "simulated"
    try:
        order = _save_order(
            db,
            verified_items,
            total,
            address,
            payment_method,
            payment_id,
            razorpay_order_id="",
            payment_status=initial_status,
            subtotal=subtotal,
            discount=discount,
            shipping=shipping,
            coupon_code=applied_coupon,
        )
    except StockError as exc:
        return jsonify({"error": str(exc)}), 400
    return jsonify(order), 201


@orders_bp.route("/razorpay/create", methods=["POST"])
def create_razorpay_order():
    data = _get_json_dict()
    if data is None:
        return jsonify({"error": "Invalid JSON body"}), 400
    cart_items = data.get("items")
    coupon_code = str(data.get("coupon") or "").strip().upper()

    if not cart_items or not isinstance(cart_items, list):
        return jsonify({"error": "Cart is empty"}), 400

    db = get_db()
    try:
        verified_items, _subtotal, _discount, _shipping, total, _applied_coupon = _calculate_order_pricing(
            db, cart_items, coupon_code
        )
    except StockError as exc:
        return jsonify({"error": str(exc)}), 400
    if not verified_items:
        return jsonify({"error": "No valid products in cart"}), 400

    amount_paise = total * 100
    rzp = get_razorpay_config()

    if rzp["enabled"]:
        receipt = f"rcpt_{random.randint(100000, 999999)}"
        try:
            gateway_order = _create_razorpay_gateway_order(
                rzp["key_id"], rzp["key_secret"], amount_paise, receipt
            )
            razorpay_order_id = gateway_order["id"]
        except (urllib.error.URLError, urllib.error.HTTPError, KeyError, ValueError, OSError):
            return jsonify({"error": "Unable to initialize Razorpay order"}), 502

        session["pending_razorpay_order"] = {
            "razorpay_order_id": razorpay_order_id,
            "amount": amount_paise,
            "total": total,
        }
        return jsonify(
            {
                "mode": "live",
                "keyId": rzp["key_id"],
                "razorpayOrderId": razorpay_order_id,
                "amount": amount_paise,
                "currency": "INR",
                "total": total,
            }
        )

    sim_order_id = f"order_sim_{random.randint(100000, 999999)}"
    session["pending_razorpay_order"] = {
        "razorpay_order_id": sim_order_id,
        "amount": amount_paise,
        "total": total,
        "simulated": True,
    }
    return jsonify(
        {
            "mode": "simulated",
            "keyId": "",
            "razorpayOrderId": sim_order_id,
            "amount": amount_paise,
            "currency": "INR",
            "total": total,
        }
    )


@orders_bp.route("/razorpay/verify", methods=["POST"])
def verify_razorpay_order():
    data = _get_json_dict()
    if data is None:
        return jsonify({"error": "Invalid JSON body"}), 400
    cart_items = data.get("items")
    address = data.get("address")
    if address is None:
        address = {}
    if not isinstance(address, dict):
        return jsonify({"error": "Invalid address payload"}), 400
    coupon_code = str(data.get("coupon") or "").strip().upper()
    razorpay_payment_id = str(data.get("razorpay_payment_id") or "").strip()
    razorpay_signature = str(data.get("razorpay_signature") or "").strip()

    if not cart_items or not isinstance(cart_items, list):
        return jsonify({"error": "Cart is empty"}), 400

    db = get_db()
    try:
        verified_items, subtotal, discount, shipping, total, applied_coupon = _calculate_order_pricing(
            db, cart_items, coupon_code
        )
    except StockError as exc:
        return jsonify({"error": str(exc)}), 400
    if not verified_items:
        return jsonify({"error": "No valid products in cart"}), 400

    pending = session.get("pending_razorpay_order")
    rzp = get_razorpay_config()

    if rzp["enabled"]:
        if not pending or pending.get("amount") != total * 100:
            return jsonify({"error": "Invalid Razorpay payment signature"}), 400

        server_order_id = pending.get("razorpay_order_id", "")
        if not _verify_razorpay_signature(
            server_order_id, razorpay_payment_id, razorpay_signature, rzp["key_secret"]
        ):
            return jsonify({"error": "Invalid Razorpay payment signature"}), 400

        session.pop("pending_razorpay_order", None)
        existing_order = db.execute(
            "SELECT * FROM orders WHERE razorpay_order_id = ?", (server_order_id,)
        ).fetchone()
        if existing_order:
            db.execute(
                "UPDATE orders SET payment_id = ?, razorpay_payment_id = ?, payment_status = 'paid', status = 'Confirmed' WHERE order_id = ?",
                (razorpay_payment_id, razorpay_payment_id, existing_order["order_id"]),
            )
            db.commit()
            updated = db.execute(
                "SELECT * FROM orders WHERE order_id = ?", (existing_order["order_id"],)
            ).fetchone()
            return jsonify(serialize_order(updated)), 200

        try:
            order = _save_order(
                db,
                verified_items,
                total,
                address,
                "Razorpay (Verified)",
                razorpay_payment_id,
                razorpay_order_id=server_order_id,
                payment_status="paid",
                subtotal=subtotal,
                discount=discount,
                shipping=shipping,
                coupon_code=applied_coupon,
            )
        except StockError as exc:
            return jsonify({"error": str(exc)}), 400
        return jsonify(order), 201

    payment_id = razorpay_payment_id or f"pay_sim_{random.randint(100000, 999999)}"
    sim_order_id = (pending or {}).get("razorpay_order_id") or (data.get("razorpay_order_id") or "").strip()
    session.pop("pending_razorpay_order", None)
    if sim_order_id:
        existing_order = db.execute(
            "SELECT * FROM orders WHERE razorpay_order_id = ?", (sim_order_id,)
        ).fetchone()
        if existing_order:
            db.execute(
                "UPDATE orders SET payment_id = ?, razorpay_payment_id = ?, payment_status = 'simulated', status = 'Confirmed' WHERE order_id = ?",
                (payment_id, payment_id, existing_order["order_id"]),
            )
            db.commit()
            updated = db.execute(
                "SELECT * FROM orders WHERE order_id = ?", (existing_order["order_id"],)
            ).fetchone()
            return jsonify(serialize_order(updated)), 200

    try:
        order = _save_order(
            db,
            verified_items,
            total,
            address,
            "Razorpay (Simulated)",
            payment_id,
            razorpay_order_id=sim_order_id,
            payment_status="simulated",
            subtotal=subtotal,
            discount=discount,
            shipping=shipping,
            coupon_code=applied_coupon,
        )
    except StockError as exc:
        return jsonify({"error": str(exc)}), 400
    return jsonify(order), 201


@orders_bp.route("/<order_id>/advance", methods=["PATCH"])
@require_seller_or_admin
def advance_order(order_id):
    user = get_current_user()
    db = get_db()
    order = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    if not order:
        return jsonify({"error": "Order not found"}), 404
    if (user["role"] or "customer") != "admin":
        seller_product_ids = {
            r["id"] for r in db.execute("SELECT id FROM products WHERE seller_id = ?", (user["id"],)).fetchall()
        }
        order_items = json.loads(order["items_json"])
        if not order_items or not any(it.get("id") in seller_product_ids for it in order_items):
            return jsonify({"error": "Forbidden"}), 403
        # Prevent a seller from advancing a mixed-seller order affecting other vendors.
        if not all(it.get("id") in seller_product_ids for it in order_items):
            return jsonify({"error": "Mixed-seller orders can only be advanced by an admin."}), 403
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
    if order["status"] == "Cancelled":
        return jsonify({"error": "Order is already cancelled"}), 400
    if order["stage_index"] >= 2:
        return jsonify({"error": "Shipped or delivered orders cannot be cancelled"}), 400

    # Atomically transition status so concurrent cancels cannot double-restore stock
    cur = db.execute(
        "UPDATE orders SET status = 'Cancelled' WHERE order_id = ? AND status != 'Cancelled' AND stage_index < 2",
        (order_id,),
    )
    if cur.rowcount == 0:
        db.rollback()
        return jsonify({"error": "Order cannot be cancelled"}), 400

    # Atomically restore ordered item quantities back to product stock (grouped by product id)
    restore_by_pid = {}
    for item in json.loads(order["items_json"]):
        pid = item.get("id")
        qty = int(item.get("qty", 1) or 0)
        if pid is not None and qty > 0:
            restore_by_pid[pid] = restore_by_pid.get(pid, 0) + qty
    for pid, qty in restore_by_pid.items():
        db.execute(
            "UPDATE products SET stock = COALESCE(stock, 0) + ? WHERE id = ?",
            (qty, pid),
        )

    db.commit()
    updated = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    return jsonify(serialize_order(updated))


@webhooks_bp.route("/razorpay", methods=["POST"])
def razorpay_webhook():
    webhook_secret = get_razorpay_config()["webhook_secret"]
    if not webhook_secret:
        return jsonify({"error": "Webhook secret not configured"}), 503

    raw_body = request.get_data()
    sig_header = (request.headers.get("X-Razorpay-Signature") or "").strip()
    expected = hmac.new(webhook_secret.encode("utf-8"), raw_body, hashlib.sha256).hexdigest()
    if not sig_header or not hmac.compare_digest(expected, sig_header):
        return jsonify({"error": "Invalid webhook signature"}), 400

    try:
        event = json.loads(raw_body.decode("utf-8"))
    except (ValueError, UnicodeDecodeError):
        return jsonify({"error": "Invalid webhook payload"}), 400

    event_name = (event.get("event") or "").strip()
    payload = event.get("payload") or {}
    payment_entity = (payload.get("payment") or {}).get("entity") or {}
    order_entity = (payload.get("order") or {}).get("entity") or {}
    rzp_order_id = (payment_entity.get("order_id") or order_entity.get("id") or "").strip()
    payment_id = (payment_entity.get("id") or "").strip()

    if rzp_order_id:
        db = get_db()
        existing = db.execute(
            "SELECT * FROM orders WHERE razorpay_order_id = ?", (rzp_order_id,)
        ).fetchone()
        if existing:
            if event_name in ("payment.captured", "order.paid"):
                new_payment_id = existing["payment_id"] or payment_id
                new_status = "Confirmed" if existing["status"] == "Payment Pending" else existing["status"]
                db.execute(
                    "UPDATE orders SET payment_status = 'paid', payment_id = ?, status = ? WHERE order_id = ?",
                    (new_payment_id, new_status, existing["order_id"]),
                )
                db.commit()
            elif event_name == "payment.failed":
                current_ps = existing["payment_status"] if "payment_status" in existing.keys() else "paid"
                if current_ps != "paid":
                    db.execute(
                        "UPDATE orders SET payment_status = 'failed' WHERE order_id = ?",
                        (existing["order_id"],),
                    )
                    db.commit()

    if event_name == "refund.processed":
        refund_entity = (payload.get("refund") or {}).get("entity") or {}
        refund_id = (refund_entity.get("id") or "").strip()
        ref_payment_id = (refund_entity.get("payment_id") or payment_id or "").strip()
        if refund_id or ref_payment_id:
            db = get_db()
            rr = None
            if refund_id:
                rr = db.execute(
                    "SELECT * FROM return_requests WHERE razorpay_refund_id = ?", (refund_id,)
                ).fetchone()
            if not rr and ref_payment_id:
                rr = db.execute(
                    "SELECT * FROM return_requests WHERE razorpay_payment_id = ? ORDER BY id DESC LIMIT 1",
                    (ref_payment_id,),
                ).fetchone()
            if rr:
                final_refund_id = refund_id or rr["razorpay_refund_id"] or ""
                db.execute(
                    "UPDATE return_requests SET status = 'refunded', razorpay_refund_id = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                    (final_refund_id, rr["id"]),
                )
                db.execute(
                    "UPDATE orders SET refund_status = 'refunded', razorpay_refund_id = ? WHERE order_id = ?",
                    (final_refund_id, rr["order_id"]),
                )
                db.commit()

    return jsonify({"ok": True, "event": event_name})
