import base64
import logging
import json
import urllib.parse
from flask import Blueprint, current_app, jsonify, request
from auth_utils import get_current_user, require_seller_or_admin
from config import get_cloudinary_config, is_production_env
from db import (
    MINUTES_CATEGORIES,
    get_db,
    normalize_product_images,
    serialize_product,
    serialize_review,
)
from search import (
    EFFECTIVE_RATING_EXPR,
    REVIEW_STATS_SUBQUERY,
    VISIBILITY_CLAUSE,
    _build_common_filter_clauses,
    _build_order_by,
    _build_postgres_q_parts,
    _build_sqlite_q_parts,
    execute_product_search,
    parse_search_params,
)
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

VALID_DIETARY_TYPES = frozenset({"", "veg", "non_veg"})
VALID_STORE_SECTIONS = frozenset({"mall", "minutes"})
DEFAULT_PRODUCT_CATEGORY = "Fruits & Vegetables"


def _infer_store_section(category):
    return "minutes" if (category or "").strip() in MINUTES_CATEGORIES else "mall"


def _parse_store_section_filter(raw):
    val = (raw or "").strip().lower()
    if val in VALID_STORE_SECTIONS:
        return val
    return ""


def _parse_store_section_value(data, category, existing=None):
    """Validate optional store_section for create/update. Returns (section, error)."""
    if "store_section" in data:
        raw = data.get("store_section")
        if raw is None or (isinstance(raw, str) and raw.strip() == ""):
            if existing is not None and "store_section" in existing.keys() and existing["store_section"]:
                return existing["store_section"], None
            return _infer_store_section(category), None
        if not isinstance(raw, str):
            return None, "Invalid store_section; must be 'mall' or 'minutes'"
        cleaned = raw.strip().lower()
        if cleaned not in VALID_STORE_SECTIONS:
            return None, "Invalid store_section; must be 'mall' or 'minutes'"
        return cleaned, None
    if existing is not None and "store_section" in existing.keys() and existing["store_section"]:
        return existing["store_section"], None
    return _infer_store_section(category), None


def _normalize_bool_int(val, default=0):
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
        if lowered in ("0", "false", "no", "off", ""):
            return 0
    return default


def _parse_grocery_fields(data, existing=None):
    """Parse and validate unit_label, dietary_type, is_perishable, shelf_life_days.

    Returns (fields_dict, error_message).
    """
    keys = existing.keys() if existing is not None else ()

    if "unit_label" in data:
        raw_unit = data.get("unit_label")
        unit_label = "" if raw_unit is None else str(raw_unit).strip()[:40]
    elif existing is not None and "unit_label" in keys:
        unit_label = (existing["unit_label"] or "").strip()[:40]
    else:
        unit_label = ""

    if "dietary_type" in data:
        raw_diet = data.get("dietary_type")
        if raw_diet is None:
            dietary_type = ""
        elif not isinstance(raw_diet, str):
            return None, "Invalid dietary_type; must be '', 'veg', or 'non_veg'"
        else:
            dietary_type = raw_diet.strip().lower()
    elif existing is not None and "dietary_type" in keys:
        dietary_type = (existing["dietary_type"] or "").strip().lower()
    else:
        dietary_type = ""

    if dietary_type not in VALID_DIETARY_TYPES:
        return None, "Invalid dietary_type; must be '', 'veg', or 'non_veg'"

    if "is_perishable" in data:
        is_perishable = _normalize_bool_int(data.get("is_perishable"), default=0)
    elif existing is not None and "is_perishable" in keys and existing["is_perishable"] is not None:
        is_perishable = 1 if existing["is_perishable"] else 0
    else:
        is_perishable = 0

    if "shelf_life_days" in data:
        raw_shelf = data.get("shelf_life_days")
        if raw_shelf in (None, ""):
            shelf_life_days = 0
        elif isinstance(raw_shelf, bool) or isinstance(raw_shelf, float):
            return None, "shelf_life_days must be a non-negative integer"
        else:
            try:
                if isinstance(raw_shelf, str):
                    stripped = raw_shelf.strip()
                    shelf_life_days = 0 if stripped == "" else int(stripped)
                else:
                    shelf_life_days = int(raw_shelf)
            except (TypeError, ValueError):
                return None, "shelf_life_days must be a non-negative integer"
            if shelf_life_days < 0:
                return None, "shelf_life_days cannot be negative"
    elif existing is not None and "shelf_life_days" in keys and existing["shelf_life_days"] is not None:
        shelf_life_days = int(existing["shelf_life_days"])
    else:
        shelf_life_days = 0

    return {
        "unit_label": unit_label,
        "dietary_type": dietary_type,
        "is_perishable": is_perishable,
        "shelf_life_days": shelf_life_days,
    }, None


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


