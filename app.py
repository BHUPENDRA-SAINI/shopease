import json
import os
import random
import sqlite3
from datetime import datetime
from flask import Flask, g, jsonify, request, send_from_directory, session
from werkzeug.security import check_password_hash, generate_password_hash

BASE_DIR = os.path.dirname(os.path.abspath(__file__))
DB_PATH = os.path.join(BASE_DIR, "shopease.db")

app = Flask(__name__, static_folder="frontend", static_url_path="")
app.secret_key = os.environ.get("SHOPEASE_SECRET_KEY", "dev-secret-change-in-production")

COUPONS = {
    "SAVE10": {"type": "percent", "value": 10, "minOrder": 0},
    "WELCOME200": {"type": "flat", "value": 200, "minOrder": 999},
    "FLASH15": {"type": "percent", "value": 15, "minOrder": 1499},
}

ORDER_STAGES = ["Confirmed", "Packed", "Shipped", "Delivered"]

SEED_PRODUCTS = [
    {
        "name": "Pro ANC Wireless Headphones",
        "category": "Electronics",
        "price": 2499,
        "mrp": 3999,
        "rating": 4.8,
        "reviews_count": 342,
        "variants": ["Midnight Black", "Silver Frost", "Cobalt Blue"],
        "image": "https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Headphones",
        "description": "Active Noise Cancellation over-ear headphones with punchy studio bass, 30-hour battery life, and USB-C fast charging.",
        "specs": ["40mm Dynamic Drivers", "30-Hour Playback", "Bluetooth 5.3 + Aux Mode", "1-Year Warranty"],
    },
    {
        "name": "AMOLED Smart Fitness Watch",
        "category": "Wearables",
        "price": 3199,
        "mrp": 4999,
        "rating": 4.6,
        "reviews_count": 215,
        "variants": ["Graphite Strap", "Olive Sport", "Rose Gold"],
        "image": "https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Smart+Watch",
        "description": "Crisp 1.43-inch AMOLED display with Bluetooth calling, SpO2 monitor, heart-rate tracking, and 100+ sports modes.",
        "specs": ["IP68 Water Resistant", "7-Day Battery Life", "Bluetooth Calling", "Always-On Display"],
    },
    {
        "name": "Urban Glide Running Shoes",
        "category": "Footwear",
        "price": 1899,
        "mrp": 2999,
        "rating": 4.7,
        "reviews_count": 189,
        "variants": ["UK 7", "UK 8", "UK 9", "UK 10"],
        "image": "https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Running+Shoes",
        "description": "Ultra-lightweight breathable mesh sneakers engineered with cushioned EVA midsoles for all-day comfort.",
        "specs": ["Breathable Knit Upper", "Memory Foam Insole", "Anti-Slip Rubber Grip", "Machine Washable"],
    },
    {
        "name": "Minimalist Laptop Backpack",
        "category": "Accessories",
        "price": 1299,
        "mrp": 1999,
        "rating": 4.5,
        "reviews_count": 128,
        "variants": ["Charcoal Grey", "Jet Black", "Navy"],
        "image": "https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Backpack",
        "description": "Water-resistant daily commuter backpack with dedicated padded 16-inch laptop sleeve and anti-theft pocket.",
        "specs": ['Fits up to 16" Laptops', "Water-Repellent Fabric", "USB Pass-Through", "24L Capacity"],
    },
    {
        "name": "RGB Mechanical Keyboard",
        "category": "Electronics",
        "price": 2799,
        "mrp": 4299,
        "rating": 4.9,
        "reviews_count": 410,
        "variants": ["Tactile Brown", "Linear Red", "Clicky Blue"],
        "image": "https://images.unsplash.com/photo-1595225476474-87563907a212?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Keyboard",
        "description": "Compact 75% mechanical keyboard with hot-swappable switches, aluminum frame, and customizable per-key RGB.",
        "specs": ["Hot-Swappable Switches", "Detachable USB-C", "18 RGB Modes", "Aluminum Top Frame"],
    },
    {
        "name": "Polarized Aviator Sunglasses",
        "category": "Accessories",
        "price": 799,
        "mrp": 1499,
        "rating": 4.4,
        "reviews_count": 94,
        "variants": ["Classic Gold", "Matte Black"],
        "image": "https://images.unsplash.com/photo-1572635196237-14b3f281503f?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Sunglasses",
        "description": "UV400 polarized lenses that eliminate road glare while driving or outdoors, housed in a lightweight steel frame.",
        "specs": ["100% UV400 Protection", "Scratch-Resistant Lenses", "Includes Hard Case", "Unisex Fit"],
    },
    {
        "name": "Portable Bluetooth Speaker",
        "category": "Electronics",
        "price": 1599,
        "mrp": 2499,
        "rating": 4.6,
        "reviews_count": 276,
        "variants": ["Obsidian", "Forest Green", "Crimson"],
        "image": "https://images.unsplash.com/photo-1608043152269-423dbba4e7e1?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Speaker",
        "description": "Punchy 20W stereo sound in a rugged IPX7 waterproof body with 12-hour playtime and TWS stereo pairing.",
        "specs": ["20W Rich Bass Output", "IPX7 Waterproof", "12-Hour Playtime", "Built-in Mic"],
    },
    {
        "name": "Classic Leather Sneakers",
        "category": "Footwear",
        "price": 2199,
        "mrp": 3499,
        "rating": 4.7,
        "reviews_count": 152,
        "variants": ["UK 7", "UK 8", "UK 9", "UK 10"],
        "image": "https://images.unsplash.com/photo-1549298916-b41d501d3772?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Sneakers",
        "description": "Clean low-top casual sneakers crafted for everyday versatility, from campus days to weekend outings.",
        "specs": ["Vegan Leather Finish", "Cushioned Heel Collar", "Stitched Cup Sole", "True-to-Size Fit"],
    },
    {
        "name": "Nordic Smart Desk Lamp",
        "category": "Home",
        "price": 1499,
        "mrp": 2299,
        "rating": 4.7,
        "reviews_count": 88,
        "variants": ["Matte White", "Matte Black"],
        "image": "https://images.unsplash.com/photo-1507473885765-e6ed057f782c?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Desk+Lamp",
        "description": "Eye-care LED study lamp with touch dimmer, 3 color temperatures, and built-in wireless phone charging pad.",
        "specs": ["3 Color Temperatures", "10W Wireless Charger Base", "Flicker-Free LED", "Adjustable Arm"],
    },
    {
        "name": "Pro True Wireless Earbuds",
        "category": "Wearables",
        "price": 1799,
        "mrp": 3299,
        "rating": 4.8,
        "reviews_count": 519,
        "variants": ["Pearl White", "Carbon Black"],
        "image": "https://images.unsplash.com/photo-1590658268037-6bf12165a8df?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Earbuds",
        "description": "Low-latency gaming & music earbuds with Environmental Noise Cancellation mics and 40-hour total case backup.",
        "specs": ["40-Hour Case Battery", "45ms Gaming Mode", "Quad Mic ENC", "IPX5 Sweat Proof"],
    },
    {
        "name": "Insulated Thermal Flask 1L",
        "category": "Home",
        "price": 699,
        "mrp": 1199,
        "rating": 4.6,
        "reviews_count": 204,
        "variants": ["Matte Black", "Sage Green", "Slate Blue"],
        "image": "https://images.unsplash.com/photo-1602143407151-7111542de6e8?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Thermal+Flask",
        "description": "Double-wall vacuum insulated stainless steel bottle that keeps beverages cold for 24h or hot for 12h.",
        "specs": ["304 Food-Grade Steel", "Leakproof Lid", "24h Cold / 12h Hot", "BPA-Free"],
    },
    {
        "name": "Ergonomic Wireless Mouse",
        "category": "Electronics",
        "price": 1199,
        "mrp": 1999,
        "rating": 4.5,
        "reviews_count": 163,
        "variants": ["Graphite", "Space Silver"],
        "image": "https://images.unsplash.com/photo-1527864550417-7fd91fc51a46?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e0e7ff/4f46e5?text=Wireless+Mouse",
        "description": "Silent-click dual-mode Bluetooth & 2.4GHz mouse with adjustable 4000 DPI sensor and rechargeable battery.",
        "specs": ["Bluetooth + USB Dongle", "Silent Clicks", "Multi-Device Switch", "60-Day Battery"],
    },
]


