import json
from flask import Blueprint, jsonify, request
from auth_utils import get_current_user, require_auth
from db import get_db, get_seller_store_map

cart_bp = Blueprint("cart", __name__, url_prefix="/api/cart")


def _parse_positive_int(value, default=0):
    try:
        return int(value)
    except (TypeError, ValueError):
        return default


def _normalize_variant_key(item_data):
    raw = item_data.get("variant_key")
    if raw is None:
        raw = item_data.get("variant")
    return str(raw or "").strip()


def _resolve_variant_display(variant_key, variants):
    if variant_key:
        return variant_key
    if variants:
        return variants[0]
    return "Standard"


def _get_live_product(db, product_id):
    return db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()


def _available_stock(product_row):
    keys = product_row.keys()
    return int(product_row["stock"]) if "stock" in keys and product_row["stock"] is not None else 15


def _upsert_cart_row(db, user_id, product_id, variant_key, quantity):
    existing = db.execute(
        "SELECT id FROM cart_items WHERE user_id = ? AND product_id = ? AND variant_key = ?",
        (user_id, product_id, variant_key),
    ).fetchone()
    if existing:
        db.execute(
            "UPDATE cart_items SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (quantity, existing["id"]),
        )
    else:
        db.execute(
            """
            INSERT INTO cart_items (user_id, product_id, variant_key, quantity, updated_at)
            VALUES (?, ?, ?, ?, CURRENT_TIMESTAMP)
            """,
            (user_id, product_id, variant_key, quantity),
        )


def _load_and_reconcile_cart(db, user_id):
    """Fetch user's cart joined with live product data, pruning dead/OOS items and clamping to stock."""
    rows = db.execute(
        """
        SELECT ci.id AS cart_item_id, ci.product_id, ci.variant_key, ci.quantity,
               p.id AS live_product_id, p.name, p.category, p.price, p.mrp, p.stock,
               p.variants_json, p.image, p.fallback, p.seller_id
        FROM cart_items ci
        LEFT JOIN products p ON p.id = ci.product_id
        WHERE ci.user_id = ?
        ORDER BY ci.id ASC
        """,
        (user_id,),
    ).fetchall()

    store_map = get_seller_store_map(db)
    remaining_by_product = {}
    items = []
    adjusted = False
    dirty = False

    for r in rows:
        cart_item_id = r["cart_item_id"]
        if r["live_product_id"] is None:
            db.execute("DELETE FROM cart_items WHERE id = ?", (cart_item_id,))
            adjusted = True
            dirty = True
            continue

        pid = r["product_id"]
        live_stock = max(0, int(r["stock"]) if r["stock"] is not None else 15)
        if pid not in remaining_by_product:
            remaining_by_product[pid] = live_stock

        allowed = remaining_by_product[pid]
        requested_qty = int(r["quantity"] or 0)
        if allowed <= 0 or requested_qty <= 0:
            db.execute("DELETE FROM cart_items WHERE id = ?", (cart_item_id,))
            adjusted = True
            dirty = True
            continue

        final_qty = min(requested_qty, allowed)
        if final_qty != requested_qty:
            db.execute(
                "UPDATE cart_items SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
                (final_qty, cart_item_id),
            )
            adjusted = True
            dirty = True

        remaining_by_product[pid] = allowed - final_qty

        try:
            variants = json.loads(r["variants_json"]) if r["variants_json"] else []
        except (TypeError, ValueError):
            variants = []
        if not isinstance(variants, list):
            variants = []

        variant_key = r["variant_key"] or ""
        display_variant = _resolve_variant_display(variant_key, variants)
        store_name = store_map.get(r["seller_id"]) or "ShopEase Official"

        items.append(
            {
                "id": pid,
                "product_id": pid,
                "key": f"{pid}__{display_variant}",
                "variant_key": variant_key,
                "variant": display_variant,
                "quantity": final_qty,
                "qty": final_qty,
                "title": r["name"],
                "name": r["name"],
                "category": r["category"],
                "price": r["price"],
                "mrp": r["mrp"],
                "image": r["image"],
                "fallback": r["fallback"],
                "stock": live_stock,
                "variants": variants,
                "seller_store_name": store_name,
            }
        )

    if dirty:
        db.commit()

    return items, adjusted


