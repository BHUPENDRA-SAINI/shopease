import json
from flask import Blueprint, jsonify, request, session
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

    return jsonify([serialize_product(p, reviews_by_product.get(p["id"], [])) for p in rows])


@products_bp.route("", methods=["POST"])
def create_product():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    category = (data.get("category") or "Electronics").strip()
    description = (data.get("description") or "").strip()

    try:
        price = int(data.get("price", 0))
        mrp = max(price, int(data.get("mrp", price)))
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid price or MRP"}), 400

    if not name or not description or price < 1:
        return jsonify({"error": "Name, description, and a valid price are required"}), 400

    fallback = f"https://placehold.co/600x450/e0e7ff/4f46e5?text={name.replace(' ', '+')}"
    image = (data.get("image") or "").strip() or fallback

    db = get_db()
    cur = db.execute(
        """
        INSERT INTO products
            (name, category, price, mrp, rating, reviews_count, variants_json, image, fallback, description, specs_json, is_custom)
        VALUES (?, ?, ?, ?, 5.0, 1, ?, ?, ?, ?, ?, 1)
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
        ),
    )
    db.commit()
    new_row = db.execute("SELECT * FROM products WHERE id = ?", (cur.lastrowid,)).fetchone()
    return jsonify(serialize_product(new_row, [])), 201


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
        "INSERT INTO reviews (product_id, author, rating, text) VALUES (?, ?, ?, ?)",
        (product_id, author, rating, text),
    )
    db.commit()
    return jsonify({"id": cur.lastrowid, "author": author, "rating": rating, "text": text}), 201