def _fetch_products_with_reviews(db, raw_q="", store_section="", seller_id=None):
    """Load products with seller store names (via JOIN) and batched reviews."""
    section = store_section if store_section in VALID_STORE_SECTIONS else ""
    pg_scores = {}
    if raw_q and db.is_postgres:
        like_pat = f"%{raw_q}%"
        prefix_pat = f"{raw_q}%"
        extra_clauses = []
        params = [raw_q, prefix_pat, like_pat, raw_q, like_pat, like_pat, like_pat, like_pat, like_pat]
        if section:
            extra_clauses.append("p.store_section = ?")
            params.append(section)
        if seller_id is not None:
            extra_clauses.append("p.seller_id = ?")
            params.append(seller_id)
        extra_sql = (" AND " + " AND ".join(extra_clauses)) if extra_clauses else ""
        rows = db.execute(
            f"""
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
            ){extra_sql}
            ORDER BY fts_score DESC, p.is_custom DESC, p.id ASC
            """,
            tuple(params),
        ).fetchall()
        for r in rows:
            pg_scores[r["id"]] = float(r["fts_score"] or 0.0)
    else:
        where_clauses = []
        params = []
        if section:
            where_clauses.append("p.store_section = ?")
            params.append(section)
        if seller_id is not None:
            where_clauses.append("p.seller_id = ?")
            params.append(seller_id)
        where_sql = f"WHERE {' AND '.join(where_clauses)}" if where_clauses else ""
        rows = db.execute(
            f"""
            SELECT p.*, sp.store_name AS seller_store_name
            FROM products p
            LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
            {where_sql}
            ORDER BY p.is_custom DESC, p.id ASC
            """,
            tuple(params),
        ).fetchall()

    reviews_by_product = {}
    if rows:
        product_ids = [r["id"] for r in rows]
        if len(product_ids) <= 500:
            ph = ", ".join("?" for _ in product_ids)
            review_rows = db.execute(
                f"SELECT * FROM reviews WHERE product_id IN ({ph}) ORDER BY created_at DESC, id DESC",
                tuple(product_ids),
            ).fetchall()
        else:
            review_rows = db.execute("SELECT * FROM reviews ORDER BY created_at DESC, id DESC").fetchall()
        current_user = get_current_user()
        for r in review_rows:
            reviews_by_product.setdefault(r["product_id"], []).append(
                serialize_review(r, current_user=current_user)
            )

    items = [serialize_product(p, reviews_by_product.get(p["id"], [])) for p in rows]
    return items, pg_scores


@products_bp.route("/suggestions", methods=["GET"])
def product_suggestions():
    raw_q = (request.args.get("q") or "").strip()
    if len(raw_q) < 2:
        return jsonify([])

    db = get_db()
    store_section = _parse_store_section_filter(request.args.get("store_section"))
    items, pg_scores = _fetch_products_with_reviews(db, raw_q=raw_q, store_section=store_section)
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
    store_section = _parse_store_section_filter(request.args.get("store_section"))
    if store_section:
        rows = db.execute(
            """
            SELECT p.category, p.price, p.seller_id, sp.store_name AS seller_store_name
            FROM products p
            LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
            WHERE p.store_section = ?
            """,
            (store_section,),
        ).fetchall()
    else:
        rows = db.execute(
            """
            SELECT p.category, p.price, p.seller_id, sp.store_name AS seller_store_name
            FROM products p
            LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
            """
        ).fetchall()

    cat_counts = {}
    seller_counts = {}
    store_map = {}
    prices = []
    for r in rows:
        cat = r["category"] or "Uncategorized"
        cat_counts[cat] = cat_counts.get(cat, 0) + 1
        prices.append(int(r["price"] or 0))
        sid = r["seller_id"] if "seller_id" in r.keys() else None
        if sid is not None:
            seller_counts[sid] = seller_counts.get(sid, 0) + 1
            if sid not in store_map and r["seller_store_name"]:
                store_map[sid] = r["seller_store_name"]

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