@cart_bp.route("", methods=["GET"])
@require_auth
def get_cart():
    user = get_current_user()
    db = get_db()
    items, adjusted = _load_and_reconcile_cart(db, user["id"])
    return jsonify({"items": items, "adjusted": adjusted})


@cart_bp.route("/items", methods=["POST"])
@require_auth
def add_or_increment_cart_item():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    product_id = _parse_positive_int(data.get("product_id") if "product_id" in data else data.get("id"))
    quantity = _parse_positive_int(data.get("quantity") if "quantity" in data else data.get("qty", 1), default=1)
    variant_key = _normalize_variant_key(data)

    if product_id <= 0 or quantity <= 0:
        return jsonify({"error": "Valid product_id and positive quantity are required"}), 400

    db = get_db()
    product = _get_live_product(db, product_id)
    if not product:
        return jsonify({"error": "Product not found"}), 404

    available = max(0, _available_stock(product))
    if available <= 0:
        return jsonify({"error": f"{product['name']} is out of stock"}), 400

    existing_rows = db.execute(
        "SELECT id, variant_key, quantity FROM cart_items WHERE user_id = ? AND product_id = ?",
        (user["id"], product_id),
    ).fetchall()
    other_qty = sum(int(r["quantity"] or 0) for r in existing_rows if (r["variant_key"] or "") != variant_key)
    current_qty = next(
        (int(r["quantity"] or 0) for r in existing_rows if (r["variant_key"] or "") == variant_key), 0
    )

    max_for_variant = max(0, available - other_qty)
    if max_for_variant <= 0:
        return jsonify({"error": f"Only {available} left in stock for {product['name']}"}), 400

    requested_total = current_qty + quantity
    final_qty = min(requested_total, max_for_variant)
    adjusted = final_qty != requested_total

    _upsert_cart_row(db, user["id"], product_id, variant_key, final_qty)
    db.commit()

    items, reconciled_adjusted = _load_and_reconcile_cart(db, user["id"])
    return jsonify({"items": items, "adjusted": adjusted or reconciled_adjusted})


@cart_bp.route("/items", methods=["PUT"])
@require_auth
def set_cart_item_quantity():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    product_id = _parse_positive_int(data.get("product_id") if "product_id" in data else data.get("id"))
    quantity = _parse_positive_int(data.get("quantity") if "quantity" in data else data.get("qty", 0), default=-1)
    variant_key = _normalize_variant_key(data)

    if product_id <= 0 or quantity < 0:
        return jsonify({"error": "Valid product_id and non-negative quantity are required"}), 400

    db = get_db()
    if quantity == 0:
        db.execute(
            "DELETE FROM cart_items WHERE user_id = ? AND product_id = ? AND variant_key = ?",
            (user["id"], product_id, variant_key),
        )
        db.commit()
        items, adjusted = _load_and_reconcile_cart(db, user["id"])
        return jsonify({"items": items, "adjusted": adjusted})

    product = _get_live_product(db, product_id)
    if not product:
        db.execute(
            "DELETE FROM cart_items WHERE user_id = ? AND product_id = ? AND variant_key = ?",
            (user["id"], product_id, variant_key),
        )
        db.commit()
        return jsonify({"error": "Product not found"}), 404

    available = max(0, _available_stock(product))
    existing_rows = db.execute(
        "SELECT variant_key, quantity FROM cart_items WHERE user_id = ? AND product_id = ?",
        (user["id"], product_id),
    ).fetchall()
    other_qty = sum(int(r["quantity"] or 0) for r in existing_rows if (r["variant_key"] or "") != variant_key)
    max_for_variant = max(0, available - other_qty)

    if max_for_variant <= 0:
        db.execute(
            "DELETE FROM cart_items WHERE user_id = ? AND product_id = ? AND variant_key = ?",
            (user["id"], product_id, variant_key),
        )
        db.commit()
        items, _ = _load_and_reconcile_cart(db, user["id"])
        return jsonify({"items": items, "adjusted": True})

    final_qty = min(quantity, max_for_variant)
    adjusted = final_qty != quantity
    _upsert_cart_row(db, user["id"], product_id, variant_key, final_qty)
    db.commit()

    items, reconciled_adjusted = _load_and_reconcile_cart(db, user["id"])
    return jsonify({"items": items, "adjusted": adjusted or reconciled_adjusted})


