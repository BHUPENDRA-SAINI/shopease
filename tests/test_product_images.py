"""Tests for multi-photo product support, cover syncing, and multi-image uploads."""

import io
from db import normalize_product_images

PNG_1X1 = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
    b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _login_admin(app):
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200
    return admin


def _create_approved_seller(app, admin, email, store_name):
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
            "description": "Multi photo store",
            "phone": "9000033333",
            "pickup_address": "BLR",
        },
    ).get_json()["profile"]["id"]
    assert admin.post(f"/api/admin/seller-applications/{app_id}/approve").status_code == 200
    return seller


def test_normalize_product_images_helper():
    assert normalize_product_images("https://a.test/1.jpg", None) == ["https://a.test/1.jpg"]
    assert normalize_product_images("", "not-valid-json") == []
    assert normalize_product_images(
        "https://a.test/cover.jpg",
        '[" https://a.test/2.jpg ", "https://a.test/cover.jpg", "", null, "https://a.test/3.jpg"]',
    ) == ["https://a.test/cover.jpg", "https://a.test/2.jpg", "https://a.test/3.jpg"]

    many = [f"https://a.test/{i}.jpg" for i in range(1, 10)]
    capped = normalize_product_images(None, many)
    assert len(capped) == 6
    assert capped == [f"https://a.test/{i}.jpg" for i in range(1, 7)]


def test_create_product_with_multiple_images_and_legacy_single(app, client):
    admin = _login_admin(app)

    urls = [
        "https://cdn.example.com/p1.jpg",
        "https://cdn.example.com/p2.jpg",
        "https://cdn.example.com/p3.jpg",
        "https://cdn.example.com/p4.jpg",
    ]
    res = admin.post(
        "/api/products",
        json={
            "name": "Multi Photo Headphones",
            "category": "Electronics",
            "price": 1999,
            "description": "Includes four angles",
            "images": urls,
        },
    )
    assert res.status_code == 201
    prod = res.get_json()
    assert prod["images"] == urls
    assert prod["image"] == urls[0]

    # Appears consistently in /api/products and /api/products/search
    listed = next(p for p in client.get("/api/products").get_json() if p["id"] == prod["id"])
    assert listed["images"] == urls
    assert listed["image"] == urls[0]

    searched = client.get("/api/products/search?q=Multi+Photo+Headphones").get_json()["items"]
    assert searched[0]["images"] == urls
    assert searched[0]["image"] == urls[0]

    # Legacy single-image create (no `images` field)
    single_url = "https://cdn.example.com/legacy.jpg"
    leg = admin.post(
        "/api/products",
        json={
            "name": "Legacy Single Photo",
            "category": "Home",
            "price": 799,
            "description": "Classic single photo",
            "image": single_url,
        },
    )
    assert leg.status_code == 201
    leg_data = leg.get_json()
    assert leg_data["image"] == single_url
    assert leg_data["images"] == [single_url]

    # Seeded products also return images: [image]
    seeded = client.get("/api/products").get_json()
    assert all(isinstance(p["images"], list) and p["images"][0] == p["image"] for p in seeded)


