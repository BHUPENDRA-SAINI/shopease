"""PR 4 tests: Admin-controlled coupons, visibility toggles, RBAC, expiry, caps, and dual-DB SQL safety."""

from datetime import datetime, timedelta, timezone
from pathlib import Path
from db import init_db


SAMPLE_ADDRESS = {
    "name": "Test Shopper",
    "phone": "9999999999",
    "street": "42 MG Road",
    "city": "Bengaluru",
    "pin": "560001",
}


def _login_admin(app):
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200
    return admin


def _login_customer(app):
    cust = app.test_client()
    assert cust.post("/api/auth/demo").status_code == 200
    return cust


def _login_approved_seller(app, email="seller-coupon@example.com", store_name="Coupon Seller"):
    seller = app.test_client()
    signup = seller.post(
        "/api/auth/signup",
        json={"name": store_name, "email": email, "password": "password123", "phone": "9876543210"},
    )
    assert signup.status_code == 201
    apply_res = seller.post(
        "/api/seller/apply",
        json={
            "store_name": store_name,
            "description": "Test seller store",
            "phone": "9876543210",
            "pickup_address": "12 Market St, Bengaluru",
            "sells_groceries": False,
        },
    )
    assert apply_res.status_code == 201
    profile_id = apply_res.get_json()["profile"]["id"]

    admin = _login_admin(app)
    assert admin.post(f"/api/admin/seller-applications/{profile_id}/approve").status_code == 200
    return seller


def _place_order(client, product_id=1, qty=1, coupon="", variant="Midnight Black"):
    payload = {
        "items": [{"id": product_id, "qty": qty, "variant": variant}],
        "address": SAMPLE_ADDRESS,
        "paymentMethod": "COD",
    }
    if coupon is not None:
        payload["coupon"] = coupon
    return client.post("/api/orders", json=payload)


def test_seeded_coupons_defaults_and_idempotent_reinit(app, client):
    pub_res = client.get("/api/coupons")
    assert pub_res.status_code == 200
    pub_codes = {c["code"] for c in pub_res.get_json()["coupons"]}
    assert {"SAVE10", "WELCOME200", "FLASH15"}.issubset(pub_codes)

    cfg = client.get("/api/config").get_json()
    cfg_pub_codes = {c["code"] for c in cfg["public_coupons"]}
    assert cfg_pub_codes == pub_codes
    assert {"SAVE10", "WELCOME200", "FLASH15"}.issubset(set(cfg["coupons"].keys()))

    # Admin edits FLASH15 visibility and title
    admin = _login_admin(app)
    patch = admin.patch(
        "/api/admin/coupons/FLASH15",
        json={"show_to_customers": False, "title": "Admin Customized Flash"},
    )
    assert patch.status_code == 200

    # Re-running init_db() must NOT overwrite admin edits
    init_db(db_path=app.config["DB_PATH"], database_url="")

    admin_list = admin.get("/api/admin/coupons").get_json()["coupons"]
    flash = next(c for c in admin_list if c["code"] == "FLASH15")
    assert flash["show_to_customers"] is False
    assert flash["title"] == "Admin Customized Flash"


