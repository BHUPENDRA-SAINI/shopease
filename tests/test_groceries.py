"""Offline tests for dual-store (mall + minutes) catalog, grocery fields, and FSSAI seller compliance."""

import sqlite3
from db import MALL_CATEGORIES, MINUTES_CATEGORIES, SEED_PRODUCTS, init_db


def test_seeded_catalog_has_both_mall_and_minutes_sections(client):
    res = client.get("/api/products")
    assert res.status_code == 200
    products = res.get_json()

    assert len(products) == 64
    assert len(products) == len(SEED_PRODUCTS)

    # Product #1 is once again the flagship mall Electronics item
    p1 = next(p for p in products if p["id"] == 1)
    assert p1["name"] == "Pro ANC Wireless Headphones"
    assert p1["brand"] == "SoundCore"
    assert p1["category"] == "Electronics"
    assert p1["store_section"] == "mall"

    mall = [p for p in products if p["store_section"] == "mall"]
    minutes = [p for p in products if p["store_section"] == "minutes"]
    assert len(mall) == 28
    assert len(minutes) == 36
    assert {p["category"] for p in mall} == set(MALL_CATEGORIES)
    assert {p["category"] for p in minutes} == set(MINUTES_CATEGORIES)

    for p in minutes:
        assert 15 <= p["price"] <= 799
        assert p["mrp"] >= p["price"]
        assert isinstance(p["unit_label"], str) and p["unit_label"] != ""
        assert p["dietary_type"] in ("", "veg", "non_veg")
        if p["category"] == "Household":
            assert p["dietary_type"] == ""
        else:
            assert p["dietary_type"] in ("veg", "non_veg")
        assert isinstance(p["is_perishable"], bool)
        assert isinstance(p["shelf_life_days"], int) and p["shelf_life_days"] > 0
        assert p["image"].startswith("https://")
        assert "blinkit" not in p["image"].lower()
        assert p["fallback"].startswith("https://")
        assert p["deliveryDays"] in (1, 2)

    # Verify low-priced everyday snacks (₹19–₹60) exist in Snacks & Beverages as veg
    budget_snacks = [
        p for p in minutes
        if p["category"] == "Snacks & Beverages" and 19 <= p["price"] <= 60
    ]
    assert len(budget_snacks) >= 9
    assert all(p["dietary_type"] == "veg" for p in budget_snacks)
    assert any(p["price"] == 19 and p["name"] == "Achaari Masti Crispy Corn Triangles" for p in budget_snacks)
    assert any(p["price"] == 60 and p["name"] == "Kerala Nendran Banana Chips" for p in budget_snacks)


def test_store_section_filtering_endpoints(client):
    mall_res = client.get("/api/products?store_section=mall")
    assert mall_res.status_code == 200
    mall_items = mall_res.get_json()
    assert len(mall_items) == 28
    assert all(p["store_section"] == "mall" for p in mall_items)

    min_res = client.get("/api/products?store_section=minutes")
    assert min_res.status_code == 200
    min_items = min_res.get_json()
    assert len(min_items) == 36
    assert all(p["store_section"] == "minutes" for p in min_items)

    all_res = client.get("/api/products?store_section=all")
    assert all_res.status_code == 200
    assert len(all_res.get_json()) == 64

    # Search and facets also honor store_section (including price_range, ratings, in_stock_count)
    s_mall = client.get("/api/products/search?store_section=mall&per_page=48").get_json()
    assert s_mall["total"] == 28
    assert s_mall["applied_filters"]["store_section"] == "mall"
    assert all(p["store_section"] == "mall" for p in s_mall["items"])
    assert {c["name"] for c in s_mall["facets"]["categories"]} == set(MALL_CATEGORIES)
    assert s_mall["facets"]["price_range"]["max"] == max(p["price"] for p in mall_items)
    assert s_mall["facets"]["price_range"]["min"] == min(p["price"] for p in mall_items)
    assert s_mall["facets"]["in_stock_count"] == sum(1 for p in mall_items if (p.get("stock") or 0) > 0)
    assert set(s_mall["facets"]["ratings"].keys()) == {"1", "2", "3", "4"}

    s_min = client.get("/api/products/search?store_section=minutes&per_page=48").get_json()
    assert s_min["total"] == 36
    assert s_min["applied_filters"]["store_section"] == "minutes"
    assert all(p["store_section"] == "minutes" for p in s_min["items"])
    assert {c["name"] for c in s_min["facets"]["categories"]} == set(MINUTES_CATEGORIES)
    assert s_min["facets"]["price_range"]["max"] == max(p["price"] for p in min_items)
    assert s_min["facets"]["price_range"]["min"] == min(p["price"] for p in min_items)
    assert s_min["facets"]["in_stock_count"] == sum(1 for p in min_items if (p.get("stock") or 0) > 0)
    assert set(s_min["facets"]["ratings"].keys()) == {"1", "2", "3", "4"}
    assert s_min["facets"]["price_range"]["max"] < s_mall["facets"]["price_range"]["max"]

    # Cross-section category filter must return 0 results, never bleed across stores
    s_cross = client.get("/api/products/search?store_section=minutes&category=Electronics").get_json()
    assert s_cross["total"] == 0
    assert s_cross["items"] == []

    # Suggestions honor store_section
    mall_ids = {p["id"] for p in mall_items}
    min_ids = {p["id"] for p in min_items}
    sugg_min = client.get("/api/products/suggestions?q=head&store_section=minutes").get_json()
    assert all(item["id"] in min_ids for item in sugg_min)
    sugg_mall = client.get("/api/products/suggestions?q=head&store_section=mall").get_json()
    assert len(sugg_mall) >= 1
    assert all(item["id"] in mall_ids for item in sugg_mall)

    f_min = client.get("/api/products/facets?store_section=minutes").get_json()
    assert {c["name"] for c in f_min["categories"]} == set(MINUTES_CATEGORIES)


