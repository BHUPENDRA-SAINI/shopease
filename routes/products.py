import base64
import hashlib
import json
import os
import time
import urllib.error
import urllib.parse
import urllib.request
import uuid
from flask import Blueprint, current_app, jsonify, request, session
from auth_utils import get_current_user, require_seller_or_admin
from config import get_cloudinary_config
from db import get_db, get_seller_store_map, serialize_product

ALLOWED_IMAGE_MIMES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
}
MAX_IMAGE_BYTES = 5 * 1024 * 1024


def _detect_image_mime(raw):
    """Detect real image MIME type from magic bytes."""
    if raw.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if raw.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    return None


def _is_safe_image_url(url):
    """Allow only http(s) URLs or local /uploads/ paths."""
    if not url:
        return True
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme in ("http", "https") and parsed.netloc:
        return True
    return not parsed.scheme and not parsed.netloc and url.startswith("/uploads/")


def _upload_to_cloudinary(data_uri, cloud_name, api_key, api_secret, folder="shopease/products"):
    """Upload a base64 data URI to Cloudinary using signed stdlib POST request."""
    timestamp = str(int(time.time()))
    sig_payload = f"folder={folder}&timestamp={timestamp}{api_secret}".encode("utf-8")
    signature = hashlib.sha1(sig_payload).hexdigest()

    form_data = urllib.parse.urlencode(
        {
            "file": data_uri,
            "api_key": api_key,
            "folder": folder,
            "timestamp": timestamp,
            "signature": signature,
        }
    ).encode("utf-8")

    url = f"https://api.cloudinary.com/v1_1/{cloud_name}/image/upload"
    req = urllib.request.Request(
        url,
        data=form_data,
        method="POST",
        headers={"Content-Type": "application/x-www-form-urlencoded"},
    )
    with urllib.request.urlopen(req, timeout=20) as resp:
        body = json.loads(resp.read().decode("utf-8"))
    return body["secure_url"]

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

    store_map = get_seller_store_map(db)
    items = [
        serialize_product(
            p,
            reviews_by_product.get(p["id"], []),
            seller_store_name=store_map.get(p["seller_id"]) if "seller_id" in p.keys() else None,
        )
        for p in rows
    ]

    if (request.args.get("mine") or "").strip() == "1":
        user = get_current_user()
        if not user:
            return jsonify({"error": "Authentication required"}), 401
        if (user["role"] or "customer") != "admin":
            items = [p for p in items if p.get("seller_id") == user["id"]]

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
@require_seller_or_admin
def create_product():
    user = get_current_user()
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
    if not _is_safe_image_url(image):
        return jsonify({"error": "Image URL must be http(s) or a local /uploads/ path"}), 400
    raw_variants = data.get("variants")
    if isinstance(raw_variants, str) and raw_variants.strip():
        variants = [v.strip() for v in raw_variants.split(",") if v.strip()] or ["Standard"]
    elif isinstance(raw_variants, (list, dict)) and raw_variants:
        variants = raw_variants
    else:
        variants = ["Standard"]

    db = get_db()
    cur = db.execute(
        """
        INSERT INTO products
            (name, category, price, mrp, rating, reviews_count, variants_json, image, fallback, description, specs_json, is_custom, brand, delivery_days, badge, bought_label, tags, stock, seller_id)
        VALUES (?, ?, ?, ?, 5.0, 1, ?, ?, ?, ?, ?, 1, ?, ?, 'New Arrival', '', ?, ?, ?)
        RETURNING id
        """,
        (
            name,
            category,
            price,
            mrp,
            json.dumps(variants),
            image,
            fallback,
            description,
            json.dumps(["Seller Verified Item", "7-Day Replacement", "Fast Shipping"]),
            brand,
            delivery_days,
            tags,
            stock,
            user["id"],
        ),
    )
    new_id = cur.fetchone()["id"]
    db.commit()
    new_row = db.execute("SELECT * FROM products WHERE id = ?", (new_id,)).fetchone()
    store_map = get_seller_store_map(db)
    return jsonify(serialize_product(new_row, [], seller_store_name=store_map.get(user["id"]))), 201


