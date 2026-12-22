import base64
import json
import urllib.error
import urllib.request
from datetime import datetime, timezone
from flask import Blueprint, jsonify, request
from auth_utils import get_current_user, require_admin, require_auth, require_seller_or_admin
from config import get_razorpay_config
from db import get_db, serialize_return_request

returns_bp = Blueprint("returns", __name__)

RETURN_WINDOW_DAYS = 7
ACTIVE_RETURN_STATUSES = ("requested", "approved", "refunded")


def issue_razorpay_refund(payment_id, amount_paise, notes=None):
    """Issue a refund via Razorpay Refunds REST API using HTTP Basic Auth."""
    rzp = get_razorpay_config()
    auth_token = base64.b64encode(f"{rzp['key_id']}:{rzp['key_secret']}".encode("utf-8")).decode("ascii")
    payload = json.dumps(
        {
            "amount": int(amount_paise),
            "speed": "normal",
            "notes": notes or {},
        }
    ).encode("utf-8")
    req = urllib.request.Request(
        f"https://api.razorpay.com/v1/payments/{payment_id}/refund",
        data=payload,
        method="POST",
        headers={
            "Authorization": f"Basic {auth_token}",
            "Content-Type": "application/json",
        },
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        return json.loads(resp.read().decode("utf-8"))


def _parse_db_timestamp(raw_ts):
    if not raw_ts:
        return None
    if isinstance(raw_ts, datetime):
        return raw_ts if raw_ts.tzinfo else raw_ts.replace(tzinfo=timezone.utc)
    try:
        return datetime.strptime(str(raw_ts)[:19], "%Y-%m-%d %H:%M:%S").replace(tzinfo=timezone.utc)
    except ValueError:
        return None


def _order_has_seller_item(db, order_row, seller_id):
    seller_pids = {
        r["id"] for r in db.execute("SELECT id FROM products WHERE seller_id = ?", (seller_id,)).fetchall()
    }
    try:
        items = json.loads(order_row["items_json"])
    except (TypeError, ValueError):
        items = []
    return any(it.get("id") in seller_pids for it in items)


@returns_bp.route("/api/orders/<order_id>/return", methods=["POST"])
@require_auth
def request_return(order_id):
    user = get_current_user()
    db = get_db()
    order = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    if not order:
        return jsonify({"error": "Order not found"}), 404
    if order["user_id"] != user["id"]:
        return jsonify({"error": "Forbidden"}), 403

    if (order["status"] or "").strip().lower() != "delivered":
        return jsonify({"error": "Only delivered orders are eligible for return."}), 400

    created_dt = _parse_db_timestamp(order["created_at"])
    if created_dt and (datetime.now(timezone.utc) - created_dt).days > RETURN_WINDOW_DAYS:
        return jsonify({"error": f"Return window of {RETURN_WINDOW_DAYS} days has expired."}), 400

    active = db.execute(
        "SELECT id, status FROM return_requests WHERE order_id = ? AND status IN ('requested', 'approved', 'refunded')",
        (order_id,),
    ).fetchone()
    if active:
        return jsonify({"error": "An active or completed return request already exists for this order."}), 409

    data = request.get_json(silent=True) or {}
    reason = (data.get("reason") or "").strip()
    details = (data.get("details") or "").strip()
    if not reason:
        return jsonify({"error": "Return reason is required."}), 400
    if len(details) > 500:
        return jsonify({"error": "Details must be 500 characters or fewer."}), 400

    order_keys = order.keys()
    rzp_payment_id = (
        order["razorpay_payment_id"]
        if "razorpay_payment_id" in order_keys and order["razorpay_payment_id"]
        else ""
    )
    refund_amount = float(order["total"] or 0)

    cur = db.execute(
        """
        INSERT INTO return_requests
            (order_id, user_id, reason, details, status, refund_amount, razorpay_payment_id, restocked)
        VALUES (?, ?, ?, ?, 'requested', ?, ?, ?)
        RETURNING id
        """,
        (order_id, user["id"], reason, details, refund_amount, rzp_payment_id, False),
    )
    return_id = cur.fetchone()["id"]
    db.execute("UPDATE orders SET refund_status = 'requested' WHERE order_id = ?", (order_id,))
    db.commit()

    row = db.execute("SELECT * FROM return_requests WHERE id = ?", (return_id,)).fetchone()
    return jsonify({"return_request": serialize_return_request(row)}), 201


@returns_bp.route("/api/returns/mine", methods=["GET"])
@require_auth
def my_returns():
    user = get_current_user()
    db = get_db()
    rows = db.execute(
        """
        SELECT rr.*, o.date AS order_date, o.total AS order_total, o.status AS order_status,
               o.payment_method, o.items_json
        FROM return_requests rr
        JOIN orders o ON o.order_id = rr.order_id
        WHERE rr.user_id = ?
        ORDER BY rr.created_at DESC, rr.id DESC
        """,
        (user["id"],),
    ).fetchall()

    result = []
    for r in rows:
        item = serialize_return_request(r)
        try:
            items = json.loads(r["items_json"])
        except (TypeError, ValueError):
            items = []
        item["order_date"] = r["order_date"]
        item["order_total"] = r["order_total"]
        item["order_status"] = r["order_status"]
        item["payment_method"] = r["payment_method"]
        item["items"] = items
        result.append(item)
    return jsonify(result)


@returns_bp.route("/api/returns", methods=["GET"])
@require_seller_or_admin
def list_returns():
    user = get_current_user()
    role = user["role"] or "customer"
    status_filter = (request.args.get("status") or "").strip().lower()
    db = get_db()

    sql = """
        SELECT rr.*, o.date AS order_date, o.total AS order_total, o.status AS order_status,
               o.payment_method, o.items_json, u.name AS customer_name, u.email AS customer_email
        FROM return_requests rr
        JOIN orders o ON o.order_id = rr.order_id
        JOIN users u ON u.id = rr.user_id
    """
    params = []
    if status_filter in ("requested", "approved", "rejected", "refunded"):
        sql += " WHERE rr.status = ?"
        params.append(status_filter)
    sql += " ORDER BY rr.created_at DESC, rr.id DESC"

    rows = db.execute(sql, params).fetchall()
    seller_pids = None
    if role != "admin":
        seller_pids = {
            r["id"] for r in db.execute("SELECT id FROM products WHERE seller_id = ?", (user["id"],)).fetchall()
        }

    result = []
    for r in rows:
        try:
            items = json.loads(r["items_json"])
        except (TypeError, ValueError):
            items = []
        if seller_pids is not None:
            if not any(it.get("id") in seller_pids for it in items):
                continue
        entry = serialize_return_request(r)
        entry["order_date"] = r["order_date"]
        entry["order_total"] = r["order_total"]
        entry["order_status"] = r["order_status"]
        entry["payment_method"] = r["payment_method"]
        entry["items"] = items
        entry["customer_name"] = r["customer_name"]
        entry["customer_email"] = r["customer_email"]
        result.append(entry)
    return jsonify(result)


@returns_bp.route("/api/returns/<int:return_id>/approve", methods=["POST"])
@require_seller_or_admin
def approve_return(return_id):
    user = get_current_user()
    db = get_db()
    rr = db.execute("SELECT * FROM return_requests WHERE id = ?", (return_id,)).fetchone()
    if not rr:
        return jsonify({"error": "Return request not found"}), 404
    order = db.execute("SELECT * FROM orders WHERE order_id = ?", (rr["order_id"],)).fetchone()
    if not order:
        return jsonify({"error": "Order not found"}), 404
    if (user["role"] or "customer") != "admin" and not _order_has_seller_item(db, order, user["id"]):
        return jsonify({"error": "Forbidden"}), 403
    if rr["status"] != "requested":
        return jsonify({"error": "Only requested returns can be approved"}), 400

    data = request.get_json(silent=True) or {}
    admin_note = (data.get("admin_note") or "").strip()[:500]
    db.execute(
        "UPDATE return_requests SET status = 'approved', admin_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        (admin_note, return_id),
    )
    db.execute("UPDATE orders SET refund_status = 'approved' WHERE order_id = ?", (rr["order_id"],))
    db.commit()

    updated = db.execute("SELECT * FROM return_requests WHERE id = ?", (return_id,)).fetchone()
    return jsonify({"return_request": serialize_return_request(updated)})


@returns_bp.route("/api/returns/<int:return_id>/reject", methods=["POST"])
@require_seller_or_admin
def reject_return(return_id):
    user = get_current_user()
    db = get_db()
    rr = db.execute("SELECT * FROM return_requests WHERE id = ?", (return_id,)).fetchone()
    if not rr:
        return jsonify({"error": "Return request not found"}), 404
    order = db.execute("SELECT * FROM orders WHERE order_id = ?", (rr["order_id"],)).fetchone()
    if not order:
        return jsonify({"error": "Order not found"}), 404
    if (user["role"] or "customer") != "admin" and not _order_has_seller_item(db, order, user["id"]):
        return jsonify({"error": "Forbidden"}), 403
    if rr["status"] != "requested":
        return jsonify({"error": "Only requested returns can be rejected"}), 400

    data = request.get_json(silent=True) or {}
    admin_note = (data.get("admin_note") or "").strip()[:500]
    db.execute(
        "UPDATE return_requests SET status = 'rejected', admin_note = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
        (admin_note, return_id),
    )
    db.execute("UPDATE orders SET refund_status = 'rejected' WHERE order_id = ?", (rr["order_id"],))
    db.commit()

    updated = db.execute("SELECT * FROM return_requests WHERE id = ?", (return_id,)).fetchone()
    return jsonify({"return_request": serialize_return_request(updated)})


@returns_bp.route("/api/returns/<int:return_id>/refund", methods=["POST"])
@require_admin
def process_refund(return_id):
    db = get_db()
    rr = db.execute("SELECT * FROM return_requests WHERE id = ?", (return_id,)).fetchone()
    if not rr:
        return jsonify({"error": "Return request not found"}), 404
    if rr["status"] == "refunded":
        return jsonify({"error": "Refund already processed"}), 409
    if rr["status"] != "approved":
        return jsonify({"error": "Return request must be approved before issuing a refund"}), 400

    order = db.execute("SELECT * FROM orders WHERE order_id = ?", (rr["order_id"],)).fetchone()
    if not order:
        return jsonify({"error": "Order not found"}), 404

    refund_amount = float(rr["refund_amount"] or order["total"] or 0)
    rzp_payment_id = (
        (rr["razorpay_payment_id"] or "")
        or (order["razorpay_payment_id"] if "razorpay_payment_id" in order.keys() else "")
        or ""
    ).strip()

    rzp = get_razorpay_config()
    if rzp_payment_id and rzp["enabled"]:
        amount_paise = int(round(refund_amount * 100))
        try:
            gateway_resp = issue_razorpay_refund(
                rzp_payment_id,
                amount_paise,
                notes={"order_id": rr["order_id"], "return_id": str(return_id)},
            )
            refund_id = (gateway_resp.get("id") or "").strip()
            if not refund_id:
                return jsonify({"error": "Razorpay refund response missing refund id"}), 502
            refund_mode = "razorpay"
        except (urllib.error.URLError, urllib.error.HTTPError, KeyError, ValueError, OSError) as exc:
            return jsonify({"error": f"Razorpay refund failed: {exc}"}), 502
    else:
        refund_id = f"MAN-REF-{return_id}"
        refund_mode = "manual"

    # Idempotent stock restoration
    already_restocked = bool(rr["restocked"])
    restocked_now = False
    if not already_restocked:
        cur = db.execute(
            "UPDATE return_requests SET restocked = ? WHERE id = ? AND restocked = ?",
            (True, return_id, False),
        )
        if cur.rowcount > 0:
            try:
                items = json.loads(order["items_json"])
            except (TypeError, ValueError):
                items = []
            for item in items:
                pid = item.get("id")
                qty = int(item.get("qty", 1) or 1)
                if pid and qty > 0:
                    db.execute(
                        "UPDATE products SET stock = COALESCE(stock, 0) + ? WHERE id = ?",
                        (qty, pid),
                    )
            restocked_now = True

    db.execute(
        """
        UPDATE return_requests
        SET status = 'refunded', razorpay_refund_id = ?, refund_mode = ?, restocked = ?, updated_at = CURRENT_TIMESTAMP
        WHERE id = ?
        """,
        (refund_id, refund_mode, True, return_id),
    )
    db.execute(
        "UPDATE orders SET refund_status = 'refunded', razorpay_refund_id = ? WHERE order_id = ?",
        (refund_id, rr["order_id"]),
    )
    db.commit()

    updated = db.execute("SELECT * FROM return_requests WHERE id = ?", (return_id,)).fetchone()
    return jsonify(
        {
            "return_request": serialize_return_request(updated),
            "razorpay_refund_id": refund_id,
            "refund_mode": refund_mode,
            "restocked": restocked_now or already_restocked,
        }
    )
