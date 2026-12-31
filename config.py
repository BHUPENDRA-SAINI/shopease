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


def _clean_env(name):
    """Read an env var and strip accidental whitespace and wrapping quotes."""
    val = (os.environ.get(name) or "").strip()
    if len(val) >= 2 and val[0] == val[-1] and val[0] in ('"', "'"):
        val = val[1:-1].strip()
    return val


def is_production_env():
    """Return True when running on Render or with PRODUCTION=1."""
    render_flag = _clean_env("RENDER").lower() in ("1", "true", "yes", "on")
    prod_flag = _clean_env("PRODUCTION") == "1"
    return bool(render_flag or prod_flag)


def get_cloudinary_config():
    """Return Cloudinary server-side credentials and enabled flag.

    Supports both individual env vars (CLOUDINARY_CLOUD_NAME, CLOUDINARY_API_KEY,
    CLOUDINARY_API_SECRET) and CLOUDINARY_URL (cloudinary://api_key:api_secret@cloud_name).
    """
    from urllib.parse import urlparse

    cloud_name = _clean_env("CLOUDINARY_CLOUD_NAME")
    api_key = _clean_env("CLOUDINARY_API_KEY")
    api_secret = _clean_env("CLOUDINARY_API_SECRET")
    cloudinary_url = _clean_env("CLOUDINARY_URL")

    if cloudinary_url and not (cloud_name and api_key and api_secret):
        parsed = urlparse(cloudinary_url)
        if parsed.scheme == "cloudinary":
            api_key = api_key or (parsed.username or "").strip()
            api_secret = api_secret or (parsed.password or "").strip()
            cloud_name = cloud_name or (parsed.hostname or "").strip()

    enabled = bool(cloud_name and api_key and api_secret)
    missing = []
    if not cloud_name:
        missing.append("CLOUDINARY_CLOUD_NAME")
    if not api_key:
        missing.append("CLOUDINARY_API_KEY")
    if not api_secret:
        missing.append("CLOUDINARY_API_SECRET")

    return {
        "cloud_name": cloud_name,
        "api_key": api_key,
        "api_secret": api_secret,
        "cloudinary_url": cloudinary_url,
        "enabled": enabled,
        "missing_vars": missing,
    }


def get_google_client_id():
    """Return Google OAuth Client ID for GSI/One Tap (public value, empty string if unset)."""
    return _clean_env("GOOGLE_CLIENT_ID")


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


# Ops Desk AI Agent defaults (read dynamically via get_agent_config() at runtime)
AGENT_ENABLED = False
OPENROUTER_API_KEY = ""
OPENROUTER_BASE_URL = "https://openrouter.ai/api/v1"
AGENT_ROUTER_MODEL = "google/gemini-2.0-flash-lite-001"
AGENT_DRAFT_MODEL = "google/gemini-2.0-flash-001"
AGENT_REASONING_MODEL = "anthropic/claude-3.5-sonnet"
AGENT_VISION_FALLBACK_MODEL = "google/gemma-4-26b-a4b-it:free"
AGENT_DAILY_COST_CAP_USD = 0.50
AGENT_ROUTER_CONFIDENCE_MIN = 0.70
AGENT_MAX_REQUESTS_PER_USER_HOUR = 20


def _parse_float_env(name, default, minimum=None, maximum=None):
    raw = _clean_env(name)
    try:
        val = float(raw) if raw != "" else float(default)
    except (TypeError, ValueError):
        val = float(default)
    if minimum is not None:
        val = max(minimum, val)
    if maximum is not None:
        val = min(maximum, val)
    return val


def _parse_int_env(name, default, minimum=None, maximum=None):
    raw = _clean_env(name)
    try:
        val = int(raw) if raw != "" else int(default)
    except (TypeError, ValueError):
        val = int(default)
    if minimum is not None:
        val = max(minimum, val)
    if maximum is not None:
        val = min(maximum, val)
    return val


def get_agent_config():
    """Return runtime configuration for the Ops Desk AI Agent."""
    enabled_raw = _clean_env("AGENT_ENABLED").lower()
    enabled = enabled_raw in ("1", "true", "yes", "on") if enabled_raw else AGENT_ENABLED
    base_url = (_clean_env("OPENROUTER_BASE_URL") or OPENROUTER_BASE_URL).rstrip("/")
    return {
        "enabled": bool(enabled),
        "openrouter_api_key": _clean_env("OPENROUTER_API_KEY"),
        "openrouter_base_url": base_url,
        "router_model": _clean_env("AGENT_ROUTER_MODEL") or AGENT_ROUTER_MODEL,
        "draft_model": _clean_env("AGENT_DRAFT_MODEL") or AGENT_DRAFT_MODEL,
        "reasoning_model": _clean_env("AGENT_REASONING_MODEL") or AGENT_REASONING_MODEL,
        "vision_fallback_model": os.environ.get("AGENT_VISION_FALLBACK_MODEL", AGENT_VISION_FALLBACK_MODEL).strip(),
        "daily_cost_cap_usd": _parse_float_env("AGENT_DAILY_COST_CAP_USD", AGENT_DAILY_COST_CAP_USD, minimum=0.0),
        "router_confidence_min": _parse_float_env(
            "AGENT_ROUTER_CONFIDENCE_MIN", AGENT_ROUTER_CONFIDENCE_MIN, minimum=0.0, maximum=1.0
        ),
        "max_requests_per_user_hour": _parse_int_env(
            "AGENT_MAX_REQUESTS_PER_USER_HOUR", AGENT_MAX_REQUESTS_PER_USER_HOUR, minimum=1, maximum=1000
        ),
        "timeout_seconds": _parse_float_env("AGENT_TIMEOUT_SECONDS", 20.0, minimum=1.0, maximum=60.0),
        "digest_cron_secret": _clean_env("OPS_DIGEST_CRON_SECRET"),
        "digest_recipient_email": _clean_env("OPS_DIGEST_RECIPIENT_EMAIL") or _clean_env("ADMIN_EMAIL").lower(),
        "async_default": _clean_env("AGENT_ASYNC_DEFAULT").lower() in ("1", "true", "yes", "on"),
        "async_max_workers": _parse_int_env("AGENT_ASYNC_MAX_WORKERS", 2, minimum=1, maximum=4),
        "stale_pending_seconds": _parse_int_env("AGENT_STALE_PENDING_SECONDS", 120, minimum=15, maximum=900),
    }