def test_admin_coupon_rbac(app, client):
    customer = _login_customer(app)
    seller = _login_approved_seller(app)
    admin = _login_admin(app)

    create_payload = {
        "code": "RBAC10",
        "title": "RBAC Test",
        "discount_type": "percent",
        "discount_value": 10,
    }

    # Guest -> 401
    assert client.get("/api/admin/coupons").status_code == 401
    assert client.post("/api/admin/coupons", json=create_payload).status_code == 401
    assert client.patch("/api/admin/coupons/SAVE10", json={"is_active": False}).status_code == 401
    assert client.delete("/api/admin/coupons/SAVE10").status_code == 401

    # Customer -> 403
    assert customer.get("/api/admin/coupons").status_code == 403
    assert customer.post("/api/admin/coupons", json=create_payload).status_code == 403
    assert customer.patch("/api/admin/coupons/SAVE10", json={"is_active": False}).status_code == 403
    assert customer.delete("/api/admin/coupons/SAVE10").status_code == 403

    # Approved seller -> 403
    assert seller.get("/api/admin/coupons").status_code == 403
    assert seller.post("/api/admin/coupons", json=create_payload).status_code == 403
    assert seller.patch("/api/admin/coupons/SAVE10", json={"is_active": False}).status_code == 403
    assert seller.delete("/api/admin/coupons/SAVE10").status_code == 403

    # Admin -> allowed
    assert admin.get("/api/admin/coupons").status_code == 200
    created = admin.post("/api/admin/coupons", json=create_payload)
    assert created.status_code == 201
    assert admin.patch("/api/admin/coupons/RBAC10", json={"show_to_customers": True}).status_code == 200
    assert admin.delete("/api/admin/coupons/RBAC10").status_code == 200


def test_visibility_toggle_hides_from_storefront_but_allows_code_only_redemption(app, client):
    admin = _login_admin(app)

    # Hide FLASH15 from storefront while keeping it active at checkout
    hide = admin.patch("/api/admin/coupons/FLASH15", json={"show_to_customers": False})
    assert hide.status_code == 200
    assert hide.get_json()["coupon"]["show_to_customers"] is False
    assert hide.get_json()["coupon"]["is_active"] is True

    # Must disappear from public endpoint and both config fields
    pub_codes = {c["code"] for c in client.get("/api/coupons").get_json()["coupons"]}
    assert "FLASH15" not in pub_codes
    assert "SAVE10" in pub_codes

    cfg = client.get("/api/config").get_json()
    assert "FLASH15" not in {c["code"] for c in cfg["public_coupons"]}
    assert "FLASH15" not in cfg["coupons"]

    # Code-only redemption still succeeds at checkout (product 1 is 2499 -> 15% = 375 -> total 2124)
    order_res = _place_order(client, product_id=1, qty=1, coupon="flash15")
    assert order_res.status_code == 201
    order = order_res.get_json()
    assert order["discount"] == 375
    assert order["couponCode"] == "FLASH15"
    assert order["total"] == 2124

    # Turning show_to_customers back ON restores it immediately
    show = admin.patch("/api/admin/coupons/FLASH15", json={"show_to_customers": True})
    assert show.status_code == 200
    assert "FLASH15" in {c["code"] for c in show.get_json()["public_coupons"]}
    assert "FLASH15" in {c["code"] for c in client.get("/api/coupons").get_json()["coupons"]}
    assert "FLASH15" in client.get("/api/config").get_json()["coupons"]


def test_active_toggle_disables_checkout_and_hides_publicly(app, client):
    admin = _login_admin(app)

    disable = admin.patch("/api/admin/coupons/FLASH15", json={"is_active": False})
    assert disable.status_code == 200
    assert disable.get_json()["coupon"]["is_active"] is False

    # Hidden from public API & config even though show_to_customers is still True
    assert "FLASH15" not in {c["code"] for c in client.get("/api/coupons").get_json()["coupons"]}
    assert "FLASH15" not in client.get("/api/config").get_json()["coupons"]

    # Rejected server-side at checkout with 400
    order_res = _place_order(client, product_id=1, qty=1, coupon="FLASH15")
    assert order_res.status_code == 400
    assert "disabled" in order_res.get_json()["error"].lower()

    # Unknown coupon also returns 400 (never silently ignored)
    bad_res = _place_order(client, product_id=1, qty=1, coupon="NOPE999")
    assert bad_res.status_code == 400
    assert "invalid" in bad_res.get_json()["error"].lower()


