"""Dual-dialect full-text search & faceted filtering module for ShopEase.

Supports:
- PostgreSQL (production/Render via psycopg v3): weighted GIN tsvector +
  websearch_to_tsquery + ts_rank_cd + parameterized ILIKE prefix/substring fallback.
- SQLite (local dev & pytest): parameterized tokenized LOWER(...) LIKE ? with
  CASE-based numeric relevance ranking.

All SQL builders keep wildcards inside bound parameters (never unescaped '%' in
raw SQL strings) and enforce multi-vendor visibility rules so unapproved,
rejected, or suspended sellers' products never leak into results or facets.
"""

import math
from db import serialize_product, serialize_review

MAX_SQLITE_TOKENS = 6
ALLOWED_SORTS = frozenset(
    {"relevance", "newest", "price_asc", "price_desc", "rating_desc", "featured", "discount"}
)
SORT_ALIASES = {
    "price-asc": "price_asc",
    "price-desc": "price_desc",
    "rating": "rating_desc",
}
TRUTHY_VALUES = frozenset({"1", "true", "yes", "on"})

# Weighted tsvector expression matching idx_products_fts in db.py
PG_SEARCH_VECTOR = (
    "(setweight(to_tsvector('english', coalesce(p.name, '')), 'A') || "
    "setweight(to_tsvector('english', coalesce(p.category, '') || ' ' || "
    "coalesce(p.brand, '') || ' ' || coalesce(p.tags, '')), 'B') || "
    "setweight(to_tsvector('english', coalesce(p.description, '')), 'C'))"
)

# Products are visible only if owned by official/unassigned seller, an admin,
# or a seller whose seller_profiles.status is 'approved'.
VISIBILITY_CLAUSE = "(p.seller_id IS NULL OR sp.status = 'approved' OR u.role = 'admin')"

# Effective rating uses live verified reviews when present, falls back to seeded
# product ratings when p.reviews_count > 0, and stays 0.0 for newly created unreviewed items.
EFFECTIVE_RATING_EXPR = (
    "(CASE WHEN COALESCE(rev.review_count, 0) > 0 THEN rev.avg_rating "
    "WHEN COALESCE(p.is_custom, 0) = 0 AND COALESCE(p.reviews_count, 0) > 0 THEN COALESCE(p.rating, 0.0) "
    "ELSE 0.0 END)"
)

# Aggregated live review stats subquery (portable across Postgres & SQLite)
REVIEW_STATS_SUBQUERY = """(
    SELECT product_id,
           AVG(rating) AS avg_rating,
           COUNT(*) AS review_count
    FROM reviews
    GROUP BY product_id
) rev"""


def escape_like(value):
    """Escape SQL LIKE/ILIKE metacharacters so user input matches literally."""
    return value.replace("\\", "\\\\").replace("%", "\\%").replace("_", "\\_")


def tokenize_query(raw_q, max_tokens=MAX_SQLITE_TOKENS):
    """Split a raw query string into up to max_tokens normalized tokens."""
    if not raw_q:
        return []
    return [tok for tok in raw_q.strip().lower().split() if tok][:max_tokens]


