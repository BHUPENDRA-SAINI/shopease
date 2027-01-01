"""PR 1 Hardening tests: DB indexes, Neon/PG connection resilience, N+1 batching, validation, and seller isolation."""

import psycopg
import db as db_mod
from db import COMMON_INDEX_DDL, DatabaseConnection, close_db, get_db


EXPECTED_INDEXES = {
    # products
    "idx_products_category",
    "idx_products_price",
    "idx_products_store_section",
    "idx_products_seller_id",
    "idx_products_section_category",
    # orders
    "idx_orders_user_id",
    "idx_orders_status",
    "idx_orders_created_at",
    "idx_orders_user_created",
    "idx_orders_razorpay_order_id",
    # cart_items
    "idx_cart_items_user_id",
    "idx_cart_items_product_id",
    "idx_cart_items_user_product",
    # reviews
    "idx_reviews_product_id",
    "idx_reviews_user_id",
    "idx_reviews_product_created",
    # returns / sellers / users
    "idx_return_requests_order_id",
    "idx_return_requests_user_id",
    "idx_return_requests_status",
    "idx_seller_profiles_status",
    "idx_users_google_sub",
    # agent tables (from SQL migration)
    "idx_agent_tasks_status_created",
    "idx_agent_runs_status_created",
    "idx_agent_runs_created_at",
}


def _create_approved_seller(app, email, store_name):
    """Create a user, apply as seller, approve as admin, and return (client, user_id)."""
    seller_client = app.test_client()
    signup = seller_client.post(
        "/api/auth/signup",
        json={"name": store_name, "email": email, "password": "password123", "phone": "9876543210"},
    )
    assert signup.status_code == 201
    user_id = signup.get_json()["user"]["id"]

    apply_res = seller_client.post(
        "/api/seller/apply",
        json={
            "store_name": store_name,
            "description": f"{store_name} storefront",
            "phone": "9876543210",
            "pickup_address": "12 Market St, Bengaluru",
            "sells_groceries": False,
        },
    )
    assert apply_res.status_code == 201
    profile_id = apply_res.get_json()["profile"]["id"]

    admin_client = app.test_client()
    assert admin_client.post("/api/auth/demo-admin").status_code == 200
    approve_res = admin_client.post(f"/api/admin/seller-applications/{profile_id}/approve")
    assert approve_res.status_code == 200
    return seller_client, user_id


def test_expected_db_indexes_exist_after_init_db(app):
    with app.app_context():
        rows = get_db().execute(
            "SELECT name FROM sqlite_master WHERE type = 'index' AND name IS NOT NULL"
        ).fetchall()
        existing = {r["name"] for r in rows}

    missing = EXPECTED_INDEXES - existing
    assert not missing, f"Missing expected indexes: {sorted(missing)}"


def test_common_index_ddl_has_no_raw_percent_placeholders():
    for ddl in COMMON_INDEX_DDL:
        assert ddl.upper().startswith("CREATE INDEX IF NOT EXISTS ")
        assert "%" not in ddl


def test_postgres_connect_timeout_keepalives_and_cold_start_retry(monkeypatch):
    calls = []

    class FakePgConn:
        closed = False
        broken = False

        def close(self):
            self.closed = True

    def fake_connect(url, **kwargs):
        calls.append((url, kwargs))
        if len(calls) == 1:
            raise psycopg.OperationalError("connection refused during Neon wake-up")
        return FakePgConn()

    monkeypatch.setattr(db_mod.psycopg, "connect", fake_connect)
    monkeypatch.setattr(db_mod.time, "sleep", lambda _s: None)

    conn = db_mod._connect(database_url="postgresql://user:pass@neon.example/db")
    assert conn.is_postgres is True
    assert len(calls) == 2
    _url, kw = calls[0]
    assert kw["connect_timeout"] == 10
    assert kw["prepare_threshold"] is None
    assert kw["keepalives"] == 1
    assert kw["keepalives_idle"] == 30
    assert kw["keepalives_interval"] == 10
    assert kw["keepalives_count"] == 3


