"""Hardened media upload service for ShopEase (Cloudinary SDK + local dev fallback)."""

import io
import logging
import os
import re
import uuid

import cloudinary
import cloudinary.uploader
from cloudinary.exceptions import Error as CloudinaryError

from config import get_cloudinary_config, is_production_env

logger = logging.getLogger(__name__)

MAX_IMAGE_BYTES = 8 * 1024 * 1024  # 8 MB per image
MAX_REQUEST_BYTES = 25 * 1024 * 1024  # 25 MB request ceiling
MAX_BATCH_FILES = 6

ALLOWED_IMAGE_MIMES = {
    "image/jpeg": ".jpg",
    "image/png": ".png",
    "image/webp": ".webp",
    "image/gif": ".gif",
    "image/avif": ".avif",
}
ALLOWED_IMAGE_EXTS = {".jpg", ".jpeg", ".png", ".webp", ".gif", ".avif"}

CLOUDINARY_UPLOAD_TRANSFORMATIONS = [
    {"width": 1600, "height": 1600, "crop": "limit"},
    {"quality": "auto:good"},
    {"fetch_format": "auto"},
]


def configure_cloudinary():
    """Configure the official Cloudinary SDK from env vars and return config dict."""
    cfg = get_cloudinary_config()
    if cfg["enabled"]:
        cloudinary.config(
            cloud_name=cfg["cloud_name"],
            api_key=cfg["api_key"],
            api_secret=cfg["api_secret"],
            secure=True,
        )
    return cfg


def get_upload_config_status():
    """Return safe diagnostic status for admin health checks (never leaks secrets)."""
    cfg = get_cloudinary_config()
    prod = is_production_env()
    return {
        "provider": "cloudinary" if (cfg["enabled"] or prod) else "local",
        "configured": bool(cfg["enabled"]),
        "missing_vars": cfg["missing_vars"],
    }


def detect_image_mime(raw):
    """Detect real image MIME type from magic bytes (supports JPEG, PNG, GIF, WebP, AVIF)."""
    if raw.startswith(b"\xff\xd8\xff"):
        return "image/jpeg"
    if raw.startswith(b"\x89PNG\r\n\x1a\n"):
        return "image/png"
    if raw.startswith((b"GIF87a", b"GIF89a")):
        return "image/gif"
    if len(raw) >= 12 and raw[:4] == b"RIFF" and raw[8:12] == b"WEBP":
        return "image/webp"
    if len(raw) >= 12 and raw[4:8] == b"ftyp" and raw[8:12] in (b"avif", b"avis", b"mif1", b"msf1"):
        return "image/avif"
    return None


def _sanitize_error_text(msg, cfg=None):
    """Strip secrets and overly verbose details from upstream Cloudinary messages."""
    text = re.sub(r"\s+", " ", str(msg or "")).strip()
    if cfg:
        for secret_key in ("api_secret", "api_key"):
            secret_val = cfg.get(secret_key) or ""
            if secret_val and len(secret_val) >= 4:
                text = text.replace(secret_val, "[redacted]")
    return text[:200] if text else "Unknown upstream error"


def classify_cloudinary_error(exc, cfg=None):
    """Convert a Cloudinary exception into a clean (message, http_status) tuple."""
    raw_msg = str(exc or "")
    lower = raw_msg.lower()
    sanitized = _sanitize_error_text(raw_msg, cfg=cfg)
    if any(tok in lower for tok in ("api_key", "api_secret", "invalid signature", "unauthorized", "401", "403", "must supply", "unknown api key")):
        return f"Cloudinary authentication failed (check API key/secret): {sanitized}", 502
    if "cloud_name" in lower or "invalid cloud" in lower:
        return f"Cloudinary cloud name is invalid (check CLOUDINARY_CLOUD_NAME): {sanitized}", 502
    return f"Cloudinary rejected the file: {sanitized}", 502


def validate_image_file(file_obj):
    """Validate an uploaded FileStorage object.

    Returns (raw_bytes, detected_mime, error_tuple) where error_tuple is (message, status_code).
    Always resets file_obj.stream to position 0 after reading.
    """
    if not file_obj or not (file_obj.filename or "").strip():
        return None, None, ("No image file provided", 400)

    filename = file_obj.filename.strip()
    ext = os.path.splitext(filename)[1].lower()
    mimetype = (file_obj.mimetype or "").strip().lower()

    if mimetype and mimetype not in ALLOWED_IMAGE_MIMES:
        return None, None, ("Unsupported file format. Allowed: JPG, PNG, WebP, GIF, AVIF.", 400)
    if ext and ext not in ALLOWED_IMAGE_EXTS:
        return None, None, ("Unsupported file format. Allowed: JPG, PNG, WebP, GIF, AVIF.", 400)

    try:
        if getattr(file_obj, "stream", None) is not None:
            file_obj.stream.seek(0)
        raw = file_obj.read()
    finally:
        if getattr(file_obj, "stream", None) is not None:
            try:
                file_obj.stream.seek(0)
            except (OSError, ValueError):
                pass

    if not raw:
        return None, None, ("Empty file", 400)
    if len(raw) > MAX_IMAGE_BYTES:
        return None, None, ("Image exceeds 8 MB limit", 400)

    detected_mime = detect_image_mime(raw)
    if not detected_mime or detected_mime not in ALLOWED_IMAGE_MIMES:
        return None, None, ("File contents are not a valid JPG, PNG, WebP, GIF, or AVIF image", 400)

    return raw, detected_mime, None


def upload_bytes_to_cloudinary(raw_bytes, folder="shopease/products"):
    """Upload raw image bytes to Cloudinary using the official SDK.

    Raises RuntimeError (503-equivalent) or CloudinaryUploadError with safe message.
    """
    cfg = configure_cloudinary()
    if not cfg["enabled"]:
        raise CloudinaryConfigError(
            "Cloudinary is not configured on the server. Set CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY, and CLOUDINARY_API_SECRET."
        )

    stream = io.BytesIO(raw_bytes)
    stream.seek(0)
    try:
        result = cloudinary.uploader.upload(
            stream,
            folder=folder,
            resource_type="image",
            unique_filename=True,
            overwrite=False,
            transformation=CLOUDINARY_UPLOAD_TRANSFORMATIONS,
            cloud_name=cfg["cloud_name"],
            api_key=cfg["api_key"],
            api_secret=cfg["api_secret"],
        )
    except Exception as exc:
        logger.exception("Cloudinary upload failed (folder=%s): %s", folder, exc)
        msg, status = classify_cloudinary_error(exc, cfg=cfg)
        raise CloudinaryUploadError(msg, status=status) from exc

    secure_url = (result or {}).get("secure_url")
    if not secure_url:
        logger.error("Cloudinary upload response missing secure_url: %r", result)
        raise CloudinaryUploadError("Cloudinary did not return a secure image URL", status=502)
    return secure_url


def save_image_locally(raw_bytes, detected_mime, static_folder, prefix=""):
    """Save image bytes to local /uploads/ directory (development fallback only)."""
    ext = ALLOWED_IMAGE_MIMES[detected_mime]
    filename = f"{prefix}{uuid.uuid4().hex}{ext}"
    upload_dir = os.path.join(static_folder, "uploads")
    os.makedirs(upload_dir, exist_ok=True)
    with open(os.path.join(upload_dir, filename), "wb") as out:
        out.write(raw_bytes)
    return f"/uploads/{filename}"


class CloudinaryConfigError(Exception):
    status = 503


class CloudinaryUploadError(Exception):
    def __init__(self, message, status=502):
        super().__init__(message)
        self.status = status
