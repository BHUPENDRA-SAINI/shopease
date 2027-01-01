import json
from flask import Blueprint, jsonify, request
from auth_utils import get_current_user, require_auth
from db import get_db

cart_bp = Blueprint("cart", __name__, url_prefix="/api/cart")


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
    """Return request JSON as dict, {} if body is empty/None, or None if non-dict JSON."""
    raw = request.get_json(silent=True)
    if raw is None:
        return {}
    if not isinstance(raw, dict):
        return None
    return raw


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


def _upsert_cart_row(db, user_id, product_id, variant_key, quantity, existing_id=None):
    """Insert or update a cart row, skipping lookup SELECT when existing_id is supplied.

    Pass existing_id=False when known absent, an integer id when known present,
    or None to look up the row first.
    """
    if existing_id is None:
        existing = db.execute(
            "SELECT id FROM cart_items WHERE user_id = ? AND product_id = ? AND variant_key = ?",
            (user_id, product_id, variant_key),
        ).fetchone()
        target_id = existing["id"] if existing else None
    elif existing_id is False:
        target_id = None
    else:
        target_id = existing_id

    if target_id is not None:
        db.execute(
            "UPDATE cart_items SET quantity = ?, updated_at = CURRENT_TIMESTAMP WHERE id = ?",
            (quantity, target_id),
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
    """Fetch user's cart joined with live product & seller data, pruning dead/OOS items and clamping to stock."""
    rows = db.execute(
        """
        SELECT ci.id AS cart_item_id, ci.product_id, ci.variant_key, ci.quantity,
               p.id AS live_product_id, p.name, p.category, p.price, p.mrp, p.stock,
               p.variants_json, p.image, p.fallback, p.seller_id,
               sp.store_name AS seller_store_name
        FROM cart_items ci
        LEFT JOIN products p ON p.id = ci.product_id
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        WHERE ci.user_id = ?
        ORDER BY ci.id ASC
        """,
        (user_id,),
    ).fetchall()

    remaining_by_product = {}
    items = []
    delete_ids = []
    adjusted = False
    dirty = False

    for r in rows:
        cart_item_id = r["cart_item_id"]
        if r["live_product_id"] is None:
            delete_ids.append(cart_item_id)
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
            delete_ids.append(cart_item_id)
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
        store_name = r["seller_store_name"] or "ShopEase Official"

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

    if delete_ids:
        placeholders = ", ".join("?" for _ in delete_ids)
        db.execute(f"DELETE FROM cart_items WHERE id IN ({placeholders})", tuple(delete_ids))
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
    data = _get_json_dict()
    if data is None:
        return jsonify({"error": "Invalid JSON body"}), 400
    raw_pid = data.get("product_id") if "product_id" in data else data.get("id")
    product_id = _parse_strict_int(raw_pid)
    if "quantity" in data:
        quantity = _parse_strict_int(data.get("quantity"))
    elif "qty" in data:
        quantity = _parse_strict_int(data.get("qty"))
    else:
        quantity = 1
    variant_key = _normalize_variant_key(data)

    if product_id is None or product_id <= 0 or quantity is None or quantity <= 0:
        return jsonify({"error": "Valid product_id and positive integer quantity are required"}), 400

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
    current_row = next((r for r in existing_rows if (r["variant_key"] or "") == variant_key), None)
    current_qty = int(current_row["quantity"] or 0) if current_row else 0
    existing_id = current_row["id"] if current_row else False

    max_for_variant = max(0, available - other_qty)
    if max_for_variant <= 0:
        return jsonify({"error": f"Only {available} left in stock for {product['name']}"}), 400

    requested_total = current_qty + quantity
    final_qty = min(requested_total, max_for_variant)
    adjusted = final_qty != requested_total

    _upsert_cart_row(db, user["id"], product_id, variant_key, final_qty, existing_id=existing_id)
    db.commit()

    items, reconciled_adjusted = _load_and_reconcile_cart(db, user["id"])
    return jsonify({"items": items, "adjusted": adjusted or reconciled_adjusted})


@cart_bp.route("/items", methods=["PUT"])
@require_auth
def set_cart_item_quantity():
    user = get_current_user()
    data = _get_json_dict()
    if data is None:
        return jsonify({"error": "Invalid JSON body"}), 400
    raw_pid = data.get("product_id") if "product_id" in data else data.get("id")
    product_id = _parse_strict_int(raw_pid)
    if "quantity" in data:
        quantity = _parse_strict_int(data.get("quantity"))
    elif "qty" in data:
        quantity = _parse_strict_int(data.get("qty"))
    else:
        quantity = None
    variant_key = _normalize_variant_key(data)

    if product_id is None or product_id <= 0 or quantity is None or quantity < 0:
        return jsonify({"error": "Valid product_id and non-negative integer quantity are required"}), 400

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
        "SELECT id, variant_key, quantity FROM cart_items WHERE user_id = ? AND product_id = ?",
        (user["id"], product_id),
    ).fetchall()
    other_qty = sum(int(r["quantity"] or 0) for r in existing_rows if (r["variant_key"] or "") != variant_key)
    current_row = next((r for r in existing_rows if (r["variant_key"] or "") == variant_key), None)
    existing_id = current_row["id"] if current_row else False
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
    _upsert_cart_row(db, user["id"], product_id, variant_key, final_qty, existing_id=existing_id)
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
    data = _get_json_dict()
    if data is None:
        return jsonify({"error": "Invalid JSON body"}), 400
    guest_items = data.get("items")
    if guest_items is None:
        guest_items = []
    if not isinstance(guest_items, list):
        return jsonify({"error": "items must be a list"}), 400

    db = get_db()
    # Start from existing saved quantities in DB
    existing_rows = db.execute(
        "SELECT id, product_id, variant_key, quantity FROM cart_items WHERE user_id = ?",
        (user["id"],),
    ).fetchall()
    combined = {}
    existing_id_by_key = {}
    for r in existing_rows:
        key = (r["product_id"], r["variant_key"] or "")
        combined[key] = int(r["quantity"] or 0)
        existing_id_by_key[key] = r["id"]

    # Batch-fetch all candidate products in a single query to avoid N+1 lookups
    candidate_pids = set()
    parsed_entries = []
    adjusted = False
    for entry in guest_items:
        if not isinstance(entry, dict):
            adjusted = True
            continue
        pid = _parse_strict_int(entry.get("product_id") if "product_id" in entry else entry.get("id"))
        qty = _parse_strict_int(entry.get("quantity") if "quantity" in entry else entry.get("qty"))
        variant_key = _normalize_variant_key(entry)
        if pid is None or pid <= 0 or qty is None or qty <= 0:
            adjusted = True
            continue
        candidate_pids.add(pid)
        parsed_entries.append((pid, qty, variant_key))

    products_by_id = {}
    if candidate_pids:
        pid_list = sorted(candidate_pids)
        placeholders = ", ".join("?" for _ in pid_list)
        prod_rows = db.execute(
            f"SELECT id, stock FROM products WHERE id IN ({placeholders})",
            tuple(pid_list),
        ).fetchall()
        products_by_id = {r["id"]: r for r in prod_rows}

    merged_count = 0
    touched_keys = []

    for pid, qty, variant_key in parsed_entries:
        product = products_by_id.get(pid)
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
        existing_id = existing_id_by_key.get((pid, variant_key), False)
        _upsert_cart_row(db, user["id"], pid, variant_key, combined[(pid, variant_key)], existing_id=existing_id)

    db.commit()
    items, reconciled_adjusted = _load_and_reconcile_cart(db, user["id"])
    return jsonify(
        {
            "items": items,
            "merged_count": merged_count,
            "adjusted": adjusted or reconciled_adjusted,
        }
    )
