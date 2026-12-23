"""Tests for hardened Cloudinary SDK upload service and endpoints."""

import io
from unittest.mock import patch

from config import get_cloudinary_config
from services.media import MAX_IMAGE_BYTES

PNG_1X1 = (
    b"\x89PNG\r\n\x1a\n\x00\x00\x00\rIHDR\x00\x00\x00\x01\x00\x00\x00\x01"
    b"\x08\x02\x00\x00\x00\x90wS\xde\x00\x00\x00\x0cIDATx\x9cc\xf8\xcf\xc0"
    b"\x00\x00\x03\x01\x01\x00\x18\xdd\x8d\xb0\x00\x00\x00\x00IEND\xaeB`\x82"
)


def _login_admin(app):
    admin = app.test_client()
    assert admin.post("/api/auth/demo-admin").status_code == 200
    return admin


def _set_cloudinary_env(monkeypatch, cloud="my_cloud", key="12345678", secret="supersecretval"):
    monkeypatch.setenv("CLOUDINARY_CLOUD_NAME", f' "{cloud}" ')
    monkeypatch.setenv("CLOUDINARY_API_KEY", f"'{key}'")
    monkeypatch.setenv("CLOUDINARY_API_SECRET", f" {secret} ")


def test_cloudinary_config_url_and_quote_stripping(monkeypatch):
    monkeypatch.delenv("CLOUDINARY_CLOUD_NAME", raising=False)
    monkeypatch.delenv("CLOUDINARY_API_KEY", raising=False)
    monkeypatch.delenv("CLOUDINARY_API_SECRET", raising=False)
    monkeypatch.setenv("CLOUDINARY_URL", "cloudinary://key999:sec999@cloud999")

    cfg = get_cloudinary_config()
    assert cfg["enabled"] is True
    assert cfg["cloud_name"] == "cloud999"
    assert cfg["api_key"] == "key999"
    assert cfg["api_secret"] == "sec999"
    assert cfg["missing_vars"] == []

    monkeypatch.delenv("CLOUDINARY_URL", raising=False)
    _set_cloudinary_env(monkeypatch, cloud="clean_cloud", key="k1", secret="s1")
    cfg2 = get_cloudinary_config()
    assert cfg2["cloud_name"] == "clean_cloud"
    assert cfg2["api_key"] == "k1"
    assert cfg2["api_secret"] == "s1"


def test_single_and_multi_upload_pass_seeked_bytes_to_cloudinary(app, monkeypatch):
    _set_cloudinary_env(monkeypatch)
    admin = _login_admin(app)
    captured = []

    def fake_sdk_upload(stream, **kwargs):
        pos = stream.tell()
        data = stream.read()
        captured.append((pos, data, kwargs))
        idx = len(captured)
        return {"secure_url": f"https://res.cloudinary.com/my_cloud/image/upload/v1/shopease/products/p{idx}.webp"}

    with patch("services.media.cloudinary.uploader.upload", side_effect=fake_sdk_upload):
        single = admin.post(
            "/api/upload/image",
            data={"image": (io.BytesIO(PNG_1X1), "shot.png", "image/png")},
            content_type="multipart/form-data",
        )
        assert single.status_code == 200
        assert single.get_json() == {
            "url": "https://res.cloudinary.com/my_cloud/image/upload/v1/shopease/products/p1.webp",
            "provider": "cloudinary",
        }

        multi = admin.post(
            "/api/upload/images",
            data={
                "images": [
                    (io.BytesIO(PNG_1X1), "a.png", "image/png"),
                    (io.BytesIO(PNG_1X1), "b.png", "image/png"),
                ]
            },
            content_type="multipart/form-data",
        )
        assert multi.status_code == 200
        body = multi.get_json()
        assert len(body["urls"]) == 2
        assert body["failed"] == []
        assert body["provider"] == "cloudinary"

    assert len(captured) == 3
    for pos, data, kwargs in captured:
        assert pos == 0
        assert data == PNG_1X1
        assert kwargs["folder"] == "shopease/products"
        assert kwargs["resource_type"] == "image"
        assert kwargs["unique_filename"] is True
        assert kwargs["overwrite"] is False
        assert isinstance(kwargs["transformation"], list)


def test_partial_multi_upload_failure_keeps_valid_urls(app, monkeypatch):
    _set_cloudinary_env(monkeypatch)
    admin = _login_admin(app)

    with patch(
        "services.media.cloudinary.uploader.upload",
        return_value={"secure_url": "https://res.cloudinary.com/my_cloud/image/upload/v1/ok.webp"},
    ):
        res = admin.post(
            "/api/upload/images",
            data={
                "images": [
                    (io.BytesIO(PNG_1X1), "valid.png", "image/png"),
                    (io.BytesIO(b"not-an-image"), "bad.txt", "text/plain"),
                ]
            },
            content_type="multipart/form-data",
        )
    assert res.status_code == 200
    data = res.get_json()
    assert data["urls"] == ["https://res.cloudinary.com/my_cloud/image/upload/v1/ok.webp"]
    assert len(data["failed"]) == 1
    assert data["failed"][0]["filename"] == "bad.txt"
    assert "Unsupported file format" in data["failed"][0]["error"]