def parse_search_params(args):
    """Validate and normalize query parameters for GET /api/products/search.

    Returns (filters_dict, error_message). On error, filters_dict is None.
    """
    q = (args.get("q") or "").strip()

    raw_category = (args.get("category") or "").strip()
    categories = []
    seen_cats = set()
    if raw_category:
        for part in raw_category.split(","):
            cat = part.strip()
            if cat and cat.lower() != "all" and cat.lower() not in seen_cats:
                seen_cats.add(cat.lower())
                categories.append(cat)

    min_price = None
    raw_min_p = args.get("min_price")
    if raw_min_p is not None and raw_min_p.strip() != "":
        try:
            min_price = float(raw_min_p)
        except ValueError:
            return None, "Invalid min_price parameter"
        if not math.isfinite(min_price) or min_price < 0:
            return None, "min_price must be a non-negative number"

    max_price = None
    raw_max_p = args.get("max_price")
    if raw_max_p is not None and raw_max_p.strip() != "":
        try:
            max_price = float(raw_max_p)
        except ValueError:
            return None, "Invalid max_price parameter"
        if not math.isfinite(max_price) or max_price < 0:
            return None, "max_price must be a non-negative number"

    if min_price is not None and max_price is not None and min_price > max_price:
        return None, "min_price cannot be greater than max_price"

    min_rating = None
    raw_min_r = args.get("min_rating")
    if raw_min_r is not None and raw_min_r.strip() != "":
        try:
            min_rating = float(raw_min_r)
        except ValueError:
            return None, "Invalid min_rating parameter"
        if not math.isfinite(min_rating) or min_rating < 0 or min_rating > 5:
            return None, "min_rating must be between 0 and 5"
        if min_rating == 0:
            min_rating = None

    in_stock = (args.get("in_stock") or "").strip().lower() in TRUTHY_VALUES

    raw_sort = (args.get("sort") or "").strip().lower()
    raw_sort = SORT_ALIASES.get(raw_sort, raw_sort)
    if raw_sort in ALLOWED_SORTS:
        sort = raw_sort
    elif not raw_sort:
        sort = "relevance" if q else "newest"
    else:
        return None, "Invalid sort parameter"

    page = 1
    raw_page = args.get("page")
    if raw_page is not None and raw_page.strip() != "":
        try:
            page = int(raw_page)
        except ValueError:
            return None, "Invalid page parameter"
        if page < 1:
            return None, "page must be at least 1"

    per_page = 12
    raw_per_page = args.get("per_page")
    if raw_per_page is not None and raw_per_page.strip() != "":
        try:
            per_page = int(raw_per_page)
        except ValueError:
            return None, "Invalid per_page parameter"
        per_page = max(1, min(48, per_page))

    # Optional storefront compatibility filters (used by ShopEase sidebar/links)
    brands = []
    seen_brands = set()
    raw_brand = (args.get("brand") or "").strip()
    if raw_brand:
        for part in raw_brand.split(","):
            b = part.strip()
            if b and b.lower() not in seen_brands:
                seen_brands.add(b.lower())
                brands.append(b)

    seller_id = None
    raw_seller_id = (args.get("seller_id") or "").strip()
    if raw_seller_id:
        try:
            seller_id = int(raw_seller_id)
        except ValueError:
            return None, "Invalid seller_id parameter"

    min_discount = None
    raw_min_disc = args.get("min_discount")
    if raw_min_disc is not None and raw_min_disc.strip() != "":
        try:
            min_discount = float(raw_min_disc)
        except ValueError:
            return None, "Invalid min_discount parameter"
        if min_discount < 0 or min_discount > 100:
            return None, "min_discount must be between 0 and 100"
        if min_discount == 0:
            min_discount = None

    free_shipping = (args.get("free_shipping") or "").strip().lower() in TRUTHY_VALUES

    max_delivery_days = None
    raw_max_d = args.get("max_delivery_days")
    if raw_max_d is not None and raw_max_d.strip() != "":
        try:
            max_delivery_days = int(raw_max_d)
        except ValueError:
            return None, "Invalid max_delivery_days parameter"
        if max_delivery_days < 0:
            return None, "max_delivery_days must be non-negative"

    tag = (args.get("tag") or "").strip()

    filters = {
        "q": q,
        "categories": categories,
        "min_price": min_price,
        "max_price": max_price,
        "min_rating": min_rating,
        "in_stock": in_stock,
        "sort": sort,
        "page": page,
        "per_page": per_page,
        "brands": brands,
        "seller_id": seller_id,
        "min_discount": min_discount,
        "free_shipping": free_shipping,
        "max_delivery_days": max_delivery_days,
        "tag": tag,
    }
    return filters, None


