def test_config_endpoint(client, monkeypatch):
    monkeypatch.delenv("RAZORPAY_KEY_ID", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_SECRET", raising=False)
    res = client.get("/api/config")
    assert res.status_code == 200
    data = res.get_json()
    assert "SAVE10" in data["coupons"]
    assert data["orderStages"] == ["Confirmed", "Packed", "Shipped", "Delivered"]
    assert data["freeShippingThreshold"] == 499
    assert data["razorpayEnabled"] is False
    assert data["razorpayKeyId"] == ""
    assert "razorpayKeySecret" not in data
    assert "key_secret" not in data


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
    assert len(products) == 64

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

    # Add review (requires authenticated buyer with Delivered order)
    ord_res = customer_client.post(
        "/api/orders",
        json={
            "items": [{"id": pid, "qty": 1}],
            "address": {"name": "Aarav", "phone": "9876543210", "street": "42 MG Rd", "city": "Bengaluru", "pin": "560038"},
            "paymentMethod": "COD",
        },
    )
    assert ord_res.status_code == 201
    oid = ord_res.get_json()["orderId"]
    for _ in range(3):
        assert admin_client.patch(f"/api/orders/{oid}/advance").status_code == 200

    rev = customer_client.post(f"/api/products/{pid}/reviews", json={"rating": 5, "text": "Awesome quality!"})
    assert rev.status_code == 201
    assert rev.get_json()["text"] == "Awesome quality!"
    assert rev.get_json()["verified_purchase"] is True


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
    for path in [
        "/",
        "/cart",
        "/checkout",
        "/wishlist",
        "/orders",
        "/admin",
        "/search",
        "/product/1",
        "/privacy",
        "/terms",
        "/refund-policy",
        "/shipping-policy",
        "/contact",
        "/reset-password",
    ]:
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


def test_razorpay_simulated_fallback_flow(client, monkeypatch):
    monkeypatch.delenv("RAZORPAY_KEY_ID", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_SECRET", raising=False)

    # Product 1 costs 2499; tampered price 1 must be ignored; SAVE10 => 2249 => 224900 paise
    create_res = client.post(
        "/api/orders/razorpay/create",
        json={"items": [{"id": 1, "qty": 1, "variant": "Midnight Black", "price": 1}], "coupon": "SAVE10"},
    )
    assert create_res.status_code == 200
    create_data = create_res.get_json()
    assert create_data["mode"] == "simulated"
    assert create_data["keyId"] == ""
    assert create_data["razorpayOrderId"].startswith("order_sim_")
    assert create_data["total"] == 2249
    assert create_data["amount"] == 224900
    assert create_data["currency"] == "INR"

    verify_res = client.post(
        "/api/orders/razorpay/verify",
        json={
            "items": [{"id": 1, "qty": 1, "variant": "Midnight Black", "price": 1}],
            "address": {"name": "Sim Buyer", "phone": "9999999999", "street": "1 Main St", "city": "Mumbai", "pin": "400001"},
            "coupon": "SAVE10",
            "razorpay_order_id": create_data["razorpayOrderId"],
            "razorpay_payment_id": "pay_sim_123456",
            "razorpay_signature": "simulated",
        },
    )
    assert verify_res.status_code == 201
    order = verify_res.get_json()
    assert order["total"] == 2249
    assert order["paymentId"] == "pay_sim_123456"
    assert order["paymentMethod"] == "Razorpay (Simulated)"


def test_razorpay_live_signature_verification(client, monkeypatch):
    import hashlib
    import hmac
    import routes.orders as orders_module

    test_key_id = "rzp_test_unit_key"
    test_secret = "unit_test_secret_123"
    fake_rzp_order_id = "order_live_ABC123"
    fake_payment_id = "pay_live_XYZ789"

    monkeypatch.setenv("RAZORPAY_KEY_ID", test_key_id)
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", test_secret)

    captured = {}

    def fake_create_order(key_id, key_secret, amount_paise, receipt):
        captured["key_id"] = key_id
        captured["key_secret"] = key_secret
        captured["amount_paise"] = amount_paise
        captured["receipt"] = receipt
        return {"id": fake_rzp_order_id, "amount": amount_paise, "currency": "INR"}

    monkeypatch.setattr(orders_module, "_create_razorpay_gateway_order", fake_create_order)

    # /api/config exposes keyId but never secret
    cfg = client.get("/api/config").get_json()
    assert cfg["razorpayEnabled"] is True
    assert cfg["razorpayKeyId"] == test_key_id
    assert test_secret not in str(cfg)

    # Direct spoofed POST /api/orders with Razorpay must be rejected
    spoof = client.post(
        "/api/orders",
        json={
            "items": [{"id": 1, "qty": 1}],
            "address": {"name": "Spoofer"},
            "paymentMethod": "Razorpay",
        },
    )
    assert spoof.status_code == 400

    # Create live order (product 1 = 2499, SAVE10 => 2249 => 224900 paise)
    create_res = client.post(
        "/api/orders/razorpay/create",
        json={"items": [{"id": 1, "qty": 1, "variant": "Midnight Black", "price": 10}], "coupon": "SAVE10"},
    )
    assert create_res.status_code == 200
    create_data = create_res.get_json()
    assert create_data["mode"] == "live"
    assert create_data["keyId"] == test_key_id
    assert create_data["razorpayOrderId"] == fake_rzp_order_id
    assert create_data["amount"] == 224900
    assert captured["amount_paise"] == 224900

    address = {"name": "Live Buyer", "phone": "9876543210", "street": "10 Park Rd", "city": "Bengaluru", "pin": "560001"}

    # Invalid signature rejected
    bad_sig = client.post(
        "/api/orders/razorpay/verify",
        json={
            "items": [{"id": 1, "qty": 1, "variant": "Midnight Black"}],
            "address": address,
            "coupon": "SAVE10",
            "razorpay_order_id": fake_rzp_order_id,
            "razorpay_payment_id": fake_payment_id,
            "razorpay_signature": "deadbeef_invalid_sig",
        },
    )
    assert bad_sig.status_code == 400

    # Compute valid HMAC-SHA256 signature
    valid_sig = hmac.new(
        test_secret.encode("utf-8"),
        f"{fake_rzp_order_id}|{fake_payment_id}".encode("utf-8"),
        hashlib.sha256,
    ).hexdigest()

    # Cart/amount tampering rejected even with valid signature
    tampered = client.post(
        "/api/orders/razorpay/verify",
        json={
            "items": [{"id": 1, "qty": 2, "variant": "Midnight Black"}],
            "address": address,
            "coupon": "SAVE10",
            "razorpay_order_id": fake_rzp_order_id,
            "razorpay_payment_id": fake_payment_id,
            "razorpay_signature": valid_sig,
        },
    )
    assert tampered.status_code == 400

    # Valid signature & matching amount succeeds
    ok = client.post(
        "/api/orders/razorpay/verify",
        json={
            "items": [{"id": 1, "qty": 1, "variant": "Midnight Black"}],
            "address": address,
            "coupon": "SAVE10",
            "razorpay_order_id": fake_rzp_order_id,
            "razorpay_payment_id": fake_payment_id,
            "razorpay_signature": valid_sig,
        },
    )
    assert ok.status_code == 201
    order = ok.get_json()
    assert order["total"] == 2249
    assert order["paymentId"] == fake_payment_id
    assert order["paymentMethod"] == "Razorpay (Verified)"


def test_admin_product_update_delete_and_stats(app, client):
    # Create a product as admin
    admin_client = app.test_client()
    assert admin_client.post("/api/auth/demo-admin").status_code == 200

    created = admin_client.post(
        "/api/products",
        json={"name": "Admin Studio Cable", "category": "Electronics", "price": 599, "stock": 4, "description": "Braided"},
    )
    assert created.status_code == 201
    pid = created.get_json()["id"]
    assert created.get_json()["stock"] == 4

    # Guest gets 401 on PUT, DELETE, stats
    assert client.put(f"/api/products/{pid}", json={"price": 499}).status_code == 401
    assert client.delete(f"/api/products/{pid}").status_code == 401
    assert client.get("/api/admin/stats").status_code == 401

    # Regular customer gets 403 on PUT, DELETE, stats
    cust_client = app.test_client()
    assert cust_client.post("/api/auth/demo").status_code == 200
    assert cust_client.put(f"/api/products/{pid}", json={"price": 499}).status_code == 403
    assert cust_client.delete(f"/api/products/{pid}").status_code == 403
    assert cust_client.get("/api/admin/stats").status_code == 403

    # Admin updates product
    upd = admin_client.put(
        f"/api/products/{pid}",
        json={"name": "Admin Studio Cable Pro", "price": 699, "stock": 3},
    )
    assert upd.status_code == 200
    assert upd.get_json()["name"] == "Admin Studio Cable Pro"
    assert upd.get_json()["price"] == 699
    assert upd.get_json()["stock"] == 3

    # Invalid negative stock rejected
    assert admin_client.put(f"/api/products/{pid}", json={"stock": -2}).status_code == 400

    # Place an order to verify stats revenue + pendingOrders
    ord_res = cust_client.post(
        "/api/orders",
        json={
            "items": [{"id": pid, "qty": 2}],
            "address": {"name": "Aarav", "phone": "9876543210", "street": "42 MG Rd", "city": "Bengaluru", "pin": "560038"},
            "paymentMethod": "COD",
        },
    )
    assert ord_res.status_code == 201
    ord_total = ord_res.get_json()["total"]

    stats_res = admin_client.get("/api/admin/stats")
    assert stats_res.status_code == 200
    stats = stats_res.get_json()
    assert stats["totalRevenue"] == ord_total
    assert stats["totalOrders"] == 1
    assert stats["pendingOrders"] == 1
    assert stats["totalProducts"] == 65
    assert stats["lowStockCount"] >= 1

    # Admin deletes product
    del_res = admin_client.delete(f"/api/products/{pid}")
    assert del_res.status_code == 200
    assert del_res.get_json() == {"ok": True, "id": pid}
    assert admin_client.delete(f"/api/products/{pid}").status_code == 404


def test_stock_deduction_insufficient_error_and_restore_on_cancel(app, client):
    admin_client = app.test_client()
    assert admin_client.post("/api/auth/demo-admin").status_code == 200

    # Set product 1 stock to 3
    assert admin_client.put("/api/products/1", json={"stock": 3}).status_code == 200

    # Ordering 5 fails with 400
    over = client.post(
        "/api/orders",
        json={
            "items": [{"id": 1, "qty": 5}],
            "address": {"name": "Buyer", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "paymentMethod": "COD",
        },
    )
    assert over.status_code == 400
    assert "3 left" in over.get_json()["error"]

    # Ordering 2 succeeds and deducts stock to 1
    ok = client.post(
        "/api/orders",
        json={
            "items": [{"id": 1, "qty": 2}],
            "address": {"name": "Buyer", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "paymentMethod": "COD",
        },
    )
    assert ok.status_code == 201
    order_id = ok.get_json()["orderId"]

    products = client.get("/api/products").get_json()
    p1 = next(p for p in products if p["id"] == 1)
    assert p1["stock"] == 1

    # Ordering 2 more fails (only 1 left)
    over2 = client.post(
        "/api/orders",
        json={
            "items": [{"id": 1, "qty": 2}],
            "address": {"name": "Buyer", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "paymentMethod": "COD",
        },
    )
    assert over2.status_code == 400

    # Cancel restores stock back to 3
    cancel = client.patch(f"/api/orders/{order_id}/cancel")
    assert cancel.status_code == 200
    assert cancel.get_json()["status"] == "Cancelled"

    products_after = client.get("/api/products").get_json()
    p1_after = next(p for p in products_after if p["id"] == 1)
    assert p1_after["stock"] == 3

    # Double cancel returns 400 and does not double-restore stock
    dup_cancel = client.patch(f"/api/orders/{order_id}/cancel")
    assert dup_cancel.status_code == 400
    products_final = client.get("/api/products").get_json()
    p1_final = next(p for p in products_final if p["id"] == 1)
    assert p1_final["stock"] == 3


def test_product_image_upload(app, client, monkeypatch):
    import io
    import routes.products as products_module

    # Guest rejected (401)
    guest_res = client.post(
        "/api/products/upload-image",
        data={"image": (io.BytesIO(b"fake"), "pic.png", "image/png")},
        content_type="multipart/form-data",
    )
    assert guest_res.status_code == 401

    # Customer rejected (403)
    cust_client = app.test_client()
    assert cust_client.post("/api/auth/demo").status_code == 200
    cust_res = cust_client.post(
        "/api/products/upload-image",
        data={"image": (io.BytesIO(b"fake"), "pic.png", "image/png")},
        content_type="multipart/form-data",
    )
    assert cust_res.status_code == 403

    # Admin login
    admin_client = app.test_client()
    assert admin_client.post("/api/auth/demo-admin").status_code == 200

    # Non-image file rejected (400)
    bad_res = admin_client.post(
        "/api/products/upload-image",
        data={"image": (io.BytesIO(b"not an image"), "evil.txt", "text/plain")},
        content_type="multipart/form-data",
    )
    assert bad_res.status_code == 400

    # Cloudinary upload path (monkeypatched)
    monkeypatch.setenv("CLOUDINARY_CLOUD_NAME", "demo_cloud")
    monkeypatch.setenv("CLOUDINARY_API_KEY", "123456")
    monkeypatch.setenv("CLOUDINARY_API_SECRET", "supersecret")

    def fake_upload(data_uri, cloud_name, api_key, api_secret, folder="shopease/products"):
        assert data_uri.startswith("data:image/png;base64,")
        assert cloud_name == "demo_cloud"
        return "https://res.cloudinary.com/demo_cloud/image/upload/v1/shopease/products/sample.png"

    monkeypatch.setattr(products_module, "_upload_to_cloudinary", fake_upload)

    ok_res = admin_client.post(
        "/api/products/upload-image",
        data={"image": (io.BytesIO(b"\x89PNG\r\n\x1a\nfake"), "sample.png", "image/png")},
        content_type="multipart/form-data",
    )
    assert ok_res.status_code == 200
    assert ok_res.get_json() == {
        "url": "https://res.cloudinary.com/demo_cloud/image/upload/v1/shopease/products/sample.png",
        "provider": "cloudinary",
    }


def test_razorpay_webhook_signature_and_status_update(app, client, monkeypatch):
    import hashlib
    import hmac
    import json
    from db import get_db

    # Create a simulated order with a known razorpay_order_id and payment_status='pending'
    monkeypatch.delenv("RAZORPAY_KEY_ID", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_SECRET", raising=False)
    monkeypatch.delenv("RAZORPAY_WEBHOOK_SECRET", raising=False)

    # Missing webhook secret returns 503
    unconf = client.post("/api/webhooks/razorpay", data=b"{}", content_type="application/json")
    assert unconf.status_code == 503

    create_res = client.post(
        "/api/orders/razorpay/create",
        json={"items": [{"id": 1, "qty": 1}]},
    )
    assert create_res.status_code == 200
    rzp_order_id = create_res.get_json()["razorpayOrderId"]

    verify_res = client.post(
        "/api/orders/razorpay/verify",
        json={
            "items": [{"id": 1, "qty": 1}],
            "address": {"name": "Hook Buyer", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "razorpay_order_id": rzp_order_id,
            "razorpay_payment_id": "",
            "razorpay_signature": "simulated",
        },
    )
    assert verify_res.status_code == 201
    order_id = verify_res.get_json()["orderId"]

    # Force order into pending status to verify webhook transitions it to paid
    with app.app_context():
        db = get_db()
        db.execute("UPDATE orders SET payment_status = 'pending', status = 'Payment Pending' WHERE order_id = ?", (order_id,))
        db.commit()

    webhook_secret = "whsec_test_999"
    monkeypatch.setenv("RAZORPAY_WEBHOOK_SECRET", webhook_secret)

    payload = json.dumps(
        {
            "event": "payment.captured",
            "payload": {
                "payment": {"entity": {"id": "pay_wh_001", "order_id": rzp_order_id}},
            },
        }
    ).encode("utf-8")

    # Invalid signature rejected (400)
    bad = client.post(
        "/api/webhooks/razorpay",
        data=payload,
        headers={"X-Razorpay-Signature": "bad_sig"},
        content_type="application/json",
    )
    assert bad.status_code == 400

    # Valid signature updates payment_status to 'paid' and status to 'Confirmed'
    valid_sig = hmac.new(webhook_secret.encode("utf-8"), payload, hashlib.sha256).hexdigest()
    good = client.post(
        "/api/webhooks/razorpay",
        data=payload,
        headers={"X-Razorpay-Signature": valid_sig},
        content_type="application/json",
    )
    assert good.status_code == 200
    assert good.get_json() == {"ok": True, "event": "payment.captured"}

    with app.app_context():
        db = get_db()
        row = db.execute("SELECT payment_status, status FROM orders WHERE order_id = ?", (order_id,)).fetchone()
        assert row["payment_status"] == "paid"
        assert row["status"] == "Confirmed"


def test_demo_admin_disabled_in_production(client, monkeypatch):
    monkeypatch.setenv("ENABLE_DEMO_ADMIN", "false")

    cfg = client.get("/api/config")
    assert cfg.status_code == 200
    assert cfg.get_json()["demoAdminEnabled"] is False

    res = client.post("/api/auth/demo-admin")
    assert res.status_code == 403
    assert "disabled" in res.get_json()["error"].lower()


def test_explicit_admin_seed_config(tmp_path, monkeypatch):
    from app import create_app

    monkeypatch.setenv("ENABLE_DEMO_ADMIN", "false")
    monkeypatch.setenv("ADMIN_EMAIL", "owner@shopease.in")
    monkeypatch.setenv("ADMIN_PASSWORD", "StrongPass!2026")

    db_file = tmp_path / "prod_admin_test.db"
    prod_app = create_app({"TESTING": True, "DB_PATH": str(db_file), "DATABASE_URL": ""})
    c = prod_app.test_client()

    # Demo admin login is disabled
    assert c.post("/api/auth/demo-admin").status_code == 403
    assert c.post("/api/auth/login", json={"email": "admin@shopease.demo", "password": "admin1234"}).status_code == 401

    # Explicit admin login succeeds with role='admin'
    ok = c.post("/api/auth/login", json={"email": "owner@shopease.in", "password": "StrongPass!2026"})
    assert ok.status_code == 200
    assert ok.get_json()["user"]["role"] == "admin"


def test_admin_analytics_authorization_and_shape(app, client):
    # Guest -> 401
    assert client.get("/api/admin/analytics").status_code == 401

    # Regular customer -> 403
    cust_client = app.test_client()
    assert cust_client.post("/api/auth/demo").status_code == 200
    assert cust_client.get("/api/admin/analytics").status_code == 403

    # Place an order with a specific variant
    ord_res = cust_client.post(
        "/api/orders",
        json={
            "items": [{"id": 1, "qty": 2, "variant": "Cobalt Blue"}],
            "address": {"name": "Aarav", "phone": "9876543210", "street": "42 MG Rd", "city": "Bengaluru", "pin": "560038"},
            "paymentMethod": "COD",
        },
    )
    assert ord_res.status_code == 201
    order = ord_res.get_json()
    assert order["items"][0]["variant"] == "Cobalt Blue"

    # Admin -> 200 with full analytics shape
    admin_client = app.test_client()
    assert admin_client.post("/api/auth/demo-admin").status_code == 200
    res = admin_client.get("/api/admin/analytics")
    assert res.status_code == 200
    data = res.get_json()
    assert data["totalRevenue"] == order["total"]
    assert data["totalOrders"] == 1
    assert data["averageOrderValue"] == order["total"]
    assert isinstance(data["lowStockCount"], int)
    assert data["ordersByStage"]["Confirmed"] == 1
    assert data["ordersByStage"]["Delivered"] == 0
    assert len(data["topProducts"]) == 1
    assert data["topProducts"][0]["unitsSold"] == 2


def test_forgot_and_reset_password_flow(app, client, monkeypatch):
    from datetime import datetime, timedelta, timezone
    from unittest.mock import patch
    import re
    from db import get_db

    # Create a user
    assert client.post(
        "/api/auth/signup",
        json={"name": "Reset User", "email": "reset@example.com", "password": "oldpassword"},
    ).status_code == 201
    client.post("/api/auth/logout")

    # Unknown email returns 404
    unknown = client.post("/api/auth/forgot-password", json={"email": "nobody@example.com"})
    assert unknown.status_code == 404

    # Known email sends 6-digit OTP via email service in non-prod mode
    monkeypatch.delenv("RENDER", raising=False)
    monkeypatch.delenv("PRODUCTION", raising=False)
    monkeypatch.delenv("BREVO_API_KEY", raising=False)
    monkeypatch.delenv("RESEND_API_KEY", raising=False)

    captured = {}

    def fake_send(to_email, otp):
        captured["to"] = to_email
        captured["otp"] = otp
        return True, None, 200

    with patch("routes.auth.send_password_reset_otp_email", side_effect=fake_send):
        known = client.post("/api/auth/forgot-password", json={"email": "reset@example.com"})
        assert known.status_code == 200
        assert known.get_json()["ok"] is True
        assert "devResetUrl" not in known.get_json()
        otp = captured["otp"]
        assert re.fullmatch(r"\d{6}", otp)

        # Verify succeeds
        v_ok = client.post("/api/auth/verify-reset-otp", json={"email": "reset@example.com", "otp": otp})
        assert v_ok.status_code == 200
        assert v_ok.get_json()["verified"] is True

        # Reset succeeds with valid OTP and new password
        reset_ok = client.post(
            "/api/auth/reset-password",
            json={"email": "reset@example.com", "otp": otp, "new_password": "newpassword123"},
        )
        assert reset_ok.status_code == 200

        # Reusing the same OTP fails (400)
        reuse = client.post(
            "/api/auth/reset-password",
            json={"email": "reset@example.com", "otp": otp, "new_password": "anotherpassword"},
        )
        assert reuse.status_code == 400

        # Old password fails; new password succeeds
        assert client.post("/api/auth/login", json={"email": "reset@example.com", "password": "oldpassword"}).status_code == 401
        assert client.post("/api/auth/login", json={"email": "reset@example.com", "password": "newpassword123"}).status_code == 200

        # Clear cooldown so we can test expired OTP
        with app.app_context():
            db = get_db()
            old_ts = (datetime.now(timezone.utc) - timedelta(minutes=5)).strftime("%Y-%m-%d %H:%M:%S")
            db.execute("UPDATE password_reset_otps SET created_at = ?", (old_ts,))
            db.commit()

        known2 = client.post("/api/auth/forgot-password", json={"email": "reset@example.com"})
        assert known2.status_code == 200
        otp2 = captured["otp"]
        with app.app_context():
            db = get_db()
            past = (datetime.now(timezone.utc) - timedelta(hours=1)).strftime("%Y-%m-%d %H:%M:%S")
            db.execute("UPDATE password_reset_otps SET expires_at = ? WHERE used = 0", (past,))
            db.commit()
        expired = client.post(
            "/api/auth/reset-password",
            json={"email": "reset@example.com", "otp": otp2, "new_password": "expiredpassword"},
        )
        assert expired.status_code == 400
        assert "expired" in expired.get_json()["error"].lower()


def test_order_pricing_snapshot_variant_and_payment_gating(client, monkeypatch):
    # Without Razorpay keys, direct simulated Razorpay is recorded as 'simulated', not 'paid'
    monkeypatch.delenv("RAZORPAY_KEY_ID", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_SECRET", raising=False)
    sim_rzp = client.post(
        "/api/orders",
        json={
            "items": [{"id": 1, "qty": 1, "variant": "Midnight Black"}],
            "address": {"name": "Buyer", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "paymentMethod": "Razorpay",
            "coupon": "SAVE10",
        },
    )
    assert sim_rzp.status_code == 201
    order = sim_rzp.get_json()
    assert order["paymentStatus"] == "simulated"
    assert order["subtotal"] == 2499
    assert order["discount"] == 250
    assert order["shipping"] == 0
    assert order["couponCode"] == "SAVE10"
    assert order["total"] == 2249

    # Unsupported payment methods rejected in all modes
    for unsupported in ("UPI", "Card", "Netbanking"):
        rej = client.post(
            "/api/orders",
            json={
                "items": [{"id": 1, "qty": 1, "variant": "Midnight Black"}],
                "address": {"name": "Buyer"},
                "paymentMethod": unsupported,
            },
        )
        assert rej.status_code == 400
        assert "unsupported payment method" in rej.get_json()["error"].lower()

    # Invalid variant rejected
    bad_variant = client.post(
        "/api/orders",
        json={
            "items": [{"id": 1, "qty": 1, "variant": "Imaginary Neon"}],
            "address": {"name": "Buyer", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "paymentMethod": "COD",
        },
    )
    assert bad_variant.status_code == 400
    assert "variant" in bad_variant.get_json()["error"].lower()

    # With Razorpay enabled, unverified UPI/Card on POST /api/orders are rejected
    monkeypatch.setenv("RAZORPAY_KEY_ID", "rzp_test_gate")
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", "gate_secret")
    for method in ("UPI", "Card", "Razorpay"):
        blocked = client.post(
            "/api/orders",
            json={
                "items": [{"id": 1, "qty": 1, "variant": "Midnight Black"}],
                "address": {"name": "Buyer"},
                "paymentMethod": method,
            },
        )
        assert blocked.status_code == 400


def test_security_hardening_signup_image_url_and_magic_bytes(app, client):
    import io

    # Signup password must be 6+ chars (matches reset-password)
    short_pw = client.post(
        "/api/auth/signup",
        json={"name": "Short", "email": "short@example.com", "password": "1234"},
    )
    assert short_pw.status_code == 400

    admin_client = app.test_client()
    assert admin_client.post("/api/auth/demo-admin").status_code == 200

    # Unsafe image URL scheme rejected
    bad_url = admin_client.post(
        "/api/products",
        json={
            "name": "Bad Scheme Item",
            "category": "Electronics",
            "price": 500,
            "image": "javascript:alert(1)",
            "description": "Nope",
        },
    )
    assert bad_url.status_code == 400

    # Spoofed image MIME header with non-image body rejected
    spoof_img = admin_client.post(
        "/api/products/upload-image",
        data={"image": (io.BytesIO(b"not really a png"), "fake.png", "image/png")},
        content_type="multipart/form-data",
    )
    assert spoof_img.status_code == 400


def test_multivendor_marketplace_onboarding_isolation_and_earnings(app):
    # Sign up Seller A and Seller B as regular customers
    seller_a = app.test_client()
    res_a = seller_a.post(
        "/api/auth/signup",
        json={"name": "Seller A", "email": "sellera@example.com", "password": "password123"},
    )
    assert res_a.status_code == 201
    seller_a_id = res_a.get_json()["user"]["id"]

    seller_b = app.test_client()
    res_b = seller_b.post(
        "/api/auth/signup",
        json={"name": "Seller B", "email": "sellerb@example.com", "password": "password123"},
    )
    assert res_b.status_code == 201
    seller_b_id = res_b.get_json()["user"]["id"]

    # 1. Customer applies to become a seller -> pending status
    apply_a = seller_a.post(
        "/api/seller/apply",
        json={
            "store_name": "Kora Audio",
            "description": "Studio gear",
            "phone": "9876543210",
            "pickup_address": "MG Road, Bengaluru",
        },
    )
    assert apply_a.status_code == 201
    app_a_id = apply_a.get_json()["profile"]["id"]
    assert apply_a.get_json()["profile"]["status"] == "pending"

    status_a = seller_a.get("/api/seller/status").get_json()
    assert status_a["role"] == "customer"
    assert status_a["profile"]["status"] == "pending"

    apply_b = seller_b.post(
        "/api/seller/apply",
        json={
            "store_name": "Nova Wear",
            "description": "Minimalist watches",
            "phone": "9123456780",
            "pickup_address": "Indiranagar, Bengaluru",
        },
    )
    assert apply_b.status_code == 201
    app_b_id = apply_b.get_json()["profile"]["id"]

    # 2. Non-admin cannot approve applications (403)
    assert seller_a.post(f"/api/admin/seller-applications/{app_a_id}/approve").status_code == 403
    assert seller_a.get("/api/admin/seller-applications").status_code == 403

    # 3. Admin approves both -> users become 'seller' and can create owned products
    admin_client = app.test_client()
    assert admin_client.post("/api/auth/demo-admin").status_code == 200
    assert admin_client.post(f"/api/admin/seller-applications/{app_a_id}/approve").status_code == 200
    assert admin_client.post(f"/api/admin/seller-applications/{app_b_id}/approve").status_code == 200

    assert seller_a.get("/api/seller/status").get_json()["role"] == "seller"

    prod_a_res = seller_a.post(
        "/api/products",
        json={
            "name": "Kora DAC Amp",
            "category": "Electronics",
            "price": 1000,
            "mrp": 1500,
            "stock": 10,
            "description": "Hi-res USB DAC",
        },
    )
    assert prod_a_res.status_code == 201
    prod_a = prod_a_res.get_json()
    assert prod_a["seller_id"] == seller_a_id
    assert prod_a["seller_store_name"] == "Kora Audio"

    prod_b_res = seller_b.post(
        "/api/products",
        json={
            "name": "Nova Minimal Watch",
            "category": "Wearables",
            "price": 2000,
            "mrp": 2500,
            "stock": 5,
            "description": "Sleek dial",
        },
    )
    assert prod_b_res.status_code == 201
    prod_b = prod_b_res.get_json()
    assert prod_b["seller_id"] == seller_b_id
    assert prod_b["seller_store_name"] == "Nova Wear"

    # 4. Ownership isolation: Seller A cannot edit or delete Seller B's product (403); Admin can
    assert seller_a.put(f"/api/products/{prod_b['id']}", json={"price": 999}).status_code == 403
    assert seller_a.delete(f"/api/products/{prod_b['id']}").status_code == 403
    assert admin_client.put(f"/api/products/{prod_b['id']}", json={"price": 2000}).status_code == 200

    # Seller-scoped product listing
    mine_a = seller_a.get("/api/products?mine=1").get_json()
    assert [p["id"] for p in mine_a] == [prod_a["id"]]

    # 5. Earnings calculation: customer orders 2x Seller A (2000) + 1x Seller B (2000)
    buyer = app.test_client()
    ord_res = buyer.post(
        "/api/orders",
        json={
            "items": [
                {"id": prod_a["id"], "qty": 2},
                {"id": prod_b["id"], "qty": 1},
            ],
            "address": {"name": "Buyer", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "paymentMethod": "COD",
        },
    )
    assert ord_res.status_code == 201

    earn_a = seller_a.get("/api/seller/earnings").get_json()
    assert earn_a["scope"] == "seller"
    assert earn_a["gross_sales"] == 2000.0
    assert earn_a["platform_fee"] == 200.0
    assert earn_a["net_payout"] == 1800.0

    # Scoped seller orders only return Seller A's line items
    scoped_orders_a = seller_a.get("/api/orders?scope=seller").get_json()
    assert len(scoped_orders_a) == 1
    assert [it["id"] for it in scoped_orders_a[0]["items"]] == [prod_a["id"]]

    # Admin platform-wide earnings
    earn_admin = admin_client.get("/api/seller/earnings").get_json()
    assert earn_admin["scope"] == "platform"
    assert earn_admin["gross_sales"] == 4000.0
    assert earn_admin["platform_commission_earned"] == 400.0
    assert earn_admin["net_payout"] == 3600.0

    # Admin suspends Seller A -> reverts to customer
    suspend_res = admin_client.post(f"/api/admin/sellers/{app_a_id}/suspend")
    assert suspend_res.status_code == 200
    assert suspend_res.get_json()["profile"]["status"] == "suspended"
    assert seller_a.get("/api/seller/status").get_json()["role"] == "customer"
    assert seller_a.post("/api/products", json={"name": "Blocked", "price": 500, "description": "Nope"}).status_code == 403


def test_cart_persistence_guest_merge_and_checkout_clear(app, client):
    # 1. Unauthenticated requests return 401
    assert client.get("/api/cart").status_code == 401
    assert client.post("/api/cart/items", json={"product_id": 1, "quantity": 1}).status_code == 401
    assert client.put("/api/cart/items", json={"product_id": 1, "quantity": 1}).status_code == 401
    assert client.delete("/api/cart/items/1").status_code == 401
    assert client.delete("/api/cart").status_code == 401
    assert client.post("/api/cart/merge", json={"items": []}).status_code == 401

    # Admin sets product 1 stock to 5 and product 2 stock to 4
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200
    assert admin.put("/api/products/1", json={"stock": 5}).status_code == 200
    assert admin.put("/api/products/2", json={"stock": 4}).status_code == 200

    # Sign up user
    user = app.test_client()
    assert user.post(
        "/api/auth/signup",
        json={"name": "Cart User", "email": "cartuser@example.com", "password": "password123"},
    ).status_code == 201

    # 2. Authenticated CRUD
    add1 = user.post("/api/cart/items", json={"product_id": 1, "variant_key": "Midnight Black", "quantity": 2})
    assert add1.status_code == 200
    items = add1.get_json()["items"]
    assert len(items) == 1
    assert items[0]["quantity"] == 2
    assert items[0]["title"]
    assert items[0]["seller_store_name"] == "ShopEase Official"

    # Update quantity
    upd = user.put("/api/cart/items", json={"product_id": 1, "variant_key": "Midnight Black", "quantity": 3})
    assert upd.status_code == 200
    assert upd.get_json()["items"][0]["quantity"] == 3

    # Delete when set to 0
    zero = user.put("/api/cart/items", json={"product_id": 1, "variant_key": "Midnight Black", "quantity": 0})
    assert zero.status_code == 200
    assert zero.get_json()["items"] == []

    # Re-add and clear
    assert user.post("/api/cart/items", json={"product_id": 1, "variant_key": "Midnight Black", "quantity": 2}).status_code == 200
    assert user.delete("/api/cart").get_json()["items"] == []

    # 3. Merge overlapping + non-overlapping + stock cap + deleted product ID
    assert user.post("/api/cart/items", json={"product_id": 1, "variant_key": "Midnight Black", "quantity": 3}).status_code == 200
    merge_res = user.post(
        "/api/cart/merge",
        json={
            "items": [
                {"product_id": 1, "variant_key": "Midnight Black", "quantity": 4},  # 3+4=7 -> capped to stock 5
                {"product_id": 2, "variant_key": "Graphite Strap", "quantity": 2},  # non-overlapping add
                {"product_id": 999999, "variant_key": "", "quantity": 1},           # deleted/invalid ignored
            ]
        },
    )
    assert merge_res.status_code == 200
    merged = merge_res.get_json()
    assert merged["adjusted"] is True
    assert merged["merged_count"] == 2
    by_pid = {it["product_id"]: it for it in merged["items"]}
    assert set(by_pid.keys()) == {1, 2}
    assert by_pid[1]["quantity"] == 5
    assert by_pid[2]["quantity"] == 2

    # 4. Completing an order clears persisted cart_items
    ord_res = user.post(
        "/api/orders",
        json={
            "items": [{"id": 1, "variant": "Midnight Black", "qty": 1}],
            "address": {"name": "Cart User", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "paymentMethod": "COD",
        },
    )
    assert ord_res.status_code == 201
    after = user.get("/api/cart").get_json()
    assert after["items"] == []


def test_verified_reviews_eligibility_breakdown_upsert_and_delete(app, client, monkeypatch):
    import io
    import routes.reviews as reviews_module

    # Setup seller who owns a new product
    seller = app.test_client()
    assert seller.post(
        "/api/auth/signup",
        json={"name": "Maker", "email": "maker@example.com", "password": "password123"},
    ).status_code == 201
    app_id = seller.post(
        "/api/seller/apply",
        json={
            "store_name": "Maker Lab",
            "description": "Crafts",
            "phone": "9876501111",
            "pickup_address": "MG Rd",
        },
    ).get_json()["profile"]["id"]

    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200
    assert admin.post(f"/api/admin/seller-applications/{app_id}/approve").status_code == 200

    prod = seller.post(
        "/api/products",
        json={"name": "Maker Lamp", "category": "Home", "price": 1200, "description": "Warm lamp", "stock": 10},
    ).get_json()
    pid = prod["id"]

    # 1. Unauthenticated POST returns 401
    assert client.post(f"/api/products/{pid}/reviews", json={"rating": 5, "comment": "Nice"}).status_code == 401

    # 2. Customer with no order or non-Delivered order gets 403 and can_review: False
    buyer1 = app.test_client()
    assert buyer1.post(
        "/api/auth/signup",
        json={"name": "Buyer One", "email": "buyer1@example.com", "password": "password123"},
    ).status_code == 201

    get_none = buyer1.get(f"/api/products/{pid}/reviews").get_json()
    assert get_none["can_review"] is False
    assert buyer1.post(f"/api/products/{pid}/reviews", json={"rating": 5, "comment": "No order"}).status_code == 403

    ord1 = buyer1.post(
        "/api/orders",
        json={
            "items": [{"id": pid, "qty": 1}],
            "address": {"name": "Buyer One", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "paymentMethod": "COD",
        },
    ).get_json()
    oid1 = ord1["orderId"]
    # Confirmed -> still 403
    assert buyer1.post(f"/api/products/{pid}/reviews", json={"rating": 5, "comment": "Too early"}).status_code == 403
    # Packed -> Shipped -> still 403
    assert admin.patch(f"/api/orders/{oid1}/advance").status_code == 200
    assert admin.patch(f"/api/orders/{oid1}/advance").status_code == 200
    assert buyer1.get(f"/api/products/{pid}/reviews").get_json()["can_review"] is False
    assert buyer1.post(f"/api/products/{pid}/reviews", json={"rating": 5, "comment": "In transit"}).status_code == 403

    # 3. Seller attempting to review their own product gets 403
    assert seller.get(f"/api/products/{pid}/reviews").get_json()["can_review"] is False
    assert seller.post(f"/api/products/{pid}/reviews", json={"rating": 5, "comment": "Self promo"}).status_code == 403

    # 4. Transition to Delivered -> can_review True, review succeeds with optional Cloudinary photo
    assert admin.patch(f"/api/orders/{oid1}/advance").status_code == 200
    assert buyer1.get(f"/api/products/{pid}/reviews").get_json()["can_review"] is True

    monkeypatch.setenv("CLOUDINARY_CLOUD_NAME", "demo_cloud")
    monkeypatch.setenv("CLOUDINARY_API_KEY", "123456")
    monkeypatch.setenv("CLOUDINARY_API_SECRET", "supersecret")

    def fake_cld_upload(data_uri, cloud_name, api_key, api_secret, folder="shopease/reviews"):
        assert folder == "shopease/reviews"
        return "https://res.cloudinary.com/demo_cloud/image/upload/v1/shopease/reviews/pic.png"

    monkeypatch.setattr(reviews_module, "_upload_to_cloudinary", fake_cld_upload)

    created = buyer1.post(
        f"/api/products/{pid}/reviews",
        data={
            "rating": "4",
            "comment": "Really solid build!",
            "image": (io.BytesIO(b"\x89PNG\r\n\x1a\nfake"), "lamp.png", "image/png"),
        },
        content_type="multipart/form-data",
    )
    assert created.status_code == 201
    cdata = created.get_json()
    assert cdata["verified_purchase"] is True
    assert cdata["image_url"].startswith("https://res.cloudinary.com/")
    assert cdata["avg_rating"] == 4.0
    assert cdata["review_count"] == 1
    assert cdata["breakdown"]["4"] == 1
    review_id = cdata["id"]

    # GET /api/products reflects live avg_rating and review_count
    p_list = client.get("/api/products").get_json()
    p_obj = next(p for p in p_list if p["id"] == pid)
    assert p_obj["avg_rating"] == 4.0
    assert p_obj["review_count"] == 1

    # 5. Resubmitting updates existing review without creating a duplicate row
    updated = buyer1.post(
        f"/api/products/{pid}/reviews",
        json={"rating": 5, "comment": "Even better after a week!"},
    )
    assert updated.status_code == 200
    udata = updated.get_json()
    assert udata["id"] == review_id
    assert udata["review_count"] == 1
    assert udata["avg_rating"] == 5.0
    assert udata["breakdown"]["5"] == 1
    assert udata["breakdown"]["4"] == 0
    assert udata["image_url"].startswith("https://res.cloudinary.com/")

    # 6. Another customer cannot delete Buyer 1's review (403); author and admin can
    buyer2 = app.test_client()
    assert buyer2.post(
        "/api/auth/signup",
        json={"name": "Buyer Two", "email": "buyer2@example.com", "password": "password123"},
    ).status_code == 201
    assert buyer2.delete(f"/api/reviews/{review_id}").status_code == 403

    # Buyer 1 deletes own review
    del_res = buyer1.delete(f"/api/reviews/{review_id}")
    assert del_res.status_code == 200
    assert del_res.get_json()["review_count"] == 0
    assert del_res.get_json()["avg_rating"] == 0.0

    # Recreate & confirm admin can delete
    recreated = buyer1.post(
        f"/api/products/{pid}/reviews",
        json={"rating": 3, "comment": "Admin will remove"},
    )
    assert recreated.status_code == 201
    rid2 = recreated.get_json()["id"]
    assert admin.delete(f"/api/reviews/{rid2}").status_code == 200


def test_smart_search_suggestions_facets_filters_and_sorting(app, client):
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200

    # Create a dedicated seller and two custom products for deterministic ranking/filtering
    seller = app.test_client()
    assert seller.post(
        "/api/auth/signup",
        json={"name": "Aero Seller", "email": "aero@example.com", "password": "password123"},
    ).status_code == 201
    seller_id = seller.get("/api/auth/me").get_json()["user"]["id"]
    app_id = seller.post(
        "/api/seller/apply",
        json={"store_name": "Aero Studio", "description": "Audio", "phone": "9000011111", "pickup_address": "BLR"},
    ).get_json()["profile"]["id"]
    assert admin.post(f"/api/admin/seller-applications/{app_id}/approve").status_code == 200

    # Title match product (price 1500, in stock)
    p_title = seller.post(
        "/api/products",
        json={
            "name": "Nebula Synth Dock",
            "category": "Electronics",
            "price": 1500,
            "stock": 8,
            "description": "Compact USB hub for desks",
        },
    ).get_json()
    # Description-only match product (price 900, out of stock)
    p_desc = admin.post(
        "/api/products",
        json={
            "name": "Minimal Desk Mat",
            "category": "Home",
            "price": 900,
            "stock": 0,
            "description": "Pairs nicely with any nebula keyboard setup",
        },
    ).get_json()

    # 1. Keyword search matches title, description & partial prefix, ranking title match first
    full = client.get("/api/products?q=nebula").get_json()
    ids = [p["id"] for p in full]
    assert p_title["id"] in ids and p_desc["id"] in ids
    assert ids.index(p_title["id"]) < ids.index(p_desc["id"])

    # Partial prefix match ("man" -> "mangoes")
    prefix = client.get("/api/products?q=man").get_json()
    assert any("mango" in p["name"].lower() for p in prefix)

    # 2. Faceted filters individually and combined
    in_stock_only = client.get("/api/products?q=nebula&in_stock=1").get_json()
    assert [p["id"] for p in in_stock_only] == [p_title["id"]]

    by_seller = client.get(f"/api/products?seller_id={seller_id}").get_json()
    assert [p["id"] for p in by_seller] == [p_title["id"]]

    by_cat_price = client.get("/api/products?category=Electronics,Home&min_price=800&max_price=1600").get_json()
    assert all(p["category"] in ("Electronics", "Home") and 800 <= p["price"] <= 1600 for p in by_cat_price)

    # Give p_title a Delivered 5-star review and verify min_rating=4
    buyer = app.test_client()
    assert buyer.post(
        "/api/auth/signup",
        json={"name": "Rater", "email": "rater@example.com", "password": "password123"},
    ).status_code == 201
    oid = buyer.post(
        "/api/orders",
        json={
            "items": [{"id": p_title["id"], "qty": 1}],
            "address": {"name": "Rater", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "paymentMethod": "COD",
        },
    ).get_json()["orderId"]
    for _ in range(3):
        assert admin.patch(f"/api/orders/{oid}/advance").status_code == 200
    assert buyer.post(f"/api/products/{p_title['id']}/reviews", json={"rating": 5, "comment": "Super!"}).status_code == 201

    rated = client.get("/api/products?min_rating=4").get_json()
    assert any(p["id"] == p_title["id"] for p in rated)
    assert all(p["avg_rating"] >= 4.0 for p in rated)

    # 3. Sorting
    asc = client.get("/api/products?sort=price_asc").get_json()
    assert [p["price"] for p in asc] == sorted(p["price"] for p in asc)

    desc = client.get("/api/products?sort=price_desc").get_json()
    assert [p["price"] for p in desc] == sorted((p["price"] for p in desc), reverse=True)

    rating_desc = client.get("/api/products?sort=rating_desc").get_json()
    assert rating_desc[0]["id"] == p_title["id"]

    # Malformed numeric filter ignored gracefully
    assert client.get("/api/products?min_price=abc&max_price=xyz").status_code == 200

    # 4. Suggestions endpoint
    assert client.get("/api/products/suggestions?q=a").get_json() == []
    sug = client.get("/api/products/suggestions?q=pro").get_json()
    assert 1 <= len(sug) <= 6
    assert {"id", "title", "category", "price", "image", "avg_rating", "seller_store_name"}.issubset(sug[0].keys())

    # 5. Facets endpoint
    facets = client.get("/api/products/facets").get_json()
    all_products = client.get("/api/products").get_json()
    assert sum(c["count"] for c in facets["categories"]) == len(all_products)
    assert facets["price_range"]["min"] == min(p["price"] for p in all_products)
    assert facets["price_range"]["max"] == max(p["price"] for p in all_products)
    assert any(s["store_name"] == "Aero Studio" and s["count"] == 1 for s in facets["sellers"])


def test_returns_and_razorpay_refunds_workflow(app, client, monkeypatch):
    import hashlib
    import hmac
    import routes.orders as orders_module
    import routes.returns as returns_module

    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200

    # Approve a seller who owns a product with stock 5
    seller = app.test_client()
    assert seller.post(
        "/api/auth/signup",
        json={"name": "Ref Seller", "email": "refseller@example.com", "password": "password123"},
    ).status_code == 201
    app_id = seller.post(
        "/api/seller/apply",
        json={"store_name": "Ref Studio", "description": "Tech", "phone": "9000022222", "pickup_address": "BLR"},
    ).get_json()["profile"]["id"]
    assert admin.post(f"/api/admin/seller-applications/{app_id}/approve").status_code == 200

    prod = seller.post(
        "/api/products",
        json={"name": "Ref Keyboard", "category": "Electronics", "price": 1000, "stock": 5, "description": "Clicky"},
    ).get_json()
    pid = prod["id"]

    # Buyer 1 & Buyer 2
    buyer1 = app.test_client()
    assert buyer1.post(
        "/api/auth/signup",
        json={"name": "Ref Buyer", "email": "refbuyer@example.com", "password": "password123"},
    ).status_code == 201
    buyer2 = app.test_client()
    assert buyer2.post(
        "/api/auth/signup",
        json={"name": "Other Buyer", "email": "otherbuyer@example.com", "password": "password123"},
    ).status_code == 201

    # Place Razorpay order (mocked) -> qty 2 = ₹2000 (stock 5 -> 3)
    test_key = "rzp_test_ref"
    test_secret = "ref_secret_123"
    monkeypatch.setenv("RAZORPAY_KEY_ID", test_key)
    monkeypatch.setenv("RAZORPAY_KEY_SECRET", test_secret)
    monkeypatch.setattr(
        orders_module,
        "_create_razorpay_gateway_order",
        lambda k, s, amt, r: {"id": "order_rzp_ref1", "amount": amt, "currency": "INR"},
    )
    c_res = buyer1.post("/api/orders/razorpay/create", json={"items": [{"id": pid, "qty": 2}]})
    assert c_res.status_code == 200
    sig = hmac.new(test_secret.encode("utf-8"), b"order_rzp_ref1|pay_rzp_ref1", hashlib.sha256).hexdigest()
    v_res = buyer1.post(
        "/api/orders/razorpay/verify",
        json={
            "items": [{"id": pid, "qty": 2}],
            "address": {"name": "Ref Buyer", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "razorpay_order_id": "order_rzp_ref1",
            "razorpay_payment_id": "pay_rzp_ref1",
            "razorpay_signature": sig,
        },
    )
    assert v_res.status_code == 201
    rzp_order = v_res.get_json()
    oid_rzp = rzp_order["orderId"]
    assert rzp_order["razorpay_payment_id"] == "pay_rzp_ref1"

    # 1. Non-Delivered order returns 400; other user gets 403
    assert buyer1.post(f"/api/orders/{oid_rzp}/return", json={"reason": "Damaged / Defective"}).status_code == 400
    assert buyer2.post(f"/api/orders/{oid_rzp}/return", json={"reason": "Damaged / Defective"}).status_code == 403
    assert buyer1.post("/api/orders/SE-000000/return", json={"reason": "Damaged / Defective"}).status_code == 404

    # Advance to Shipped -> still 400
    assert admin.patch(f"/api/orders/{oid_rzp}/advance").status_code == 200
    assert admin.patch(f"/api/orders/{oid_rzp}/advance").status_code == 200
    assert buyer1.post(f"/api/orders/{oid_rzp}/return", json={"reason": "Damaged / Defective"}).status_code == 400

    # Advance to Delivered -> return succeeds (201), duplicate gets 409
    assert admin.patch(f"/api/orders/{oid_rzp}/advance").status_code == 200
    ret_res = buyer1.post(
        f"/api/orders/{oid_rzp}/return",
        json={"reason": "Damaged / Defective", "details": "Spacebar loose"},
    )
    assert ret_res.status_code == 201
    ret_id = ret_res.get_json()["return_request"]["id"]
    assert ret_res.get_json()["return_request"]["status"] == "requested"
    assert buyer1.post(f"/api/orders/{oid_rzp}/return", json={"reason": "Other"}).status_code == 409

    # Verify earnings before refund includes ₹2000
    assert seller.get("/api/seller/earnings").get_json()["gross_sales"] == 2000.0

    # 3. Unauthorized customer gets 403 on approve/reject/refund; seller approves; non-admin gets 403 on refund
    assert buyer2.post(f"/api/returns/{ret_id}/approve").status_code == 403
    assert buyer2.post(f"/api/returns/{ret_id}/reject").status_code == 403
    assert buyer2.post(f"/api/returns/{ret_id}/refund").status_code == 403
    assert seller.post(f"/api/returns/{ret_id}/approve", json={"admin_note": "Approved"}).status_code == 200
    assert seller.post(f"/api/returns/{ret_id}/refund").status_code == 403

    # 4. Mocked Razorpay refund passes exact paise amount, saves refund id, restores stock once
    captured = {}

    def fake_refund(payment_id, amount_paise, notes=None):
        captured["payment_id"] = payment_id
        captured["amount_paise"] = amount_paise
        return {"id": "rfnd_unit_001", "status": "processed"}

    monkeypatch.setattr(returns_module, "issue_razorpay_refund", fake_refund)
    ref_res = admin.post(f"/api/returns/{ret_id}/refund")
    assert ref_res.status_code == 200
    rdata = ref_res.get_json()
    assert captured == {"payment_id": "pay_rzp_ref1", "amount_paise": 200000}
    assert rdata["razorpay_refund_id"] == "rfnd_unit_001"
    assert rdata["refund_mode"] == "razorpay"
    assert rdata["restocked"] is True

    # Stock restored from 3 -> 5
    p_after = next(p for p in client.get("/api/products").get_json() if p["id"] == pid)
    assert p_after["stock"] == 5

    # 6. Re-calling refund returns 409 and does NOT double-restock
    assert admin.post(f"/api/returns/{ret_id}/refund").status_code == 409
    p_still = next(p for p in client.get("/api/products").get_json() if p["id"] == pid)
    assert p_still["stock"] == 5

    # 7. Earnings excludes refunded order
    earn_after = seller.get("/api/seller/earnings").get_json()
    assert earn_after["gross_sales"] == 0.0
    assert earn_after["net_payout"] == 0.0

    # 5. Manual/COD refund fallback when razorpay_payment_id is empty
    cod_ord = buyer1.post(
        "/api/orders",
        json={
            "items": [{"id": pid, "qty": 1}],
            "address": {"name": "Ref Buyer", "phone": "9999999999", "street": "1 St", "city": "Delhi", "pin": "110001"},
            "paymentMethod": "COD",
        },
    ).get_json()["orderId"]
    for _ in range(3):
        assert admin.patch(f"/api/orders/{cod_ord}/advance").status_code == 200
    cod_ret_id = buyer1.post(f"/api/orders/{cod_ord}/return", json={"reason": "Wrong Item Received"}).get_json()["return_request"]["id"]
    assert admin.post(f"/api/returns/{cod_ret_id}/approve").status_code == 200
    cod_ref = admin.post(f"/api/returns/{cod_ret_id}/refund")
    assert cod_ref.status_code == 200
    assert cod_ref.get_json()["refund_mode"] == "manual"
    assert cod_ref.get_json()["razorpay_refund_id"] == f"MAN-REF-{cod_ret_id}"
    assert next(p for p in client.get("/api/products").get_json() if p["id"] == pid)["stock"] == 5


def test_flash_sale_setting_and_restricted_payment_methods(app, client, monkeypatch):
    from datetime import datetime, timedelta, timezone

    # 1. Defaults to flash_sale_enabled: False
    cfg = client.get("/api/config").get_json()
    assert cfg["flash_sale_enabled"] is False
    assert cfg["flash_sale_ends_at"] == ""

    # 2. Auth guards: guest -> 401, customer -> 403
    assert client.put("/api/admin/flash-sale", json={"enabled": True, "duration_hours": 5}).status_code == 401
    cust = app.test_client()
    assert cust.post("/api/auth/demo").status_code == 200
    assert cust.put("/api/admin/flash-sale", json={"enabled": True, "duration_hours": 5}).status_code == 403

    # Admin enables -> true with future timestamp
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200
    on_res = admin.put("/api/admin/flash-sale", json={"enabled": True, "duration_hours": 3})
    assert on_res.status_code == 200
    on_data = on_res.get_json()
    assert on_data["flash_sale_enabled"] is True
    ends_dt = datetime.fromisoformat(on_data["flash_sale_ends_at"].replace("Z", "+00:00"))
    assert ends_dt > datetime.now(timezone.utc)
    assert client.get("/api/config").get_json()["flash_sale_enabled"] is True

    # Past timestamp automatically reports flash_sale_enabled: False
    past_iso = (datetime.now(timezone.utc) - timedelta(hours=1)).isoformat().replace("+00:00", "Z")
    assert admin.put("/api/admin/flash-sale", json={"enabled": True, "ends_at": past_iso}).get_json()["flash_sale_enabled"] is False

    # Admin disables -> false and cleared
    off_res = admin.put("/api/admin/flash-sale", json={"enabled": False})
    assert off_res.status_code == 200
    assert off_res.get_json() == {"flash_sale_enabled": False, "flash_sale_ends_at": ""}
    assert client.get("/api/settings/flash-sale").get_json()["flash_sale_enabled"] is False

    # 3. Payment methods restricted to COD and Razorpay
    monkeypatch.delenv("RAZORPAY_KEY_ID", raising=False)
    monkeypatch.delenv("RAZORPAY_KEY_SECRET", raising=False)
    assert client.post(
        "/api/orders",
        json={"items": [{"id": 1, "qty": 1}], "address": {"name": "Buyer"}, "paymentMethod": "upi"},
    ).status_code == 400
    assert client.post(
        "/api/orders",
        json={"items": [{"id": 1, "qty": 1}], "address": {"name": "Buyer"}, "paymentMethod": "card"},
    ).status_code == 400
    assert client.post(
        "/api/orders",
        json={"items": [{"id": 1, "qty": 1}], "address": {"name": "Buyer"}, "paymentMethod": "cod"},
    ).status_code == 201
    assert client.post(
        "/api/orders",
        json={"items": [{"id": 1, "qty": 1}], "address": {"name": "Buyer"}, "paymentMethod": "razorpay"},
    ).status_code == 201


def test_postgres_init_db_queries_parse_cleanly(monkeypatch):
    import psycopg
    from psycopg._queries import PostgresQuery
    import db as db_mod

    executed = []

    class FakeCursor:
        rowcount = 1

        def execute(self, sql, params=None):
            q = PostgresQuery(psycopg.adapt.Transformer())
            q.convert(sql, params)
            executed.append((sql, params))

        def fetchone(self):
            return None

        def fetchall(self):
            return []

    class FakeConn:
        def cursor(self):
            return FakeCursor()

        def commit(self):
            pass

        def rollback(self):
            pass

        def close(self):
            pass

    monkeypatch.setattr(db_mod.psycopg, "connect", lambda *a, **kw: FakeConn())
    db_mod.init_db(database_url="postgresql://fake/db")
    assert len(executed) > 20
    # Ensure parameterless queries containing '%' don't trigger psycopg placeholder errors
    db_conn = db_mod.DatabaseConnection(FakeConn(), is_postgres=True)
    db_conn.execute("SELECT 1 WHERE 'razorpay' LIKE '%razorpay%'")