def test_missing_cloudinary_in_production_returns_503_no_disk_write(app, tmp_path, monkeypatch):
    monkeypatch.delenv("CLOUDINARY_URL", raising=False)
    monkeypatch.delenv("CLOUDINARY_CLOUD_NAME", raising=False)
    monkeypatch.delenv("CLOUDINARY_API_KEY", raising=False)
    monkeypatch.delenv("CLOUDINARY_API_SECRET", raising=False)
    app.static_folder = str(tmp_path)

    admin = _login_admin(app)
    monkeypatch.setenv("RENDER", "true")
    res = admin.post(
        "/api/upload/image",
        data={"image": (io.BytesIO(PNG_1X1), "pic.png", "image/png")},
        content_type="multipart/form-data",
    )
    assert res.status_code == 503
    assert "CLOUDINARY_CLOUD_NAME" in res.get_json()["error"]
    assert not (tmp_path / "uploads").exists()

    multi = admin.post(
        "/api/upload/images",
        data={"images": [(io.BytesIO(PNG_1X1), "pic.png", "image/png")]},
        content_type="multipart/form-data",
    )
    assert multi.status_code == 503
    assert not (tmp_path / "uploads").exists()


def test_validation_errors_oversized_and_cloudinary_auth_error(app, monkeypatch):
    _set_cloudinary_env(monkeypatch, secret="TOP_SECRET_DO_NOT_LEAK")
    admin = _login_admin(app)

    # Empty file -> 400
    empty_res = admin.post(
        "/api/upload/image",
        data={"image": (io.BytesIO(b""), "empty.png", "image/png")},
        content_type="multipart/form-data",
    )
    assert empty_res.status_code == 400
    assert "Empty file" in empty_res.get_json()["error"]

    # Invalid file type -> 400
    txt_res = admin.post(
        "/api/upload/image",
        data={"image": (io.BytesIO(b"hello"), "doc.pdf", "application/pdf")},
        content_type="multipart/form-data",
    )
    assert txt_res.status_code == 400
    assert "Unsupported file format" in txt_res.get_json()["error"]

    # Per-file > 8 MB -> 400
    big_bytes = PNG_1X1 + b"\x00" * (MAX_IMAGE_BYTES + 10)
    big_res = admin.post(
        "/api/upload/image",
        data={"image": (io.BytesIO(big_bytes), "huge.png", "image/png")},
        content_type="multipart/form-data",
    )
    assert big_res.status_code == 400
    assert "8 MB" in big_res.get_json()["error"]

    # Request > MAX_CONTENT_LENGTH -> JSON 413
    prev_max = app.config["MAX_CONTENT_LENGTH"]
    app.config["MAX_CONTENT_LENGTH"] = 64
    try:
        r413 = admin.post(
            "/api/upload/image",
            data={"image": (io.BytesIO(PNG_1X1 * 10), "big.png", "image/png")},
            content_type="multipart/form-data",
        )
        assert r413.status_code == 413
        assert "8 MB" in r413.get_json()["error"]
    finally:
        app.config["MAX_CONTENT_LENGTH"] = prev_max

    # Upstream auth failure -> 502 with clean message & no leaked secret
    with patch(
        "services.media.cloudinary.uploader.upload",
        side_effect=Exception("Invalid Signature for api_secret TOP_SECRET_DO_NOT_LEAK"),
    ):
        auth_err = admin.post(
            "/api/upload/image",
            data={"image": (io.BytesIO(PNG_1X1), "pic.png", "image/png")},
            content_type="multipart/form-data",
        )
    assert auth_err.status_code == 502
    err_body = auth_err.get_json()["error"]
    assert "authentication failed" in err_body.lower()
    assert "TOP_SECRET_DO_NOT_LEAK" not in err_body


def test_upload_auth_and_admin_upload_status_endpoint(app, client, monkeypatch):
    _set_cloudinary_env(monkeypatch, secret="NEVER_EXPOSE_SECRET")

    # Guest blocked
    assert client.post("/api/upload/image").status_code == 401
    assert client.post("/api/upload/images").status_code == 401
    assert client.get("/api/admin/upload-status").status_code == 401

    # Customer blocked
    cust = app.test_client()
    assert cust.post("/api/auth/demo").status_code == 200
    assert cust.post("/api/upload/image").status_code == 403
    assert cust.post("/api/upload/images").status_code == 403
    assert cust.get("/api/admin/upload-status").status_code == 403

    # Admin can read diagnostics without secrets
    admin = _login_admin(app)
    status_res = admin.get("/api/admin/upload-status")
    assert status_res.status_code == 200
    sdata = status_res.get_json()
    assert sdata == {"provider": "cloudinary", "configured": True, "missing_vars": []}
    assert "NEVER_EXPOSE_SECRET" not in str(sdata)

    # Approved seller can upload
    seller = app.test_client()
    assert (
        seller.post(
            "/api/auth/signup",
            json={"name": "Seller Up", "email": "sellerup@example.com", "password": "password123"},
        ).status_code
        == 201
    )
    app_id = seller.post(
        "/api/seller/apply",
        json={"store_name": "Up Store", "description": "Photos", "phone": "9000044444", "pickup_address": "BLR"},
    ).get_json()["profile"]["id"]
    assert admin.post(f"/api/admin/seller-applications/{app_id}/approve").status_code == 200
    assert seller.get("/api/admin/upload-status").status_code == 403

    with patch(
        "services.media.cloudinary.uploader.upload",
        return_value={"secure_url": "https://res.cloudinary.com/my_cloud/image/upload/v1/seller.webp"},
    ):
        up = seller.post(
            "/api/upload/image",
            data={"image": (io.BytesIO(PNG_1X1), "seller.png", "image/png")},
            content_type="multipart/form-data",
        )
    assert up.status_code == 200
    assert up.get_json()["provider"] == "cloudinary"
