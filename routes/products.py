import base64
import logging
import json
import urllib.parse
from flask import Blueprint, current_app, jsonify, request
from auth_utils import get_current_user, require_seller_or_admin
from config import get_cloudinary_config, is_production_env
from db import get_db, get_seller_store_map, normalize_product_images, serialize_product, serialize_review
from search import execute_product_search, parse_search_params
from services.media import (
    ALLOWED_IMAGE_MIMES,
    MAX_BATCH_FILES,
    MAX_IMAGE_BYTES,
    CloudinaryConfigError,
    CloudinaryUploadError,
    detect_image_mime as _detect_image_mime,
    save_image_locally,
    upload_bytes_to_cloudinary,
    validate_image_file,
)

logger = logging.getLogger(__name__)


def _is_safe_image_url(url):
    """Allow only http(s) URLs or local /uploads/ paths."""
    if not url:
        return True
    parsed = urllib.parse.urlparse(url)
    if parsed.scheme in ("http", "https") and parsed.netloc:
        return True
    return not parsed.scheme and not parsed.netloc and url.startswith("/uploads/")


def _default_upload_to_cloudinary(data_uri, cloud_name, api_key, api_secret, folder="shopease/products"):
    """Legacy-signature wrapper delegating to the official Cloudinary SDK."""
    raw_b64 = data_uri.split(",", 1)[1] if "," in data_uri else data_uri
    raw = base64.b64decode(raw_b64)
    return upload_bytes_to_cloudinary(raw, folder=folder)


_upload_to_cloudinary = _default_upload_to_cloudinary

products_bp = Blueprint("products", __name__, url_prefix="/api/products")


def _score_product_match(product, tokens, raw_q_lower):
    """Score a product dict for SQLite/Python tokenized full-text relevance."""
    name_l = (product.get("name") or "").lower()
    cat_l = (product.get("category") or "").lower()
    desc_l = (product.get("description") or "").lower()
    brand_l = (product.get("brand") or "").lower()
    store_l = (product.get("seller_store_name") or "").lower()
    tags_l = (product.get("tags") or "").lower()
    combined = f"{name_l} {cat_l} {desc_l} {brand_l} {store_l} {tags_l}"

    for tok in tokens:
        if tok not in combined:
            return None

    score = 0.0
    if name_l.startswith(raw_q_lower):
        score += 20.0
    if raw_q_lower in name_l:
        score += 10.0
    for tok in tokens:
        if tok in name_l:
            score += 5.0
        if tok in cat_l:
            score += 2.5
        if tok in brand_l or tok in store_l:
            score += 2.0
        if tok in tags_l:
            score += 1.5
        if tok in desc_l:
            score += 1.0
    return score