def test_get_db_reconnects_when_stale_and_close_db_swallows_dead_socket(app, monkeypatch):
    created = []

    class FakePgConn:
        def __init__(self, idx):
            self.idx = idx
            self.closed = False
            self.broken = False
            self.rolled_back = False

        def rollback(self):
            self.rolled_back = True

        def close(self):
            self.closed = True
            raise RuntimeError("socket already dropped")

    def fake_connect(db_path=None, database_url=None):
        raw = FakePgConn(len(created) + 1)
        wrapped = DatabaseConnection(raw, is_postgres=True)
        created.append((raw, wrapped))
        return wrapped

    monkeypatch.setattr(db_mod, "_connect", fake_connect)

    with app.app_context():
        db1 = get_db()
        assert db1 is created[0][1]
        # Simulate Neon closing the idle connection
        created[0][0].closed = True
        db2 = get_db()
        assert db2 is created[1][1]
        assert db2 is not db1
        # Exception teardown rolls back open conn and ignores close errors
        close_db(exception=RuntimeError("boom"))
        assert created[1][0].rolled_back is True
        assert created[1][0].closed is True


def test_batched_queries_and_backward_compatible_shapes(app, client, monkeypatch):
    user_client = app.test_client()
    assert user_client.post("/api/auth/demo").status_code == 200

    # Spy on DatabaseConnection.execute inside request lifecycle
    sql_log = []
    orig_execute = DatabaseConnection.execute

    def spy_execute(self, sql, params=None):
        sql_log.append(" ".join(sql.split()))
        return orig_execute(self, sql, params)

    monkeypatch.setattr(DatabaseConnection, "execute", spy_execute)

    # 1. GET /api/products uses JOIN + batched reviews (no seller_profiles standalone scan)
    sql_log.clear()
    prod_res = client.get("/api/products")
    assert prod_res.status_code == 200
    products = prod_res.get_json()
    assert len(products) == 64
    assert {"id", "name", "category", "price", "images", "seller_store_name", "reviewsList"} <= set(products[0].keys())
    assert len(sql_log) <= 3
    assert not any(s.startswith("SELECT user_id, store_name FROM seller_profiles") for s in sql_log)

    # 2. GET /api/products/facets runs in a single JOIN query
    sql_log.clear()
    facets_res = client.get("/api/products/facets")
    assert facets_res.status_code == 200
    facets = facets_res.get_json()
    assert {"categories", "price_range", "sellers"} == set(facets.keys())
    assert len(sql_log) == 1

    # 3. GET /api/products/search skips redundant seller_profiles scan
    sql_log.clear()
    search_res = client.get("/api/products/search?q=headphones")
    assert search_res.status_code == 200
    search_data = search_res.get_json()
    assert {"items", "total", "page", "per_page", "total_pages", "applied_filters", "facets"} == set(search_data.keys())
    assert not any(s.startswith("SELECT user_id, store_name FROM seller_profiles") for s in sql_log)

    # 4. POST /api/cart/merge batches product lookup instead of per-item SELECTs
    sql_log.clear()
    merge_res = user_client.post(
        "/api/cart/merge",
        json={
            "items": [
                {"product_id": 1, "quantity": 1, "variant_key": "Midnight Black"},
                {"product_id": 2, "quantity": 1, "variant_key": "Graphite Strap"},
                {"product_id": 3, "quantity": 1, "variant_key": "UK 8"},
                {"product_id": 4, "quantity": 1, "variant_key": "Jet Black"},
            ]
        },
    )
    assert merge_res.status_code == 200
    merge_data = merge_res.get_json()
    assert merge_data["merged_count"] == 4
    assert len(merge_data["items"]) == 4
    product_selects = [s for s in sql_log if "FROM products WHERE" in s]
    assert len(product_selects) == 1
    assert " IN (" in product_selects[0]
    assert not any(s.startswith("SELECT user_id, store_name FROM seller_profiles") for s in sql_log)

    # 5. POST /api/orders batches product pricing lookup in a single IN (...) SELECT
    sql_log.clear()
    ord_res = user_client.post(
        "/api/orders",
        json={
            "items": [
                {"id": 1, "qty": 1, "variant": "Midnight Black"},
                {"id": 2, "qty": 1, "variant": "Graphite Strap"},
                {"id": 3, "qty": 1, "variant": "UK 8"},
            ],
            "address": {"name": "Aarav", "phone": "9876543210", "street": "42 MG Rd", "city": "Bengaluru", "pin": "560038"},
            "paymentMethod": "COD",
        },
    )
    assert ord_res.status_code == 201
    order = ord_res.get_json()
    assert len(order["items"]) == 3
    pricing_selects = [s for s in sql_log if "FROM products WHERE" in s]
    assert len(pricing_selects) == 1
    assert " IN (" in pricing_selects[0]

    # 6. GET /api/admin/stats uses two aggregate queries
    admin_client = app.test_client()
    assert admin_client.post("/api/auth/demo-admin").status_code == 200
    sql_log.clear()
    stats_res = admin_client.get("/api/admin/stats")
    assert stats_res.status_code == 200
    stats = stats_res.get_json()
    assert stats["totalOrders"] == 1
    assert stats["totalRevenue"] == order["total"]
    assert stats["pendingOrders"] == 1
    assert stats["totalProducts"] == 64
    assert isinstance(stats["lowStockCount"], int)
    # 1 auth user query + 2 aggregate queries
    assert len(sql_log) == 3