def _build_common_filter_clauses(
    filters, placeholder, include_categories=True, include_non_search=True
):
    """Build parameterized WHERE clauses shared by both dialects."""
    clauses = [VISIBILITY_CLAUSE]
    params = []

    if not include_non_search:
        return clauses, params

    if include_categories and filters.get("categories"):
        cat_ph = ", ".join(placeholder for _ in filters["categories"])
        clauses.append(f"LOWER(p.category) IN ({cat_ph})")
        params.extend(c.lower() for c in filters["categories"])

    if filters.get("min_price") is not None:
        clauses.append(f"p.price >= {placeholder}")
        params.append(filters["min_price"])

    if filters.get("max_price") is not None:
        clauses.append(f"p.price <= {placeholder}")
        params.append(filters["max_price"])

    if filters.get("min_rating") is not None:
        clauses.append(f"{EFFECTIVE_RATING_EXPR} >= {placeholder}")
        params.append(filters["min_rating"])

    if filters.get("in_stock"):
        clauses.append("COALESCE(p.stock, 0) > 0")

    if filters.get("brands"):
        b_ph = ", ".join(placeholder for _ in filters["brands"])
        clauses.append(f"LOWER(COALESCE(p.brand, 'ShopEase')) IN ({b_ph})")
        params.extend(b.lower() for b in filters["brands"])

    if filters.get("seller_id") is not None:
        clauses.append(f"p.seller_id = {placeholder}")
        params.append(filters["seller_id"])

    if filters.get("min_discount") is not None:
        clauses.append(
            f"(CASE WHEN p.mrp > 0 THEN ((p.mrp - p.price) * 100.0 / p.mrp) ELSE 0 END) >= {placeholder}"
        )
        params.append(filters["min_discount"])

    if filters.get("free_shipping"):
        clauses.append("p.price >= 499")

    if filters.get("max_delivery_days") is not None:
        clauses.append(f"COALESCE(p.delivery_days, 2) <= {placeholder}")
        params.append(filters["max_delivery_days"])

    if filters.get("tag"):
        tag_esc = f"%{escape_like(filters['tag'].lower())}%"
        clauses.append(
            f"(LOWER(COALESCE(p.tags, '')) LIKE {placeholder} ESCAPE '\\' OR LOWER(p.category) = {placeholder})"
        )
        params.extend([tag_esc, filters["tag"].lower()])

    return clauses, params


def _build_order_by(sort, has_query):
    """Return a safe, allowlisted ORDER BY clause."""
    if sort == "relevance":
        if has_query:
            return f"relevance DESC, {EFFECTIVE_RATING_EXPR} DESC, COALESCE(rev.review_count, 0) DESC, p.id ASC"
        return "p.id DESC"
    if sort == "price_asc":
        return "p.price ASC, p.id ASC"
    if sort == "price_desc":
        return "p.price DESC, p.id ASC"
    if sort == "rating_desc":
        return f"{EFFECTIVE_RATING_EXPR} DESC, COALESCE(rev.review_count, 0) DESC, p.reviews_count DESC, p.id ASC"
    if sort == "discount":
        return "(CASE WHEN p.mrp > 0 THEN ((p.mrp - p.price) * 1.0 / p.mrp) ELSE 0 END) DESC, p.id DESC"
    if sort == "featured":
        return "p.is_custom DESC, p.id ASC"
    # Default: newest
    return "p.id DESC"


def _build_postgres_q_parts(q):
    """Return (relevance_sql, relevance_params, where_sql, where_params) for Postgres."""
    q_clean = (q or "").strip()
    if not q_clean:
        return "0.0", [], None, []

    esc = escape_like(q_clean)
    prefix_pat = f"{esc}%"
    substr_pat = f"%{esc}%"

    relevance_sql = (
        f"(ts_rank_cd({PG_SEARCH_VECTOR}, websearch_to_tsquery('english', %s)) * 10.0"
        " + CASE"
        " WHEN LOWER(p.name) = LOWER(%s) THEN 100.0"
        " WHEN LOWER(p.name) LIKE LOWER(%s) ESCAPE '\\' THEN 60.0"
        " WHEN LOWER(p.name) LIKE LOWER(%s) ESCAPE '\\' THEN 40.0"
        " WHEN LOWER(p.category) LIKE LOWER(%s) ESCAPE '\\' THEN 15.0"
        " ELSE 0.0 END)"
    )
    relevance_params = [q_clean, q_clean, prefix_pat, substr_pat, substr_pat]

    where_sql = (
        f"({PG_SEARCH_VECTOR} @@ websearch_to_tsquery('english', %s)"
        " OR p.name ILIKE %s ESCAPE '\\'"
        " OR p.category ILIKE %s ESCAPE '\\'"
        " OR p.brand ILIKE %s ESCAPE '\\'"
        " OR p.tags ILIKE %s ESCAPE '\\'"
        " OR p.description ILIKE %s ESCAPE '\\'"
        " OR COALESCE(sp.store_name, 'ShopEase Official') ILIKE %s ESCAPE '\\')"
    )
    where_params = [
        q_clean,
        substr_pat,
        substr_pat,
        substr_pat,
        substr_pat,
        substr_pat,
        substr_pat,
    ]
    return relevance_sql, relevance_params, where_sql, where_params