def _fetch_products_with_reviews(db, raw_q=""):
    """Load products with seller store names and reviews, using Postgres FTS ranking when applicable."""
    pg_scores = {}
    if raw_q and db.is_postgres:
        like_pat = f"%{raw_q}%"
        prefix_pat = f"{raw_q}%"
        rows = db.execute(
            """
            SELECT p.*,
                   sp.store_name AS seller_store_name,
                   (
                       ts_rank(
                           setweight(to_tsvector('english', coalesce(p.name, '')), 'A') ||
                           setweight(to_tsvector('english', coalesce(p.category, '')), 'B') ||
                           setweight(to_tsvector('english', coalesce(p.description, '')), 'C'),
                           websearch_to_tsquery('english', ?)
                       )
                       + CASE WHEN lower(p.name) LIKE lower(?) THEN 1.5
                              WHEN lower(p.name) LIKE lower(?) THEN 0.8
                              ELSE 0.0 END
                   ) AS fts_score
            FROM products p
            LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
            WHERE (
                to_tsvector('english', coalesce(p.name, '') || ' ' || coalesce(p.category, '') || ' ' || coalesce(p.description, ''))
                @@ websearch_to_tsquery('english', ?)
                OR p.name ILIKE ?
                OR p.category ILIKE ?
                OR p.description ILIKE ?
                OR p.brand ILIKE ?
                OR COALESCE(sp.store_name, 'ShopEase Official') ILIKE ?
            )
            ORDER BY fts_score DESC, p.is_custom DESC, p.id ASC
            """,
            (raw_q, prefix_pat, like_pat, raw_q, like_pat, like_pat, like_pat, like_pat, like_pat),
        ).fetchall()
        for r in rows:
            pg_scores[r["id"]] = float(r["fts_score"] or 0.0)
    else:
        rows = db.execute("SELECT * FROM products ORDER BY is_custom DESC, id ASC").fetchall()

    review_rows = db.execute("SELECT * FROM reviews ORDER BY created_at DESC, id DESC").fetchall()
    current_user = get_current_user()
    reviews_by_product = {}
    for r in review_rows:
        reviews_by_product.setdefault(r["product_id"], []).append(
            serialize_review(r, current_user=current_user)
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
    return items, pg_scores


@products_bp.route("/suggestions", methods=["GET"])
def product_suggestions():
    raw_q = (request.args.get("q") or "").strip()
    if len(raw_q) < 2:
        return jsonify([])

    db = get_db()
    items, pg_scores = _fetch_products_with_reviews(db, raw_q=raw_q)
    raw_q_lower = raw_q.lower()
    tokens = [t for t in raw_q_lower.split() if t]

    scored = []
    for p in items:
        if db.is_postgres:
            score = pg_scores.get(p["id"], 0.0)
        else:
            score = _score_product_match(p, tokens, raw_q_lower)
            if score is None:
                continue
        scored.append((score, p))

    scored.sort(key=lambda pair: (pair[0], pair[1]["avg_rating"], pair[1]["review_count"]), reverse=True)
    top = [
        {
            "id": p["id"],
            "title": p["name"],
            "name": p["name"],
            "category": p["category"],
            "price": p["price"],
            "image": p["image"],
            "fallback": p["fallback"],
            "avg_rating": p["avg_rating"],
            "seller_store_name": p["seller_store_name"],
        }
        for _score, p in scored[:6]
    ]
    return jsonify(top)


@products_bp.route("/facets", methods=["GET"])
def product_facets():
    db = get_db()
    rows = db.execute("SELECT category, price, seller_id FROM products").fetchall()
    store_map = get_seller_store_map(db)

    cat_counts = {}
    seller_counts = {}
    prices = []
    for r in rows:
        cat = r["category"] or "Uncategorized"
        cat_counts[cat] = cat_counts.get(cat, 0) + 1
        prices.append(int(r["price"] or 0))
        sid = r["seller_id"] if "seller_id" in r.keys() else None
        if sid is not None:
            seller_counts[sid] = seller_counts.get(sid, 0) + 1

    categories = [{"name": name, "count": count} for name, count in sorted(cat_counts.items())]
    sellers = [
        {
            "seller_id": sid,
            "store_name": store_map.get(sid) or "ShopEase Official",
            "count": count,
        }
        for sid, count in sorted(seller_counts.items(), key=lambda x: (-x[1], store_map.get(x[0]) or ""))
    ]
    price_range = {
        "min": min(prices) if prices else 0,
        "max": max(prices) if prices else 0,
    }
    return jsonify({"categories": categories, "price_range": price_range, "sellers": sellers})


@products_bp.route("/search", methods=["GET"])
def search_products():
    """Full-text search with disjunctive faceted filtering and pagination."""
    filters, err = parse_search_params(request.args)
    if err:
        return jsonify({"error": err}), 400
    db = get_db()
    current_user = get_current_user()
    payload = execute_product_search(db, filters, current_user=current_user)
    return jsonify(payload)


@products_bp.route("", methods=["GET"])
def list_products():
    db = get_db()
    raw_q = (request.args.get("q") or "").strip()
    items, pg_scores = _fetch_products_with_reviews(db, raw_q=raw_q)

    if (request.args.get("mine") or "").strip() == "1":
        user = get_current_user()
        if not user:
            return jsonify({"error": "Authentication required"}), 401
        if (user["role"] or "customer") != "admin":
            items = [p for p in items if p.get("seller_id") == user["id"]]

    scores_by_id = {}
    if raw_q:
        if db.is_postgres:
            scores_by_id = pg_scores
        else:
            q_lower = raw_q.lower()
            tokens = [t for t in q_lower.split() if t]
            matched = []
            for p in items:
                score = _score_product_match(p, tokens, q_lower)
                if score is not None:
                    scores_by_id[p["id"]] = score
                    matched.append(p)
            items = matched

    category = (request.args.get("category") or "").strip()
    brand = (request.args.get("brand") or "").strip()
    sort = (request.args.get("sort") or "").strip().lower()
    in_stock = (request.args.get("in_stock") or "").strip().lower()

    if category and category.lower() != "all":
        wanted_cats = {c.strip().lower() for c in category.split(",") if c.strip() and c.strip().lower() != "all"}
        if wanted_cats:
            items = [p for p in items if p["category"].lower() in wanted_cats]
    if brand:
        brands = {b.strip().lower() for b in brand.split(",") if b.strip()}
        items = [p for p in items if p["brand"].lower() in brands]
    if in_stock in ("1", "true", "yes", "on"):
        items = [p for p in items if int(p.get("stock") or 0) > 0]

    raw_seller_id = (request.args.get("seller_id") or "").strip()
    if raw_seller_id:
        try:
            sid = int(raw_seller_id)
            items = [p for p in items if p.get("seller_id") == sid]
        except ValueError:
            pass

    raw_min_p = request.args.get("min_price")
    if raw_min_p is not None and raw_min_p.strip() != "":
        try:
            min_p = float(raw_min_p)
            items = [p for p in items if p["price"] >= min_p]
        except ValueError:
            pass

    raw_max_p = request.args.get("max_price")
    if raw_max_p is not None and raw_max_p.strip() != "":
        try:
            max_p = float(raw_max_p)
            items = [p for p in items if p["price"] <= max_p]
        except ValueError:
            pass

    raw_min_r = request.args.get("min_rating")
    if raw_min_r is not None and raw_min_r.strip() != "":
        try:
            min_r = float(raw_min_r)
            if min_r > 0:
                items = [p for p in items if float(p.get("avg_rating") or 0.0) >= min_r]
        except ValueError:
            pass

    raw_max_d = request.args.get("max_delivery_days")
    if raw_max_d is not None and raw_max_d.strip() != "":
        try:
            max_d = int(raw_max_d)
            items = [p for p in items if p["deliveryDays"] <= max_d]
        except ValueError:
            pass

    effective_sort = sort or ("relevance" if raw_q else "")
    if effective_sort == "relevance" and raw_q:
        items.sort(key=lambda p: (scores_by_id.get(p["id"], 0.0), p["avg_rating"], p["review_count"]), reverse=True)
    elif effective_sort == "newest":
        items.sort(key=lambda p: p["id"], reverse=True)
    elif effective_sort in ("price_asc", "price-asc"):
        items.sort(key=lambda p: p["price"])
    elif effective_sort in ("price_desc", "price-desc"):
        items.sort(key=lambda p: p["price"], reverse=True)
    elif effective_sort in ("rating_desc", "rating"):
        items.sort(key=lambda p: (float(p.get("avg_rating") or 0.0), int(p.get("review_count") or 0)), reverse=True)
    elif effective_sort == "discount":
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
    has_images_field = "images" in data
    raw_images_list = normalize_product_images(None, data.get("images")) if has_images_field else []
    raw_primary = (data.get("image") or "").strip()

    if has_images_field and raw_images_list:
        images = raw_images_list
        image = images[0]
    else:
        image = raw_primary or fallback
        images = normalize_product_images(image, None)

    for u in images:
        if not _is_safe_image_url(u):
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
            (name, category, price, mrp, rating, reviews_count, variants_json, image, images, fallback, description, specs_json, is_custom, brand, delivery_days, badge, bought_label, tags, stock, seller_id)
        VALUES (?, ?, ?, ?, 5.0, 1, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'New Arrival', '', ?, ?, ?)
        RETURNING id
        """,
        (
            name,
            category,
            price,
            mrp,
            json.dumps(variants),
            image,
            json.dumps(images),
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


@products_bp.route("/<int:product_id>", methods=["PUT", "PATCH"])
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
    existing_images_raw = existing["images"] if "images" in existing.keys() else None
    has_images_field = "images" in data
    has_image_field = "image" in data

    if has_images_field:
        parsed_images = normalize_product_images(None, data.get("images"))
        if parsed_images:
            images = parsed_images
            image = images[0]
        else:
            raw_single = (data.get("image") or "").strip() if has_image_field else ""
            image = raw_single or fallback
            images = normalize_product_images(image, None)
    elif has_image_field:
        image = (data.get("image") or "").strip() or fallback
        images = normalize_product_images(image, None)
    else:
        image = existing["image"]
        images = normalize_product_images(image, existing_images_raw)

    for u in images:
        if not _is_safe_image_url(u):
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
            delivery_days = ?, tags = ?, image = ?, images = ?, description = ?, variants_json = ?
        WHERE id = ?
        """,
        (name, category, brand, price, mrp, stock, delivery_days, tags, image, json.dumps(images), description, variants_json, product_id),
    )
    db.commit()

    updated = db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    review_rows = db.execute("SELECT * FROM reviews WHERE product_id = ? ORDER BY created_at DESC, id DESC", (product_id,)).fetchall()
    reviews_list = [serialize_review(r, current_user=user) for r in review_rows]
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


