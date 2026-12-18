import json
from flask import Blueprint, jsonify, request, session
from auth_utils import require_admin
from db import get_db, serialize_product

products_bp = Blueprint("products", __name__, url_prefix="/api/products")


@products_bp.route("", methods=["GET"])
def list_products():
    db = get_db()
    rows = db.execute("SELECT * FROM products ORDER BY is_custom DESC, id ASC").fetchall()
    review_rows = db.execute("SELECT * FROM reviews ORDER BY id DESC").fetchall()

    reviews_by_product = {}
    for r in review_rows:
        reviews_by_product.setdefault(r["product_id"], []).append(
            {"id": r["id"], "author": r["author"], "rating": r["rating"], "text": r["text"]}
        )

    items = [serialize_product(p, reviews_by_product.get(p["id"], [])) for p in rows]

    q = (request.args.get("q") or "").strip().lower()
    category = (request.args.get("category") or "").strip()
    brand = (request.args.get("brand") or "").strip()
    sort = (request.args.get("sort") or "").strip()

    if q:
        items = [p for p in items if q in p["name"].lower() or q in p["category"].lower() or q in p["description"].lower() or q in p["brand"].lower()]
    if category and category != "All":
        items = [p for p in items if p["category"].lower() == category.lower()]
    if brand:
        brands = {b.strip().lower() for b in brand.split(",") if b.strip()}
        items = [p for p in items if p["brand"].lower() in brands]

    try:
        if request.args.get("min_price") is not None:
            min_p = int(request.args["min_price"])
            items = [p for p in items if p["price"] >= min_p]
        if request.args.get("max_price") is not None:
            max_p = int(request.args["max_price"])
            items = [p for p in items if p["price"] <= max_p]
        if request.args.get("min_rating") is not None:
            min_r = float(request.args["min_rating"])
            items = [p for p in items if p["rating"] >= min_r]
        if request.args.get("max_delivery_days") is not None:
            max_d = int(request.args["max_delivery_days"])
            items = [p for p in items if p["deliveryDays"] <= max_d]
    except (TypeError, ValueError):
        pass

    if sort == "price-asc":
        items.sort(key=lambda p: p["price"])
    elif sort == "price-desc":
        items.sort(key=lambda p: p["price"], reverse=True)
    elif sort == "rating":
        items.sort(key=lambda p: p["rating"], reverse=True)
    elif sort == "discount":
        items.sort(key=lambda p: ((p["mrp"] - p["price"]) / p["mrp"]) if p["mrp"] else 0, reverse=True)

    return jsonify(items)


@products_bp.route("", methods=["POST"])
@require_admin
def create_product():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    category = (data.get("category") or "Electronics").strip()
    description = (data.get("description") or "").strip()
    brand = (data.get("brand") or "Independent").strip() or "Independent"
    tags = (data.get("tags") or category).strip() or category
    try:
        delivery_days = max(1, min(7, int(data.get("delivery_days", 3))))
    except (TypeError, ValueError):
        delivery_days = 3

    try:
        price = int(data.get("price", 0))
        mrp = max(price, int(data.get("mrp", price)))
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid price or MRP"}), 400

    raw_stock = data.get("stock", 15)
    try:
        stock = 15 if raw_stock in (None, "") else max(0, int(raw_stock))
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid stock quantity"}), 400

    if not name or not description or price < 1:
        return jsonify({"error": "Name, description, and a valid price are required"}), 400

    fallback = f"https://placehold.co/600x450/e0e7ff/4f46e5?text={name.replace(' ', '+')}"
    image = (data.get("image") or "").strip() or fallback

    db = get_db()
    cur = db.execute(
        """
        INSERT INTO products
            (name, category, price, mrp, rating, reviews_count, variants_json, image, fallback, description, specs_json, is_custom, brand, delivery_days, badge, bought_label, tags, stock)
        VALUES (?, ?, ?, ?, 5.0, 1, ?, ?, ?, ?, ?, 1, ?, ?, 'New Arrival', '', ?, ?)
        RETURNING id
        """,
        (
            name,
            category,
            price,
            mrp,
            json.dumps(["Standard"]),
            image,
            fallback,
            description,
            json.dumps(["Seller Verified Item", "7-Day Replacement", "Fast Shipping"]),
            brand,
            delivery_days,
            tags,
            stock,
        ),
    )
    new_id = cur.fetchone()["id"]
    db.commit()
    new_row = db.execute("SELECT * FROM products WHERE id = ?", (new_id,)).fetchone()
    return jsonify(serialize_product(new_row, [])), 201