def build_postgres_search_query(filters):
    """Build parameterized PostgreSQL search query and params tuple.

    Never places unescaped '%' inside the SQL string itself; all LIKE/ILIKE
    wildcards are passed exclusively via bound '%s' parameters.
    """
    q = (filters.get("q") or "").strip()
    sort = filters.get("sort") or ("relevance" if q else "newest")
    page = max(1, int(filters.get("page") or 1))
    per_page = max(1, min(48, int(filters.get("per_page") or 12)))
    offset = (page - 1) * per_page

    rel_sql, rel_params, q_where_sql, q_where_params = _build_postgres_q_parts(q)
    clauses, filter_params = _build_common_filter_clauses(
        filters, placeholder="%s", include_categories=True, include_non_search=True
    )
    where_params = []
    if q_where_sql:
        clauses.append(q_where_sql)
        where_params.extend(q_where_params)
    where_params.extend(filter_params)

    order_by = _build_order_by(sort, has_query=bool(q))
    where_clause = " AND ".join(clauses)

    sql = f"""
        SELECT p.*,
               sp.store_name AS seller_store_name,
               COALESCE(rev.avg_rating, 0.0) AS live_avg_rating,
               COALESCE(rev.review_count, 0) AS live_review_count,
               {rel_sql} AS relevance
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        LEFT JOIN users u ON u.id = p.seller_id
        LEFT JOIN {REVIEW_STATS_SUBQUERY} ON rev.product_id = p.id
        WHERE {where_clause}
        ORDER BY {order_by}
        LIMIT %s OFFSET %s
    """.strip()

    params = tuple(rel_params + where_params + [per_page, offset])
    return sql, params


def build_postgres_count_query(filters):
    """Build PostgreSQL COUNT(*) query matching build_postgres_search_query filters."""
    q = (filters.get("q") or "").strip()
    _rel_sql, _rel_params, q_where_sql, q_where_params = _build_postgres_q_parts(q)
    clauses, filter_params = _build_common_filter_clauses(
        filters, placeholder="%s", include_categories=True, include_non_search=True
    )
    params = []
    if q_where_sql:
        clauses.append(q_where_sql)
        params.extend(q_where_params)
    params.extend(filter_params)

    sql = f"""
        SELECT COUNT(*) AS total
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        LEFT JOIN users u ON u.id = p.seller_id
        LEFT JOIN {REVIEW_STATS_SUBQUERY} ON rev.product_id = p.id
        WHERE {" AND ".join(clauses)}
    """.strip()
    return sql, tuple(params)


def _build_sqlite_q_parts(q):
    """Return (relevance_sql, relevance_params, where_clauses, where_params) for SQLite."""
    q_clean = (q or "").strip()
    tokens = tokenize_query(q_clean)
    if not tokens:
        return "0", [], [], []

    q_lower = q_clean.lower()
    q_esc = escape_like(q_lower)
    prefix_pat = f"{q_esc}%"
    substr_pat = f"%{q_esc}%"

    score_terms = [
        "CASE WHEN LOWER(p.name) = ? THEN 100 ELSE 0 END",
        "CASE WHEN LOWER(p.name) LIKE ? ESCAPE '\\' THEN 60 ELSE 0 END",
        "CASE WHEN LOWER(p.name) LIKE ? ESCAPE '\\' THEN 40 ELSE 0 END",
    ]
    rel_params = [q_lower, prefix_pat, substr_pat]

    where_clauses = []
    where_params = []
    for tok in tokens:
        tok_pat = f"%{escape_like(tok)}%"
        where_clauses.append(
            "("
            "LOWER(COALESCE(p.name, '')) LIKE ? ESCAPE '\\'"
            " OR LOWER(COALESCE(p.category, '')) LIKE ? ESCAPE '\\'"
            " OR LOWER(COALESCE(p.description, '')) LIKE ? ESCAPE '\\'"
            " OR LOWER(COALESCE(p.brand, '')) LIKE ? ESCAPE '\\'"
            " OR LOWER(COALESCE(p.tags, '')) LIKE ? ESCAPE '\\'"
            " OR LOWER(COALESCE(sp.store_name, 'ShopEase Official')) LIKE ? ESCAPE '\\'"
            ")"
        )
        where_params.extend([tok_pat, tok_pat, tok_pat, tok_pat, tok_pat, tok_pat])

        score_terms.extend(
            [
                "CASE WHEN LOWER(COALESCE(p.name, '')) LIKE ? ESCAPE '\\' THEN 15 ELSE 0 END",
                "CASE WHEN LOWER(COALESCE(p.category, '')) LIKE ? ESCAPE '\\' THEN 10 ELSE 0 END",
                "CASE WHEN LOWER(COALESCE(p.description, '')) LIKE ? ESCAPE '\\' THEN 5 ELSE 0 END",
            ]
        )
        rel_params.extend([tok_pat, tok_pat, tok_pat])

    rel_sql = "(" + " + ".join(score_terms) + ")"
    return rel_sql, rel_params, where_clauses, where_params