# ==================== DATABASE SETUP ====================
def get_db():
    if "db" not in g:
        g.db = sqlite3.connect(DB_PATH)
        g.db.row_factory = sqlite3.Row
    return g.db


@app.teardown_appcontext
def close_db(exception=None):
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db():
    conn = sqlite3.connect(DB_PATH)
    conn.row_factory = sqlite3.Row
    cur = conn.cursor()

    cur.executescript(
        """
        CREATE TABLE IF NOT EXISTS users (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            email TEXT UNIQUE NOT NULL,
            password_hash TEXT NOT NULL,
            phone TEXT DEFAULT '',
            street TEXT DEFAULT '',
            city TEXT DEFAULT '',
            pin TEXT DEFAULT '',
            created_at TEXT DEFAULT CURRENT_TIMESTAMP
        );

        CREATE TABLE IF NOT EXISTS products (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            name TEXT NOT NULL,
            category TEXT NOT NULL,
            price INTEGER NOT NULL,
            mrp INTEGER NOT NULL,
            rating REAL DEFAULT 5.0,
            reviews_count INTEGER DEFAULT 0,
            variants_json TEXT NOT NULL,
            image TEXT NOT NULL,
            fallback TEXT NOT NULL,
            description TEXT NOT NULL,
            specs_json TEXT NOT NULL,
            is_custom INTEGER DEFAULT 0
        );

        CREATE TABLE IF NOT EXISTS reviews (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            product_id INTEGER NOT NULL,
            author TEXT NOT NULL,
            rating INTEGER NOT NULL,
            text TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
        );

        CREATE TABLE IF NOT EXISTS orders (
            order_id TEXT PRIMARY KEY,
            user_id INTEGER,
            payment_id TEXT,
            date TEXT NOT NULL,
            items_json TEXT NOT NULL,
            total INTEGER NOT NULL,
            payment_method TEXT NOT NULL,
            stage_index INTEGER DEFAULT 0,
            status TEXT DEFAULT 'Confirmed',
            address_json TEXT NOT NULL,
            created_at TEXT DEFAULT CURRENT_TIMESTAMP,
            FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
        );
        """
    )

    # Seed products once if table is empty
    if cur.execute("SELECT COUNT(*) FROM products").fetchone()[0] == 0:
        for p in SEED_PRODUCTS:
            cur.execute(
                """
                INSERT INTO products
                    (name, category, price, mrp, rating, reviews_count, variants_json, image, fallback, description, specs_json, is_custom)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0)
                """,
                (
                    p["name"],
                    p["category"],
                    p["price"],
                    p["mrp"],
                    p["rating"],
                    p["reviews_count"],
                    json.dumps(p["variants"]),
                    p["image"],
                    p["fallback"],
                    p["description"],
                    json.dumps(p["specs"]),
                ),
            )

    # Seed 1-click demo user
    if not cur.execute("SELECT id FROM users WHERE email = ?", ("aarav@shopease.demo",)).fetchone():
        cur.execute(
            """
            INSERT INTO users (name, email, password_hash, phone, street, city, pin)
            VALUES (?, ?, ?, ?, ?, ?, ?)
            """,
            (
                "Aarav Verma",
                "aarav@shopease.demo",
                generate_password_hash("demo1234"),
                "9876543210",
                "42 MG Road, Indiranagar",
                "Bengaluru",
                "560038",
            ),
        )

    conn.commit()
    conn.close()


