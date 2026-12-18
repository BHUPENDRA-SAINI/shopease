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


def get_secret_key():
    """Return the Flask secret key, requiring it in non-debug production mode."""
    secret = os.environ.get("SHOPEASE_SECRET_KEY", "").strip()
    if secret:
        return secret
    if FLASK_DEBUG:
        return "dev-secret-change-in-production"
    raise RuntimeError("SHOPEASE_SECRET_KEY must be set when FLASK_DEBUG is disabled.")