def _save_uploaded_image_file(file_obj, folder="shopease/products"):
    """Validate and upload a single Werkzeug FileStorage image.

    Returns (url, provider, error_msg, http_status).
    Never falls back to local disk in production (Render / PRODUCTION=1).
    """
    raw, detected_mime, val_err = validate_image_file(file_obj)
    if val_err:
        return None, None, val_err[0], val_err[1]

    cld = get_cloudinary_config()
    if cld["enabled"]:
        try:
            if _upload_to_cloudinary is not _default_upload_to_cloudinary:
                encoded = base64.b64encode(raw).decode("ascii")
                data_uri = f"data:{detected_mime};base64,{encoded}"
                secure_url = _upload_to_cloudinary(
                    data_uri, cld["cloud_name"], cld["api_key"], cld["api_secret"], folder=folder
                )
            else:
                secure_url = upload_bytes_to_cloudinary(raw, folder=folder)
        except CloudinaryConfigError as exc:
            logger.error("Cloudinary config error: %s", exc)
            return None, None, str(exc), exc.status
        except CloudinaryUploadError as exc:
            return None, None, str(exc), exc.status
        except Exception as exc:
            logger.exception("Unexpected Cloudinary upload error: %s", exc)
            return None, None, f"Cloudinary rejected the file: {str(exc)[:180]}", 502
        return secure_url, "cloudinary", None, 200

    if is_production_env():
        return (
            None,
            None,
            "Cloudinary is not configured on the server. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.",
            503,
        )

    url = save_image_locally(raw, detected_mime, current_app.static_folder)
    return url, "local", None, 200