def _execute_section_product_search(db, filters, store_section, current_user=None):
    """Execute full-text search & facets scoped to a single store_section ('mall' or 'minutes')."""
    import math

    placeholder = "%s" if db.is_postgres else "?"
    q = (filters.get("q") or "").strip()
    sort = filters.get("sort") or ("relevance" if q else "newest")
    page = max(1, int(filters.get("page") or 1))
    per_page = max(1, min(48, int(filters.get("per_page") or 12)))
    offset = (page - 1) * per_page

    if db.is_postgres:
        rel_sql, rel_params, q_where_sql, q_where_params = _build_postgres_q_parts(q)
        clauses, filter_params = _build_common_filter_clauses(
            filters, placeholder=placeholder, include_categories=True, include_non_search=True
        )
        clauses.append(f"p.store_section = {placeholder}")
        where_params = []
        if q_where_sql:
            clauses.append(q_where_sql)
            where_params.extend(q_where_params)
        where_params.extend(filter_params)
        where_params.append(store_section)
        has_q = bool(q)
    else:
        rel_sql, rel_params, q_where_clauses, q_where_params = _build_sqlite_q_parts(q)
        clauses, filter_params = _build_common_filter_clauses(
            filters, placeholder=placeholder, include_categories=True, include_non_search=True
        )
        clauses.append(f"p.store_section = {placeholder}")
        clauses.extend(q_where_clauses)
        where_params = filter_params + [store_section] + q_where_params
        has_q = bool(q.strip())

    where_sql = " AND ".join(clauses)
    order_by = _build_order_by(sort, has_query=has_q)

    count_row = db.execute(
        f"""
        SELECT COUNT(*) AS total
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        LEFT JOIN users u ON u.id = p.seller_id
        LEFT JOIN {REVIEW_STATS_SUBQUERY} ON rev.product_id = p.id
        WHERE {where_sql}
        """,
        tuple(where_params),
    ).fetchone()
    total = int(count_row["total"] or 0) if count_row else 0
    total_pages = math.ceil(total / per_page) if total > 0 else 0

    rows = db.execute(
        f"""
        SELECT p.*,
               sp.store_name AS seller_store_name,
               COALESCE(rev.avg_rating, 0.0) AS live_avg_rating,
               COALESCE(rev.review_count, 0) AS live_review_count,
               {rel_sql} AS relevance
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        LEFT JOIN users u ON u.id = p.seller_id
        LEFT JOIN {REVIEW_STATS_SUBQUERY} ON rev.product_id = p.id
        WHERE {where_sql}
        ORDER BY {order_by}
        LIMIT {placeholder} OFFSET {placeholder}
        """,
        tuple(rel_params + where_params + [per_page, offset]),
    ).fetchall()

    reviews_by_product = {}
    if rows:
        product_ids = [r["id"] for r in rows]
        ph = ", ".join(placeholder for _ in product_ids)
        review_rows = db.execute(
            f"SELECT * FROM reviews WHERE product_id IN ({ph}) ORDER BY created_at DESC, id DESC",
            tuple(product_ids),
        ).fetchall()
        for r in review_rows:
            reviews_by_product.setdefault(r["product_id"], []).append(
                serialize_review(r, current_user=current_user)
            )

    items = [serialize_product(p, reviews_by_product.get(p["id"], [])) for p in rows]

    # Disjunctive category facets scoped to store_section
    all_cat_rows = db.execute(
        f"""
        SELECT DISTINCT p.category
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        LEFT JOIN users u ON u.id = p.seller_id
        WHERE {VISIBILITY_CLAUSE} AND p.store_section = {placeholder}
          AND p.category IS NOT NULL AND p.category != ''
        ORDER BY p.category ASC
        """,
        (store_section,),
    ).fetchall()
    cat_counts = {r["category"]: 0 for r in all_cat_rows}

    if db.is_postgres:
        _r, _rp, q_w_sql, q_w_params = _build_postgres_q_parts(q)
        cat_clauses, cat_f_params = _build_common_filter_clauses(
            filters, placeholder=placeholder, include_categories=False, include_non_search=True
        )
        cat_clauses.append(f"p.store_section = {placeholder}")
        cat_params = []
        if q_w_sql:
            cat_clauses.append(q_w_sql)
            cat_params.extend(q_w_params)
        cat_params.extend(cat_f_params)
        cat_params.append(store_section)
    else:
        _r, _rp, q_w_clauses, q_w_params = _build_sqlite_q_parts(q)
        cat_clauses, cat_f_params = _build_common_filter_clauses(
            filters, placeholder=placeholder, include_categories=False, include_non_search=True
        )
        cat_clauses.append(f"p.store_section = {placeholder}")
        cat_clauses.extend(q_w_clauses)
        cat_params = cat_f_params + [store_section] + q_w_params

    for r in db.execute(
        f"""
        SELECT p.category, COUNT(*) AS cnt
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        LEFT JOIN users u ON u.id = p.seller_id
        LEFT JOIN {REVIEW_STATS_SUBQUERY} ON rev.product_id = p.id
        WHERE {" AND ".join(cat_clauses)}
        GROUP BY p.category
        """,
        tuple(cat_params),
    ).fetchall():
        cat_counts[r["category"] or "Uncategorized"] = int(r["cnt"] or 0)

    categories_facet = [
        {"name": name, "count": count}
        for name, count in sorted(cat_counts.items(), key=lambda x: (-x[1], x[0].lower()))
    ]

    if db.is_postgres:
        _r, _rp, q_b_sql, q_b_params = _build_postgres_q_parts(q)
        base_clauses, _ = _build_common_filter_clauses(
            filters, placeholder=placeholder, include_categories=False, include_non_search=False
        )
        base_clauses.append(f"p.store_section = {placeholder}")
        base_params = []
        if q_b_sql:
            base_clauses.append(q_b_sql)
            base_params.extend(q_b_params)
        base_params.append(store_section)
    else:
        _r, _rp, q_b_clauses, q_b_params = _build_sqlite_q_parts(q)
        base_clauses, _ = _build_common_filter_clauses(
            filters, placeholder=placeholder, include_categories=False, include_non_search=False
        )
        base_clauses.append(f"p.store_section = {placeholder}")
        base_clauses.extend(q_b_clauses)
        base_params = [store_section] + list(q_b_params)

    agg_row = db.execute(
        f"""
        SELECT MIN(p.price) AS min_price,
               MAX(p.price) AS max_price,
               SUM(CASE WHEN {EFFECTIVE_RATING_EXPR} >= 4.0 THEN 1 ELSE 0 END) AS r4,
               SUM(CASE WHEN {EFFECTIVE_RATING_EXPR} >= 3.0 THEN 1 ELSE 0 END) AS r3,
               SUM(CASE WHEN {EFFECTIVE_RATING_EXPR} >= 2.0 THEN 1 ELSE 0 END) AS r2,
               SUM(CASE WHEN {EFFECTIVE_RATING_EXPR} >= 1.0 THEN 1 ELSE 0 END) AS r1,
               SUM(CASE WHEN COALESCE(p.stock, 0) > 0 THEN 1 ELSE 0 END) AS in_stock_count
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        LEFT JOIN users u ON u.id = p.seller_id
        LEFT JOIN {REVIEW_STATS_SUBQUERY} ON rev.product_id = p.id
        WHERE {" AND ".join(base_clauses)}
        """,
        tuple(base_params),
    ).fetchone()

    return {
        "items": items,
        "total": total,
        "page": page,
        "per_page": per_page,
        "total_pages": total_pages,
        "applied_filters": {
            "q": filters["q"],
            "categories": filters["categories"],
            "min_price": filters["min_price"],
            "max_price": filters["max_price"],
            "min_rating": filters["min_rating"],
            "in_stock": filters["in_stock"],
            "sort": filters["sort"],
            "store_section": store_section,
        },
        "facets": {
            "categories": categories_facet,
            "price_range": {
                "min": int(agg_row["min_price"]) if agg_row and agg_row["min_price"] is not None else 0,
                "max": int(agg_row["max_price"]) if agg_row and agg_row["max_price"] is not None else 0,
            },
            "ratings": {
                "4": int(agg_row["r4"] or 0) if agg_row else 0,
                "3": int(agg_row["r3"] or 0) if agg_row else 0,
                "2": int(agg_row["r2"] or 0) if agg_row else 0,
                "1": int(agg_row["r1"] or 0) if agg_row else 0,
            },
            "in_stock_count": int(agg_row["in_stock_count"] or 0) if agg_row else 0,
        },
    }


