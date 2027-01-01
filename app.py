import os
from flask import Flask, jsonify, send_from_directory
from werkzeug.middleware.proxy_fix import ProxyFix
from auth_utils import get_current_user, require_admin, require_seller_or_admin
from config import (
    DELIVERY_FEE,
    FLASK_DEBUG,
    FREE_SHIPPING_THRESHOLD,
    ORDER_STAGES,
    get_cloudinary_config,
    get_database_url,
    get_google_client_id,
    get_razorpay_config,
    get_secret_key,
    is_demo_admin_enabled,
)
from db import (
    DEFAULT_DB_PATH,
    close_db,
    get_db,
    get_flash_sale_state,
    get_public_coupons,
    get_public_coupons_map,
    init_db,
    set_setting,
)
from routes.agent import agent_bp
from routes.auth import auth_bp
from routes.cart import cart_bp
from routes.coupons import coupons_bp
from routes.orders import orders_bp, webhooks_bp
from routes.products import products_bp, upload_product_image, upload_product_images
from routes.returns import returns_bp
from routes.reviews import reviews_bp
from routes.sellers import sellers_bp
from services.email_service import get_email_config_status
from services.media import MAX_REQUEST_BYTES, configure_cloudinary, get_upload_config_status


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
    app.config["MAX_CONTENT_LENGTH"] = MAX_REQUEST_BYTES

    configure_cloudinary()

    if test_config:
        app.config.update(test_config)
        if test_config.get("TESTING") and "DATABASE_URL" not in test_config:
            app.config["DATABASE_URL"] = ""

    app.teardown_appcontext(close_db)

    app.register_blueprint(auth_bp)
    app.register_blueprint(cart_bp)
    @app.errorhandler(413)
    def handle_request_too_large(_err):
        return jsonify({"error": "File is too large. Maximum size is 8 MB per image."}), 413

    app.register_blueprint(products_bp)
    app.add_url_rule("/api/upload/image", endpoint="upload_image_alias", view_func=upload_product_image, methods=["POST"])
    app.add_url_rule("/api/upload/images", endpoint="upload_images_alias", view_func=upload_product_images, methods=["POST"])
    app.register_blueprint(reviews_bp)
    app.register_blueprint(orders_bp)
    app.register_blueprint(webhooks_bp)
    app.register_blueprint(returns_bp)
    app.register_blueprint(sellers_bp)
    app.register_blueprint(coupons_bp)
    app.register_blueprint(agent_bp)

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
    @app.route("/reset-password")
    def serve_index(product_id=None):
        return send_from_directory(app.static_folder, "index.html")

    @app.route("/api/config", methods=["GET"])
    def get_config():
        rzp = get_razorpay_config()
        db = get_db()
        flash = get_flash_sale_state(db)
        public_coupons = get_public_coupons(db)
        return jsonify(
            {
                "coupons": get_public_coupons_map(public_coupons),
                "public_coupons": public_coupons,
                "orderStages": ORDER_STAGES,
                "freeShippingThreshold": FREE_SHIPPING_THRESHOLD,
                "deliveryFee": DELIVERY_FEE,
                "razorpayEnabled": rzp["enabled"],
                "razorpayKeyId": rzp["key_id"] if rzp["enabled"] else "",
                "razorpayLiveMode": rzp["key_id"].startswith("rzp_live_"),
                "cloudinaryEnabled": get_cloudinary_config()["enabled"],
                "google_client_id": get_google_client_id(),
                "demoAdminEnabled": is_demo_admin_enabled(),
                "flash_sale_enabled": flash["flash_sale_enabled"],
                "flash_sale_ends_at": flash["flash_sale_ends_at"],
            }
        )

    @app.route("/api/settings/flash-sale", methods=["GET"])
    def get_flash_sale_setting():
        return jsonify(get_flash_sale_state(get_db()))

    @app.route("/api/admin/flash-sale", methods=["PUT"])
    @require_admin
    def update_flash_sale_setting():
        from datetime import datetime, timedelta, timezone
        from flask import request

        data = request.get_json(silent=True) or {}
        enabled = bool(data.get("enabled", False))
        db = get_db()

        if not enabled:
            set_setting(db, "flash_sale_enabled", "false")
            set_setting(db, "flash_sale_ends_at", "")
            db.commit()
            return jsonify({"flash_sale_enabled": False, "flash_sale_ends_at": ""})

        raw_ends_at = (data.get("ends_at") or "").strip()
        if raw_ends_at:
            try:
                iso = raw_ends_at[:-1] + "+00:00" if raw_ends_at.endswith("Z") else raw_ends_at
                end_dt = datetime.fromisoformat(iso)
                if end_dt.tzinfo is None:
                    end_dt = end_dt.replace(tzinfo=timezone.utc)
                ends_at = end_dt.astimezone(timezone.utc).isoformat().replace("+00:00", "Z")
            except ValueError:
                return jsonify({"error": "Invalid ends_at timestamp"}), 400
        else:
            try:
                hours = float(data.get("duration_hours", 5))
                if hours <= 0 or hours > 720:
                    return jsonify({"error": "duration_hours must be between 0 and 720"}), 400
            except (TypeError, ValueError):
                return jsonify({"error": "Invalid duration_hours"}), 400
            end_dt = datetime.now(timezone.utc) + timedelta(hours=hours)
            ends_at = end_dt.isoformat().replace("+00:00", "Z")

        set_setting(db, "flash_sale_enabled", "true")
        set_setting(db, "flash_sale_ends_at", ends_at)
        db.commit()
        return jsonify(get_flash_sale_state(db))

    @app.route("/api/admin/stats", methods=["GET"])
    @require_admin
    def admin_stats():
        db = get_db()
        order_agg = db.execute(
            """
            SELECT COUNT(*) AS total_orders,
                   COALESCE(SUM(CASE
                       WHEN status != 'Cancelled'
                        AND LOWER(COALESCE(refund_status, '')) != 'refunded'
                       THEN total ELSE 0 END), 0) AS total_revenue,
                   COALESCE(SUM(CASE
                       WHEN status NOT IN ('Delivered', 'Cancelled')
                       THEN 1 ELSE 0 END), 0) AS pending_orders
            FROM orders
            """
        ).fetchone()
        prod_agg = db.execute(
            """
            SELECT COUNT(*) AS total_products,
                   COALESCE(SUM(CASE WHEN COALESCE(stock, 15) <= 5 THEN 1 ELSE 0 END), 0) AS low_stock_count
            FROM products
            """
        ).fetchone()
        return jsonify(
            {
                "totalRevenue": int(order_agg["total_revenue"] or 0) if order_agg else 0,
                "totalOrders": int(order_agg["total_orders"] or 0) if order_agg else 0,
                "pendingOrders": int(order_agg["pending_orders"] or 0) if order_agg else 0,
                "totalProducts": int(prod_agg["total_products"] or 0) if prod_agg else 0,
                "lowStockCount": int(prod_agg["low_stock_count"] or 0) if prod_agg else 0,
            }
        )

    @app.route("/api/admin/analytics", methods=["GET"])
    @require_seller_or_admin
    def admin_analytics():
        import json as _json

        user = get_current_user()
        role = user["role"] or "customer"
        db = get_db()
        orders = db.execute(
            """
            SELECT total, status, items_json
            FROM orders
            WHERE status != 'Cancelled'
              AND LOWER(COALESCE(refund_status, '')) != 'refunded'
            """
        ).fetchall()
        if role == "admin":
            products = db.execute("SELECT id, name, stock FROM products").fetchall()
            allowed_product_ids = None
        else:
            products = db.execute("SELECT id, name, stock FROM products WHERE seller_id = ?", (user["id"],)).fetchall()
            allowed_product_ids = {p["id"] for p in products}

        low_stock_count = sum(
            1 for p in products if (p["stock"] if "stock" in p.keys() and p["stock"] is not None else 15) <= 5
        )

        orders_by_stage = {stage: 0 for stage in ORDER_STAGES}
        product_sales = {}
        total_revenue = 0
        total_orders = 0

        for o in orders:
            try:
                items = _json.loads(o["items_json"])
            except (TypeError, ValueError):
                items = []

            if allowed_product_ids is not None:
                items = [it for it in items if it.get("id") in allowed_product_ids]
                if not items:
                    continue
                order_rev = sum(int(it.get("price", 0) or 0) * int(it.get("qty", 1) or 1) for it in items)
            else:
                order_rev = o["total"]

            total_orders += 1
            total_revenue += order_rev
            status = o["status"]
            if status in orders_by_stage:
                orders_by_stage[status] += 1

            for item in items:
                pid = item.get("id")
                name = item.get("name") or f"Product #{pid}"
                qty = int(item.get("qty", 1) or 1)
                price = int(item.get("price", 0) or 0)
                entry = product_sales.setdefault(
                    pid, {"id": pid, "name": name, "unitsSold": 0, "revenue": 0}
                )
                entry["unitsSold"] += qty
                entry["revenue"] += price * qty

        average_order_value = round(total_revenue / total_orders) if total_orders > 0 else 0
        top_products = sorted(
            product_sales.values(), key=lambda x: (x["unitsSold"], x["revenue"]), reverse=True
        )[:5]

        return jsonify(
            {
                "scope": "platform" if role == "admin" else "seller",
                "totalRevenue": total_revenue,
                "totalOrders": total_orders,
                "averageOrderValue": average_order_value,
                "lowStockCount": low_stock_count,
                "ordersByStage": orders_by_stage,
                "topProducts": top_products,
            }
        )

    @app.route("/api/admin/upload-status", methods=["GET"])
    @require_admin
    def admin_upload_status():
        return jsonify(get_upload_config_status())

    @app.route("/api/admin/email-status", methods=["GET"])
    @require_admin
    def admin_email_status():
        return jsonify(get_email_config_status())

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