@cart_bp.route("/items/<int:product_id>", methods=["DELETE"])
@require_auth
def delete_cart_item(product_id):
    user = get_current_user()
    db = get_db()
    if "variant_key" in request.args:
        variant_key = (request.args.get("variant_key") or "").strip()
        db.execute(
            "DELETE FROM cart_items WHERE user_id = ? AND product_id = ? AND variant_key = ?",
            (user["id"], product_id, variant_key),
        )
    else:
        db.execute(
            "DELETE FROM cart_items WHERE user_id = ? AND product_id = ?",
            (user["id"], product_id),
        )
    db.commit()
    items, adjusted = _load_and_reconcile_cart(db, user["id"])
    return jsonify({"items": items, "adjusted": adjusted})


@cart_bp.route("", methods=["DELETE"])
@require_auth
def clear_cart():
    user = get_current_user()
    db = get_db()
    db.execute("DELETE FROM cart_items WHERE user_id = ?", (user["id"],))
    db.commit()
    return jsonify({"items": [], "adjusted": False})


@cart_bp.route("/merge", methods=["POST"])
@require_auth
def merge_guest_cart():
    user = get_current_user()
    data = request.get_json(silent=True) or {}
    guest_items = data.get("items") or []
    if not isinstance(guest_items, list):
        return jsonify({"error": "items must be a list"}), 400

    db = get_db()
    # Start from existing saved quantities in DB
    existing_rows = db.execute(
        "SELECT id, product_id, variant_key, quantity FROM cart_items WHERE user_id = ?",
        (user["id"],),
    ).fetchall()
    combined = {}
    for r in existing_rows:
        key = (r["product_id"], r["variant_key"] or "")
        combined[key] = int(r["quantity"] or 0)

    merged_count = 0
    adjusted = False
    touched_keys = []

    for entry in guest_items:
        if not isinstance(entry, dict):
            adjusted = True
            continue
        pid = _parse_positive_int(entry.get("product_id") if "product_id" in entry else entry.get("id"))
        qty = _parse_positive_int(entry.get("quantity") if "quantity" in entry else entry.get("qty", 0))
        variant_key = _normalize_variant_key(entry)

        if pid <= 0 or qty <= 0:
            adjusted = True
            continue

        product = _get_live_product(db, pid)
        if not product:
            adjusted = True
            continue

        available = max(0, _available_stock(product))
        if available <= 0:
            adjusted = True
            continue

        key = (pid, variant_key)
        other_qty = sum(q for (p_id, v_k), q in combined.items() if p_id == pid and v_k != variant_key)
        current_qty = combined.get(key, 0)
        max_for_variant = max(0, available - other_qty)
        if max_for_variant <= 0:
            adjusted = True
            continue

        summed = current_qty + qty
        final_qty = min(summed, max_for_variant)
        if final_qty != summed:
            adjusted = True

        combined[key] = final_qty
        if key not in touched_keys:
            touched_keys.append(key)
        merged_count += 1

    for (pid, variant_key) in touched_keys:
        _upsert_cart_row(db, user["id"], pid, variant_key, combined[(pid, variant_key)])

    db.commit()
    items, reconciled_adjusted = _load_and_reconcile_cart(db, user["id"])
    return jsonify(
        {
            "items": items,
            "merged_count": merged_count,
            "adjusted": adjusted or reconciled_adjusted,
        }
    )
