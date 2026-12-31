"""Tests for GET /api/products/search and dual-dialect search query builders."""

import math
import re
import psycopg
from psycopg._queries import PostgresQuery

from db import get_db
from search import (
    build_postgres_count_query,
    build_postgres_search_query,
    parse_search_params,
)


def _create_approved_seller(app, email, store_name):
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200

    seller = app.test_client()
    assert (
        seller.post(
            "/api/auth/signup",
            json={"name": store_name, "email": email, "password": "password123"},
        ).status_code
        == 201
    )
    app_id = seller.post(
        "/api/seller/apply",
        json={
            "store_name": store_name,
            "description": "Test vendor",
            "phone": "9000012345",
            "pickup_address": "Bengaluru",
        },
    ).get_json()["profile"]["id"]
    assert admin.post(f"/api/admin/seller-applications/{app_id}/approve").status_code == 200
    return seller, admin, app_id


def _deliver_and_review(app, admin, product_id, rating, comment="Great!"):
    buyer = app.test_client()
    email = f"buyer_{product_id}_{rating}@example.com"
    buyer.post(
        "/api/auth/signup",
        json={"name": "Verified Buyer", "email": email, "password": "password123"},
    )
    order_res = buyer.post(
        "/api/orders",
        json={
            "items": [{"id": product_id, "qty": 1}],
            "address": {
                "name": "Buyer",
                "phone": "9999999999",
                "street": "1 Main St",
                "city": "Delhi",
                "pin": "110001",
            },
            "paymentMethod": "COD",
        },
    )
    assert order_res.status_code == 201
    oid = order_res.get_json()["orderId"]
    for _ in range(3):
        assert admin.patch(f"/api/orders/{oid}/advance").status_code == 200
    rev = buyer.post(
        f"/api/products/{product_id}/reviews",
        json={"rating": rating, "comment": comment},
    )
    assert rev.status_code == 201


def test_search_relevance_ranking_and_partial_prefix(app, client):
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200

    p_exact = admin.post(
        "/api/products",
        json={
            "name": "Zephyr",
            "category": "Audio",
            "price": 1999,
            "stock": 5,
            "description": "Studio reference gear",
        },
    ).get_json()
    p_prefix = admin.post(
        "/api/products",
        json={
            "name": "Zephyr Pro Max",
            "category": "Audio",
            "price": 2999,
            "stock": 5,
            "description": "Flagship model",
        },
    ).get_json()
    p_desc = admin.post(
        "/api/products",
        json={
            "name": "Velvet Stand",
            "category": "Home",
            "price": 999,
            "stock": 5,
            "description": "Designed to hold any Zephyr hardware neatly",
        },
    ).get_json()

    # Exact title > prefix title > description-only
    res = client.get("/api/products/search?q=zephyr")
    assert res.status_code == 200
    data = res.get_json()
    ids = [item["id"] for item in data["items"]]
    assert ids == [p_exact["id"], p_prefix["id"], p_desc["id"]]
    assert data["total"] == 3
    assert data["applied_filters"]["sort"] == "relevance"

    # Partial/prefix matching: "bas" matches "Basmati"
    bas_res = client.get("/api/products/search?q=bas")
    assert bas_res.status_code == 200
    bas_items = bas_res.get_json()["items"]
    assert any("basmati" in p["name"].lower() for p in bas_items)