@products_bp.route("/<int:product_id>", methods=["PUT"])
@require_seller_or_admin
def update_product(product_id):
    user = get_current_user()
    db = get_db()
    existing = db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    if not existing:
        return jsonify({"error": "Product not found"}), 404
    existing_seller_id = existing["seller_id"] if "seller_id" in existing.keys() else None
    if (user["role"] or "customer") != "admin" and existing_seller_id != user["id"]:
        return jsonify({"error": "You can only edit your own products"}), 403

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
    if not _is_safe_image_url(image):
        return jsonify({"error": "Image URL must be http(s) or a local /uploads/ path"}), 400
    if "variants" in data:
        raw_variants = data.get("variants")
        if isinstance(raw_variants, str) and raw_variants.strip():
            variants_json = json.dumps([v.strip() for v in raw_variants.split(",") if v.strip()] or ["Standard"])
        elif isinstance(raw_variants, (list, dict)) and raw_variants:
            variants_json = json.dumps(raw_variants)
        else:
            variants_json = existing["variants_json"]
    else:
        variants_json = existing["variants_json"]

    db.execute(
        """
        UPDATE products
        SET name = ?, category = ?, brand = ?, price = ?, mrp = ?, stock = ?,
            delivery_days = ?, tags = ?, image = ?, description = ?, variants_json = ?
        WHERE id = ?
        """,
        (name, category, brand, price, mrp, stock, delivery_days, tags, image, description, variants_json, product_id),
    )
    db.commit()

    updated = db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    review_rows = db.execute("SELECT * FROM reviews WHERE product_id = ? ORDER BY id DESC", (product_id,)).fetchall()
    reviews_list = [{"id": r["id"], "author": r["author"], "rating": r["rating"], "text": r["text"]} for r in review_rows]
    store_map = get_seller_store_map(db)
    return jsonify(
        serialize_product(
            updated,
            reviews_list,
            seller_store_name=store_map.get(updated["seller_id"]) if "seller_id" in updated.keys() else None,
        )
    )


@products_bp.route("/<int:product_id>", methods=["DELETE"])
@require_seller_or_admin
def delete_product(product_id):
    user = get_current_user()
    db = get_db()
    existing = db.execute("SELECT id, seller_id FROM products WHERE id = ?", (product_id,)).fetchone()
    if not existing:
        return jsonify({"error": "Product not found"}), 404
    existing_seller_id = existing["seller_id"] if "seller_id" in existing.keys() else None
    if (user["role"] or "customer") != "admin" and existing_seller_id != user["id"]:
        return jsonify({"error": "You can only delete your own products"}), 403

    db.execute("DELETE FROM products WHERE id = ?", (product_id,))
    db.commit()
    return jsonify({"ok": True, "id": product_id})


@products_bp.route("/upload-image", methods=["POST"])
@require_seller_or_admin
def upload_product_image():
    file_obj = request.files.get("image")
    if not file_obj or not file_obj.filename:
        return jsonify({"error": "No image file provided"}), 400

    mimetype = (file_obj.mimetype or "").strip().lower()
    if mimetype not in ALLOWED_IMAGE_MIMES:
        return jsonify({"error": "Only JPEG, PNG, WebP, or GIF images are allowed"}), 400

    raw = file_obj.read()
    if not raw:
        return jsonify({"error": "Uploaded file is empty"}), 400
    if len(raw) > MAX_IMAGE_BYTES:
        return jsonify({"error": "Image must be 5MB or smaller"}), 400
    detected_mime = _detect_image_mime(raw)
    if not detected_mime or detected_mime not in ALLOWED_IMAGE_MIMES:
        return jsonify({"error": "File contents are not a valid JPEG, PNG, WebP, or GIF image"}), 400
    mimetype = detected_mime

    cld = get_cloudinary_config()
    if cld["enabled"]:
        encoded = base64.b64encode(raw).decode("ascii")
        data_uri = f"data:{mimetype};base64,{encoded}"
        try:
            secure_url = _upload_to_cloudinary(
                data_uri, cld["cloud_name"], cld["api_key"], cld["api_secret"]
            )
        except (urllib.error.URLError, urllib.error.HTTPError, KeyError, ValueError, OSError):
            return jsonify({"error": "Image upload to Cloudinary failed"}), 502
        return jsonify({"url": secure_url, "provider": "cloudinary"})

    ext = ALLOWED_IMAGE_MIMES[mimetype]
    filename = f"{uuid.uuid4().hex}{ext}"
    upload_dir = os.path.join(current_app.static_folder, "uploads")
    os.makedirs(upload_dir, exist_ok=True)
    with open(os.path.join(upload_dir, filename), "wb") as out:
        out.write(raw)
    return jsonify({"url": f"/uploads/{filename}", "provider": "local"})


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