# ==================== SERIALIZERS ====================
def serialize_user(row):
    if not row:
        return None
    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "phone": row["phone"],
        "street": row["street"],
        "city": row["city"],
        "pin": row["pin"],
    }


def serialize_product(row, reviews_list):
    return {
        "id": row["id"],
        "name": row["name"],
        "category": row["category"],
        "price": row["price"],
        "mrp": row["mrp"],
        "rating": row["rating"],
        "reviews": row["reviews_count"],
        "variants": json.loads(row["variants_json"]),
        "image": row["image"],
        "fallback": row["fallback"],
        "description": row["description"],
        "specs": json.loads(row["specs_json"]),
        "isCustom": bool(row["is_custom"]),
        "reviewsList": reviews_list,
    }


def serialize_order(row):
    return {
        "orderId": row["order_id"],
        "paymentId": row["payment_id"],
        "date": row["date"],
        "items": json.loads(row["items_json"]),
        "total": row["total"],
        "paymentMethod": row["payment_method"],
        "stageIndex": row["stage_index"],
        "status": row["status"],
        "address": json.loads(row["address_json"]),
    }


# ==================== FRONTEND ROUTE ====================
@app.route("/")
def serve_index():
    return send_from_directory(app.static_folder, "index.html")


# ==================== PRODUCTS & REVIEWS API ====================
@app.route("/api/products", methods=["GET"])
def list_products():
    db = get_db()
    rows = db.execute("SELECT * FROM products ORDER BY is_custom DESC, id ASC").fetchall()
    review_rows = db.execute("SELECT * FROM reviews ORDER BY id DESC").fetchall()

    reviews_by_product = {}
    for r in review_rows:
        reviews_by_product.setdefault(r["product_id"], []).append(
            {"id": r["id"], "author": r["author"], "rating": r["rating"], "text": r["text"]}
        )

    return jsonify([serialize_product(p, reviews_by_product.get(p["id"], [])) for p in rows])