def test_search_multicategory_price_rating_stock_and_sorting(app, client):
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200

    p1 = admin.post(
        "/api/products",
        json={
            "name": "Quasar Speaker",
            "category": "CatA",
            "price": 1200,
            "stock": 10,
            "description": "Uniquequasar portable audio",
        },
    ).get_json()
    p2 = admin.post(
        "/api/products",
        json={
            "name": "Quasar Lamp",
            "category": "CatB",
            "price": 2500,
            "stock": 0,
            "description": "Uniquequasar desk lamp",
        },
    ).get_json()
    p3 = admin.post(
        "/api/products",
        json={
            "name": "Quasar Mug",
            "category": "CatC",
            "price": 600,
            "stock": 4,
            "description": "Uniquequasar ceramic mug",
        },
    ).get_json()

    _deliver_and_review(app, admin, p1["id"], 5, "Five stars")
    _deliver_and_review(app, admin, p3["id"], 3, "Three stars")

    # Multi-category filter
    mc = client.get("/api/products/search?q=uniquequasar&category=CatA,CatB").get_json()
    assert {p["id"] for p in mc["items"]} == {p1["id"], p2["id"]}
    assert mc["applied_filters"]["categories"] == ["CatA", "CatB"]

    # Price bounds
    pr = client.get("/api/products/search?q=uniquequasar&min_price=1000&max_price=2000").get_json()
    assert [p["id"] for p in pr["items"]] == [p1["id"]]

    # Rating filter
    rt = client.get("/api/products/search?q=uniquequasar&min_rating=4").get_json()
    assert [p["id"] for p in rt["items"]] == [p1["id"]]

    # In stock filter
    st = client.get("/api/products/search?q=uniquequasar&in_stock=true").get_json()
    assert {p["id"] for p in st["items"]} == {p1["id"], p3["id"]}

    # All sort options
    asc = client.get("/api/products/search?q=uniquequasar&sort=price_asc").get_json()["items"]
    assert [p["price"] for p in asc] == [600, 1200, 2500]

    desc = client.get("/api/products/search?q=uniquequasar&sort=price_desc").get_json()["items"]
    assert [p["price"] for p in desc] == [2500, 1200, 600]

    rdesc = client.get("/api/products/search?q=uniquequasar&sort=rating_desc").get_json()["items"]
    assert rdesc[0]["id"] == p1["id"]
    assert rdesc[1]["id"] == p3["id"]

    newest = client.get("/api/products/search?q=uniquequasar&sort=newest").get_json()["items"]
    assert [p["id"] for p in newest] == sorted([p1["id"], p2["id"], p3["id"]], reverse=True)

    rel = client.get("/api/products/search?q=uniquequasar&sort=relevance").get_json()
    assert rel["total"] == 3


def test_search_pagination_and_contract(client):
    res = client.get("/api/products/search?per_page=10&page=1")
    assert res.status_code == 200
    d1 = res.get_json()

    assert set(d1.keys()) == {
        "items",
        "total",
        "page",
        "per_page",
        "total_pages",
        "applied_filters",
        "facets",
    }
    assert d1["total"] == 64
    assert d1["per_page"] == 10
    assert d1["page"] == 1
    assert d1["total_pages"] == math.ceil(64 / 10) == 7
    assert len(d1["items"]) == 10
    assert d1["applied_filters"]["sort"] == "newest"

    d3 = client.get("/api/products/search?per_page=10&page=7").get_json()
    assert len(d3["items"]) == 4
    assert d3["page"] == 7

    # per_page capped at 48
    capped = client.get("/api/products/search?per_page=200").get_json()
    assert capped["per_page"] == 48


def test_search_disjunctive_category_facets_and_summary_facets(app, client):
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200

    a = admin.post(
        "/api/products",
        json={
            "name": "FacetAlpha One",
            "category": "FacetCatA",
            "price": 1000,
            "stock": 5,
            "description": "Facettoken gadget",
        },
    ).get_json()
    b = admin.post(
        "/api/products",
        json={
            "name": "FacetBeta Two",
            "category": "FacetCatB",
            "price": 2000,
            "stock": 1,
            "description": "Facettoken device",
        },
    ).get_json()
    _c = admin.post(
        "/api/products",
        json={
            "name": "FacetGamma Three",
            "category": "FacetCatB",
            "price": 3000,
            "stock": 3,
            "description": "Facettoken premium",
        },
    ).get_json()

    _deliver_and_review(app, admin, a["id"], 4, "Solid")
    _deliver_and_review(app, admin, b["id"], 2, "Okay")

    # Select only FacetCatA, verify facets.categories STILL reports FacetCatB disjunctively
    res = client.get("/api/products/search?q=facettoken&category=FacetCatA").get_json()
    assert [p["id"] for p in res["items"]] == [a["id"]]
    assert res["total"] == 1

    cat_map = {c["name"]: c["count"] for c in res["facets"]["categories"]}
    assert cat_map["FacetCatA"] == 1
    assert cat_map["FacetCatB"] == 2

    # Price range, ratings, and in_stock_count computed across search query + visibility scope
    assert res["facets"]["price_range"] == {"min": 1000, "max": 3000}
    assert res["facets"]["in_stock_count"] == 2
    assert res["facets"]["ratings"] == {"4": 1, "3": 1, "2": 2, "1": 2}

    # With in_stock=true active, disjunctive category facets reflect in_stock filter
    res_stock = client.get("/api/products/search?q=facettoken&category=FacetCatA&in_stock=true").get_json()
    cat_map_stock = {c["name"]: c["count"] for c in res_stock["facets"]["categories"]}
    assert cat_map_stock["FacetCatA"] == 1
    assert cat_map_stock["FacetCatB"] == 1


