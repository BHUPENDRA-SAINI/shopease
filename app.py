import os
from flask import Flask, jsonify, send_from_directory
from werkzeug.middleware.proxy_fix import ProxyFix
from auth_utils import require_admin
from config import (
    COUPONS,
    DELIVERY_FEE,
    FLASK_DEBUG,
    FREE_SHIPPING_THRESHOLD,
    ORDER_STAGES,
    get_cloudinary_config,
    get_database_url,
    get_razorpay_config,
    get_secret_key,
    is_demo_admin_enabled,
)
from db import DEFAULT_DB_PATH, close_db, get_db, init_db
from routes.auth import auth_bp
from routes.orders import orders_bp, webhooks_bp
from routes.products import products_bp


def create_app(test_config=None):
    """Create and configure the ShopEase Flask application."""
    app = Flask(__name__, static_folder="frontend", static_url_path="")
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
    app.secret_key = get_secret_key()
    app.config["DB_PATH"] = DEFAULT_DB_PATH
    app.config["DATABASE_URL"] = get_database_url()
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    app.config["SESSION_COOKIE_SECURE"] = bool(os.environ.get("RENDER") or os.environ.get("PRODUCTION") == "1")

    if test_config:
        app.config.update(test_config)
        if test_config.get("TESTING") and "DATABASE_URL" not in test_config:
            app.config["DATABASE_URL"] = ""

    app.teardown_appcontext(close_db)

    app.register_blueprint(auth_bp)
    app.register_blueprint(products_bp)
    app.register_blueprint(orders_bp)
    app.register_blueprint(webhooks_bp)

    @app.route("/")
    @app.route("/cart")
    @app.route("/checkout")
    @app.route("/wishlist")
    @app.route("/orders")
    @app.route("/admin")
    @app.route("/search")
    @app.route("/product/<int:product_id>")
    @app.route("/privacy")
    @app.route("/terms")
    @app.route("/refund-policy")
    @app.route("/shipping-policy")
    @app.route("/contact")
    def serve_index(product_id=None):
        return send_from_directory(app.static_folder, "index.html")

    @app.route("/api/config", methods=["GET"])
    def get_config():
        rzp = get_razorpay_config()
        return jsonify(
            {
                "coupons": COUPONS,
                "orderStages": ORDER_STAGES,
                "freeShippingThreshold": FREE_SHIPPING_THRESHOLD,
                "deliveryFee": DELIVERY_FEE,
                "razorpayEnabled": rzp["enabled"],
                "razorpayKeyId": rzp["key_id"] if rzp["enabled"] else "",
                "razorpayLiveMode": rzp["key_id"].startswith("rzp_live_"),
                "cloudinaryEnabled": get_cloudinary_config()["enabled"],
                "demoAdminEnabled": is_demo_admin_enabled(),
            }
        )

    @app.route("/api/admin/stats", methods=["GET"])
    @require_admin
    def admin_stats():
        db = get_db()
        orders = db.execute("SELECT total, status FROM orders").fetchall()
        products = db.execute("SELECT stock FROM products").fetchall()

        total_revenue = sum(o["total"] for o in orders if o["status"] != "Cancelled")
        total_orders = len(orders)
        pending_orders = sum(1 for o in orders if o["status"] not in ("Delivered", "Cancelled"))
        total_products = len(products)
        low_stock_count = sum(
            1 for p in products if (p["stock"] if "stock" in p.keys() and p["stock"] is not None else 15) <= 5
        )
        return jsonify(
            {
                "totalRevenue": total_revenue,
                "totalOrders": total_orders,
                "pendingOrders": pending_orders,
                "totalProducts": total_products,
                "lowStockCount": low_stock_count,
            }
        )

    @app.route("/api/health", methods=["GET"])
    def health_check():
        db = get_db()
        db.execute("SELECT 1").fetchone()
        return jsonify({"status": "ok", "database": "postgresql" if db.is_postgres else "sqlite"})

    init_db(db_path=app.config["DB_PATH"], database_url=app.config["DATABASE_URL"])
    return app


app = create_app()

if __name__ == "__main__":
    app.run(debug=FLASK_DEBUG, port=5000)
