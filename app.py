import os
from flask import Flask, jsonify, send_from_directory
from werkzeug.middleware.proxy_fix import ProxyFix
from config import COUPONS, DELIVERY_FEE, FLASK_DEBUG, FREE_SHIPPING_THRESHOLD, ORDER_STAGES, get_secret_key
from db import DEFAULT_DB_PATH, close_db, init_db
from routes.auth import auth_bp
from routes.orders import orders_bp
from routes.products import products_bp


def create_app(test_config=None):
    """Create and configure the ShopEase Flask application."""
    app = Flask(__name__, static_folder="frontend", static_url_path="")
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
    app.secret_key = get_secret_key()
    app.config["DB_PATH"] = DEFAULT_DB_PATH
    app.config["SESSION_COOKIE_HTTPONLY"] = True
    app.config["SESSION_COOKIE_SAMESITE"] = "Lax"
    app.config["SESSION_COOKIE_SECURE"] = bool(os.environ.get("RENDER") or os.environ.get("PRODUCTION") == "1")

    if test_config:
        app.config.update(test_config)

    app.teardown_appcontext(close_db)

    app.register_blueprint(auth_bp)
    app.register_blueprint(products_bp)
    app.register_blueprint(orders_bp)

    @app.route("/")
    @app.route("/cart")
    @app.route("/checkout")
    @app.route("/wishlist")
    @app.route("/orders")
    @app.route("/search")
    @app.route("/product/<int:product_id>")
    def serve_index(product_id=None):
        return send_from_directory(app.static_folder, "index.html")

    @app.route("/api/config", methods=["GET"])
    def get_config():
        return jsonify(
            {
                "coupons": COUPONS,
                "orderStages": ORDER_STAGES,
                "freeShippingThreshold": FREE_SHIPPING_THRESHOLD,
                "deliveryFee": DELIVERY_FEE,
            }
        )

    init_db(app.config["DB_PATH"])
    return app


app = create_app()

if __name__ == "__main__":
    app.run(debug=FLASK_DEBUG, port=5000)