def build_sqlite_search_query(filters):
    """Build parameterized SQLite search query and params tuple."""
    q = (filters.get("q") or "").strip()
    sort = filters.get("sort") or ("relevance" if q else "newest")
    page = max(1, int(filters.get("page") or 1))
    per_page = max(1, min(48, int(filters.get("per_page") or 12)))
    offset = (page - 1) * per_page

    rel_sql, rel_params, q_where_clauses, q_where_params = _build_sqlite_q_parts(q)
    clauses, filter_params = _build_common_filter_clauses(
        filters, placeholder="?", include_categories=True, include_non_search=True
    )
    where_clauses = clauses + q_where_clauses
    where_params = filter_params + q_where_params

    order_by = _build_order_by(sort, has_query=bool(tokenize_query(q)))

    sql = f"""
        SELECT p.*,
               sp.store_name AS seller_store_name,
               COALESCE(rev.avg_rating, 0.0) AS live_avg_rating,
               COALESCE(rev.review_count, 0) AS live_review_count,
               {rel_sql} AS relevance
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        LEFT JOIN users u ON u.id = p.seller_id
        LEFT JOIN {REVIEW_STATS_SUBQUERY} ON rev.product_id = p.id
        WHERE {" AND ".join(where_clauses)}
        ORDER BY {order_by}
        LIMIT ? OFFSET ?
    """.strip()

    params = tuple(rel_params + where_params + [per_page, offset])
    return sql, params


def build_sqlite_count_query(filters):
    """Build SQLite COUNT(*) query matching build_sqlite_search_query filters."""
    q = (filters.get("q") or "").strip()
    _rel_sql, _rel_params, q_where_clauses, q_where_params = _build_sqlite_q_parts(q)
    clauses, filter_params = _build_common_filter_clauses(
        filters, placeholder="?", include_categories=True, include_non_search=True
    )
    where_clauses = clauses + q_where_clauses
    params = filter_params + q_where_params

    sql = f"""
        SELECT COUNT(*) AS total
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        LEFT JOIN users u ON u.id = p.seller_id
        LEFT JOIN {REVIEW_STATS_SUBQUERY} ON rev.product_id = p.id
        WHERE {" AND ".join(where_clauses)}
    """.strip()
    return sql, tuple(params)


