import base64
import json
import logging
import os
from flask import Blueprint, current_app, jsonify, request
from auth_utils import get_current_user, require_auth
from config import get_cloudinary_config, is_production_env
from db import compute_review_stats, get_db, serialize_review
from routes.products import MAX_IMAGE_BYTES, _default_upload_to_cloudinary, _detect_image_mime, _upload_to_cloudinary
from services.media import CloudinaryConfigError, CloudinaryUploadError, save_image_locally, upload_bytes_to_cloudinary

logger = logging.getLogger(__name__)

reviews_bp = Blueprint("reviews", __name__)

REVIEW_IMAGE_MIMES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
}
REVIEW_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp"}


def has_delivered_purchase(db, user_id, product_id):
    """Return True if user has at least one Delivered order containing product_id."""
    if not user_id:
        return False
    rows = db.execute(
        "SELECT items_json, status FROM orders WHERE user_id = ? AND LOWER(status) = 'delivered'",
        (user_id,),
    ).fetchall()
    for r in rows:
        try:
            items = json.loads(r["items_json"])
        except (TypeError, ValueError):
            items = []
        for it in items:
            try:
                if int(it.get("id")) == int(product_id):
                    return True
            except (TypeError, ValueError):
                continue
    return False


def check_review_eligibility(db, user, product_row):
    """Return (can_review, reason) for the given user and product."""
    if not user:
        return False, "Sign in after your order is Delivered to leave a verified review."
    seller_id = product_row["seller_id"] if "seller_id" in product_row.keys() else None
    if seller_id is not None and seller_id == user["id"]:
        return False, "Sellers cannot review their own products."
    if not has_delivered_purchase(db, user["id"], product_row["id"]):
        return False, "You can leave a verified review once your order for this product is Delivered."
    return True, ""


def _fetch_product_reviews_payload(db, product_id, current_user):
    rows = db.execute(
        "SELECT * FROM reviews WHERE product_id = ? ORDER BY created_at DESC, id DESC",
        (product_id,),
    ).fetchall()
    reviews = [serialize_review(r, current_user=current_user) for r in rows]
    avg_rating, review_count, breakdown = compute_review_stats(reviews)
    return reviews, avg_rating, review_count, breakdown


def _save_review_image(file_obj):
    """Validate and upload optional review photo via Cloudinary (or local uploads fallback)."""
    filename = (file_obj.filename or "").strip()
    ext = os.path.splitext(filename)[1].lower()
    mimetype = (file_obj.mimetype or "").strip().lower()
    if mimetype not in REVIEW_IMAGE_MIMES or (ext and ext not in REVIEW_IMAGE_EXTS):
        return None, ("Only JPG, JPEG, PNG, or WebP review photos are allowed", 400)

    raw = file_obj.read()
    if not raw:
        return None, ("Uploaded photo is empty", 400)
    if len(raw) > MAX_IMAGE_BYTES:
        return None, ("Review photo must be 8MB or smaller", 400)

    detected = _detect_image_mime(raw)
    if detected not in REVIEW_IMAGE_MIMES:
        return None, ("File contents are not a valid JPG, PNG, or WebP image", 400)

    cld = get_cloudinary_config()
    if cld["enabled"]:
        try:
            if _upload_to_cloudinary is not _default_upload_to_cloudinary:
                encoded = base64.b64encode(raw).decode("ascii")
                data_uri = f"data:{detected};base64,{encoded}"
                url = _upload_to_cloudinary(
                    data_uri,
                    cld["cloud_name"],
                    cld["api_key"],
                    cld["api_secret"],
                    folder="shopease/reviews",
                )
            else:
                url = upload_bytes_to_cloudinary(raw, folder="shopease/reviews")
            return url, None
        except CloudinaryConfigError as exc:
            return None, (str(exc), exc.status)
        except CloudinaryUploadError as exc:
            return None, (str(exc), exc.status)
        except Exception as exc:
            logger.exception("Review photo Cloudinary upload failed: %s", exc)
            return None, (f"Cloudinary rejected the file: {str(exc)[:180]}", 502)

    if is_production_env():
        return None, (
            "Cloudinary is not configured on the server. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET.",
            503,
        )

    return save_image_locally(raw, detected, current_app.static_folder, prefix="review_"), None


@reviews_bp.route("/api/products/<int:product_id>/reviews", methods=["GET"])
def get_product_reviews(product_id):
    db = get_db()
    product = db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    if not product:
        return jsonify({"error": "Product not found"}), 404

    user = get_current_user()
    reviews, avg_rating, review_count, breakdown = _fetch_product_reviews_payload(db, product_id, user)
    can_review, reason = check_review_eligibility(db, user, product)
    return jsonify(
        {
            "reviews": reviews,
            "avg_rating": avg_rating,
            "review_count": review_count,
            "breakdown": breakdown,
            "can_review": can_review,
            "can_review_reason": reason,
        }
    )