@products_bp.route("/search", methods=["GET"])
def search_products():
    """Full-text search with disjunctive faceted filtering and pagination."""
    filters, err = parse_search_params(request.args)
    if err:
        return jsonify({"error": err}), 400
    db = get_db()
    current_user = get_current_user()
    store_section = _parse_store_section_filter(request.args.get("store_section"))
    if store_section:
        payload = _execute_section_product_search(db, filters, store_section, current_user=current_user)
    else:
        payload = execute_product_search(db, filters, current_user=current_user)
    return jsonify(payload)


@products_bp.route("", methods=["GET"])
def list_products():
    db = get_db()
    raw_q = (request.args.get("q") or "").strip()
    store_section = _parse_store_section_filter(request.args.get("store_section"))

    seller_id_filter = None
    if (request.args.get("mine") or "").strip() == "1":
        user = get_current_user()
        if not user:
            return jsonify({"error": "Authentication required"}), 401
        if (user["role"] or "customer") != "admin":
            seller_id_filter = user["id"]

    raw_seller_id = (request.args.get("seller_id") or "").strip()
    parsed_seller_id = None
    if raw_seller_id:
        try:
            parsed_seller_id = int(raw_seller_id)
        except ValueError:
            parsed_seller_id = None

    if parsed_seller_id is not None and seller_id_filter is None:
        seller_id_filter = parsed_seller_id

    items, pg_scores = _fetch_products_with_reviews(
        db, raw_q=raw_q, store_section=store_section, seller_id=seller_id_filter
    )

    if parsed_seller_id is not None:
        items = [p for p in items if p.get("seller_id") == parsed_seller_id]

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
    data = _get_json_dict()
    if data is None:
        return jsonify({"error": "Invalid JSON body"}), 400
    name = str(data.get("name") or "").strip()
    category = str(data.get("category") or DEFAULT_PRODUCT_CATEGORY).strip()
    description = str(data.get("description") or "").strip()
    brand = str(data.get("brand") or "Independent").strip() or "Independent"
    tags = str(data.get("tags") or category).strip() or category
    parsed_delivery = _parse_strict_int(data.get("delivery_days", 3))
    delivery_days = max(1, min(7, parsed_delivery)) if parsed_delivery is not None else 3

    price = _parse_strict_int(data.get("price", 0))
    if price is None:
        return jsonify({"error": "Invalid price or MRP"}), 400
    if "mrp" in data and data.get("mrp") not in (None, ""):
        parsed_mrp = _parse_strict_int(data.get("mrp"))
        if parsed_mrp is None:
            return jsonify({"error": "Invalid price or MRP"}), 400
        mrp = max(price, parsed_mrp)
    else:
        mrp = price

    raw_stock = data.get("stock", 15)
    if raw_stock in (None, ""):
        stock = 15
    else:
        parsed_stock = _parse_strict_int(raw_stock)
        if parsed_stock is None:
            return jsonify({"error": "Invalid stock quantity"}), 400
        stock = max(0, parsed_stock)

    if not name or not description or price < 1:
        return jsonify({"error": "Name, description, and a valid price are required"}), 400

    grocery_fields, grocery_err = _parse_grocery_fields(data)
    if grocery_err:
        return jsonify({"error": grocery_err}), 400

    store_section, section_err = _parse_store_section_value(data, category)
    if section_err:
        return jsonify({"error": section_err}), 400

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
            (name, category, price, mrp, rating, reviews_count, variants_json, image, images, fallback, description, specs_json, is_custom, brand, delivery_days, badge, bought_label, tags, stock, seller_id, unit_label, dietary_type, is_perishable, shelf_life_days, store_section)
        VALUES (?, ?, ?, ?, 5.0, 1, ?, ?, ?, ?, ?, ?, 1, ?, ?, 'New Arrival', '', ?, ?, ?, ?, ?, ?, ?, ?)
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
            grocery_fields["unit_label"],
            grocery_fields["dietary_type"],
            grocery_fields["is_perishable"],
            grocery_fields["shelf_life_days"],
            store_section,
        ),
    )
    new_id = cur.fetchone()["id"]
    db.commit()
    new_row = db.execute(
        """
        SELECT p.*, sp.store_name AS seller_store_name
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        WHERE p.id = ?
        """,
        (new_id,),
    ).fetchone()
    return jsonify(serialize_product(new_row, [])), 201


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

    data = _get_json_dict()
    if data is None:
        return jsonify({"error": "Invalid JSON body"}), 400
    name = (data.get("name") if "name" in data else existing["name"])
    name = str(name or "").strip()
    category = str((data.get("category") if "category" in data else existing["category"]) or DEFAULT_PRODUCT_CATEGORY).strip()
    brand = str((data.get("brand") if "brand" in data else existing["brand"]) or "Independent").strip()
    description = str((data.get("description") if "description" in data else existing["description"]) or "").strip()
    tags = str((data.get("tags") if "tags" in data else existing["tags"]) or category).strip()

    if "price" in data:
        price = _parse_strict_int(data.get("price"))
        if price is None:
            return jsonify({"error": "Invalid price or MRP"}), 400
    else:
        price = int(existing["price"])
    if "mrp" in data and data.get("mrp") not in (None, ""):
        parsed_mrp = _parse_strict_int(data.get("mrp"))
        if parsed_mrp is None:
            return jsonify({"error": "Invalid price or MRP"}), 400
        mrp = max(price, parsed_mrp)
    else:
        mrp = max(price, int(existing["mrp"]))

    existing_stock = existing["stock"] if "stock" in existing.keys() and existing["stock"] is not None else 15
    raw_stock = data.get("stock", existing_stock)
    if raw_stock in (None, ""):
        stock = existing_stock
    else:
        stock = _parse_strict_int(raw_stock)
        if stock is None:
            return jsonify({"error": "Invalid stock quantity"}), 400

    if stock < 0:
        return jsonify({"error": "Stock cannot be negative"}), 400

    try:
        delivery_days = max(1, min(7, int(data.get("delivery_days", existing["delivery_days"] or 3))))
    except (TypeError, ValueError):
        delivery_days = existing["delivery_days"] or 3

    if not name or not description or price < 1:
        return jsonify({"error": "Name, description, and a valid price are required"}), 400

    grocery_fields, grocery_err = _parse_grocery_fields(data, existing=existing)
    if grocery_err:
        return jsonify({"error": grocery_err}), 400

    store_section, section_err = _parse_store_section_value(data, category, existing=existing)
    if section_err:
        return jsonify({"error": section_err}), 400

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
            delivery_days = ?, tags = ?, image = ?, images = ?, description = ?, variants_json = ?,
            unit_label = ?, dietary_type = ?, is_perishable = ?, shelf_life_days = ?, store_section = ?
        WHERE id = ?
        """,
        (
            name,
            category,
            brand,
            price,
            mrp,
            stock,
            delivery_days,
            tags,
            image,
            json.dumps(images),
            description,
            variants_json,
            grocery_fields["unit_label"],
            grocery_fields["dietary_type"],
            grocery_fields["is_perishable"],
            grocery_fields["shelf_life_days"],
            store_section,
            product_id,
        ),
    )
    db.commit()

    updated = db.execute(
        """
        SELECT p.*, sp.store_name AS seller_store_name
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        WHERE p.id = ?
        """,
        (product_id,),
    ).fetchone()
    review_rows = db.execute("SELECT * FROM reviews WHERE product_id = ? ORDER BY created_at DESC, id DESC", (product_id,)).fetchall()
    reviews_list = [serialize_review(r, current_user=user) for r in review_rows]
    return jsonify(serialize_product(updated, reviews_list))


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