def test_update_reorder_cover_remove_cap_and_sanitize_images(app):
    admin = _login_admin(app)
    initial = [f"https://cdn.example.com/img{i}.jpg" for i in range(1, 5)]
    prod = admin.post(
        "/api/products",
        json={
            "name": "Reorderable Desk Lamp",
            "category": "Home",
            "price": 1299,
            "description": "Test reorder",
            "images": initial,
        },
    ).get_json()
    pid = prod["id"]

    # Reorder cover and remove one photo via PUT
    reordered = [initial[2], initial[0], initial[3]]
    upd = admin.put(f"/api/products/{pid}", json={"images": reordered})
    assert upd.status_code == 200
    assert upd.get_json()["images"] == reordered
    assert upd.get_json()["image"] == initial[2]

    # PATCH with > 6 images + duplicates + whitespace caps at 6 cleanly
    excessive = [
        "  https://cdn.example.com/x1.jpg  ",
        "https://cdn.example.com/x2.jpg",
        "https://cdn.example.com/x1.jpg",
        "https://cdn.example.com/x3.jpg",
        "https://cdn.example.com/x4.jpg",
        "https://cdn.example.com/x5.jpg",
        "https://cdn.example.com/x6.jpg",
        "https://cdn.example.com/x7.jpg",
    ]
    patch = admin.patch(f"/api/products/{pid}", json={"images": excessive})
    assert patch.status_code == 200
    assert len(patch.get_json()["images"]) == 6
    assert patch.get_json()["image"] == "https://cdn.example.com/x1.jpg"

    # Unsafe image URL rejected with 400
    bad = admin.patch(f"/api/products/{pid}", json={"images": ["javascript:alert(1)"]})
    assert bad.status_code == 400

    # Updating only single `image` syncs `images` to [image]
    only_single = admin.patch(f"/api/products/{pid}", json={"image": "https://cdn.example.com/solo.jpg"})
    assert only_single.status_code == 200
    assert only_single.get_json()["image"] == "https://cdn.example.com/solo.jpg"
    assert only_single.get_json()["images"] == ["https://cdn.example.com/solo.jpg"]


def test_seller_cannot_edit_other_sellers_product_images(app):
    admin = _login_admin(app)
    seller_a = _create_approved_seller(app, admin, "img_a@example.com", "Store A")
    seller_b = _create_approved_seller(app, admin, "img_b@example.com", "Store B")

    prod_a = seller_a.post(
        "/api/products",
        json={
            "name": "Seller A Watch",
            "category": "Wearables",
            "price": 2499,
            "description": "Owned by A",
            "images": ["https://cdn.example.com/a1.jpg", "https://cdn.example.com/a2.jpg"],
        },
    ).get_json()
    pid = prod_a["id"]

    # Seller B cannot update Seller A's images
    denied = seller_b.patch(
        f"/api/products/{pid}",
        json={"images": ["https://cdn.example.com/hacked.jpg"]},
    )
    assert denied.status_code == 403

    # Seller A can update their own images
    allowed = seller_a.patch(
        f"/api/products/{pid}",
        json={"images": ["https://cdn.example.com/a2.jpg", "https://cdn.example.com/a1.jpg"]},
    )
    assert allowed.status_code == 200
    assert allowed.get_json()["image"] == "https://cdn.example.com/a2.jpg"


def test_multi_image_upload_endpoint_and_limit(app, client, tmp_path, monkeypatch):
    monkeypatch.delenv("CLOUDINARY_CLOUD_NAME", raising=False)
    monkeypatch.delenv("CLOUDINARY_API_KEY", raising=False)
    monkeypatch.delenv("CLOUDINARY_API_SECRET", raising=False)
    app.static_folder = str(tmp_path)

    # Guest blocked
    assert client.post("/api/upload/images").status_code == 401

    admin = _login_admin(app)
    res = admin.post(
        "/api/upload/images",
        data={
            "images": [
                (io.BytesIO(PNG_1X1), "one.png", "image/png"),
                (io.BytesIO(PNG_1X1), "two.png", "image/png"),
                (io.BytesIO(PNG_1X1), "three.png", "image/png"),
            ]
        },
        content_type="multipart/form-data",
    )
    assert res.status_code == 200
    data = res.get_json()
    assert len(data["urls"]) == 3
    assert all(u.startswith("/uploads/") and u.endswith(".png") for u in data["urls"])

    # More than 6 files rejected
    too_many = admin.post(
        "/api/products/upload-images",
        data={"images": [(io.BytesIO(PNG_1X1), f"f{i}.png", "image/png") for i in range(7)]},
        content_type="multipart/form-data",
    )
    assert too_many.status_code == 400
