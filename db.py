import json
import os
import sqlite3
from flask import current_app, g
from werkzeug.security import generate_password_hash
from config import BASE_DIR

DEFAULT_DB_PATH = os.path.join(BASE_DIR, "shopease.db")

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


def get_db():
    """Return a per-request SQLite connection."""
    if "db" not in g:
        db_path = current_app.config.get("DB_PATH", DEFAULT_DB_PATH)
        g.db = sqlite3.connect(db_path)
        g.db.row_factory = sqlite3.Row
    return g.db


def close_db(exception=None):
    """Close the per-request SQLite connection."""
    db = g.pop("db", None)
    if db is not None:
        db.close()


def init_db(db_path=None):
    """Initialize SQLite schema and seed initial products and demo user."""
    target_path = db_path or DEFAULT_DB_PATH
    conn = sqlite3.connect(target_path)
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