def test_custom_coupons_validation_caps_expiry_redemptions_and_delete(app, client):
    admin = _login_admin(app)

    # Validation failures
    assert admin.post("/api/admin/coupons", json={"code": "a!", "title": "Bad", "discount_type": "percent", "discount_value": 10}).status_code == 400
    assert admin.post("/api/admin/coupons", json={"code": "HIGH95", "title": "Too High", "discount_type": "percent", "discount_value": 95}).status_code == 400
    assert admin.post("/api/admin/coupons", json={"code": "NEGFLAT", "title": "Zero Flat", "discount_type": "flat", "discount_value": 0}).status_code == 400
    assert admin.post("/api/admin/coupons", json={"code": "SAVE10", "title": "Dup", "discount_type": "percent", "discount_value": 10}).status_code == 409

    # Percent coupon with min_order_amount and max_discount cap
    pct_res = admin.post(
        "/api/admin/coupons",
        json={
            "code": "CAP25",
            "title": "25% Off Capped",
            "description": "Up to 300 off",
            "discount_type": "percent",
            "discount_value": 25,
            "min_order_amount": 3000,
            "max_discount": 300,
            "show_to_customers": True,
        },
    )
    assert pct_res.status_code == 201

    # Below min_order_amount -> 400 (1 x 2499 < 3000)
    below = _place_order(client, product_id=1, qty=1, coupon="CAP25")
    assert below.status_code == 400
    assert "minimum order" in below.get_json()["error"].lower()

    # Above min_order_amount -> capped at 300 (2 x 2499 = 4998; 25% = 1250 -> capped to 300)
    capped = _place_order(client, product_id=1, qty=2, coupon="CAP25")
    assert capped.status_code == 201
    assert capped.get_json()["discount"] == 300
    assert capped.get_json()["total"] == 4698

    # Flat coupon
    flat_res = admin.post(
        "/api/admin/coupons",
        json={
            "code": "FLAT150",
            "title": "Flat ₹150 Off",
            "discount_type": "flat",
            "discount_value": 150,
            "min_order_amount": 1000,
            "show_to_customers": True,
        },
    )
    assert flat_res.status_code == 201
    flat_order = _place_order(client, product_id=1, qty=1, coupon="FLAT150")
    assert flat_order.status_code == 201
    assert flat_order.get_json()["discount"] == 150
    assert flat_order.get_json()["total"] == 2349

    # Expired coupon: hidden from public API and rejected at checkout
    past_iso = (datetime.now(timezone.utc) - timedelta(hours=2)).isoformat().replace("+00:00", "Z")
    exp_res = admin.post(
        "/api/admin/coupons",
        json={
            "code": "OLD20",
            "title": "Expired Offer",
            "discount_type": "percent",
            "discount_value": 20,
            "show_to_customers": True,
            "expires_at": past_iso,
        },
    )
    assert exp_res.status_code == 201
    assert exp_res.get_json()["coupon"]["is_expired"] is True
    assert "OLD20" not in {c["code"] for c in client.get("/api/coupons").get_json()["coupons"]}
    exp_order = _place_order(client, product_id=1, qty=1, coupon="OLD20")
    assert exp_order.status_code == 400
    assert "expired" in exp_order.get_json()["error"].lower()

    # Redemption counts tracked in /api/admin/coupons (cancelled order must not count)
    cancelled_order = _place_order(client, product_id=1, qty=1, coupon="FLAT150")
    assert cancelled_order.status_code == 201
    assert client.patch(f"/api/orders/{cancelled_order.get_json()['orderId']}/cancel").status_code == 200

    admin_coupons = {c["code"]: c for c in admin.get("/api/admin/coupons").get_json()["coupons"]}
    assert admin_coupons["CAP25"]["redemptions"] == 1
    assert admin_coupons["FLAT150"]["redemptions"] == 1

    # Delete custom coupon -> 200 and disappears everywhere; deleting again -> 404
    del_res = admin.delete("/api/admin/coupons/FLAT150")
    assert del_res.status_code == 200
    assert "FLAT150" not in {c["code"] for c in del_res.get_json()["public_coupons"]}
    assert admin.delete("/api/admin/coupons/FLAT150").status_code == 404