@app.route("/api/products", methods=["POST"])
def create_product():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    category = (data.get("category") or "Electronics").strip()
    description = (data.get("description") or "").strip()

    try:
        price = int(data.get("price", 0))
        mrp = max(price, int(data.get("mrp", price)))
    except (TypeError, ValueError):
        return jsonify({"error": "Invalid price or MRP"}), 400

    if not name or not description or price < 1:
        return jsonify({"error": "Name, description, and a valid price are required"}), 400

    fallback = f"https://placehold.co/600x450/e0e7ff/4f46e5?text={name.replace(' ', '+')}"
    image = (data.get("image") or "").strip() or fallback

    db = get_db()
    cur = db.execute(
        """
        INSERT INTO products
            (name, category, price, mrp, rating, reviews_count, variants_json, image, fallback, description, specs_json, is_custom)
        VALUES (?, ?, ?, ?, 5.0, 1, ?, ?, ?, ?, ?, 1)
        """,
        (
            name,
            category,
            price,
            mrp,
            json.dumps(["Standard"]),
            image,
            fallback,
            description,
            json.dumps(["Seller Verified Item", "7-Day Replacement", "Fast Shipping"]),
        ),
    )
    db.commit()
    new_row = db.execute("SELECT * FROM products WHERE id = ?", (cur.lastrowid,)).fetchone()
    return jsonify(serialize_product(new_row, [])), 201


@app.route("/api/products/<int:product_id>/reviews", methods=["POST"])
def add_review(product_id):
    db = get_db()
    if not db.execute("SELECT id FROM products WHERE id = ?", (product_id,)).fetchone():
        return jsonify({"error": "Product not found"}), 404

    data = request.get_json(silent=True) or {}
    text = (data.get("text") or "").strip()
    try:
        rating = int(data.get("rating", 5))
    except (TypeError, ValueError):
        rating = 5

    if not text or not (1 <= rating <= 5):
        return jsonify({"error": "Valid rating (1-5) and review text required"}), 400

    author = "Verified Buyer"
    if session.get("user_id"):
        user = db.execute("SELECT name FROM users WHERE id = ?", (session["user_id"],)).fetchone()
        if user:
            author = user["name"]

    cur = db.execute(
        "INSERT INTO reviews (product_id, author, rating, text) VALUES (?, ?, ?, ?)",
        (product_id, author, rating, text),
    )
    db.commit()
    return jsonify({"id": cur.lastrowid, "author": author, "rating": rating, "text": text}), 201


# ==================== AUTH & PROFILE API ====================
@app.route("/api/auth/me", methods=["GET"])
def auth_me():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"user": None})
    user = get_db().execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return jsonify({"user": serialize_user(user)})


