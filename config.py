import os
from dotenv import load_dotenv

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
load_dotenv(os.path.join(BASE_DIR, ".env"))

FLASK_DEBUG = os.environ.get("FLASK_DEBUG", "false").strip().lower() in ("1", "true", "yes", "on")

COUPONS = {
    "SAVE10": {"type": "percent", "value": 10, "minOrder": 0, "label": "10% OFF"},
    "WELCOME200": {"type": "flat", "value": 200, "minOrder": 999, "label": "₹200 OFF on ₹999+"},
    "FLASH15": {"type": "percent", "value": 15, "minOrder": 1499, "label": "15% OFF on ₹1,499+"},
}

ORDER_STAGES = ["Confirmed", "Packed", "Shipped", "Delivered"]
FREE_SHIPPING_THRESHOLD = 499
DELIVERY_FEE = 49


def get_database_url():
    """Return normalized PostgreSQL URL from DATABASE_URL, or empty string for SQLite."""
    url = os.environ.get("DATABASE_URL", "").strip()
    if url.startswith("postgres://"):
        return "postgresql://" + url[len("postgres://"):]
    return url


def get_razorpay_config():
    """Return Razorpay server-side credentials and enabled flag."""
    key_id = os.environ.get("RAZORPAY_KEY_ID", "").strip()
    key_secret = os.environ.get("RAZORPAY_KEY_SECRET", "").strip()
    webhook_secret = os.environ.get("RAZORPAY_WEBHOOK_SECRET", "").strip()
    return {
        "key_id": key_id,
        "key_secret": key_secret,
        "webhook_secret": webhook_secret,
        "enabled": bool(key_id and key_secret),
    }


def get_cloudinary_config():
    """Return Cloudinary server-side credentials and enabled flag."""
    cloud_name = os.environ.get("CLOUDINARY_CLOUD_NAME", "").strip()
    api_key = os.environ.get("CLOUDINARY_API_KEY", "").strip()
    api_secret = os.environ.get("CLOUDINARY_API_SECRET", "").strip()
    return {
        "cloud_name": cloud_name,
        "api_key": api_key,
        "api_secret": api_secret,
        "enabled": bool(cloud_name and api_key and api_secret),
    }


def is_demo_admin_enabled():
    """Return whether 1-click demo admin login is enabled."""
    raw = os.environ.get("ENABLE_DEMO_ADMIN")
    if raw is None or raw.strip() == "":
        raw = os.environ.get("ALLOW_DEMO_ADMIN")
    if raw is not None and raw.strip() != "":
        return raw.strip().lower() in ("1", "true", "yes", "on")
    return not (os.environ.get("RENDER") or os.environ.get("PRODUCTION") == "1")


def get_resend_config():
    """Return optional Resend email settings for password reset emails."""
    api_key = os.environ.get("RESEND_API_KEY", "").strip()
    mail_from = os.environ.get("MAIL_FROM", "ShopEase <onboarding@resend.dev>").strip()
    app_base_url = os.environ.get("APP_BASE_URL", "http://127.0.0.1:5001").strip().rstrip("/")
    return {"api_key": api_key, "mail_from": mail_from, "app_base_url": app_base_url, "enabled": bool(api_key)}


def get_admin_seed_config():
    """Return admin email/password config for seeding without exposing defaults in production."""
    env_email = os.environ.get("ADMIN_EMAIL", "").strip().lower()
    env_password = os.environ.get("ADMIN_PASSWORD", "").strip()
    explicit = bool(env_email and env_password)
    email = env_email or "admin@shopease.demo"
    if env_password:
        password = env_password
    elif is_demo_admin_enabled():
        password = "admin1234"
    else:
        password = ""
    return {"email": email, "password": password, "explicit": explicit}


def get_secret_key():
    """Return the Flask secret key from SECRET_KEY or SHOPEASE_SECRET_KEY."""
    secret = (os.environ.get("SECRET_KEY") or os.environ.get("SHOPEASE_SECRET_KEY") or "").strip()
    if secret:
        return secret
    if FLASK_DEBUG or not (os.environ.get("RENDER") or os.environ.get("PRODUCTION") == "1"):
        return "dev-secret-change-in-production"
    raise RuntimeError("SECRET_KEY must be set in production.")