@reviews_bp.route("/api/products/<int:product_id>/reviews", methods=["POST"])
@require_auth
def create_or_update_review(product_id):
    db = get_db()
    product = db.execute("SELECT * FROM products WHERE id = ?", (product_id,)).fetchone()
    if not product:
        return jsonify({"error": "Product not found"}), 404

    user = get_current_user()
    can_review, reason = check_review_eligibility(db, user, product)
    if not can_review:
        return jsonify({"error": reason}), 403

    is_multipart = request.content_type and "multipart/form-data" in request.content_type.lower()
    if is_multipart:
        raw_rating = request.form.get("rating")
        raw_comment = request.form.get("comment")
        if raw_comment is None:
            raw_comment = request.form.get("text")
        image_file = request.files.get("image") or request.files.get("photo")
    else:
        data = request.get_json(silent=True) or {}
        raw_rating = data.get("rating")
        raw_comment = data.get("comment")
        if raw_comment is None:
            raw_comment = data.get("text")
        image_file = None

    try:
        rating = int(raw_rating)
    except (TypeError, ValueError):
        return jsonify({"error": "Rating must be an integer between 1 and 5"}), 400
    if not (1 <= rating <= 5):
        return jsonify({"error": "Rating must be an integer between 1 and 5"}), 400

    comment = (raw_comment or "").strip()
    if not comment:
        return jsonify({"error": "Review comment cannot be empty"}), 400
    if len(comment) > 1000:
        return jsonify({"error": "Review comment must be 1000 characters or fewer"}), 400

    uploaded_url = None
    if image_file and (image_file.filename or "").strip():
        uploaded_url, err = _save_review_image(image_file)
        if err:
            msg, code = err
            return jsonify({"error": msg}), code

    author_name = (user["name"] or "Verified Buyer").strip()
    existing = db.execute(
        "SELECT * FROM reviews WHERE user_id = ? AND product_id = ?",
        (user["id"], product_id),
    ).fetchone()

    if existing:
        final_image = uploaded_url if uploaded_url is not None else (existing["image_url"] or "")
        db.execute(
            """
            UPDATE reviews
            SET author = ?, author_name = ?, rating = ?, text = ?, comment = ?,
                image_url = ?, verified_purchase = ?, created_at = CURRENT_TIMESTAMP
            WHERE id = ?
            """,
            (author_name, author_name, rating, comment, comment, final_image, True, existing["id"]),
        )
        review_id = existing["id"]
        status_code = 200
    else:
        final_image = uploaded_url or ""
        cur = db.execute(
            """
            INSERT INTO reviews (product_id, user_id, author, author_name, rating, text, comment, image_url, verified_purchase)
            VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?)
            RETURNING id
            """,
            (product_id, user["id"], author_name, author_name, rating, comment, comment, final_image, True),
        )
        review_id = cur.fetchone()["id"]
        status_code = 201

    db.commit()
    saved_row = db.execute("SELECT * FROM reviews WHERE id = ?", (review_id,)).fetchone()
    saved_review = serialize_review(saved_row, current_user=user)
    reviews, avg_rating, review_count, breakdown = _fetch_product_reviews_payload(db, product_id, user)

    return jsonify(
        {
            **saved_review,
            "review": saved_review,
            "reviews": reviews,
            "avg_rating": avg_rating,
            "review_count": review_count,
            "breakdown": breakdown,
            "can_review": True,
            "can_review_reason": "",
        }
    ), status_code


@reviews_bp.route("/api/reviews/<int:review_id>", methods=["DELETE"])
@require_auth
def delete_review(review_id):
    db = get_db()
    row = db.execute("SELECT * FROM reviews WHERE id = ?", (review_id,)).fetchone()
    if not row:
        return jsonify({"error": "Review not found"}), 404

    user = get_current_user()
    is_admin = (user["role"] or "customer") == "admin"
    review_user_id = row["user_id"] if "user_id" in row.keys() else None
    if not is_admin and review_user_id != user["id"]:
        return jsonify({"error": "You can only delete your own reviews"}), 403

    product_id = row["product_id"]
    db.execute("DELETE FROM reviews WHERE id = ?", (review_id,))
    db.commit()

    reviews, avg_rating, review_count, breakdown = _fetch_product_reviews_payload(db, product_id, user)
    return jsonify(
        {
            "ok": True,
            "id": review_id,
            "reviews": reviews,
            "avg_rating": avg_rating,
            "review_count": review_count,
            "breakdown": breakdown,
        }
    )