def test_create_and_update_product_store_section_and_grocery_validation(app):
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200

    # Create without explicit category/store_section -> defaults to "Fruits & Vegetables" / "minutes"
    created = admin.post(
        "/api/products",
        json={
            "name": "Fresh Coriander Bunch",
            "price": 45,
            "mrp": 60,
            "description": "Aromatic farm-fresh coriander leaves.",
            "unit_label": "  500g  ",
            "dietary_type": "VEG",
            "is_perishable": True,
            "shelf_life_days": 3,
        },
    )
    assert created.status_code == 201
    item = created.get_json()
    assert item["category"] == "Fruits & Vegetables"
    assert item["store_section"] == "minutes"
    assert item["price"] == 45
    assert item["unit_label"] == "500g"
    assert item["dietary_type"] == "veg"
    assert item["is_perishable"] is True
    assert item["shelf_life_days"] == 3

    # Create mall category item without explicit store_section -> auto-infers "mall"
    mall_created = admin.post(
        "/api/products",
        json={
            "name": "Studio Desk Cable",
            "category": "Electronics",
            "price": 299,
            "description": "Braided USB-C cable.",
        },
    )
    assert mall_created.status_code == 201
    assert mall_created.get_json()["store_section"] == "mall"

    pid = item["id"]

    # Invalid store_section -> HTTP 400 on create & update
    assert (
        admin.post(
            "/api/products",
            json={"name": "Bad Section", "price": 50, "description": "Test", "store_section": "bazaar"},
        ).status_code
        == 400
    )
    assert admin.put(f"/api/products/{pid}", json={"store_section": "hyperlocal"}).status_code == 400

    # Update grocery fields and unit_label max length (40 chars)
    long_unit = "x" * 60
    updated = admin.put(
        f"/api/products/{pid}",
        json={
            "price": 35,
            "unit_label": long_unit,
            "dietary_type": "non_veg",
            "is_perishable": 0,
            "shelf_life_days": 14,
            "store_section": "minutes",
        },
    )
    assert updated.status_code == 200
    u = updated.get_json()
    assert u["price"] == 35
    assert len(u["unit_label"]) == 40
    assert u["dietary_type"] == "non_veg"
    assert u["is_perishable"] is False
    assert u["shelf_life_days"] == 14
    assert u["store_section"] == "minutes"

    # Invalid dietary_type -> 400 on create & update
    assert (
        admin.post(
            "/api/products",
            json={"name": "Bad Diet", "price": 50, "description": "Test", "dietary_type": "vegan"},
        ).status_code
        == 400
    )
    assert admin.put(f"/api/products/{pid}", json={"dietary_type": "eggetarian"}).status_code == 400

    # Negative / non-integer shelf_life_days -> 400 on create & update
    for bad_days in (-1, "abc", 2.5, True):
        assert (
            admin.post(
                "/api/products",
                json={"name": "Bad Shelf", "price": 50, "description": "Test", "shelf_life_days": bad_days},
            ).status_code
            == 400
        )
        assert admin.put(f"/api/products/{pid}", json={"shelf_life_days": bad_days}).status_code == 400