def test_cart_edge_case_input_validation(app):
    user = app.test_client()
    assert user.post("/api/auth/demo").status_code == 200

    # Non-dict JSON body rejected cleanly (not 500)
    assert user.post("/api/cart/items", json=[{"product_id": 1}]).status_code == 400
    assert user.put("/api/cart/items", json=[{"product_id": 1}]).status_code == 400
    assert user.post("/api/cart/merge", json=[{"product_id": 1}]).status_code == 400

    # POST rejects zero, negative, float, bool, string garbage, null
    for bad_qty in (0, -2, 1.5, True, False, "abc", None):
        res = user.post("/api/cart/items", json={"product_id": 1, "quantity": bad_qty})
        assert res.status_code == 400, f"Expected 400 for POST qty={bad_qty!r}, got {res.status_code}"

    # PUT rejects negative, float, bool, string garbage, null, omitted quantity
    for bad_qty in (-1, 2.5, True, False, "xyz", None):
        res = user.put("/api/cart/items", json={"product_id": 1, "quantity": bad_qty})
        assert res.status_code == 400, f"Expected 400 for PUT qty={bad_qty!r}, got {res.status_code}"
    assert user.put("/api/cart/items", json={"product_id": 1}).status_code == 400

    # Merge handles duplicates & skips invalid entries gracefully
    with app.app_context():
        db = get_db()
        db.execute("UPDATE products SET stock = 3 WHERE id = 1")
        db.commit()

    merge_res = user.post(
        "/api/cart/merge",
        json={
            "items": [
                {"product_id": 1, "variant_key": "Midnight Black", "quantity": 2},
                {"product_id": 1, "variant_key": "Midnight Black", "quantity": 2},  # duplicate -> summed 4, clamped to 3
                {"product_id": 2, "quantity": 0},
                {"product_id": 2, "quantity": -1},
                {"product_id": 2, "quantity": 1.5},
                {"product_id": 2, "quantity": True},
                {"product_id": 2, "quantity": "bad"},
                "not-a-dict",
            ]
        },
    )
    assert merge_res.status_code == 200
    payload = merge_res.get_json()
    assert payload["adjusted"] is True
    assert payload["merged_count"] == 2
    assert len(payload["items"]) == 1
    assert payload["items"][0]["quantity"] == 3


