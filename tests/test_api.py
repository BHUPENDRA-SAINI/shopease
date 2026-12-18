def test_config_endpoint(client):
    res = client.get("/api/config")
    assert res.status_code == 200
    data = res.get_json()
    assert "SAVE10" in data["coupons"]
    assert data["orderStages"] == ["Confirmed", "Packed", "Shipped", "Delivered"]
    assert data["freeShippingThreshold"] == 499


def test_auth_signup_login_logout_profile(client):
    # Signup
    res = client.post(
        "/api/auth/signup",
        json={"name": "Priya Nair", "email": "priya@example.com", "password": "secret123", "phone": "9876543210"},
    )
    assert res.status_code == 201
    assert res.get_json()["user"]["email"] == "priya@example.com"

    # Duplicate email rejected
    dup = client.post(
        "/api/auth/signup",
        json={"name": "Priya 2", "email": "priya@example.com", "password": "secret123"},
    )
    assert dup.status_code == 409

    # Profile update while logged in
    prof = client.put(
        "/api/auth/profile",
        json={"name": "Priya K", "email": "priya@example.com", "city": "Kochi", "pin": "682001"},
    )
    assert prof.status_code == 200
    assert prof.get_json()["user"]["city"] == "Kochi"

    # Logout
    out = client.post("/api/auth/logout")
    assert out.status_code == 200
    assert client.get("/api/auth/me").get_json()["user"] is None

    # Login failure
    bad = client.post("/api/auth/login", json={"email": "priya@example.com", "password": "wrong"})
    assert bad.status_code == 401

    # Login success
    good = client.post("/api/auth/login", json={"email": "priya@example.com", "password": "secret123"})
    assert good.status_code == 200
    assert good.get_json()["user"]["name"] == "Priya K"


def test_products_and_reviews(app, client):
    # List seeded products
    res = client.get("/api/products")
    assert res.status_code == 200
    products = res.get_json()
    assert len(products) == 28

    # Guest cannot create product (401)
    guest_create = client.post(
        "/api/products",
        json={"name": "Guest Pad", "category": "Electronics", "price": 999, "description": "Nope"},
    )
    assert guest_create.status_code == 401

    # Regular customer cannot create product (403)
    customer_client = app.test_client()
    assert customer_client.post("/api/auth/demo").status_code == 200
    cust_create = customer_client.post(
        "/api/products",
        json={"name": "Customer Pad", "category": "Electronics", "price": 999, "description": "Nope"},
    )
    assert cust_create.status_code == 403

    # Admin can create product (400 on invalid, 201 on valid)
    admin_client = app.test_client()
    assert admin_client.post("/api/auth/demo-admin").status_code == 200

    bad = admin_client.post("/api/products", json={"name": "", "price": 0, "description": ""})
    assert bad.status_code == 400

    created = admin_client.post(
        "/api/products",
        json={"name": "Test Mechanical Pad", "category": "Electronics", "price": 999, "description": "Great pad"},
    )
    assert created.status_code == 201
    pid = created.get_json()["id"]

    # Add review
    rev = client.post(f"/api/products/{pid}/reviews", json={"rating": 5, "text": "Awesome quality!"})
    assert rev.status_code == 201
    assert rev.get_json()["text"] == "Awesome quality!"


def test_orders_lifecycle_and_authorization(app, client):
    # Create order with server-side price & SAVE10 coupon (product 1 is 2499 -> 10% off = 250 -> total 2249, free shipping)
    res = client.post(
        "/api/orders",
        json={
            "items": [{"id": 1, "qty": 1, "variant": "Midnight Black", "price": 1}],  # tampered price ignored
            "address": {"name": "Guest", "phone": "9999999999", "street": "123 St", "city": "Delhi", "pin": "110001"},
            "paymentMethod": "COD",
            "coupon": "SAVE10",
        },
    )
    assert res.status_code == 201
    order = res.get_json()
    assert order["total"] == 2249
    order_id = order["orderId"]

    # Guest cannot advance order (401)
    assert client.patch(f"/api/orders/{order_id}/advance").status_code == 401

    # Regular customer cannot advance order (403)
    customer_client = app.test_client()
    assert customer_client.post("/api/auth/demo").status_code == 200
    assert customer_client.patch(f"/api/orders/{order_id}/advance").status_code == 403

    # Another user cannot view or cancel someone else's order (404)
    other_client = app.test_client()
    assert other_client.get("/api/orders").get_json() == []
    assert other_client.patch(f"/api/orders/{order_id}/cancel").status_code == 404

    # Admin can view all orders and advance twice -> Shipped
    admin_client = app.test_client()
    assert admin_client.post("/api/auth/demo-admin").status_code == 200
    admin_orders = admin_client.get("/api/orders").get_json()
    assert any(o["orderId"] == order_id for o in admin_orders)

    adv1 = admin_client.patch(f"/api/orders/{order_id}/advance")
    assert adv1.status_code == 200
    assert adv1.get_json()["status"] == "Packed"

    adv2 = admin_client.patch(f"/api/orders/{order_id}/advance")
    assert adv2.status_code == 200
    assert adv2.get_json()["status"] == "Shipped"

    # Cannot cancel after Shipped
    cancel_fail = client.patch(f"/api/orders/{order_id}/cancel")
    assert cancel_fail.status_code == 400


def test_signup_ignores_role_escalation(client):
    res = client.post(
        "/api/auth/signup",
        json={"name": "Sneaky User", "email": "sneaky@example.com", "password": "password123", "role": "admin"},
    )
    assert res.status_code == 201
    assert res.get_json()["user"]["role"] == "customer"


def test_spa_fallback_routes(client):
    for path in ["/", "/cart", "/checkout", "/wishlist", "/orders", "/search", "/product/1"]:
        res = client.get(path)
        assert res.status_code == 200
        assert b"ShopEase" in res.data
        assert "text/html" in res.content_type

    api_res = client.get("/api/products")
    assert api_res.status_code == 200
    assert "application/json" in api_res.content_type


def test_health_endpoint(client):
    res = client.get("/api/health")
    assert res.status_code == 200
    assert res.get_json() == {"status": "ok", "database": "sqlite"}


def test_database_connection_postgres_placeholder_translation():
    from db import DatabaseConnection

    recorded = []

    class FakeCursor:
        def execute(self, sql, params):
            recorded.append((sql, params))

    class FakeConn:
        def cursor(self):
            return FakeCursor()

    db = DatabaseConnection(FakeConn(), is_postgres=True)
    db.execute("SELECT * FROM orders WHERE user_id = ? AND order_id IN (?, ?)", [1, "SE-1", "SE-2"])
    assert recorded == [
        ("SELECT * FROM orders WHERE user_id = %s AND order_id IN (%s, %s)", [1, "SE-1", "SE-2"])
    ]


def test_get_database_url_normalization(monkeypatch):
    from config import get_database_url

    monkeypatch.setenv("DATABASE_URL", "postgres://user:pass@host/db")
    assert get_database_url() == "postgresql://user:pass@host/db"

    monkeypatch.delenv("DATABASE_URL", raising=False)
    assert get_database_url() == ""