def test_seller_apply_fssai_validation_and_serialization(app):
    seller = app.test_client()
    assert (
        seller.post(
            "/api/auth/signup",
            json={"name": "Fresh Mart", "email": "freshmart@example.com", "password": "password123"},
        ).status_code
        == 201
    )

    for bad_fssai in ("12345", "123456789012345", "1234567890123A", "12-34-56"):
        bad_res = seller.post(
            "/api/seller/apply",
            json={
                "store_name": "Fresh Mart",
                "phone": "9876543210",
                "pickup_address": "Indiranagar, Bengaluru",
                "sells_groceries": True,
                "fssai_number": bad_fssai,
            },
        )
        assert bad_res.status_code == 400
        assert "fssai" in bad_res.get_json()["error"].lower()

    ok_res = seller.post(
        "/api/seller/apply",
        json={
            "store_name": "Fresh Mart",
            "phone": "9876543210",
            "pickup_address": "Indiranagar, Bengaluru",
            "sells_groceries": True,
            "fssai_number": "1122 3344-556677",
        },
    )
    assert ok_res.status_code == 201
    profile = ok_res.get_json()["profile"]
    assert profile["sells_groceries"] is True
    assert profile["fssai_number"] == "11223344556677"

    status_res = seller.get("/api/seller/status")
    assert status_res.status_code == 200
    st_profile = status_res.get_json()["profile"]
    assert st_profile["sells_groceries"] is True
    assert st_profile["fssai_number"] == "11223344556677"

    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200
    apps_res = admin.get("/api/admin/seller-applications")
    assert apps_res.status_code == 200
    fresh = next(a for a in apps_res.get_json() if a["store_name"] == "Fresh Mart")
    assert fresh["sells_groceries"] is True
    assert fresh["fssai_number"] == "11223344556677"


def test_live_db_migration_keeps_mall_and_backfills_minutes(tmp_path):
    db_file = tmp_path / "dual_store_upgrade.db"
    conn = sqlite3.connect(str(db_file))
    conn.executescript(
        """
        CREATE TABLE products (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            price INTEGER NOT NULL,
            mrp INTEGER NOT NULL,
            rating REAL DEFAULT 5.0,
            reviews_count INTEGER DEFAULT 0,
            variants_json TEXT NOT NULL,
            image TEXT NOT NULL,
            fallback TEXT NOT NULL,
            description TEXT NOT NULL,
            specs_json TEXT NOT NULL,
            is_custom INTEGER DEFAULT 0
        );
        CREATE TABLE seller_profiles (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            user_id INTEGER UNIQUE NOT NULL,
            store_name TEXT NOT NULL,
            description TEXT DEFAULT '',
            phone TEXT DEFAULT '',
            pickup_address TEXT DEFAULT '',
            status TEXT DEFAULT 'pending',
            commission_rate REAL DEFAULT 10.0,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            reviewed_at TEXT
        );
        INSERT INTO products (name, category, price, mrp, variants_json, image, fallback, description, specs_json, is_custom)
        VALUES
            ('Pro ANC Wireless Headphones', 'Electronics', 2499, 3999, '["Black"]', 'https://example.com/a.jpg', 'https://example.com/f.jpg', 'Old mall seed', '[]', 0),
            ('My Custom Grocery Item', 'Fruits & Vegetables', 99, 120, '["500g"]', 'https://example.com/g.jpg', 'https://example.com/gf.jpg', 'Custom grocery', '[]', 1);
        """
    )
    conn.commit()
    conn.close()

    init_db(db_path=str(db_file), database_url="")

    conn = sqlite3.connect(str(db_file))
    prod_cols = {r[1] for r in conn.execute("PRAGMA table_info(products)").fetchall()}
    assert {"unit_label", "dietary_type", "is_perishable", "shelf_life_days", "store_section"}.issubset(prod_cols)
    seller_cols = {r[1] for r in conn.execute("PRAGMA table_info(seller_profiles)").fetchall()}
    assert {"sells_groceries", "fssai_number"}.issubset(seller_cols)

    rows = {r[0]: r[1] for r in conn.execute("SELECT name, store_section FROM products").fetchall()}
    # Existing mall seed item preserved AND new minutes items added
    assert rows["Pro ANC Wireless Headphones"] == "mall"
    assert rows["My Custom Grocery Item"] == "minutes"
    assert rows["Fresh Alphonso Mangoes"] == "minutes"
    assert rows["Achaari Masti Crispy Corn Triangles"] == "minutes"
    conn.close()