def test_order_and_product_edge_case_validation(app, client):
    addr = {"name": "Buyer", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"}

    # Non-dict JSON body / empty / malformed items / non-dict address
    assert client.post("/api/orders", json=["bad"]).status_code == 400
    assert client.post("/api/orders", json={"items": [], "address": addr, "paymentMethod": "COD"}).status_code == 400
    assert client.post("/api/orders", json={"items": "oops", "address": addr, "paymentMethod": "COD"}).status_code == 400
    assert client.post("/api/orders", json={"items": [None], "address": addr, "paymentMethod": "COD"}).status_code == 400
    assert client.post(
        "/api/orders",
        json={"items": [{"id": 1, "qty": 1}], "address": "not-a-dict", "paymentMethod": "COD"},
    ).status_code == 400

    # Zero, negative, float, bool, non-numeric quantities rejected (no silent clamp to 1)
    for bad_qty in (0, -3, 1.5, True, False, "abc", None):
        res = client.post(
            "/api/orders",
            json={"items": [{"id": 1, "qty": bad_qty}], "address": addr, "paymentMethod": "COD"},
        )
        assert res.status_code == 400, f"Expected 400 for order qty={bad_qty!r}, got {res.status_code}"

    # Duplicate line items exceeding combined stock rejected
    admin_client = app.test_client()
    assert admin_client.post("/api/auth/demo-admin").status_code == 200
    assert admin_client.put("/api/products/1", json={"stock": 3}).status_code == 200
    dup_over = client.post(
        "/api/orders",
        json={"items": [{"id": 1, "qty": 2}, {"id": 1, "qty": 2}], "address": addr, "paymentMethod": "COD"},
    )
    assert dup_over.status_code == 400

    # Product validation: non-dict body and float/bool price or stock rejected
    assert admin_client.post("/api/products", json=["not-a-dict"]).status_code == 400
    for bad_val in (True, 19.99, "abc"):
        bad_p = admin_client.post(
            "/api/products",
            json={"name": "Widget", "description": "Desc", "price": bad_val},
        )
        assert bad_p.status_code == 400
    bad_stock = admin_client.post(
        "/api/products",
        json={"name": "Widget", "description": "Desc", "price": 100, "stock": 2.5},
    )
    assert bad_stock.status_code == 400
    assert admin_client.put("/api/products/1", json=["bad"]).status_code == 400
    assert admin_client.put("/api/products/1", json={"price": True}).status_code == 400


def test_cross_seller_product_and_order_isolation(app):
    seller_a, _seller_a_id = _create_approved_seller(app, "seller-a@example.com", "Alpha Goods")
    seller_b, _seller_b_id = _create_approved_seller(app, "seller-b@example.com", "Beta Goods")

    # Seller B with zero products gets empty seller order list
    assert seller_b.get("/api/orders?scope=seller").get_json() == []

    prod_a_res = seller_a.post(
        "/api/products",
        json={"name": "Alpha Kettle", "category": "Home", "price": 1200, "description": "Steel kettle", "stock": 10},
    )
    assert prod_a_res.status_code == 201
    prod_a = prod_a_res.get_json()

    prod_b_res = seller_b.post(
        "/api/products",
        json={"name": "Beta Mug", "category": "Home", "price": 300, "description": "Ceramic mug", "stock": 10},
    )
    assert prod_b_res.status_code == 201
    prod_b = prod_b_res.get_json()

    # Seller B cannot edit or delete Seller A's product
    assert seller_b.put(f"/api/products/{prod_a['id']}", json={"price": 1}).status_code == 403
    assert seller_b.delete(f"/api/products/{prod_a['id']}").status_code == 403

    # ?mine=1 isolates catalogs strictly per seller
    mine_a = [p["id"] for p in seller_a.get("/api/products?mine=1").get_json()]
    mine_b = [p["id"] for p in seller_b.get("/api/products?mine=1").get_json()]
    assert mine_a == [prod_a["id"]]
    assert mine_b == [prod_b["id"]]

    # Customer places one order containing ONLY Seller A's product and one mixed order
    buyer = app.test_client()
    assert buyer.post("/api/auth/demo").status_code == 200
    addr = {"name": "Aarav", "phone": "9876543210", "street": "42 MG Rd", "city": "Bengaluru", "pin": "560038"}

    ord_a = buyer.post(
        "/api/orders",
        json={"items": [{"id": prod_a["id"], "qty": 1}], "address": addr, "paymentMethod": "COD"},
    )
    assert ord_a.status_code == 201
    ord_a_id = ord_a.get_json()["orderId"]

    ord_mixed = buyer.post(
        "/api/orders",
        json={
            "items": [{"id": prod_a["id"], "qty": 1}, {"id": prod_b["id"], "qty": 2}],
            "address": addr,
            "paymentMethod": "COD",
        },
    )
    assert ord_mixed.status_code == 201
    ord_mixed_id = ord_mixed.get_json()["orderId"]

    # Seller B cannot advance or cancel Seller A's exclusive order
    assert seller_b.patch(f"/api/orders/{ord_a_id}/advance").status_code == 403
    assert seller_b.patch(f"/api/orders/{ord_a_id}/cancel").status_code == 404

    # Seller B's ?scope=seller view only includes mixed order and only Beta's item/subtotal
    b_orders = seller_b.get("/api/orders?scope=seller").get_json()
    assert [o["orderId"] for o in b_orders] == [ord_mixed_id]
    assert len(b_orders[0]["items"]) == 1
    assert b_orders[0]["items"][0]["id"] == prod_b["id"]
    assert b_orders[0]["sellerSubtotal"] == 600

    # Customer calling ?scope=seller still only receives their own personal orders (no sellerSubtotal field)
    cust_orders = buyer.get("/api/orders?scope=seller").get_json()
    assert {o["orderId"] for o in cust_orders} == {ord_a_id, ord_mixed_id}
    assert all("sellerSubtotal" not in o for o in cust_orders)


def test_seller_earnings_kpis_and_mixed_seller_advance_rbac(app):
    # Unauthenticated & customer blocked
    assert app.test_client().get("/api/seller/earnings").status_code == 401
    cust = app.test_client()
    assert cust.post("/api/auth/demo").status_code == 200
    assert cust.get("/api/seller/earnings").status_code == 403

    seller_a, _ = _create_approved_seller(app, "kpi-a@example.com", "KPI Alpha")
    seller_b, _ = _create_approved_seller(app, "kpi-b@example.com", "KPI Beta")

    # Newly approved seller with zero listings and zero sales
    empty_earn = seller_a.get("/api/seller/earnings").get_json()
    assert empty_earn["gross_sales"] == 0.0
    assert empty_earn["platform_fee"] == 0.0
    assert empty_earn["net_payout"] == 0.0
    assert empty_earn["active_listings"] == 0
    assert empty_earn["low_stock_count"] == 0
    assert empty_earn["pending_orders_count"] == 0

    # Seller A lists 1 Mall item (low stock = 3) & 1 Minutes item (stock = 10)
    pa_mall = seller_a.post(
        "/api/products",
        json={"name": "Alpha Lamp", "category": "Home", "store_section": "mall", "price": 1000, "description": "Warm LED", "stock": 3},
    ).get_json()
    pa_min = seller_a.post(
        "/api/products",
        json={"name": "Alpha Apples", "category": "Fruits & Vegetables", "store_section": "minutes", "price": 200, "description": "Crisp apples", "stock": 10},
    ).get_json()
    pb_mall = seller_b.post(
        "/api/products",
        json={"name": "Beta Bottle", "category": "Home", "store_section": "mall", "price": 500, "description": "Steel bottle", "stock": 8},
    ).get_json()

    addr = {"name": "Aarav", "phone": "9876543210", "street": "42 MG Rd", "city": "Bengaluru", "pin": "560038"}

    # Exclusive Seller A order (contains Minutes + Mall items)
    ord_excl = cust.post(
        "/api/orders",
        json={"items": [{"id": pa_mall["id"], "qty": 1}, {"id": pa_min["id"], "qty": 1}], "address": addr, "paymentMethod": "COD"},
    )
    assert ord_excl.status_code == 201
    excl_data = ord_excl.get_json()
    excl_id = excl_data["orderId"]
    sections = {it["id"]: it["store_section"] for it in excl_data["items"]}
    assert sections[pa_mall["id"]] == "mall"
    assert sections[pa_min["id"]] == "minutes"

    # Mixed Seller A + Seller B order
    ord_mixed = cust.post(
        "/api/orders",
        json={"items": [{"id": pa_min["id"], "qty": 1}, {"id": pb_mall["id"], "qty": 1}], "address": addr, "paymentMethod": "COD"},
    )
    assert ord_mixed.status_code == 201
    mixed_id = ord_mixed.get_json()["orderId"]

    # Seller A KPIs reflect listings, low stock (lamp dropped from 3 -> 2), pending orders (2), and exact earnings (1000+200+200 = 1400)
    earn_a = seller_a.get("/api/seller/earnings").get_json()
    assert earn_a["active_listings"] == 2
    assert earn_a["low_stock_count"] == 1
    assert earn_a["pending_orders_count"] == 2
    assert earn_a["orders_count"] == 2
    assert earn_a["gross_sales"] == 1400.0
    assert earn_a["platform_fee"] == 140.0
    assert earn_a["net_payout"] == 1260.0

    # Seller A sees isMixedSeller/canAdvance metadata accurately
    a_orders = {o["orderId"]: o for o in seller_a.get("/api/orders?scope=seller").get_json()}
    assert a_orders[excl_id]["isMixedSeller"] is False
    assert a_orders[excl_id]["canAdvance"] is True
    assert a_orders[mixed_id]["isMixedSeller"] is True
    assert a_orders[mixed_id]["canAdvance"] is False
    assert all(it["id"] != pb_mall["id"] for it in a_orders[mixed_id]["items"])

    # Seller A CAN advance exclusive order, CANNOT advance mixed-seller order
    adv_excl = seller_a.patch(f"/api/orders/{excl_id}/advance")
    assert adv_excl.status_code == 200
    assert adv_excl.get_json()["status"] == "Packed"

    adv_mixed_seller = seller_a.patch(f"/api/orders/{mixed_id}/advance")
    assert adv_mixed_seller.status_code == 403
    assert "mixed-seller" in adv_mixed_seller.get_json()["error"].lower()

    # Admin CAN advance mixed-seller order
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200
    adv_mixed_admin = admin.patch(f"/api/orders/{mixed_id}/advance")
    assert adv_mixed_admin.status_code == 200
    assert adv_mixed_admin.get_json()["status"] == "Packed"