@products_bp.route("/<int:product_id>", methods=["PUT"])
@require_admin
def update_product(product_id):
    db = get_db()
    existing = db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    if not existing:
        return jsonify({"error": "Product not found"}), 404

    data = request.get_json(silent=True) or {}
    name = (data.get("name") if "name" in data else existing["name"])
    name = (name or "").strip()
    category = ((data.get("category") if "category" in data else existing["category"]) or "Electronics").strip()
    brand = ((data.get("brand") if "brand" in data else existing["brand"]) or "Independent").strip()
    description = ((data.get("description") if "description" in data else existing["description"]) or "").strip()
    tags = ((data.get("tags") if "tags" in data else existing["tags"]) or category).strip()

    try:
        price = int(data.get("price", existing["price"]))
        mrp = max(price, int(data.get("mrp", existing["mrp"])))
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid price or MRP"}), 400

    existing_stock = existing["stock"] if "stock" in existing.keys() and existing["stock"] is not None else 15
    raw_stock = data.get("stock", existing_stock)
    try:
        stock = existing_stock if raw_stock in (None, "") else int(raw_stock)
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid stock quantity"}), 400

    if stock < 0:
        return jsonify({"error": "Stock cannot be negative"}), 400

    try:
        delivery_days = max(1, min(7, int(data.get("delivery_days", existing["delivery_days"] or 3))))
    except (TypeError, ValueError):
        delivery_days = existing["delivery_days"] or 3

    if not name or not description or price < 1:
        return jsonify({"error": "Name, description, and a valid price are required"}), 400

    fallback = existing["fallback"]
    image = ((data.get("image") if "image" in data else existing["image"]) or "").strip() or fallback

    db.execute(
        """
        UPDATE products
        SET name = ?, category = ?, brand = ?, price = ?, mrp = ?, stock = ?,
            delivery_days = ?, tags = ?, image = ?, description = ?
        WHERE id = ?
        """,
        (name, category, brand, price, mrp, stock, delivery_days, tags, image, description, product_id),
    )
    db.commit()

    updated = db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    review_rows = db.execute("SELECT * FROM reviews WHERE product_id = ? ORDER BY id DESC", (product_id,)).fetchall()
    reviews_list = [{"id": r["id"], "author": r["author"], "rating": r["rating"], "text": r["text"]} for r in review_rows]
    return jsonify(serialize_product(updated, reviews_list))


@products_bp.route("/<int:product_id>", methods=["DELETE"])
@require_admin
def delete_product(product_id):
    db = get_db()
    existing = db.execute("SELECT id FROM products WHERE id = ?", (product_id,)).fetchone()
    if not existing:
        return jsonify({"error": "Product not found"}), 404

    db.execute("DELETE FROM products WHERE id = ?", (product_id,))
    db.commit()
    return jsonify({"ok": True, "id": product_id})


@products_bp.route("/<int:product_id>/reviews", methods=["POST"])
def add_review(product_id):
    db = get_db()
    if not db.execute("SELECT id FROM products WHERE id = ?", (product_id,)).fetchone():
        return jsonify({"error": "Product not found"}), 404

    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()
    try:
        rating = int(data.get("rating", 5))
    except (TypeError, ValueError):
        rating = 5

    if not text or not (1 <= rating <= 5):
        return jsonify({"error": "Valid rating (1-5) and review text required"}), 400

    author = "Verified Buyer"
    if session.get("user_id"):
        user = db.execute("SELECT name FROM users WHERE id = ?", (session["user_id"],)).fetchone()
        if user:
            author = user["name"]

    cur = db.execute(
        "INSERT INTO reviews (product_id, author, rating, text) VALUES (?, ?, ?, ?) RETURNING id",
        (product_id, author, rating, text),
    )
    review_id = cur.fetchone()["id"]
    db.commit()
    return jsonify({"id": review_id, "author": author, "rating": rating, "text": text}), 201