@app.route("/api/auth/signup", methods=["POST"])
def auth_signup():
    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""
    phone = (data.get("phone") or "").strip()

    if not name or not email or len(password) < 4:
        return jsonify({"error": "Name, valid email, and password (4+ chars) are required"}), 400

    db = get_db()
    if db.execute("SELECT id FROM users WHERE email = ?", (email,)).fetchone():
        return jsonify({"error": "An account with this email already exists"}), 409

    cur = db.execute(
        "INSERT INTO users (name, email, password_hash, phone) VALUES (?, ?, ?, ?)",
        (name, email, generate_password_hash(password), phone),
    )
    db.commit()

    session["user_id"] = cur.lastrowid
    user = db.execute("SELECT * FROM users WHERE id = ?", (cur.lastrowid,)).fetchone()
    return jsonify({"user": serialize_user(user)}), 201


@app.route("/api/auth/login", methods=["POST"])
def auth_login():
    data = request.get_json(silent=True) or {}
    email = (data.get("email") or "").strip().lower()
    password = data.get("password") or ""

    user = get_db().execute("SELECT * FROM users WHERE email = ?", (email,)).fetchone()
    if not user or not check_password_hash(user["password_hash"], password):
        return jsonify({"error": "Invalid email or password"}), 401

    session["user_id"] = user["id"]
    return jsonify({"user": serialize_user(user)})


@app.route("/api/auth/demo", methods=["POST"])
def auth_demo():
    user = get_db().execute("SELECT * FROM users WHERE email = ?", ("aarav@shopease.demo",)).fetchone()
    if not user:
        return jsonify({"error": "Demo account unavailable"}), 404
    session["user_id"] = user["id"]
    return jsonify({"user": serialize_user(user)})


@app.route("/api/auth/profile", methods=["PUT"])
def update_profile():
    user_id = session.get("user_id")
    if not user_id:
        return jsonify({"error": "Not logged in"}), 401

    data = request.get_json(silent=True) or {}
    name = (data.get("name") or "").strip()
    email = (data.get("email") or "").strip().lower()
    if not name or not email:
        return jsonify({"error": "Name and email are required"}), 400

    db = get_db()
    try:
        db.execute(
            """
            UPDATE users
            SET name = ?, email = ?, phone = ?, street = ?, city = ?, pin = ?
            WHERE id = ?
            """,
            (
                name,
                email,
                (data.get("phone") or "").strip(),
                (data.get("street") or "").strip(),
                (data.get("city") or "").strip(),
                (data.get("pin") or "").strip(),
                user_id,
            ),
        )
        db.commit()
    except sqlite3.IntegrityError:
        return jsonify({"error": "Email is already in use"}), 409

    user = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
    return jsonify({"user": serialize_user(user)})


@app.route("/api/auth/logout", methods=["POST"])
def auth_logout():
    session.pop("user_id", None)
    return jsonify({"ok": True})


# ==================== ORDERS API ====================
def _can_access_order(order_row):
    user_id = session.get("user_id")
    guest_ids = session.get("guest_order_ids", [])
    return (user_id and order_row["user_id"] == user_id) or (order_row["order_id"] in guest_ids)


@app.route("/api/orders", methods=["GET"])
def list_orders():
    db = get_db()
    user_id = session.get("user_id")
    guest_ids = session.get("guest_order_ids", [])

    if user_id and guest_ids:
        placeholders = ",".join("?" * len(guest_ids))
        rows = db.execute(
            f"SELECT * FROM orders WHERE user_id = ? OR order_id IN ({placeholders}) ORDER BY created_at DESC",
            [user_id, *guest_ids],
        ).fetchall()
    elif user_id:
        rows = db.execute(
            "SELECT * FROM orders WHERE user_id = ? ORDER BY created_at DESC", (user_id,)
        ).fetchall()
    elif guest_ids:
        placeholders = ",".join("?" * len(guest_ids))
        rows = db.execute(
            f"SELECT * FROM orders WHERE order_id IN ({placeholders}) ORDER BY created_at DESC",
            guest_ids,
        ).fetchall()
    else:
        rows = []

    return jsonify([serialize_order(r) for r in rows])