def test_rename_coupon_preserves_past_orders_blocks_conflicts_and_prevents_reseed(app, client):
    admin = _login_admin(app)
    customer = _login_customer(app)

    # Place an order with SAVE10 first (product 1 is 2499 -> 10% = 250 -> total 2249)
    old_order_res = _place_order(customer, product_id=1, qty=1, coupon="SAVE10")
    assert old_order_res.status_code == 201
    old_order_id = old_order_res.get_json()["orderId"]
    assert old_order_res.get_json()["couponCode"] == "SAVE10"

    # Invalid new code -> 400
    bad_rename = admin.patch("/api/admin/coupons/SAVE10", json={"code": "x!"})
    assert bad_rename.status_code == 400

    # Renaming to an existing coupon code -> 409
    conflict = admin.patch("/api/admin/coupons/SAVE10", json={"code": "flash15"})
    assert conflict.status_code == 409
    assert "already exists" in conflict.get_json()["error"].lower()

    # Rename SAVE10 -> SAVE20 and update discount_value to 20
    rename = admin.patch(
        "/api/admin/coupons/SAVE10",
        json={"code": " save20 ", "title": "Save 20%", "discount_value": 20},
    )
    assert rename.status_code == 200
    renamed_coupon = rename.get_json()["coupon"]
    assert renamed_coupon["code"] == "SAVE20"
    assert renamed_coupon["discount_value"] == 20

    # Public list / config immediately reflect SAVE20 and drop SAVE10
    pub_codes = {c["code"] for c in rename.get_json()["public_coupons"]}
    assert "SAVE20" in pub_codes
    assert "SAVE10" not in pub_codes
    assert "SAVE20" in {c["code"] for c in client.get("/api/coupons").get_json()["coupons"]}
    assert "SAVE10" not in client.get("/api/config").get_json()["coupons"]

    # SAVE20 works at checkout (2499 * 20% = 500 -> total 1999); SAVE10 now returns 400
    new_order_res = _place_order(customer, product_id=1, qty=1, coupon="SAVE20")
    assert new_order_res.status_code == 201
    assert new_order_res.get_json()["couponCode"] == "SAVE20"
    assert new_order_res.get_json()["discount"] == 500
    assert new_order_res.get_json()["total"] == 1999

    old_code_res = _place_order(customer, product_id=1, qty=1, coupon="SAVE10")
    assert old_code_res.status_code == 400

    # Past order keeps original SAVE10 snapshot untouched
    past_orders = customer.get("/api/orders").get_json()
    past_order = next(o for o in past_orders if o["orderId"] == old_order_id)
    assert past_order["couponCode"] == "SAVE10"

    # Also test delete + rename using new_code alias
    rename_alias = admin.patch("/api/admin/coupons/WELCOME200", json={"new_code": "HELLO200"})
    assert rename_alias.status_code == 200
    assert rename_alias.get_json()["coupon"]["code"] == "HELLO200"
    assert admin.delete("/api/admin/coupons/HELLO200").status_code == 200

    # Re-running init_db() must NOT resurrect renamed SAVE10 or deleted WELCOME200
    init_db(db_path=app.config["DB_PATH"], database_url="")

    admin_codes = {c["code"] for c in admin.get("/api/admin/coupons").get_json()["coupons"]}
    assert "SAVE20" in admin_codes
    assert "SAVE10" not in admin_codes
    assert "WELCOME200" not in admin_codes
    assert "HELLO200" not in admin_codes


def test_coupon_sql_files_have_no_raw_percent_in_execute_calls():
    root = Path(__file__).resolve().parent.parent
    for rel in ("routes/coupons.py", "routes/orders.py"):
        text = (root / rel).read_text(encoding="utf-8")
        # Check lines that look like SQL statements don't contain unescaped '%'
        for idx, line in enumerate(text.splitlines(), 1):
            stripped = line.strip()
            if any(kw in stripped for kw in ("SELECT ", "INSERT ", "UPDATE ", "DELETE ", "WHERE ", "GROUP BY ")):
                assert "%" not in stripped, f"Raw '%' found in SQL at {rel}:{idx}: {stripped}"