def test_search_edge_cases_validation_and_vendor_visibility(app, client):
    # Special characters & SQL injection payloads never return 500
    for q in ["50% off", "' OR 1=1 --", '"quoted"', "& | !", "___%%%"]:
        res = client.get("/api/products/search", query_string={"q": q})
        assert res.status_code == 200
        assert isinstance(res.get_json()["items"], list)

    # Invalid numeric params return 400
    for bad_qs in [
        "min_price=abc",
        "max_price=-5",
        "min_price=1000&max_price=500",
        "min_rating=9",
        "min_rating=bad",
        "page=0",
        "page=xyz",
        "per_page=nope",
        "sort=unknown_sort",
    ]:
        res = client.get(f"/api/products/search?{bad_qs}")
        assert res.status_code == 400, f"Expected 400 for {bad_qs}, got {res.status_code}"
        assert "error" in res.get_json()

    # Unapproved / suspended seller products must NOT leak into search results or facets
    seller, admin, profile_id = _create_approved_seller(app, "vis@example.com", "Vis Store")
    prod = seller.post(
        "/api/products",
        json={
            "name": "StealthWidget 9000",
            "category": "StealthCat",
            "price": 1500,
            "stock": 5,
            "description": "Approved vendor item",
        },
    ).get_json()
    pid = prod["id"]

    # Visible while approved
    before = client.get("/api/products/search?q=stealthwidget").get_json()
    assert [p["id"] for p in before["items"]] == [pid]
    assert before["total"] == 1

    # Suspend seller -> excluded from results AND facets
    assert admin.post(f"/api/admin/sellers/{profile_id}/suspend").status_code == 200
    after = client.get("/api/products/search?q=stealthwidget").get_json()
    assert after["items"] == []
    assert after["total"] == 0
    assert all(c["name"] != "StealthCat" for c in after["facets"]["categories"])

    # Also test a pending seller whose product was inserted directly into DB
    with app.app_context():
        db = get_db()
        pending_user = db.execute(
            "INSERT INTO users (name, email, password_hash, role) VALUES (?, ?, ?, 'customer') RETURNING id",
            ("Pending User", "pend@example.com", "hashed"),
        ).fetchone()
        pending_uid = pending_user["id"]
        db.execute(
            "INSERT INTO seller_profiles (user_id, store_name, status) VALUES (?, ?, 'pending')",
            (pending_uid, "Pending Shop"),
        )
        db.execute(
            """
            INSERT INTO products
                (name, category, price, mrp, rating, reviews_count, variants_json, image, fallback, description, specs_json, stock, seller_id)
            VALUES (?, ?, ?, ?, 5.0, 0, '["Std"]', '', '', ?, '[]', 10, ?)
            """,
            ("PendingOnlyGizmo", "PendingCat", 888, 999, "Should never show", pending_uid),
        )
        db.commit()

    pend_res = client.get("/api/products/search?q=pendingonlygizmo").get_json()
    assert pend_res["items"] == []
    assert pend_res["total"] == 0
    assert all(c["name"] != "PendingCat" for c in pend_res["facets"]["categories"])


def test_postgres_search_sql_builder_is_psycopg_safe():
    filters, err = parse_search_params(
        {
            "q": "wireless 50% headphones",
            "category": "Electronics,Audio",
            "min_price": "500",
            "max_price": "5000",
            "min_rating": "4",
            "in_stock": "true",
            "sort": "relevance",
            "page": "2",
            "per_page": "12",
        }
    )
    assert err is None

    sql, params = build_postgres_search_query(filters)
    count_sql, count_params = build_postgres_count_query(filters)

    # Required Postgres FTS constructs
    assert "websearch_to_tsquery('english', %s)" in sql
    assert "ts_rank_cd(" in sql
    assert "setweight(" in sql
    assert "ILIKE %s" in sql
    assert "sp.status = 'approved'" in sql
    assert "%s" in sql
    assert "?" not in sql

    # NO raw unescaped '%' characters other than '%s' placeholders
    stripped = sql.replace("%s", "")
    assert "%" not in stripped, f"Found unescaped '%' in Postgres SQL: {re.findall('.{0,15}%.{0,15}', stripped)}"
    stripped_count = count_sql.replace("%s", "")
    assert "%" not in stripped_count

    # Wildcards and escaped literals live inside bound params
    assert any("50\\%" in str(p) for p in params)

    # psycopg v3 query parser accepts both queries cleanly
    q_obj = PostgresQuery(psycopg.adapt.Transformer())
    q_obj.convert(sql, params)
    c_obj = PostgresQuery(psycopg.adapt.Transformer())
    c_obj.convert(count_sql, count_params)