def _compute_facets(db, filters):
    """Compute disjunctive category facets plus search-scoped summary facets."""
    placeholder = "%s" if db.is_postgres else "?"
    q = (filters.get("q") or "").strip()

    # 1. All visible categories (so zero-count options can still be rendered dimmed/disabled)
    all_cat_rows = db.execute(
        f"""
        SELECT DISTINCT p.category
        FROM products p
        LEFT JOIN seller_profiles sp ON sp.user_id = p.seller_id
        LEFT JOIN users u ON u.id = p.seller_id
        WHERE {VISIBILITY_CLAUSE} AND p.category IS NOT NULL AND p.category != ''
        ORDER BY p.category ASC
        """
    ).fetchall()
    cat_counts = {r["category"]: 0 for r in all_cat_rows}

    # 2. Disjunctive category facets: active search + price/rating/stock/other filters, EXCLUDING category
    if db.is_postgres:
        _rel_sql, _rel_params, q_where_sql, q_where_params = _build_postgres_q_parts(q)
        cat_clauses, cat_filter_params = _build_common_filter_clauses(
            filters, placeholder=placeholder, include_categories=False, include_non_search=True
        )
        cat_params = []
        if q_where_sql:
            cat_clauses.append(q_where_sql)
            cat_params.extend(q_where_params)
        cat_params.extend(cat_filter_params)
    else:
        _rel_sql, _rel_params, q_where_clauses, q_where_params = _build_sqlite_q_parts(q)
        cat_clauses, cat_filter_params = _build_common_filter_clauses(
            filters, placeholder=placeholder, include_categories=False, include_non_search=True
        )
        cat_clauses.extend(q_where_clauses)
        cat_params = cat_filter_params + q_where_params

    cat_rows = db.execute(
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
    ).fetchall()
    for r in cat_rows:
        name = r["category"] or "Uncategorized"
        cat_counts[name] = int(r["cnt"] or 0)

    categories_facet = [
        {"name": name, "count": count}
        for name, count in sorted(cat_counts.items(), key=lambda x: (-x[1], x[0].lower()))
    ]

    # 3. price_range, ratings, and in_stock_count against active search query + visibility scope
    if db.is_postgres:
        _r, _rp, q_where_sql, q_where_params = _build_postgres_q_parts(q)
        base_clauses, _ = _build_common_filter_clauses(
            filters, placeholder=placeholder, include_categories=False, include_non_search=False
        )
        base_params = []
        if q_where_sql:
            base_clauses.append(q_where_sql)
            base_params.extend(q_where_params)
    else:
        _r, _rp, q_where_clauses, q_where_params = _build_sqlite_q_parts(q)
        base_clauses, _ = _build_common_filter_clauses(
            filters, placeholder=placeholder, include_categories=False, include_non_search=False
        )
        base_clauses.extend(q_where_clauses)
        base_params = list(q_where_params)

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

    min_p = int(agg_row["min_price"]) if agg_row and agg_row["min_price"] is not None else 0
    max_p = int(agg_row["max_price"]) if agg_row and agg_row["max_price"] is not None else 0
    ratings = {
        "4": int(agg_row["r4"] or 0) if agg_row else 0,
        "3": int(agg_row["r3"] or 0) if agg_row else 0,
        "2": int(agg_row["r2"] or 0) if agg_row else 0,
        "1": int(agg_row["r1"] or 0) if agg_row else 0,
    }
    in_stock_count = int(agg_row["in_stock_count"] or 0) if agg_row else 0

    return {
        "categories": categories_facet,
        "price_range": {"min": min_p, "max": max_p},
        "ratings": ratings,
        "in_stock_count": in_stock_count,
    }


def execute_product_search(db, filters, current_user=None):
    """Execute search, count, and facet queries and return the API payload dict."""
    if db.is_postgres:
        search_sql, search_params = build_postgres_search_query(filters)
        count_sql, count_params = build_postgres_count_query(filters)
    else:
        search_sql, search_params = build_sqlite_search_query(filters)
        count_sql, count_params = build_sqlite_count_query(filters)

    total_row = db.execute(count_sql, count_params).fetchone()
    total = int(total_row["total"] or 0) if total_row else 0

    per_page = filters["per_page"]
    page = filters["page"]
    total_pages = math.ceil(total / per_page) if total > 0 else 0

    rows = db.execute(search_sql, search_params).fetchall()

    reviews_by_product = {}
    if rows:
        product_ids = [r["id"] for r in rows]
        ph = ", ".join(("%s" if db.is_postgres else "?") for _ in product_ids)
        review_rows = db.execute(
            f"SELECT * FROM reviews WHERE product_id IN ({ph}) ORDER BY created_at DESC, id DESC",
            tuple(product_ids),
        ).fetchall()
        for r in review_rows:
            reviews_by_product.setdefault(r["product_id"], []).append(
                serialize_review(r, current_user=current_user)
            )

    items = [serialize_product(p, reviews_by_product.get(p["id"], [])) for p in rows]

    facets = _compute_facets(db, filters)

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
        },
        "facets": facets,
    }