@app.route("/api/orders", methods=["POST"])
def create_order():
    data = request.get_json(silent=True) or {}
    cart_items = data.get("items") or []
    address = data.get("address") or {}
    payment_method = (data.get("paymentMethod") or "COD").strip()
    payment_id = data.get("paymentId")
    coupon_code = (data.get("coupon") or "").strip().upper()

    if not cart_items:
        return jsonify({"error": "Cart is empty"}), 400

    # Verify products and calculate authoritative prices on the server
    db = get_db()
    verified_items = []
    subtotal = 0

    for item in cart_items:
        pid = item.get("id")
        qty = max(1, int(item.get("qty", 1)))
        variant = (item.get("variant") or "Standard").strip()
        p = db.execute("SELECT * FROM products WHERE id = ?", (pid,)).fetchone()
        if not p:
            continue
        subtotal += p["price"] * qty
        verified_items.append(
            {
                "id": p["id"],
                "name": p["name"],
                "variant": variant,
                "price": p["price"],
                "qty": qty,
                "image": p["image"],
                "fallback": p["fallback"],
            }
        )

    if not verified_items:
        return jsonify({"error": "No valid products in cart"}), 400

    discount = 0
    if coupon_code in COUPONS:
        c = COUPONS[coupon_code]
        if subtotal >= c["minOrder"]:
            discount = round(subtotal * (c["value"] / 100)) if c["type"] == "percent" else c["value"]

    shipping = 0 if subtotal >= 499 else 49
    total = max(0, subtotal - discount + shipping)

    order_id = f"SE-{random.randint(100000, 999999)}"
    date_str = datetime.now().strftime("%d %b %Y")
    user_id = session.get("user_id")

    db.execute(
        """
        INSERT INTO orders
            (order_id, user_id, payment_id, date, items_json, total, payment_method, stage_index, status, address_json)
        VALUES (?, ?, ?, ?, ?, ?, ?, 0, 'Confirmed', ?)
        """,
        (
            order_id,
            user_id,
            payment_id,
            date_str,
            json.dumps(verified_items),
            total,
            payment_method,
            json.dumps(address),
        ),
    )

    # Save latest shipping address to logged-in user's profile
    if user_id:
        db.execute(
            "UPDATE users SET name = ?, phone = ?, street = ?, city = ?, pin = ? WHERE id = ?",
            (
                address.get("name", ""),
                address.get("phone", ""),
                address.get("street", ""),
                address.get("city", ""),
                address.get("pin", ""),
                user_id,
            ),
        )
    else:
        guest_ids = session.get("guest_order_ids", [])
        guest_ids.append(order_id)
        session["guest_order_ids"] = guest_ids

    db.commit()
    new_order = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    return jsonify(serialize_order(new_order)), 201


@app.route("/api/orders/<order_id>/advance", methods=["PATCH"])
def advance_order(order_id):
    db = get_db()
    order = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    if not order or not _can_access_order(order):
        return jsonify({"error": "Order not found"}), 404
    if order["status"] == "Cancelled":
        return jsonify({"error": "Cannot advance a cancelled order"}), 400

    next_idx = min(len(ORDER_STAGES) - 1, order["stage_index"] + 1)
    next_status = ORDER_STAGES[next_idx]
    db.execute(
        "UPDATE orders SET stage_index = ?, status = ? WHERE order_id = ?",
        (next_idx, next_status, order_id),
    )
    db.commit()
    updated = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    return jsonify(serialize_order(updated))


@app.route("/api/orders/<order_id>/cancel", methods=["PATCH"])
def cancel_order(order_id):
    db = get_db()
    order = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    if not order or not _can_access_order(order):
        return jsonify({"error": "Order not found"}), 404
    if order["stage_index"] >= 2:
        return jsonify({"error": "Shipped or delivered orders cannot be cancelled"}), 400

    db.execute("UPDATE orders SET status = 'Cancelled' WHERE order_id = ?", (order_id,))
    db.commit()
    updated = db.execute("SELECT * FROM orders WHERE order_id = ?", (order_id,)).fetchone()
    return jsonify(serialize_order(updated))


if __name__ == "__main__":
    init_db()
    app.run(debug=True, port=5000)