@products_bp.route("/upload-image", methods=["POST"])
@require_seller_or_admin
def upload_product_image():
    file_obj = request.files.get("image") or request.files.get("file")
    url, provider, err_msg, status = _save_uploaded_image_file(file_obj)
    if err_msg:
        return jsonify({"error": err_msg}), status
    return jsonify({"url": url, "provider": provider})


@products_bp.route("/upload-images", methods=["POST"])
@require_seller_or_admin
def upload_product_images():
    files = (
        request.files.getlist("images")
        or request.files.getlist("files")
        or request.files.getlist("image")
        or request.files.getlist("file")
    )
    files = [f for f in files if f and (f.filename or "").strip()]
    if not files:
        return jsonify({"error": "No image files provided", "urls": [], "failed": []}), 400
    if len(files) > MAX_BATCH_FILES:
        return jsonify({"error": f"Maximum {MAX_BATCH_FILES} images can be uploaded at once", "urls": [], "failed": []}), 400

    if not get_cloudinary_config()["enabled"] and is_production_env():
        return jsonify(
            {
                "error": "Cloudinary is not configured on the server. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.",
                "urls": [],
                "failed": [{"filename": f.filename, "error": "Cloudinary is not configured on the server."} for f in files],
            }
        ), 503

    urls = []
    failed = []
    last_status = 400
    provider = "cloudinary" if get_cloudinary_config()["enabled"] else "local"

    for file_obj in files:
        url, prov, err_msg, status = _save_uploaded_image_file(file_obj)
        if err_msg:
            failed.append({"filename": file_obj.filename, "error": err_msg})
            last_status = status
        else:
            urls.append(url)
            provider = prov

    if not urls:
        return jsonify(
            {
                "error": failed[0]["error"] if failed else "All uploads failed",
                "urls": [],
                "failed": failed,
            }
        ), last_status

    return jsonify({"urls": urls, "failed": failed, "provider": provider})
