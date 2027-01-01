import json
import os
import sqlite3
import time
from flask import current_app, g
from werkzeug.security import generate_password_hash
from config import BASE_DIR, get_admin_seed_config, is_demo_admin_enabled

try:
    import psycopg
    from psycopg.rows import dict_row
    DB_INTEGRITY_ERRORS = (sqlite3.IntegrityError, psycopg.IntegrityError)
except ImportError:
    psycopg = None
    dict_row = None
    DB_INTEGRITY_ERRORS = (sqlite3.IntegrityError,)

DEFAULT_DB_PATH = os.path.join(BASE_DIR, "shopease.db")


class DatabaseConnection:
    """Thin wrapper unifying sqlite3 and psycopg connections."""

    def __init__(self, conn, is_postgres=False):
        self._conn = conn
        self.is_postgres = bool(is_postgres)
        self._closed = False

    def is_closed(self):
        if self._closed:
            return True
        if self.is_postgres:
            return bool(getattr(self._conn, "closed", False) or getattr(self._conn, "broken", False))
        return False

    def execute(self, sql, params=None):
        if self.is_postgres:
            pg_sql = sql.replace("?", "%s")
            cur = self._conn.cursor()
            if params:
                cur.execute(pg_sql, params)
            else:
                cur.execute(pg_sql)
            return cur
        return self._conn.execute(sql, params or ())

    def commit(self):
        return self._conn.commit()

    def rollback(self):
        if self.is_closed():
            return None
        try:
            return self._conn.rollback()
        except Exception:
            return None

    def close(self):
        if self._closed:
            return None
        self._closed = True
        close_fn = getattr(self._conn, "close", None)
        if close_fn is None:
            return None
        try:
            return close_fn()
        except Exception:
            return None

MALL_CATEGORIES = (
    "Electronics",
    "Wearables",
    "Footwear",
    "Accessories",
    "Home",
)

MINUTES_CATEGORIES = (
    "Fruits & Vegetables",
    "Dairy & Eggs",
    "Staples & Grains",
    "Snacks & Beverages",
    "Household",
)

SEED_PRODUCTS = [
    # --- ShopEase Mall: E-Commerce (28) ---
    {
        'name': 'Pro ANC Wireless Headphones',
        'category': 'Electronics',
        'price': 2499,
        'mrp': 3999,
        'rating': 4.8,
        'reviews_count': 342,
        'variants': ['Midnight Black', 'Silver Frost', 'Cobalt Blue'],
        'image': 'https://images.unsplash.com/photo-1505740420928-5e560c06d30e?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Headphones',
        'description': 'Active Noise Cancellation over-ear headphones with punchy studio bass, 30-hour battery life, and USB-C fast charging.',
        'specs': ['40mm Dynamic Drivers', '30-Hour Playback', 'Bluetooth 5.3 + Aux Mode', '1-Year Warranty'],
        'brand': 'SoundCore',
        'delivery_days': 1,
        'badge': 'ShopEase Pick',
        'bought_label': '2K+ bought in past month',
        'tags': 'Wireless,Over-ear,Noise Cancelling,Bluetooth,Audio',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'AMOLED Smart Fitness Watch',
        'category': 'Wearables',
        'price': 3199,
        'mrp': 4999,
        'rating': 4.6,
        'reviews_count': 215,
        'variants': ['Graphite Strap', 'Olive Sport', 'Rose Gold'],
        'image': 'https://images.unsplash.com/photo-1523275335684-37898b6baf30?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Smart+Watch',
        'description': 'Crisp 1.43-inch AMOLED display with Bluetooth calling, SpO2 monitor, heart-rate tracking, and 100+ sports modes.',
        'specs': ['IP68 Water Resistant', '7-Day Battery Life', 'Bluetooth Calling', 'Always-On Display'],
        'brand': 'FitPulse',
        'delivery_days': 1,
        'badge': 'Bestseller',
        'bought_label': '1K+ bought in past month',
        'tags': 'AMOLED,Fitness,Waterproof,Bluetooth Calling,Smartwatch',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Urban Glide Running Shoes',
        'category': 'Footwear',
        'price': 1899,
        'mrp': 2999,
        'rating': 4.7,
        'reviews_count': 189,
        'variants': ['UK 7', 'UK 8', 'UK 9', 'UK 10'],
        'image': 'https://images.unsplash.com/photo-1542291026-7eec264c27ff?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Running+Shoes',
        'description': 'Ultra-lightweight breathable mesh sneakers engineered with cushioned EVA midsoles for all-day comfort.',
        'specs': ['Breathable Knit Upper', 'Memory Foam Insole', 'Anti-Slip Rubber Grip', 'Machine Washable'],
        'brand': 'UrbanStride',
        'delivery_days': 2,
        'badge': 'Top Rated',
        'bought_label': '500+ bought in past month',
        'tags': 'Running,Lightweight,Breathable,Gym,Sneakers',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Minimalist Laptop Backpack',
        'category': 'Accessories',
        'price': 1299,
        'mrp': 1999,
        'rating': 4.5,
        'reviews_count': 128,
        'variants': ['Charcoal Grey', 'Jet Black', 'Navy'],
        'image': 'https://images.unsplash.com/photo-1553062407-98eeb64c6a62?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Backpack',
        'description': 'Water-resistant daily commuter backpack with dedicated padded 16-inch laptop sleeve and anti-theft pocket.',
        'specs': ['Fits up to 16" Laptops', 'Water-Repellent Fabric', 'USB Pass-Through', '24L Capacity'],
        'brand': 'GearCraft',
        'delivery_days': 2,
        'badge': '',
        'bought_label': '300+ bought in past month',
        'tags': 'Laptop,Water-Resistant,Commuter,24L,Travel',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'RGB Mechanical Keyboard',
        'category': 'Electronics',
        'price': 2799,
        'mrp': 4299,
        'rating': 4.9,
        'reviews_count': 410,
        'variants': ['Tactile Brown', 'Linear Red', 'Clicky Blue'],
        'image': 'https://images.unsplash.com/photo-1595225476474-87563907a212?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Keyboard',
        'description': 'Compact 75% mechanical keyboard with hot-swappable switches, aluminum frame, and customizable per-key RGB.',
        'specs': ['Hot-Swappable Switches', 'Detachable USB-C', '18 RGB Modes', 'Aluminum Top Frame'],
        'brand': 'NovaTech',
        'delivery_days': 5,
        'badge': 'Bestseller',
        'bought_label': '1K+ bought in past month',
        'tags': 'Mechanical,RGB,Hot-Swappable,Gaming,USB-C',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Polarized Aviator Sunglasses',
        'category': 'Accessories',
        'price': 799,
        'mrp': 1499,
        'rating': 4.4,
        'reviews_count': 94,
        'variants': ['Classic Gold', 'Matte Black'],
        'image': 'https://images.unsplash.com/photo-1572635196237-14b3f281503f?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Sunglasses',
        'description': 'UV400 polarized lenses that eliminate road glare while driving or outdoors, housed in a lightweight steel frame.',
        'specs': ['100% UV400 Protection', 'Scratch-Resistant Lenses', 'Includes Hard Case', 'Unisex Fit'],
        'brand': 'SunVibe',
        'delivery_days': 4,
        'badge': '',
        'bought_label': '200+ bought in past month',
        'tags': 'Polarized,UV400,Aviator,Driving,Unisex',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Portable Bluetooth Speaker',
        'category': 'Electronics',
        'price': 1599,
        'mrp': 2499,
        'rating': 4.6,
        'reviews_count': 276,
        'variants': ['Obsidian', 'Forest Green', 'Crimson'],
        'image': 'https://images.unsplash.com/photo-1608043152269-423dbba4e7e1?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Speaker',
        'description': 'Punchy 20W stereo sound in a rugged IPX7 waterproof body with 12-hour playtime and TWS stereo pairing.',
        'specs': ['20W Rich Bass Output', 'IPX7 Waterproof', '12-Hour Playtime', 'Built-in Mic'],
        'brand': 'SoundCore',
        'delivery_days': 1,
        'badge': 'ShopEase Pick',
        'bought_label': '800+ bought in past month',
        'tags': 'Wireless,Waterproof,20W Bass,Portable,Audio',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Classic Leather Sneakers',
        'category': 'Footwear',
        'price': 2199,
        'mrp': 3499,
        'rating': 4.7,
        'reviews_count': 152,
        'variants': ['UK 7', 'UK 8', 'UK 9', 'UK 10'],
        'image': 'https://images.unsplash.com/photo-1549298916-b41d501d3772?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Sneakers',
        'description': 'Clean low-top casual sneakers crafted for everyday versatility, from campus days to weekend outings.',
        'specs': ['Vegan Leather Finish', 'Cushioned Heel Collar', 'Stitched Cup Sole', 'True-to-Size Fit'],
        'brand': 'UrbanStride',
        'delivery_days': 2,
        'badge': '',
        'bought_label': '400+ bought in past month',
        'tags': 'Casual,Vegan Leather,Low-Top,Everyday,Sneakers',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Nordic Smart Desk Lamp',
        'category': 'Home',
        'price': 1499,
        'mrp': 2299,
        'rating': 4.7,
        'reviews_count': 88,
        'variants': ['Matte White', 'Matte Black'],
        'image': 'https://images.unsplash.com/photo-1507473885765-e6ed057f782c?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Desk+Lamp',
        'description': 'Eye-care LED study lamp with touch dimmer, 3 color temperatures, and built-in wireless phone charging pad.',
        'specs': ['3 Color Temperatures', '10W Wireless Charger Base', 'Flicker-Free LED', 'Adjustable Arm'],
        'brand': 'LumiHome',
        'delivery_days': 3,
        'badge': 'Top Rated',
        'bought_label': '150+ bought in past month',
        'tags': 'LED,Wireless Charger,Eye-Care,Desk,Study',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Pro True Wireless Earbuds',
        'category': 'Wearables',
        'price': 1799,
        'mrp': 3299,
        'rating': 4.8,
        'reviews_count': 519,
        'variants': ['Pearl White', 'Carbon Black'],
        'image': 'https://images.unsplash.com/photo-1590658268037-6bf12165a8df?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Earbuds',
        'description': 'Low-latency gaming & music earbuds with Environmental Noise Cancellation mics and 40-hour total case backup.',
        'specs': ['40-Hour Case Battery', '45ms Gaming Mode', 'Quad Mic ENC', 'IPX5 Sweat Proof'],
        'brand': 'SoundCore',
        'delivery_days': 1,
        'badge': 'Bestseller',
        'bought_label': '3K+ bought in past month',
        'tags': 'Wireless,Gaming,ENC Mic,Sweat Proof,Earbuds',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Insulated Thermal Flask 1L',
        'category': 'Home',
        'price': 699,
        'mrp': 1199,
        'rating': 4.6,
        'reviews_count': 204,
        'variants': ['Matte Black', 'Sage Green', 'Slate Blue'],
        'image': 'https://images.unsplash.com/photo-1602143407151-7111542de6e8?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Thermal+Flask',
        'description': 'Double-wall vacuum insulated stainless steel bottle that keeps beverages cold for 24h or hot for 12h.',
        'specs': ['304 Food-Grade Steel', 'Leakproof Lid', '24h Cold / 12h Hot', 'BPA-Free'],
        'brand': 'LumiHome',
        'delivery_days': 3,
        'badge': '',
        'bought_label': '600+ bought in past month',
        'tags': 'Insulated,Stainless Steel,1L,Leakproof,Travel',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Ergonomic Wireless Mouse',
        'category': 'Electronics',
        'price': 1199,
        'mrp': 1999,
        'rating': 4.5,
        'reviews_count': 163,
        'variants': ['Graphite', 'Space Silver'],
        'image': 'https://images.unsplash.com/photo-1527864550417-7fd91fc51a46?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0e7ff/4f46e5?text=Wireless+Mouse',
        'description': 'Silent-click dual-mode Bluetooth & 2.4GHz mouse with adjustable 4000 DPI sensor and rechargeable battery.',
        'specs': ['Bluetooth + USB Dongle', 'Silent Clicks', 'Multi-Device Switch', '60-Day Battery'],
        'brand': 'NovaTech',
        'delivery_days': 5,
        'badge': '',
        'bought_label': '500+ bought in past month',
        'tags': 'Wireless,Silent Click,Ergonomic,4000 DPI,Office',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Ultra-Slim 65W GaN Fast Charger',
        'category': 'Electronics',
        'price': 1499,
        'mrp': 2499,
        'rating': 4.7,
        'reviews_count': 318,
        'variants': ['Obsidian Black', 'Pearl White'],
        'image': 'https://images.unsplash.com/photo-1583863788434-e58a36330cf0?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=65W+GaN+Charger',
        'description': 'Compact 3-port GaN wall charger with dual USB-C PD 3.0 and USB-A fast charging for laptops and phones.',
        'specs': ['65W GaN Tech', '3-Port Simultaneous', 'Foldable Plug', 'Over-Voltage Protection'],
        'brand': 'NovaTech',
        'delivery_days': 1,
        'badge': 'ShopEase Pick',
        'bought_label': '1K+ bought in past month',
        'tags': 'GaN,Fast Charger,USB-C,65W,Travel',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Studio Condenser USB Microphone',
        'category': 'Electronics',
        'price': 2299,
        'mrp': 4499,
        'rating': 4.6,
        'reviews_count': 194,
        'variants': ['Matte Black', 'Gunmetal'],
        'image': 'https://images.unsplash.com/photo-1590602847861-f357a9332bbc?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=USB+Microphone',
        'description': 'Cardioid studio condenser microphone with zero-latency monitoring, gain knob, and desk tripod.',
        'specs': ['Cardioid Polar Pattern', 'Plug & Play USB-C', 'Pop Filter Included', '24-bit/96kHz Audio'],
        'brand': 'SoundCore',
        'delivery_days': 2,
        'badge': 'Bestseller',
        'bought_label': '400+ bought in past month',
        'tags': 'Microphone,Podcast,Streaming,USB-C,Audio',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': '27" 4K IPS Productivity Monitor',
        'category': 'Electronics',
        'price': 18999,
        'mrp': 27999,
        'rating': 4.8,
        'reviews_count': 142,
        'variants': ['27-inch 4K'],
        'image': 'https://images.unsplash.com/photo-1527443224154-c4a3942d3acf?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=4K+Monitor',
        'description': 'Ultra-thin bezel 4K UHD IPS display with 99% sRGB color accuracy and USB-C 65W single-cable hub.',
        'specs': ['3840x2160 4K IPS', '99% sRGB', 'USB-C 65W Hub', 'Height Adjustable'],
        'brand': 'NovaTech',
        'delivery_days': 4,
        'badge': 'Top Rated',
        'bought_label': '200+ bought in past month',
        'tags': '4K,Monitor,IPS,USB-C,Productivity',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'ANC Over-Ear Studio Headphones Pro',
        'category': 'Electronics',
        'price': 3499,
        'mrp': 6999,
        'rating': 4.9,
        'reviews_count': 486,
        'variants': ['Deep Wine', 'Obsidian Black'],
        'image': 'https://images.unsplash.com/photo-1546435770-a3e426bf472b?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=Studio+ANC+Pro',
        'description': 'Flagship hybrid ANC headphones with spatial audio, memory foam earcups, and 45-hour battery.',
        'specs': ['Hybrid 42dB ANC', '45-Hour Battery', 'Multipoint BT 5.3', 'Hard Travel Case'],
        'brand': 'SoundCore',
        'delivery_days': 1,
        'badge': 'ShopEase Pick',
        'bought_label': '2K+ bought in past month',
        'tags': 'Wireless,ANC,Over-ear,Studio,Audio',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Titanium GPS Sports Smartwatch',
        'category': 'Wearables',
        'price': 4999,
        'mrp': 8999,
        'rating': 4.8,
        'reviews_count': 267,
        'variants': ['Titanium Grey', 'Alpine Orange'],
        'image': 'https://images.unsplash.com/photo-1579586337278-3befd40fd17a?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=GPS+Smartwatch',
        'description': 'Rugged dual-band GPS sports watch with titanium bezel, offline maps, and 14-day battery.',
        'specs': ['Dual-Band GPS', '5ATM Waterproof', '14-Day Battery', 'Titanium Bezel'],
        'brand': 'FitPulse',
        'delivery_days': 2,
        'badge': 'Top Rated',
        'bought_label': '500+ bought in past month',
        'tags': 'GPS,Titanium,Smartwatch,Sports,Fitness',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Smart Health Ring Gen 2',
        'category': 'Wearables',
        'price': 3999,
        'mrp': 7999,
        'rating': 4.5,
        'reviews_count': 119,
        'variants': ['Size 8', 'Size 9', 'Size 10', 'Size 11'],
        'image': 'https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=Smart+Ring',
        'description': 'Featherlight titanium smart ring tracking sleep stages, HRV, recovery, and daily readiness.',
        'specs': ['Sleep & HRV Tracking', '7-Day Battery', '100m Water Resistant', 'Charging Dock'],
        'brand': 'FitPulse',
        'delivery_days': 3,
        'badge': 'Bestseller',
        'bought_label': '300+ bought in past month',
        'tags': 'Smart Ring,Sleep,HRV,Minimalist,Fitness',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Minimalist Hybrid Analog Smartwatch',
        'category': 'Wearables',
        'price': 2799,
        'mrp': 4999,
        'rating': 4.4,
        'reviews_count': 98,
        'variants': ['Midnight Leather', 'Champagne Mesh'],
        'image': 'https://images.unsplash.com/photo-1524805444758-089113d48a6d?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=Hybrid+Watch',
        'description': 'Classic analog hands paired with hidden OLED notifications, step tracking, and 30-day battery.',
        'specs': ['Sapphire Glass', '30-Day Battery', 'Hidden OLED', 'Quick-Release Strap'],
        'brand': 'AeroTime',
        'delivery_days': 3,
        'badge': '',
        'bought_label': '150+ bought in past month',
        'tags': 'Analog,Hybrid,Smartwatch,Minimalist,Luxury',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Knit Cloud Slip-On Sneakers',
        'category': 'Footwear',
        'price': 1599,
        'mrp': 3199,
        'rating': 4.6,
        'reviews_count': 231,
        'variants': ['UK 7', 'UK 8', 'UK 9', 'UK 10'],
        'image': 'https://images.unsplash.com/photo-1560769629-975ec94e6a86?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=Slip-On+Sneakers',
        'description': 'Sock-like breathable knit slip-ons with cloud-foam soles built for effortless all-day walking.',
        'specs': ['3D Knit Upper', 'Cloud-Foam Sole', 'Slip-On Collar', 'Machine Washable'],
        'brand': 'UrbanStride',
        'delivery_days': 1,
        'badge': 'Bestseller',
        'bought_label': '900+ bought in past month',
        'tags': 'Slip-On,Sneakers,Lightweight,Walking,Breathable',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Trail Grip Waterproof Hiking Boots',
        'category': 'Footwear',
        'price': 2999,
        'mrp': 4999,
        'rating': 4.7,
        'reviews_count': 134,
        'variants': ['UK 7', 'UK 8', 'UK 9', 'UK 10'],
        'image': 'https://images.unsplash.com/photo-1520639888713-7851133b1ed0?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=Hiking+Boots',
        'description': 'All-weather waterproof trail boots with deep-lug rubber outsoles and ankle support.',
        'specs': ['Waterproof Membrane', 'High-Traction Lugs', 'Padded Ankle', 'Toe Cap Guard'],
        'brand': 'UrbanStride',
        'delivery_days': 4,
        'badge': '',
        'bought_label': '200+ bought in past month',
        'tags': 'Hiking,Waterproof,Boots,Outdoor,Trail',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Classic Suede Everyday Loafers',
        'category': 'Footwear',
        'price': 2499,
        'mrp': 4499,
        'rating': 4.5,
        'reviews_count': 112,
        'variants': ['UK 7', 'UK 8', 'UK 9', 'UK 10'],
        'image': 'https://images.unsplash.com/photo-1533867617858-e7b97e060509?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=Suede+Loafers',
        'description': 'Hand-stitched vegan suede loafers with cushioned leather-lined footbeds for smart-casual wear.',
        'specs': ['Soft Suede Upper', 'Cushioned Footbed', 'Flexible Crepe Sole', 'Smart-Casual'],
        'brand': 'Veloce',
        'delivery_days': 3,
        'badge': '',
        'bought_label': '150+ bought in past month',
        'tags': 'Loafers,Suede,Casual,Office,Luxury',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Full-Grain Leather Slim RFID Wallet',
        'category': 'Accessories',
        'price': 899,
        'mrp': 1999,
        'rating': 4.7,
        'reviews_count': 305,
        'variants': ['Espresso Brown', 'Jet Black'],
        'image': 'https://images.unsplash.com/photo-1627123424574-724758594e93?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=RFID+Wallet',
        'description': 'Ultra-slim bifold wallet crafted from full-grain leather with RFID-blocking shield for 8 cards.',
        'specs': ['RFID Blocking', 'Full-Grain Leather', '8 Card Slots', 'Gift Box Included'],
        'brand': 'GearCraft',
        'delivery_days': 1,
        'badge': 'ShopEase Pick',
        'bought_label': '1K+ bought in past month',
        'tags': 'RFID,Leather,Wallet,Slim,Gift',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Polarized Aviator Titanium Sunglasses',
        'category': 'Accessories',
        'price': 1299,
        'mrp': 2599,
        'rating': 4.6,
        'reviews_count': 176,
        'variants': ['Champagne Gold', 'Matte Gunmetal'],
        'image': 'https://images.unsplash.com/photo-1511499767150-a48a237f0083?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=Titanium+Aviators',
        'description': 'Featherweight titanium-frame aviators with anti-glare polarized UV400 lenses.',
        'specs': ['Titanium Frame', 'UV400 Polarized', 'Anti-Reflective', 'Hard Case'],
        'brand': 'SunVibe',
        'delivery_days': 2,
        'badge': '',
        'bought_label': '300+ bought in past month',
        'tags': 'Polarized,Titanium,Aviator,Sunglasses,Driving',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Hard-Shell Cabin Carry-On Trolley',
        'category': 'Accessories',
        'price': 3799,
        'mrp': 6999,
        'rating': 4.8,
        'reviews_count': 211,
        'variants': ['Deep Plum', 'Charcoal Black'],
        'image': 'https://images.unsplash.com/photo-1565026057447-bc90a3dceb87?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=Cabin+Trolley',
        'description': 'Polycarbonate 55cm cabin luggage with 360° silent spinner wheels and TSA combination lock.',
        'specs': ['100% Polycarbonate', 'TSA Lock', '360° Silent Wheels', '5-Year Warranty'],
        'brand': 'GearCraft',
        'delivery_days': 5,
        'badge': 'Top Rated',
        'bought_label': '400+ bought in past month',
        'tags': 'Luggage,Travel,Cabin,TSA Lock,Hard-Shell',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Ceramic Matte Pour-Over Coffee Set',
        'category': 'Home',
        'price': 1399,
        'mrp': 2299,
        'rating': 4.8,
        'reviews_count': 164,
        'variants': ['Matte Black', 'Stone Mist'],
        'image': 'https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=Pour-Over+Set',
        'description': 'Hand-glazed matte ceramic dripper and 600ml server carafe for café-grade pour-over coffee.',
        'specs': ['600ml Carafe', 'Matte Ceramic', '40 Paper Filters', 'Dishwasher Safe'],
        'brand': 'LumiHome',
        'delivery_days': 3,
        'badge': 'ShopEase Pick',
        'bought_label': '300+ bought in past month',
        'tags': 'Coffee,Ceramic,Pour-Over,Kitchen,Minimalist',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Smart Aroma Ultrasonic Diffuser',
        'category': 'Home',
        'price': 1199,
        'mrp': 2399,
        'rating': 4.5,
        'reviews_count': 148,
        'variants': ['Dark Walnut', 'Matte White'],
        'image': 'https://images.unsplash.com/photo-1602928321679-560bb453f190?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=Aroma+Diffuser',
        'description': 'Whisper-quiet 400ml ultrasonic essential oil diffuser with warm ambient LED and auto shut-off.',
        'specs': ['400ml Tank', '7 Ambient LEDs', 'Auto Shut-Off', 'Whisper Quiet'],
        'brand': 'LumiHome',
        'delivery_days': 2,
        'badge': '',
        'bought_label': '250+ bought in past month',
        'tags': 'Aroma,Diffuser,LED,Home,Relax',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    {
        'name': 'Ergonomic Aluminum Laptop Stand',
        'category': 'Home',
        'price': 999,
        'mrp': 1999,
        'rating': 4.7,
        'reviews_count': 389,
        'variants': ['Space Grey', 'Silver'],
        'image': 'https://images.unsplash.com/photo-1587825140708-dfaf72ae4b04?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e4e4ec/44142c?text=Laptop+Stand',
        'description': 'CNC-machined anodized aluminum laptop riser with silicone pads and open-back airflow cooling.',
        'specs': ['Fits 11"-17" Laptops', 'Anodized Aluminum', 'Silicone Grip', 'Foldable Design'],
        'brand': 'NovaTech',
        'delivery_days': 1,
        'badge': 'Bestseller',
        'bought_label': '1K+ bought in past month',
        'tags': 'Laptop Stand,Aluminum,Ergonomic,Desk,Office',
        'store_section': 'mall',
        'unit_label': '',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 0,
    },
    # --- ShopEase Minutes: Quick Grocery & Snacks (36) ---
    {
        'name': 'Fresh Alphonso Mangoes',
        'category': 'Fruits & Vegetables',
        'price': 549,
        'mrp': 699,
        'rating': 4.9,
        'reviews_count': 318,
        'variants': ['1kg (4-5 pcs)', '2kg Box'],
        'image': 'https://images.unsplash.com/photo-1553279768-865429fa0078?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef3c7/b45309?text=Alphonso+Mangoes',
        'description': 'Naturally ripened Ratnagiri Alphonso mangoes, hand-picked for rich sweetness and velvety pulp.',
        'specs': ['Ratnagiri Origin', 'Carbide-Free Ripening', 'Hand-Graded Fresh', 'Store Cool & Dry'],
        'brand': 'FarmHarvest',
        'delivery_days': 1,
        'badge': 'ShopEase Pick',
        'bought_label': '2K+ bought in past month',
        'tags': 'Mango,Alphonso,Fresh Fruit,Seasonal,Produce',
        'unit_label': '1kg',
        'dietary_type': 'veg',
        'is_perishable': 1,
        'shelf_life_days': 4,
        'store_section': 'minutes',
    },
    {
        'name': 'Farm Fresh Tomatoes',
        'category': 'Fruits & Vegetables',
        'price': 45,
        'mrp': 65,
        'rating': 4.6,
        'reviews_count': 212,
        'variants': ['500g', '1kg'],
        'image': 'https://images.unsplash.com/photo-1546094096-0df4bcaaa337?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fee2e2/b91c1c?text=Fresh+Tomatoes',
        'description': 'Plump, vine-ripened hybrid tomatoes ideal for everyday curries, rasam, chutneys, and fresh salads.',
        'specs': ['Locally Sourced', 'Washed & Sorted', 'Rich in Lycopene', 'Daily Morning Harvest'],
        'brand': 'FarmHarvest',
        'delivery_days': 1,
        'badge': 'Bestseller',
        'bought_label': '5K+ bought in past month',
        'tags': 'Tomato,Vegetables,Fresh,Salad,Daily Essentials',
        'unit_label': '1kg',
        'dietary_type': 'veg',
        'is_perishable': 1,
        'shelf_life_days': 5,
        'store_section': 'minutes',
    },
    {
        'name': 'Organic Baby Spinach',
        'category': 'Fruits & Vegetables',
        'price': 59,
        'mrp': 80,
        'rating': 4.7,
        'reviews_count': 144,
        'variants': ['250g', '500g'],
        'image': 'https://images.unsplash.com/photo-1576045057995-568f588f82fb?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/dcfce7/15803d?text=Baby+Spinach',
        'description': 'Tender pesticide-free baby palak leaves, triple-rinsed and packed fresh for smoothies, salads, and dal palak.',
        'specs': ['Certified Organic', 'Triple-Washed Leaves', 'No Pesticides', 'Keep Refrigerated'],
        'brand': 'GreenRoot',
        'delivery_days': 1,
        'badge': 'Top Rated',
        'bought_label': '1K+ bought in past month',
        'tags': 'Spinach,Palak,Organic,Leafy Greens,Vegetables',
        'unit_label': '250g',
        'dietary_type': 'veg',
        'is_perishable': 1,
        'shelf_life_days': 3,
        'store_section': 'minutes',
    },
    {
        'name': 'Red Onions',
        'category': 'Fruits & Vegetables',
        'price': 39,
        'mrp': 55,
        'rating': 4.5,
        'reviews_count': 390,
        'variants': ['1kg', '2kg', '5kg'],
        'image': 'https://images.unsplash.com/photo-1618512496248-a07fe83aa8cb?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fce7f3/9d174d?text=Red+Onions',
        'description': 'Firm Nasik red onions with crisp layers and balanced pungency, essential for every Indian kitchen.',
        'specs': ['Nasik Grade-A', 'Low Moisture Cured', 'Hand-Selected Bulbs', 'Longer Freshness'],
        'brand': 'FarmHarvest',
        'delivery_days': 1,
        'badge': '',
        'bought_label': '6K+ bought in past month',
        'tags': 'Onion,Nasik,Vegetables,Kitchen Staple,Fresh',
        'unit_label': '1kg',
        'dietary_type': 'veg',
        'is_perishable': 1,
        'shelf_life_days': 7,
        'store_section': 'minutes',
    },
    {
        'name': 'Shimla Apples',
        'category': 'Fruits & Vegetables',
        'price': 189,
        'mrp': 249,
        'rating': 4.8,
        'reviews_count': 274,
        'variants': ['500g', '1kg', '2kg'],
        'image': 'https://images.unsplash.com/photo-1560806887-1e4cd0b6cbd6?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fee2e2/991b1b?text=Shimla+Apples',
        'description': 'Crisp, juicy Himachal Royal Delicious apples packed with natural sweetness and zero wax coating.',
        'specs': ['Himachal Orchard', 'Wax-Free Skin', 'High Fiber', 'Chilled Chain Delivery'],
        'brand': 'OrchardPure',
        'delivery_days': 1,
        'badge': 'ShopEase Pick',
        'bought_label': '2K+ bought in past month',
        'tags': 'Apple,Shimla,Fresh Fruit,Healthy,Snacks',
        'unit_label': '1kg',
        'dietary_type': 'veg',
        'is_perishable': 1,
        'shelf_life_days': 7,
        'store_section': 'minutes',
    },
    {
        'name': 'Farm Fresh Full Cream Milk',
        'category': 'Dairy & Eggs',
        'price': 68,
        'mrp': 72,
        'rating': 4.8,
        'reviews_count': 512,
        'variants': ['500ml', '1L'],
        'image': 'https://images.unsplash.com/photo-1563636619-e9143da7973b?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e0f2fe/0369a1?text=Full+Cream+Milk',
        'description': 'Pasteurized full-cream cow milk with 6% milk fat, no preservatives, ideal for tea, coffee, and homemade curd.',
        'specs': ['6% Milk Fat', 'Zero Preservatives', 'Antibiotic-Free', 'Delivered Chilled'],
        'brand': 'MilkyWay Farms',
        'delivery_days': 1,
        'badge': 'Bestseller',
        'bought_label': '10K+ bought in past month',
        'tags': 'Milk,Dairy,Full Cream,Fresh,Breakfast',
        'unit_label': '1L',
        'dietary_type': 'veg',
        'is_perishable': 1,
        'shelf_life_days': 2,
        'store_section': 'minutes',
    },
    {
        'name': 'Classic Salted Butter',
        'category': 'Dairy & Eggs',
        'price': 58,
        'mrp': 62,
        'rating': 4.9,
        'reviews_count': 430,
        'variants': ['100g', '200g', '500g'],
        'image': 'https://images.unsplash.com/photo-1589985270826-4b7bb135bc9d?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef9c3/a16207?text=Salted+Butter',
        'description': 'Creamy, lightly salted table butter churned from fresh pasteurized cream for toast, parathas, and baking.',
        'specs': ['80% Milk Fat', 'Churned Daily', 'No Artificial Color', 'Keep Refrigerated'],
        'brand': 'MilkyWay Farms',
        'delivery_days': 1,
        'badge': 'Bestseller',
        'bought_label': '4K+ bought in past month',
        'tags': 'Butter,Dairy,Salted,Breakfast,Baking',
        'unit_label': '100g',
        'dietary_type': 'veg',
        'is_perishable': 1,
        'shelf_life_days': 7,
        'store_section': 'minutes',
    },
    {
        'name': 'Greek Yogurt Natural',
        'category': 'Dairy & Eggs',
        'price': 125,
        'mrp': 149,
        'rating': 4.7,
        'reviews_count': 168,
        'variants': ['200g', '400g'],
        'image': 'https://images.unsplash.com/photo-1488477181946-6428a0291777?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/f3f4f6/374151?text=Greek+Yogurt',
        'description': 'Thick, strained high-protein unsweetened Greek yogurt with live probiotic cultures and zero added sugar.',
        'specs': ['High Protein (9g/100g)', 'Live Probiotics', 'Zero Added Sugar', 'Low Fat'],
        'brand': 'CreamCraft',
        'delivery_days': 1,
        'badge': 'Top Rated',
        'bought_label': '900+ bought in past month',
        'tags': 'Yogurt,Curd,Greek Yogurt,Protein,Dairy',
        'unit_label': '400g',
        'dietary_type': 'veg',
        'is_perishable': 1,
        'shelf_life_days': 5,
        'store_section': 'minutes',
    },
    {
        'name': 'Free-Range Brown Eggs',
        'category': 'Dairy & Eggs',
        'price': 115,
        'mrp': 135,
        'rating': 4.8,
        'reviews_count': 295,
        'variants': ['Pack of 6', 'Pack of 12'],
        'image': 'https://images.unsplash.com/photo-1582722872445-44dc5f7e3c8f?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef3c7/92400e?text=Brown+Eggs',
        'description': 'Farm-fresh free-range brown eggs with rich golden yolks, UV-sanitized and packed in sturdy pulp trays.',
        'specs': ['Cage-Free Hens', 'UV Sanitized', 'High Protein', 'No Added Hormones'],
        'brand': 'HappyNest',
        'delivery_days': 1,
        'badge': 'ShopEase Pick',
        'bought_label': '3K+ bought in past month',
        'tags': 'Eggs,Brown Eggs,Protein,Breakfast,Non-Veg',
        'unit_label': 'Pack of 6',
        'dietary_type': 'non_veg',
        'is_perishable': 1,
        'shelf_life_days': 7,
        'store_section': 'minutes',
    },
    {
        'name': 'Malai Paneer',
        'category': 'Dairy & Eggs',
        'price': 95,
        'mrp': 115,
        'rating': 4.7,
        'reviews_count': 238,
        'variants': ['200g', '400g'],
        'image': 'https://images.unsplash.com/photo-1631452180519-c014fe946bc7?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/f5f5f4/44403c?text=Malai+Paneer',
        'description': 'Soft, melt-in-mouth malai cottage cheese made from fresh full-cream milk with zero starch or palm oil.',
        'specs': ['100% Pure Milk', 'Soft & Fresh Block', 'No Added Starch', 'High Calcium'],
        'brand': 'CreamCraft',
        'delivery_days': 1,
        'badge': '',
        'bought_label': '2K+ bought in past month',
        'tags': 'Paneer,Cottage Cheese,Dairy,Protein,Indian',
        'unit_label': '200g',
        'dietary_type': 'veg',
        'is_perishable': 1,
        'shelf_life_days': 4,
        'store_section': 'minutes',
    },
    {
        'name': 'Aged Basmati Rice',
        'category': 'Staples & Grains',
        'price': 199,
        'mrp': 260,
        'rating': 4.8,
        'reviews_count': 402,
        'variants': ['1kg', '5kg'],
        'image': 'https://images.unsplash.com/photo-1586201375761-83865001e31c?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef3c7/78350f?text=Basmati+Rice',
        'description': 'Extra-long grain Himalayan basmati rice aged for 2 years for aromatic, non-sticky biryani and pulao.',
        'specs': ['2-Year Aged', 'Extra-Long Grains', 'Naturally Aromatic', 'Gluten-Free'],
        'brand': 'GrainCraft',
        'delivery_days': 2,
        'badge': 'Bestseller',
        'bought_label': '3K+ bought in past month',
        'tags': 'Rice,Basmati,Grains,Biryani,Staples',
        'unit_label': '1kg',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 365,
        'store_section': 'minutes',
    },
    {
        'name': 'Whole Wheat Chakki Atta',
        'category': 'Staples & Grains',
        'price': 249,
        'mrp': 310,
        'rating': 4.7,
        'reviews_count': 356,
        'variants': ['2kg', '5kg'],
        'image': 'https://images.unsplash.com/photo-1574323347407-f5e1ad6d020b?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef3c7/92400e?text=Chakki+Atta',
        'description': 'Stone-ground MP Sharbati whole wheat flour rich in dietary fiber for soft, fluffy rotis that stay fresh longer.',
        'specs': ['100% Whole Wheat', 'No Maida Added', 'Stone-Ground Chakki', 'High Fiber'],
        'brand': 'GrainCraft',
        'delivery_days': 2,
        'badge': 'ShopEase Pick',
        'bought_label': '4K+ bought in past month',
        'tags': 'Atta,Wheat Flour,Roti,Staples,Grains',
        'unit_label': '5kg',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
    {
        'name': 'Organic Toor Dal',
        'category': 'Staples & Grains',
        'price': 179,
        'mrp': 225,
        'rating': 4.6,
        'reviews_count': 198,
        'variants': ['500g', '1kg'],
        'image': 'https://images.unsplash.com/photo-1515543904379-3d757afe72e4?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef08a/854d0e?text=Toor+Dal',
        'description': 'Unpolished organic split pigeon peas (arhar dal) that cook evenly into rich, protein-packed dals and sambar.',
        'specs': ['Unpolished Grain', 'Certified Organic', 'High Protein', 'No Artificial Polish'],
        'brand': 'GreenRoot',
        'delivery_days': 2,
        'badge': '',
        'bought_label': '1K+ bought in past month',
        'tags': 'Dal,Toor Dal,Pulses,Organic,Staples',
        'unit_label': '1kg',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 270,
        'store_section': 'minutes',
    },
    {
        'name': 'Cold-Pressed Groundnut Oil',
        'category': 'Staples & Grains',
        'price': 349,
        'mrp': 425,
        'rating': 4.8,
        'reviews_count': 265,
        'variants': ['500ml', '1L'],
        'image': 'https://images.unsplash.com/photo-1474979266404-7eaacbcd87c5?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef3c7/a16207?text=Groundnut+Oil',
        'description': 'Wood-pressed unrefined peanut oil retaining natural nutty aroma, antioxidants, and a high smoke point for cooking.',
        'specs': ['Lakdi Ghani Cold-Pressed', 'Unrefined & Pure', 'Zero Cholesterol', 'High Smoke Point'],
        'brand': 'PurePress',
        'delivery_days': 2,
        'badge': 'Top Rated',
        'bought_label': '1K+ bought in past month',
        'tags': 'Oil,Groundnut,Cold-Pressed,Cooking,Staples',
        'unit_label': '1L',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 270,
        'store_section': 'minutes',
    },
    {
        'name': 'Himalayan Pink Salt',
        'category': 'Staples & Grains',
        'price': 75,
        'mrp': 110,
        'rating': 4.7,
        'reviews_count': 182,
        'variants': ['500g', '1kg'],
        'image': 'https://images.unsplash.com/photo-1518110925495-5fe2fda0442c?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fce7f3/be185d?text=Pink+Salt',
        'description': 'Finely ground mineral-rich sendha namak sourced from Himalayan deposits, ideal for everyday cooking and fasting.',
        'specs': ['84+ Trace Minerals', 'Unrefined Rock Salt', 'No Anti-Caking Agents', 'Resealable Pouch'],
        'brand': 'GreenRoot',
        'delivery_days': 2,
        'badge': '',
        'bought_label': '800+ bought in past month',
        'tags': 'Salt,Sendha Namak,Himalayan,Staples,Organic',
        'unit_label': '1kg',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 365,
        'store_section': 'minutes',
    },
    {
        'name': 'Darjeeling First Flush Tea',
        'category': 'Snacks & Beverages',
        'price': 329,
        'mrp': 420,
        'rating': 4.9,
        'reviews_count': 211,
        'variants': ['100g Tin', '250g Pouch'],
        'image': 'https://images.unsplash.com/photo-1564890369478-c89ca6d9cde9?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/dcfce7/166534?text=Darjeeling+Tea',
        'description': 'Single-estate loose-leaf spring harvest Darjeeling tea with delicate floral notes and bright golden liquor.',
        'specs': ['Single Estate', 'Whole Loose Leaves', 'First Flush Harvest', 'Vacuum Sealed'],
        'brand': 'ChaiEstate',
        'delivery_days': 2,
        'badge': 'ShopEase Pick',
        'bought_label': '700+ bought in past month',
        'tags': 'Tea,Darjeeling,Beverages,Loose Leaf,Morning',
        'unit_label': '100g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 365,
        'store_section': 'minutes',
    },
    {
        'name': 'Roasted South Indian Filter Coffee',
        'category': 'Snacks & Beverages',
        'price': 245,
        'mrp': 320,
        'rating': 4.8,
        'reviews_count': 287,
        'variants': ['250g (80:20)', '500g (80:20)'],
        'image': 'https://images.unsplash.com/photo-1511920170033-f8396924c348?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef3c7/78350f?text=Filter+Coffee',
        'description': 'Freshly ground 80% Chikmagalur Arabica & Robusta blend with 20% roasted chicory for authentic kaapi decoction.',
        'specs': ['80:20 Coffee-Chicory', 'Chikmagalur Beans', 'Medium-Dark Roast', 'Aroma Lock Pack'],
        'brand': 'RoastVeda',
        'delivery_days': 2,
        'badge': 'Bestseller',
        'bought_label': '1K+ bought in past month',
        'tags': 'Coffee,Filter Coffee,Kaapi,Beverages,Chikmagalur',
        'unit_label': '250g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 270,
        'store_section': 'minutes',
    },
    {
        'name': 'Masala Roasted Makhana',
        'category': 'Snacks & Beverages',
        'price': 149,
        'mrp': 199,
        'rating': 4.7,
        'reviews_count': 175,
        'variants': ['75g', '150g Twin Pack'],
        'image': 'https://images.unsplash.com/photo-1599490659213-e2b9527bd087?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/ffedd5/c2410c?text=Roasted+Makhana',
        'description': 'Crunchy foxnuts slow-roasted in cold-pressed olive oil and tossed with tangy chaat masala spices.',
        'specs': ['Never Fried', 'Gluten-Free Snack', 'Low Calorie', 'No Palm Oil'],
        'brand': 'CrunchLeaf',
        'delivery_days': 2,
        'badge': 'Top Rated',
        'bought_label': '1K+ bought in past month',
        'tags': 'Makhana,Snacks,Healthy,Foxnuts,Roasted',
        'unit_label': '75g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
    {
        'name': 'Dark Chocolate Almond Granola',
        'category': 'Snacks & Beverages',
        'price': 325,
        'mrp': 410,
        'rating': 4.6,
        'reviews_count': 132,
        'variants': ['350g', '700g'],
        'image': 'https://images.unsplash.com/photo-1517093728432-a0440f8d45af?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/f5f5f4/292524?text=Almond+Granola',
        'description': 'Oven-baked rolled oats, roasted almonds, and rich dark cocoa sweetened lightly with jaggery and raw honey.',
        'specs': ['Whole Grain Oats', 'Real Dark Chocolate', 'No Refined Sugar', 'High Fiber'],
        'brand': 'CrunchLeaf',
        'delivery_days': 2,
        'badge': '',
        'bought_label': '500+ bought in past month',
        'tags': 'Granola,Breakfast,Chocolate,Almonds,Snacks',
        'unit_label': '350g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
    {
        'name': 'Cold-Pressed Valencia Orange Juice',
        'category': 'Snacks & Beverages',
        'price': 139,
        'mrp': 175,
        'rating': 4.7,
        'reviews_count': 159,
        'variants': ['500ml', '1L'],
        'image': 'https://images.unsplash.com/photo-1600271886742-f049cd451bba?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/ffedd5/ea580c?text=Orange+Juice',
        'description': '100% pure cold-pressed Valencia orange juice with no added sugar, water, or artificial preservatives.',
        'specs': ['100% Real Fruit', 'No Added Sugar', 'Cold-Pressed Fresh', 'Rich in Vitamin C'],
        'brand': 'OrchardPure',
        'delivery_days': 1,
        'badge': '',
        'bought_label': '800+ bought in past month',
        'tags': 'Juice,Orange,Beverages,Cold-Pressed,Healthy',
        'unit_label': '1L',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 90,
        'store_section': 'minutes',
    },
    {
        'name': 'Plant-Based Dishwash Gel',
        'category': 'Household',
        'price': 189,
        'mrp': 249,
        'rating': 4.6,
        'reviews_count': 146,
        'variants': ['500ml Bottle', '1L Refill Pouch'],
        'image': 'https://images.unsplash.com/photo-1585421514738-01798e348b17?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/dcfce7/15803d?text=Dishwash+Gel',
        'description': 'Tough-on-grease lemongrass dishwashing liquid derived from coconut surfactants that stay gentle on hands.',
        'specs': ['Biodegradable Formula', 'No Phosphates', 'Skin-Safe pH', 'Lemongrass Scent'],
        'brand': 'EcoClean',
        'delivery_days': 2,
        'badge': 'ShopEase Pick',
        'bought_label': '900+ bought in past month',
        'tags': 'Dishwash,Household,Cleaning,Plant-Based,Kitchen',
        'unit_label': '500ml',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 365,
        'store_section': 'minutes',
    },
    {
        'name': 'Lavender Liquid Laundry Detergent',
        'category': 'Household',
        'price': 399,
        'mrp': 499,
        'rating': 4.8,
        'reviews_count': 224,
        'variants': ['1L', '2L'],
        'image': 'https://images.unsplash.com/photo-1610557892470-55d9e80c0bce?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/ede9fe/6d28d9?text=Laundry+Detergent',
        'description': 'Concentrated front & top-load liquid detergent with enzyme stain fighters and calming natural lavender oil.',
        'specs': ['Front & Top Load', 'Color-Safe Enzymes', 'Low-Foam Rinse', 'Lavender Fragrance'],
        'brand': 'EcoClean',
        'delivery_days': 2,
        'badge': 'Bestseller',
        'bought_label': '1K+ bought in past month',
        'tags': 'Detergent,Laundry,Household,Lavender,Cleaning',
        'unit_label': '1L',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 365,
        'store_section': 'minutes',
    },
    {
        'name': 'Bamboo Kitchen Towels',
        'category': 'Household',
        'price': 229,
        'mrp': 299,
        'rating': 4.7,
        'reviews_count': 118,
        'variants': ['Pack of 2 Rolls', 'Pack of 4 Rolls'],
        'image': 'https://images.unsplash.com/photo-1646270968745-05e006d5bdd1?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/f3f4f6/4b5563?text=Kitchen+Towels',
        'description': 'Unbleached, ultra-absorbent 2-ply bamboo paper towel rolls made sustainably without chlorine bleach.',
        'specs': ['100% Virgin Bamboo', '2-Ply Absorbent', 'Chlorine-Free', '60 Pulls per Roll'],
        'brand': 'EcoClean',
        'delivery_days': 2,
        'badge': '',
        'bought_label': '600+ bought in past month',
        'tags': 'Kitchen Towel,Bamboo,Household,Paper Roll,Eco',
        'unit_label': 'Pack of 2',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 365,
        'store_section': 'minutes',
    },
    {
        'name': 'Neem Floor Cleaner',
        'category': 'Household',
        'price': 215,
        'mrp': 275,
        'rating': 4.6,
        'reviews_count': 134,
        'variants': ['1L Bottle', '2L Can'],
        'image': 'https://images.unsplash.com/photo-1550963295-019d8a8a61c5?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/dcfce7/166534?text=Floor+Cleaner',
        'description': 'Pet- and baby-safe disinfectant floor cleaner infused with natural neem and eucalyptus extracts.',
        'specs': ['99.9% Germ Protection', 'Baby & Pet Safe', 'No Harsh Fumes', 'Neem & Eucalyptus'],
        'brand': 'EcoClean',
        'delivery_days': 2,
        'badge': 'Top Rated',
        'bought_label': '700+ bought in past month',
        'tags': 'Floor Cleaner,Neem,Household,Disinfectant,Cleaning',
        'unit_label': '1L',
        'dietary_type': '',
        'is_perishable': 0,
        'shelf_life_days': 365,
        'store_section': 'minutes',
    },
    {
        'name': 'Hot & Sweet Chilli Potato Chips',
        'category': 'Snacks & Beverages',
        'price': 20,
        'mrp': 25,
        'rating': 4.7,
        'reviews_count': 412,
        'variants': ['58g', '110g Party Pack'],
        'image': 'https://images.unsplash.com/photo-1614088910123-f8f62c03c405?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fee2e2/b91c1c?text=Chilli+Chips',
        'description': 'Crispy ridged potato chips tossed in a bold blend of sweet tomato and fiery red chilli seasoning.',
        'specs': ['100% Farm Potatoes', 'Ridged Crunch', 'Zero Trans Fat', 'Nitrogen Flushed Pack'],
        'brand': 'CrunchCraft',
        'delivery_days': 1,
        'badge': 'Bestseller',
        'bought_label': '5K+ bought in past month',
        'tags': 'Chips,Potato Chips,Spicy,Snacks,Chilli',
        'unit_label': '58g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
    {
        'name': 'Cream & Onion Classic Potato Chips',
        'category': 'Snacks & Beverages',
        'price': 20,
        'mrp': 25,
        'rating': 4.8,
        'reviews_count': 486,
        'variants': ['58g', '110g Party Pack'],
        'image': 'https://images.unsplash.com/photo-1599490659213-e2b9527bd087?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/dcfce7/15803d?text=Cream+%26+Onion',
        'description': 'Thin, golden-fried classic potato wafers coated in tangy sour cream and spring onion seasoning.',
        'specs': ['Classic Thin Cut', 'Zero Trans Fat', 'No Artificial Colors', 'Fresh Sealed Pack'],
        'brand': 'CrunchCraft',
        'delivery_days': 1,
        'badge': 'Bestseller',
        'bought_label': '6K+ bought in past month',
        'tags': 'Chips,Cream and Onion,Potato Chips,Snacks,Party',
        'unit_label': '58g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
    {
        'name': 'Achaari Masti Crispy Corn Triangles',
        'category': 'Snacks & Beverages',
        'price': 19,
        'mrp': 20,
        'rating': 4.6,
        'reviews_count': 298,
        'variants': ['56g', 'Pack of 3'],
        'image': 'https://images.unsplash.com/photo-1612773843298-44dcdd45d865?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/ffedd5/c2410c?text=Corn+Triangles',
        'description': 'Crunchy puffed corn triangles seasoned with zesty mango pickle spices and toasted fennel.',
        'specs': ['Whole Corn Meal', 'Tangy Achaari Spice', 'No Palm Oil', 'Ready to Munch'],
        'brand': 'MasalaBite',
        'delivery_days': 1,
        'badge': '',
        'bought_label': '3K+ bought in past month',
        'tags': 'Corn,Achaari,Snacks,Crispy,Spicy',
        'unit_label': '56g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
    {
        'name': 'Kerala Nendran Banana Chips',
        'category': 'Snacks & Beverages',
        'price': 60,
        'mrp': 64,
        'rating': 4.8,
        'reviews_count': 245,
        'variants': ['65g', '200g Family Pack'],
        'image': 'https://images.unsplash.com/photo-1565708409704-dd6416e94c20?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef9c3/a16207?text=Banana+Chips',
        'description': 'Authentic South Indian Nendran banana slices kettle-cooked in pure coconut oil with a pinch of sea salt.',
        'specs': ['Pure Coconut Oil', 'Nendran Variety', 'Lightly Salted', 'No Preservatives'],
        'brand': 'MalabarFresh',
        'delivery_days': 1,
        'badge': 'Top Rated',
        'bought_label': '2K+ bought in past month',
        'tags': 'Banana Chips,Kerala,Snacks,Coconut Oil,Crispy',
        'unit_label': '65g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 120,
        'store_section': 'minutes',
    },
    {
        'name': 'Classic Sugar-Glazed Crunch Biscuits',
        'category': 'Snacks & Beverages',
        'price': 25,
        'mrp': 30,
        'rating': 4.6,
        'reviews_count': 372,
        'variants': ['79g', '158g Twin Pack'],
        'image': 'https://images.unsplash.com/photo-1641642400132-9873806af82f?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef3c7/92400e?text=Crunch+Biscuits',
        'description': 'Crispy golden tea-time biscuits topped with caramelized sugar crystals for the perfect chai companion.',
        'specs': ['Baked Not Fried', 'Caramel Sugar Crunch', 'Zero Trans Fat', 'Ideal with Chai'],
        'brand': 'BakeHouse',
        'delivery_days': 1,
        'badge': '',
        'bought_label': '4K+ bought in past month',
        'tags': 'Biscuits,Cookies,Chai,Snacks,Sweet',
        'unit_label': '79g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
    {
        'name': 'Creamy Fruit & Nut Milk Chocolate Bar',
        'category': 'Snacks & Beverages',
        'price': 50,
        'mrp': 55,
        'rating': 4.9,
        'reviews_count': 534,
        'variants': ['36g', '80g Sharing Bar'],
        'image': 'https://images.unsplash.com/photo-1597093220453-23b335329188?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/ede9fe/5b21b6?text=Milk+Chocolate',
        'description': 'Smooth creamy milk chocolate studded with juicy golden raisins and crunchy roasted almonds.',
        'specs': ['Roasted Almonds & Raisins', 'Rich Milk Solids', 'Sustainably Sourced Cocoa', 'Vegetarian'],
        'brand': 'ChocoLuxe',
        'delivery_days': 1,
        'badge': 'ShopEase Pick',
        'bought_label': '8K+ bought in past month',
        'tags': 'Chocolate,Fruit and Nut,Sweet,Snacks,Dessert',
        'unit_label': '36g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 270,
        'store_section': 'minutes',
    },
    {
        'name': '55% Rich Dark Chocolate Bar',
        'category': 'Snacks & Beverages',
        'price': 45,
        'mrp': 50,
        'rating': 4.8,
        'reviews_count': 309,
        'variants': ['35g', '100g Bar'],
        'image': 'https://images.unsplash.com/photo-1523035274455-b2e5c6d5c2e0?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/e5e7eb/1f2937?text=Dark+Chocolate',
        'description': 'Velvety single-origin 55% dark chocolate crafted for intense cocoa aroma with balanced bitterness.',
        'specs': ['55% Cocoa Solids', 'Rich in Antioxidants', 'No Artificial Flavors', 'Smooth Melt'],
        'brand': 'ChocoLuxe',
        'delivery_days': 1,
        'badge': 'Top Rated',
        'bought_label': '3K+ bought in past month',
        'tags': 'Dark Chocolate,Cocoa,Sweet,Snacks,Dessert',
        'unit_label': '35g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 270,
        'store_section': 'minutes',
    },
    {
        'name': 'Alphonso Mango Juice Drink',
        'category': 'Snacks & Beverages',
        'price': 35,
        'mrp': 40,
        'rating': 4.7,
        'reviews_count': 465,
        'variants': ['600ml', '1.2L Bottle'],
        'image': 'https://images.unsplash.com/photo-1623065422902-30a2d299bbe4?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef3c7/d97706?text=Mango+Juice',
        'description': 'Thick, pulpy ready-to-drink mango beverage made from real sun-ripened Alphonso mango pulp.',
        'specs': ['Real Alphonso Pulp', 'Serve Chilled', 'Zero Preservatives', 'Recyclable PET Bottle'],
        'brand': 'OrchardPure',
        'delivery_days': 1,
        'badge': 'Bestseller',
        'bought_label': '7K+ bought in past month',
        'tags': 'Mango Juice,Drink,Beverages,Summer,Refreshing',
        'unit_label': '600ml',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
    {
        'name': 'High-Protein Roasted Trail & Millet Mix',
        'category': 'Snacks & Beverages',
        'price': 144,
        'mrp': 180,
        'rating': 4.8,
        'reviews_count': 191,
        'variants': ['250g', '500g Jar'],
        'image': 'https://images.unsplash.com/photo-1657986020391-732179775c66?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef3c7/78350f?text=Trail+Mix',
        'description': 'Energy-packed blend of roasted almonds, pumpkin seeds, cranberries, and crunchy jowar & bajra puffs.',
        'specs': ['20g Protein per 100g', 'Roasted Not Fried', 'Gluten-Free Millets', 'Resealable Pouch'],
        'brand': 'CrunchLeaf',
        'delivery_days': 1,
        'badge': 'ShopEase Pick',
        'bought_label': '1K+ bought in past month',
        'tags': 'Trail Mix,Millet,Protein,Healthy,Snacks',
        'unit_label': '250g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
    {
        'name': 'Peri Peri Baked Ragi Chips',
        'category': 'Snacks & Beverages',
        'price': 41,
        'mrp': 50,
        'rating': 4.7,
        'reviews_count': 218,
        'variants': ['57g', '114g Twin Pack'],
        'image': 'https://images.unsplash.com/photo-1556172558-7f8b9ab2413f?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/ffedd5/ea580c?text=Ragi+Chips',
        'description': 'Guilt-free oven-baked finger millet crisps dusted with smoky African peri peri chilli and garlic.',
        'specs': ['50% Less Oil', 'Baked Whole Ragi', 'Rich in Calcium', 'No MSG'],
        'brand': 'CrunchLeaf',
        'delivery_days': 1,
        'badge': 'Top Rated',
        'bought_label': '2K+ bought in past month',
        'tags': 'Ragi Chips,Baked,Healthy,Peri Peri,Snacks',
        'unit_label': '57g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
    {
        'name': 'Fiery Lime & Chilli Rolled Tortilla Chips',
        'category': 'Snacks & Beverages',
        'price': 26,
        'mrp': 30,
        'rating': 4.6,
        'reviews_count': 274,
        'variants': ['65g', '130g Mega Pack'],
        'image': 'https://images.unsplash.com/photo-1681394421500-ba532f0dfd8b?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fee2e2/991b1b?text=Tortilla+Chips',
        'description': 'Intensely crunchy rolled corn tortilla snacks coated in tangy key lime and fiery red pepper dusting.',
        'specs': ['Rolled Corn Crunch', 'Bold Lime & Chilli', 'Vegetarian', 'Party Favorite'],
        'brand': 'MasalaBite',
        'delivery_days': 1,
        'badge': '',
        'bought_label': '3K+ bought in past month',
        'tags': 'Tortilla,Rolled Chips,Lime,Chilli,Snacks',
        'unit_label': '65g',
        'dietary_type': 'veg',
        'is_perishable': 0,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
    {
        'name': 'Crispy Golden French Fries Pack',
        'category': 'Snacks & Beverages',
        'price': 149,
        'mrp': 220,
        'rating': 4.8,
        'reviews_count': 329,
        'variants': ['420g', '1.25kg Value Pack'],
        'image': 'https://images.unsplash.com/photo-1635318346911-5d8f1c056317?w=600&q=80',
        'fallback': 'https://placehold.co/600x450/fef9c3/b45309?text=French+Fries',
        'description': 'Restaurant-style frozen straight-cut potato fries that crisp up golden in 3 minutes in air fryer or oil.',
        'specs': ['Frozen — Keep at -18°C', 'Air-Fryer & Deep-Fry Ready', 'Extra Crisp Cut', 'No Added Preservatives'],
        'brand': 'FarmHarvest',
        'delivery_days': 1,
        'badge': 'Bestseller',
        'bought_label': '4K+ bought in past month',
        'tags': 'French Fries,Frozen,Potato,Snacks,Party',
        'unit_label': '1.25kg',
        'dietary_type': 'veg',
        'is_perishable': 1,
        'shelf_life_days': 180,
        'store_section': 'minutes',
    },
]


PG_CONNECT_TIMEOUT = 10
SQLITE_CONNECT_TIMEOUT = 10

COMMON_INDEX_DDL = (
    # Products
    "CREATE INDEX IF NOT EXISTS idx_products_category ON products (category)",
    "CREATE INDEX IF NOT EXISTS idx_products_price ON products (price)",
    "CREATE INDEX IF NOT EXISTS idx_products_store_section ON products (store_section)",
    "CREATE INDEX IF NOT EXISTS idx_products_seller_id ON products (seller_id)",
    "CREATE INDEX IF NOT EXISTS idx_products_section_category ON products (store_section, category)",
    # Orders
    "CREATE INDEX IF NOT EXISTS idx_orders_user_id ON orders (user_id)",
    "CREATE INDEX IF NOT EXISTS idx_orders_status ON orders (status)",
    "CREATE INDEX IF NOT EXISTS idx_orders_created_at ON orders (created_at)",
    "CREATE INDEX IF NOT EXISTS idx_orders_user_created ON orders (user_id, created_at)",
    "CREATE INDEX IF NOT EXISTS idx_orders_razorpay_order_id ON orders (razorpay_order_id)",
    # Cart items
    "CREATE INDEX IF NOT EXISTS idx_cart_items_user_id ON cart_items (user_id)",
    "CREATE INDEX IF NOT EXISTS idx_cart_items_product_id ON cart_items (product_id)",
    "CREATE INDEX IF NOT EXISTS idx_cart_items_user_product ON cart_items (user_id, product_id)",
    # Reviews
    "CREATE INDEX IF NOT EXISTS idx_reviews_product_id ON reviews (product_id)",
    "CREATE INDEX IF NOT EXISTS idx_reviews_user_id ON reviews (user_id)",
    "CREATE INDEX IF NOT EXISTS idx_reviews_product_created ON reviews (product_id, created_at)",
    # Returns & sellers & users
    "CREATE INDEX IF NOT EXISTS idx_return_requests_order_id ON return_requests (order_id)",
    "CREATE INDEX IF NOT EXISTS idx_return_requests_user_id ON return_requests (user_id)",
    "CREATE INDEX IF NOT EXISTS idx_return_requests_status ON return_requests (status)",
    "CREATE INDEX IF NOT EXISTS idx_seller_profiles_status ON seller_profiles (status)",
    "CREATE INDEX IF NOT EXISTS idx_users_google_sub ON users (google_sub)",
    # Coupons & promo visibility
    "CREATE INDEX IF NOT EXISTS idx_orders_coupon_code ON orders (coupon_code)",
    "CREATE INDEX IF NOT EXISTS idx_coupons_active_visible ON coupons (is_active, show_to_customers)",
)

SEED_COUPONS = (
    {
        "code": "SAVE10",
        "title": "Save 10%",
        "description": "Get 10% off your order with no minimum spend.",
        "discount_type": "percent",
        "discount_value": 10,
        "min_order_amount": 0,
        "max_discount": None,
        "is_active": 1,
        "show_to_customers": 1,
        "expires_at": None,
    },
    {
        "code": "WELCOME200",
        "title": "Welcome ₹200 Off",
        "description": "Flat ₹200 off orders of ₹999 or more.",
        "discount_type": "flat",
        "discount_value": 200,
        "min_order_amount": 999,
        "max_discount": None,
        "is_active": 1,
        "show_to_customers": 1,
        "expires_at": None,
    },
    {
        "code": "FLASH15",
        "title": "Flash Sale 15% Off",
        "description": "Limited-time 15% discount on orders of ₹1,499 or more.",
        "discount_type": "percent",
        "discount_value": 15,
        "min_order_amount": 1499,
        "max_discount": None,
        "is_active": 1,
        "show_to_customers": 1,
        "expires_at": None,
    },
)


def _connect(db_path=None, database_url=None):
    if database_url:
        if psycopg is None:
            raise RuntimeError("psycopg is required when DATABASE_URL is set.")
        connect_kwargs = {
            "row_factory": dict_row,
            "prepare_threshold": None,
            "connect_timeout": PG_CONNECT_TIMEOUT,
            "keepalives": 1,
            "keepalives_idle": 30,
            "keepalives_interval": 10,
            "keepalives_count": 3,
        }
        try:
            conn = psycopg.connect(database_url, **connect_kwargs)
        except psycopg.OperationalError:
            # Single bounded retry for Neon serverless cold-start / idle wake-up drops.
            time.sleep(0.5)
            conn = psycopg.connect(database_url, **connect_kwargs)
        return DatabaseConnection(conn, is_postgres=True)
    target_path = db_path or DEFAULT_DB_PATH
    conn = sqlite3.connect(target_path, timeout=SQLITE_CONNECT_TIMEOUT)
    conn.row_factory = sqlite3.Row
    return DatabaseConnection(conn, is_postgres=False)


def get_db():
    """Return a per-request database connection, reconnecting if stale or closed."""
    db = g.get("db")
    if db is None or db.is_closed():
        if db is not None:
            db.close()
        db_path = current_app.config.get("DB_PATH", DEFAULT_DB_PATH)
        database_url = current_app.config.get("DATABASE_URL", "")
        g.db = _connect(db_path=db_path, database_url=database_url)
    return g.db


def close_db(exception=None):
    """Rollback aborted transactions (on error) and close the per-request connection safely."""
    db = g.pop("db", None)
    if db is not None:
        if exception is not None and not db.is_closed():
            db.rollback()
        db.close()


def _apply_sql_migration(db, relative_path):
    """Apply a SQL migration file safely on either PostgreSQL or SQLite."""
    sql_path = os.path.join(BASE_DIR, relative_path)
    if not os.path.exists(sql_path):
        return
    with open(sql_path, "r", encoding="utf-8") as fh:
        script = fh.read()
    if db.is_postgres:
        for statement in script.split(";"):
            cleaned = "\n".join(
                line for line in statement.splitlines() if not line.strip().startswith("--")
            ).strip()
            if cleaned:
                db.execute(cleaned)
    else:
        db._conn.executescript(script)


def init_db(db_path=None, database_url=None):
    """Initialize PostgreSQL or SQLite schema and seed initial products and demo user."""
    db = _connect(db_path=db_path, database_url=database_url)
    try:
        _run_init_db(db)
    finally:
        db.close()


def _run_init_db(db):
    if db.is_postgres:
        db.execute("SELECT pg_advisory_xact_lock(738291)")
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS users (
                id SERIAL PRIMARY KEY,
                name TEXT NOT NULL,
                email TEXT UNIQUE NOT NULL,
                password_hash TEXT NOT NULL,
                phone TEXT DEFAULT '',
                street TEXT DEFAULT '',
                city TEXT DEFAULT '',
                pin TEXT DEFAULT '',
                role TEXT DEFAULT 'customer',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS products (
                id SERIAL PRIMARY KEY,
                name TEXT NOT NULL,
                category TEXT NOT NULL,
                price INTEGER NOT NULL,
                mrp INTEGER NOT NULL,
                rating DOUBLE PRECISION DEFAULT 5.0,
                reviews_count INTEGER DEFAULT 0,
                variants_json TEXT NOT NULL,
                image TEXT NOT NULL,
                images TEXT,
                fallback TEXT NOT NULL,
                description TEXT NOT NULL,
                specs_json TEXT NOT NULL,
                is_custom INTEGER DEFAULT 0,
                brand TEXT DEFAULT 'ShopEase',
                delivery_days INTEGER DEFAULT 2,
                badge TEXT DEFAULT '',
                bought_label TEXT DEFAULT '',
                tags TEXT DEFAULT '',
                stock INTEGER DEFAULT 15,
                seller_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                unit_label TEXT DEFAULT '',
                dietary_type TEXT DEFAULT '',
                is_perishable INTEGER DEFAULT 0,
                shelf_life_days INTEGER DEFAULT 0,
                store_section TEXT DEFAULT 'mall'
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS seller_profiles (
                id SERIAL PRIMARY KEY,
                user_id INTEGER UNIQUE NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                store_name TEXT NOT NULL,
                description TEXT DEFAULT '',
                phone TEXT DEFAULT '',
                pickup_address TEXT DEFAULT '',
                status TEXT DEFAULT 'pending',
                commission_rate DOUBLE PRECISION DEFAULT 10.0,
                sells_groceries INTEGER DEFAULT 0,
                fssai_number TEXT DEFAULT '',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                reviewed_at TIMESTAMP
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS reviews (
                id SERIAL PRIMARY KEY,
                product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                user_id INTEGER REFERENCES users(id) ON DELETE CASCADE,
                author TEXT NOT NULL,
                author_name TEXT NOT NULL DEFAULT '',
                rating INTEGER NOT NULL,
                text TEXT NOT NULL,
                comment TEXT NOT NULL DEFAULT '',
                image_url TEXT NOT NULL DEFAULT '',
                verified_purchase BOOLEAN NOT NULL DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS orders (
                order_id TEXT PRIMARY KEY,
                user_id INTEGER REFERENCES users(id) ON DELETE SET NULL,
                payment_id TEXT,
                date TEXT NOT NULL,
                items_json TEXT NOT NULL,
                total INTEGER NOT NULL,
                payment_method TEXT NOT NULL,
                stage_index INTEGER DEFAULT 0,
                status TEXT DEFAULT 'Confirmed',
                address_json TEXT NOT NULL,
                razorpay_order_id TEXT DEFAULT '',
                payment_status TEXT DEFAULT 'paid',
                subtotal INTEGER DEFAULT 0,
                discount INTEGER DEFAULT 0,
                shipping INTEGER DEFAULT 0,
                coupon_code TEXT DEFAULT '',
                razorpay_payment_id TEXT NOT NULL DEFAULT '',
                refund_status TEXT NOT NULL DEFAULT '',
                razorpay_refund_id TEXT NOT NULL DEFAULT '',
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS return_requests (
                id SERIAL PRIMARY KEY,
                order_id TEXT NOT NULL REFERENCES orders(order_id) ON DELETE CASCADE,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                reason TEXT NOT NULL,
                details TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'requested',
                refund_amount DOUBLE PRECISION NOT NULL,
                razorpay_payment_id TEXT NOT NULL DEFAULT '',
                razorpay_refund_id TEXT NOT NULL DEFAULT '',
                refund_mode TEXT NOT NULL DEFAULT '',
                admin_note TEXT NOT NULL DEFAULT '',
                restocked BOOLEAN NOT NULL DEFAULT FALSE,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS password_reset_tokens (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                token_hash TEXT UNIQUE NOT NULL,
                expires_at TIMESTAMP NOT NULL,
                used INTEGER DEFAULT 0,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS password_reset_otps (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                email TEXT NOT NULL,
                otp_hash TEXT NOT NULL,
                expires_at TIMESTAMP NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                used INTEGER NOT NULL DEFAULT 0,
                created_at TIMESTAMP NOT NULL DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        db.execute(
            "CREATE INDEX IF NOT EXISTS idx_password_reset_otps_email_created ON password_reset_otps (email, created_at)"
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS cart_items (
                id SERIAL PRIMARY KEY,
                user_id INTEGER NOT NULL REFERENCES users(id) ON DELETE CASCADE,
                product_id INTEGER NOT NULL REFERENCES products(id) ON DELETE CASCADE,
                variant_key TEXT NOT NULL DEFAULT '',
                quantity INTEGER NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                UNIQUE (user_id, product_id, variant_key)
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS site_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        db.execute(
            """
            CREATE TABLE IF NOT EXISTS coupons (
                code TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                discount_type TEXT NOT NULL DEFAULT 'percent',
                discount_value DOUBLE PRECISION NOT NULL,
                min_order_amount INTEGER NOT NULL DEFAULT 0,
                max_discount INTEGER,
                is_active INTEGER NOT NULL DEFAULT 1,
                show_to_customers INTEGER NOT NULL DEFAULT 1,
                expires_at TEXT,
                created_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP,
                updated_at TIMESTAMP DEFAULT CURRENT_TIMESTAMP
            )
            """
        )
        for col_ddl in (
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS role TEXT DEFAULT 'customer'",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS google_sub TEXT",
            "ALTER TABLE users ADD COLUMN IF NOT EXISTS avatar_url TEXT",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS brand TEXT DEFAULT 'ShopEase'",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS delivery_days INTEGER DEFAULT 2",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS badge TEXT DEFAULT ''",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS bought_label TEXT DEFAULT ''",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS tags TEXT DEFAULT ''",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS stock INTEGER DEFAULT 15",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS seller_id INTEGER REFERENCES users(id) ON DELETE SET NULL",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS images TEXT",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS unit_label TEXT DEFAULT ''",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS dietary_type TEXT DEFAULT ''",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS is_perishable INTEGER DEFAULT 0",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS shelf_life_days INTEGER DEFAULT 0",
            "ALTER TABLE products ADD COLUMN IF NOT EXISTS store_section TEXT DEFAULT 'mall'",
            "ALTER TABLE seller_profiles ADD COLUMN IF NOT EXISTS sells_groceries INTEGER DEFAULT 0",
            "ALTER TABLE seller_profiles ADD COLUMN IF NOT EXISTS fssai_number TEXT DEFAULT ''",
            "ALTER TABLE orders ADD COLUMN IF NOT EXISTS razorpay_order_id TEXT DEFAULT ''",
            "ALTER TABLE orders ADD COLUMN IF NOT EXISTS payment_status TEXT DEFAULT 'paid'",
            "ALTER TABLE orders ADD COLUMN IF NOT EXISTS subtotal INTEGER DEFAULT 0",
            "ALTER TABLE orders ADD COLUMN IF NOT EXISTS discount INTEGER DEFAULT 0",
            "ALTER TABLE orders ADD COLUMN IF NOT EXISTS shipping INTEGER DEFAULT 0",
            "ALTER TABLE orders ADD COLUMN IF NOT EXISTS coupon_code TEXT DEFAULT ''",
            "ALTER TABLE orders ADD COLUMN IF NOT EXISTS razorpay_payment_id TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE orders ADD COLUMN IF NOT EXISTS refund_status TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE orders ADD COLUMN IF NOT EXISTS razorpay_refund_id TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE reviews ADD COLUMN IF NOT EXISTS user_id INTEGER REFERENCES users(id) ON DELETE CASCADE",
            "ALTER TABLE reviews ADD COLUMN IF NOT EXISTS author_name TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE reviews ADD COLUMN IF NOT EXISTS comment TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE reviews ADD COLUMN IF NOT EXISTS image_url TEXT NOT NULL DEFAULT ''",
            "ALTER TABLE reviews ADD COLUMN IF NOT EXISTS verified_purchase BOOLEAN NOT NULL DEFAULT FALSE",
        ):
            db.execute(col_ddl)
        db.execute("UPDATE reviews SET author_name = author WHERE COALESCE(author_name, '') = ''")
        db.execute("UPDATE reviews SET comment = text WHERE COALESCE(comment, '') = ''")
        db.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_user_product ON reviews (user_id, product_id) WHERE user_id IS NOT NULL"
        )
        db.execute(
            """
            CREATE INDEX IF NOT EXISTS idx_products_fts ON products
            USING GIN (
                (
                    setweight(to_tsvector('english', coalesce(name, '')), 'A') ||
                    setweight(to_tsvector('english', coalesce(category, '') || ' ' || coalesce(brand, '') || ' ' || coalesce(tags, '')), 'B') ||
                    setweight(to_tsvector('english', coalesce(description, '')), 'C')
                )
            )
            """
        )
        for idx_ddl in COMMON_INDEX_DDL:
            db.execute(idx_ddl)
        _apply_sql_migration(db, "migrations/agent_tables_postgres.sql")
    else:
        db._conn.executescript(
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
                role TEXT DEFAULT 'customer',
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
                images TEXT,
                fallback TEXT NOT NULL,
                description TEXT NOT NULL,
                specs_json TEXT NOT NULL,
                is_custom INTEGER DEFAULT 0,
                brand TEXT DEFAULT 'ShopEase',
                delivery_days INTEGER DEFAULT 2,
                badge TEXT DEFAULT '',
                bought_label TEXT DEFAULT '',
                tags TEXT DEFAULT '',
                stock INTEGER DEFAULT 15,
                seller_id INTEGER,
                unit_label TEXT DEFAULT '',
                dietary_type TEXT DEFAULT '',
                is_perishable INTEGER DEFAULT 0,
                shelf_life_days INTEGER DEFAULT 0,
                store_section TEXT DEFAULT 'mall',
                FOREIGN KEY (seller_id) REFERENCES users(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS seller_profiles (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER UNIQUE NOT NULL,
                store_name TEXT NOT NULL,
                description TEXT DEFAULT '',
                phone TEXT DEFAULT '',
                pickup_address TEXT DEFAULT '',
                status TEXT DEFAULT 'pending',
                commission_rate REAL DEFAULT 10.0,
                sells_groceries INTEGER DEFAULT 0,
                fssai_number TEXT DEFAULT '',
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                reviewed_at TEXT,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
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
                razorpay_order_id TEXT DEFAULT '',
                payment_status TEXT DEFAULT 'paid',
                subtotal INTEGER DEFAULT 0,
                discount INTEGER DEFAULT 0,
                shipping INTEGER DEFAULT 0,
                coupon_code TEXT DEFAULT '',
                razorpay_payment_id TEXT NOT NULL DEFAULT '',
                refund_status TEXT NOT NULL DEFAULT '',
                razorpay_refund_id TEXT NOT NULL DEFAULT '',
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE SET NULL
            );

            CREATE TABLE IF NOT EXISTS return_requests (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                order_id TEXT NOT NULL,
                user_id INTEGER NOT NULL,
                reason TEXT NOT NULL,
                details TEXT NOT NULL DEFAULT '',
                status TEXT NOT NULL DEFAULT 'requested',
                refund_amount REAL NOT NULL,
                razorpay_payment_id TEXT NOT NULL DEFAULT '',
                razorpay_refund_id TEXT NOT NULL DEFAULT '',
                refund_mode TEXT NOT NULL DEFAULT '',
                admin_note TEXT NOT NULL DEFAULT '',
                restocked BOOLEAN NOT NULL DEFAULT 0,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (order_id) REFERENCES orders(order_id) ON DELETE CASCADE,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS password_reset_tokens (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                token_hash TEXT UNIQUE NOT NULL,
                expires_at TEXT NOT NULL,
                used INTEGER DEFAULT 0,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS password_reset_otps (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                email TEXT NOT NULL,
                otp_hash TEXT NOT NULL,
                expires_at TEXT NOT NULL,
                attempts INTEGER NOT NULL DEFAULT 0,
                used INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP,
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE
            );

            CREATE INDEX IF NOT EXISTS idx_password_reset_otps_email_created
                ON password_reset_otps (email, created_at);

            CREATE TABLE IF NOT EXISTS cart_items (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                user_id INTEGER NOT NULL,
                product_id INTEGER NOT NULL,
                variant_key TEXT NOT NULL DEFAULT '',
                quantity INTEGER NOT NULL,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP,
                UNIQUE (user_id, product_id, variant_key),
                FOREIGN KEY (user_id) REFERENCES users(id) ON DELETE CASCADE,
                FOREIGN KEY (product_id) REFERENCES products(id) ON DELETE CASCADE
            );

            CREATE TABLE IF NOT EXISTS site_settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            );

            CREATE TABLE IF NOT EXISTS coupons (
                code TEXT PRIMARY KEY,
                title TEXT NOT NULL,
                description TEXT NOT NULL DEFAULT '',
                discount_type TEXT NOT NULL DEFAULT 'percent',
                discount_value REAL NOT NULL,
                min_order_amount INTEGER NOT NULL DEFAULT 0,
                max_discount INTEGER,
                is_active INTEGER NOT NULL DEFAULT 1,
                show_to_customers INTEGER NOT NULL DEFAULT 1,
                expires_at TEXT,
                created_at TEXT DEFAULT CURRENT_TIMESTAMP,
                updated_at TEXT DEFAULT CURRENT_TIMESTAMP
            );
            """
        )

        user_cols = {r["name"] for r in db.execute("PRAGMA table_info(users)").fetchall()}
        if "role" not in user_cols:
            db.execute("ALTER TABLE users ADD COLUMN role TEXT DEFAULT 'customer'")
        if "google_sub" not in user_cols:
            db.execute("ALTER TABLE users ADD COLUMN google_sub TEXT")
        if "avatar_url" not in user_cols:
            db.execute("ALTER TABLE users ADD COLUMN avatar_url TEXT")

        existing_cols = {r["name"] for r in db.execute("PRAGMA table_info(products)").fetchall()}
        migrations = {
            "brand": "TEXT DEFAULT 'ShopEase'",
            "delivery_days": "INTEGER DEFAULT 2",
            "badge": "TEXT DEFAULT ''",
            "bought_label": "TEXT DEFAULT ''",
            "tags": "TEXT DEFAULT ''",
            "stock": "INTEGER DEFAULT 15",
            "seller_id": "INTEGER",
            "images": "TEXT",
            "unit_label": "TEXT DEFAULT ''",
            "dietary_type": "TEXT DEFAULT ''",
            "is_perishable": "INTEGER DEFAULT 0",
            "shelf_life_days": "INTEGER DEFAULT 0",
            "store_section": "TEXT DEFAULT 'mall'",
        }
        for col, col_def in migrations.items():
            if col not in existing_cols:
                db.execute(f"ALTER TABLE products ADD COLUMN {col} {col_def}")

        seller_cols = {r["name"] for r in db.execute("PRAGMA table_info(seller_profiles)").fetchall()}
        seller_migrations = {
            "sells_groceries": "INTEGER DEFAULT 0",
            "fssai_number": "TEXT DEFAULT ''",
        }
        for col, col_def in seller_migrations.items():
            if col not in seller_cols:
                db.execute(f"ALTER TABLE seller_profiles ADD COLUMN {col} {col_def}")

        order_cols = {r["name"] for r in db.execute("PRAGMA table_info(orders)").fetchall()}
        order_migrations = {
            "razorpay_order_id": "TEXT DEFAULT ''",
            "payment_status": "TEXT DEFAULT 'paid'",
            "subtotal": "INTEGER DEFAULT 0",
            "discount": "INTEGER DEFAULT 0",
            "shipping": "INTEGER DEFAULT 0",
            "coupon_code": "TEXT DEFAULT ''",
            "razorpay_payment_id": "TEXT NOT NULL DEFAULT ''",
            "refund_status": "TEXT NOT NULL DEFAULT ''",
            "razorpay_refund_id": "TEXT NOT NULL DEFAULT ''",
        }
        for col, col_def in order_migrations.items():
            if col not in order_cols:
                db.execute(f"ALTER TABLE orders ADD COLUMN {col} {col_def}")

        review_cols = {r["name"] for r in db.execute("PRAGMA table_info(reviews)").fetchall()}
        review_migrations = {
            "user_id": "INTEGER",
            "author_name": "TEXT NOT NULL DEFAULT ''",
            "comment": "TEXT NOT NULL DEFAULT ''",
            "image_url": "TEXT NOT NULL DEFAULT ''",
            "verified_purchase": "BOOLEAN NOT NULL DEFAULT 0",
        }
        for col, col_def in review_migrations.items():
            if col not in review_cols:
                db.execute(f"ALTER TABLE reviews ADD COLUMN {col} {col_def}")
        db.execute("UPDATE reviews SET author_name = author WHERE COALESCE(author_name, '') = ''")
        db.execute("UPDATE reviews SET comment = text WHERE COALESCE(comment, '') = ''")
        db.execute(
            "CREATE UNIQUE INDEX IF NOT EXISTS idx_reviews_user_product ON reviews (user_id, product_id) WHERE user_id IS NOT NULL"
        )
        for idx_ddl in COMMON_INDEX_DDL:
            db.execute(idx_ddl)
        _apply_sql_migration(db, "migrations/agent_tables_sqlite.sql")

    # Backfill store_section='minutes' for existing grocery-category products
    minutes_placeholders = ", ".join(["?"] * len(MINUTES_CATEGORIES))
    db.execute(
        f"""
        UPDATE products
        SET store_section = 'minutes'
        WHERE category IN ({minutes_placeholders})
          AND COALESCE(NULLIF(TRIM(store_section), ''), 'mall') = 'mall'
        """,
        MINUTES_CATEGORIES,
    )

    for p in SEED_PRODUCTS:
        existing = db.execute("SELECT id FROM products WHERE name = ?", (p["name"],)).fetchone()
        if not existing:
            db.execute(
                """
                INSERT INTO products
                    (name, category, price, mrp, rating, reviews_count, variants_json, image, fallback, description, specs_json, is_custom, brand, delivery_days, badge, bought_label, tags, unit_label, dietary_type, is_perishable, shelf_life_days, store_section)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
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
                    p.get("brand", "ShopEase"),
                    p.get("delivery_days", 2),
                    p.get("badge", ""),
                    p.get("bought_label", ""),
                    p.get("tags", ""),
                    p.get("unit_label", ""),
                    p.get("dietary_type", ""),
                    1 if p.get("is_perishable", 0) else 0,
                    int(p.get("shelf_life_days", 0) or 0),
                    p.get("store_section", "minutes" if p["category"] in MINUTES_CATEGORIES else "mall"),
                ),
            )
        else:
            db.execute(
                """
                UPDATE products
                SET image = ?,
                    fallback = ?,
                    tags = CASE WHEN COALESCE(tags, '') = '' THEN ? ELSE tags END,
                    brand = CASE WHEN COALESCE(brand, '') IN ('', 'ShopEase') THEN ? ELSE brand END,
                    delivery_days = CASE WHEN delivery_days IS NULL OR delivery_days = 2 THEN ? ELSE delivery_days END,
                    badge = CASE WHEN COALESCE(badge, '') = '' THEN ? ELSE badge END,
                    bought_label = CASE WHEN COALESCE(bought_label, '') = '' THEN ? ELSE bought_label END,
                    unit_label = CASE WHEN COALESCE(unit_label, '') = '' THEN ? ELSE unit_label END,
                    dietary_type = CASE WHEN COALESCE(dietary_type, '') = '' THEN ? ELSE dietary_type END,
                    is_perishable = CASE WHEN is_perishable IS NULL OR is_perishable = 0 THEN ? ELSE is_perishable END,
                    shelf_life_days = CASE WHEN shelf_life_days IS NULL OR shelf_life_days = 0 THEN ? ELSE shelf_life_days END,
                    store_section = ?
                WHERE id = ? AND is_custom = 0
                """,
                (
                    p["image"],
                    p["fallback"],
                    p.get("tags", ""),
                    p.get("brand", "ShopEase"),
                    p.get("delivery_days", 2),
                    p.get("badge", ""),
                    p.get("bought_label", ""),
                    p.get("unit_label", ""),
                    p.get("dietary_type", ""),
                    1 if p.get("is_perishable", 0) else 0,
                    int(p.get("shelf_life_days", 0) or 0),
                    p.get("store_section", "minutes" if p["category"] in MINUTES_CATEGORIES else "mall"),
                    existing["id"],
                ),
            )

    if not db.execute("SELECT id FROM users WHERE email = ?", ("aarav@shopease.demo",)).fetchone():
        db.execute(
            """
            INSERT INTO users (name, email, password_hash, phone, street, city, pin, role)
            VALUES (?, ?, ?, ?, ?, ?, ?, 'customer')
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

    admin_cfg = get_admin_seed_config()
    if admin_cfg["explicit"]:
        existing_admin = db.execute("SELECT id FROM users WHERE email = ?", (admin_cfg["email"],)).fetchone()
        if existing_admin:
            db.execute(
                "UPDATE users SET password_hash = ?, role = 'admin' WHERE id = ?",
                (generate_password_hash(admin_cfg["password"]), existing_admin["id"]),
            )
        else:
            db.execute(
                """
                INSERT INTO users (name, email, password_hash, phone, street, city, pin, role)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'admin')
                """,
                (
                    "ShopEase Admin",
                    admin_cfg["email"],
                    generate_password_hash(admin_cfg["password"]),
                    "9876500001",
                    "100 Prestige Tower, UB City",
                    "Bengaluru",
                    "560001",
                ),
            )
    elif is_demo_admin_enabled() and admin_cfg["password"]:
        if not db.execute("SELECT id FROM users WHERE email = ?", (admin_cfg["email"],)).fetchone():
            db.execute(
                """
                INSERT INTO users (name, email, password_hash, phone, street, city, pin, role)
                VALUES (?, ?, ?, ?, ?, ?, ?, 'admin')
                """,
                (
                    "ShopEase Admin",
                    admin_cfg["email"],
                    generate_password_hash(admin_cfg["password"]),
                    "9876500001",
                    "100 Prestige Tower, UB City",
                    "Bengaluru",
                    "560001",
                ),
            )

    # Ensure primary admin has an approved default seller profile and backfill NULL product seller_id
    admin_row = db.execute("SELECT id, phone, street, city, pin FROM users WHERE role = 'admin' ORDER BY id ASC LIMIT 1").fetchone()
    if admin_row:
        admin_id = admin_row["id"]
        if not db.execute("SELECT id FROM seller_profiles WHERE user_id = ?", (admin_id,)).fetchone():
            addr = ", ".join(p for p in (admin_row["street"], admin_row["city"], admin_row["pin"]) if p) or "UB City, Bengaluru"
            db.execute(
                """
                INSERT INTO seller_profiles (user_id, store_name, description, phone, pickup_address, status, commission_rate, reviewed_at)
                VALUES (?, 'ShopEase Official', 'Official curated storefront by ShopEase.', ?, ?, 'approved', 10.0, CURRENT_TIMESTAMP)
                """,
                (admin_id, admin_row["phone"] or "", addr),
            )
        db.execute("UPDATE products SET seller_id = ? WHERE seller_id IS NULL", (admin_id,))

    db.execute(
        """
        UPDATE orders
        SET razorpay_payment_id = COALESCE(payment_id, '')
        WHERE COALESCE(razorpay_payment_id, '') = ''
          AND COALESCE(payment_id, '') != ''
          AND LOWER(COALESCE(payment_method, '')) LIKE ?
        """,
        ("%razorpay%",),
    )

    for default_key, default_val in (
        ("flash_sale_enabled", "false"),
        ("flash_sale_ends_at", ""),
    ):
        if not db.execute("SELECT key FROM site_settings WHERE key = ?", (default_key,)).fetchone():
            db.execute(
                "INSERT INTO site_settings (key, value) VALUES (?, ?)",
                (default_key, default_val),
            )

    if not db.execute("SELECT key FROM site_settings WHERE key = ?", ("coupons_seeded",)).fetchone():
        has_any_coupon = db.execute("SELECT code FROM coupons LIMIT 1").fetchone()
        if not has_any_coupon:
            for c in SEED_COUPONS:
                db.execute(
                    """
                    INSERT INTO coupons
                        (code, title, description, discount_type, discount_value, min_order_amount, max_discount, is_active, show_to_customers, expires_at)
                    VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?)
                    """,
                    (
                        c["code"],
                        c["title"],
                        c["description"],
                        c["discount_type"],
                        c["discount_value"],
                        c["min_order_amount"],
                        c["max_discount"],
                        c["is_active"],
                        c["show_to_customers"],
                        c["expires_at"],
                    ),
                )
        db.execute(
            "INSERT INTO site_settings (key, value) VALUES (?, ?)",
            ("coupons_seeded", "true"),
        )

    db.commit()


def get_setting(db, key, default=""):
    row = db.execute("SELECT value FROM site_settings WHERE key = ?", (key,)).fetchone()
    return row["value"] if row else default


def set_setting(db, key, value):
    existing = db.execute("SELECT key FROM site_settings WHERE key = ?", (key,)).fetchone()
    if existing:
        db.execute(
            "UPDATE site_settings SET value = ?, updated_at = CURRENT_TIMESTAMP WHERE key = ?",
            (str(value), key),
        )
    else:
        db.execute(
            "INSERT INTO site_settings (key, value, updated_at) VALUES (?, ?, CURRENT_TIMESTAMP)",
            (key, str(value)),
        )


def get_flash_sale_state(db):
    """Return {flash_sale_enabled: bool, flash_sale_ends_at: str}, auto-disabling if expired."""
    from datetime import datetime, timezone

    raw_enabled = (get_setting(db, "flash_sale_enabled", "false") or "false").strip().lower()
    ends_at = (get_setting(db, "flash_sale_ends_at", "") or "").strip()
    enabled = raw_enabled in ("1", "true", "yes", "on")

    if enabled and ends_at:
        try:
            iso = ends_at[:-1] + "+00:00" if ends_at.endswith("Z") else ends_at
            end_dt = datetime.fromisoformat(iso)
            if end_dt.tzinfo is None:
                end_dt = end_dt.replace(tzinfo=timezone.utc)
            if datetime.now(timezone.utc) >= end_dt:
                return {"flash_sale_enabled": False, "flash_sale_ends_at": ""}
        except ValueError:
            return {"flash_sale_enabled": False, "flash_sale_ends_at": ""}
    elif enabled and not ends_at:
        return {"flash_sale_enabled": False, "flash_sale_ends_at": ""}

    return {"flash_sale_enabled": enabled, "flash_sale_ends_at": ends_at if enabled else ""}


def is_coupon_expired(expires_at):
    """Return True if expires_at ISO-8601 UTC timestamp is set and in the past."""
    from datetime import datetime, timezone

    raw = (str(expires_at).strip() if expires_at else "")
    if not raw:
        return False
    try:
        iso = raw[:-1] + "+00:00" if raw.endswith("Z") else raw
        dt = datetime.fromisoformat(iso)
        if dt.tzinfo is None:
            dt = dt.replace(tzinfo=timezone.utc)
        return datetime.now(timezone.utc) >= dt
    except ValueError:
        return False


def format_coupon_label(row):
    """Build a concise shopper-facing discount label for a coupon row."""
    dtype = (row["discount_type"] or "percent").lower()
    raw_val = float(row["discount_value"] or 0)
    val_str = str(int(raw_val)) if raw_val.is_integer() else f"{raw_val:g}"
    min_amt = int(row["min_order_amount"] or 0)
    max_disc = row["max_discount"]
    base = f"{val_str}% OFF" if dtype == "percent" else f"₹{val_str} OFF"
    if min_amt > 0:
        base += f" on ₹{min_amt:,}+"
    if dtype == "percent" and max_disc is not None and int(max_disc) > 0:
        base += f" (up to ₹{int(max_disc):,})"
    return base


def serialize_coupon(row, redemptions=None):
    """Serialize a coupons table row into a consistent JSON-friendly dict."""
    if not row:
        return None
    keys = row.keys()
    raw_val = float(row["discount_value"] or 0)
    discount_value = int(raw_val) if raw_val.is_integer() else round(raw_val, 2)
    expires_at = (str(row["expires_at"]).strip() if "expires_at" in keys and row["expires_at"] else "") or None
    data = {
        "code": row["code"],
        "title": row["title"] or row["code"],
        "description": row["description"] or "",
        "discount_type": (row["discount_type"] or "percent").lower(),
        "discount_value": discount_value,
        "min_order_amount": int(row["min_order_amount"] or 0),
        "max_discount": int(row["max_discount"]) if ("max_discount" in keys and row["max_discount"] is not None) else None,
        "is_active": bool(row["is_active"]),
        "show_to_customers": bool(row["show_to_customers"]),
        "expires_at": expires_at,
        "is_expired": is_coupon_expired(expires_at),
        "label": format_coupon_label(row),
        "created_at": str(row["created_at"]) if "created_at" in keys and row["created_at"] else "",
        "updated_at": str(row["updated_at"]) if "updated_at" in keys and row["updated_at"] else "",
    }
    if redemptions is not None:
        data["redemptions"] = int(redemptions)
    return data


def get_public_coupons(db):
    """Return active, visible, non-expired coupons for storefront display."""
    rows = db.execute(
        """
        SELECT *
        FROM coupons
        WHERE is_active = 1 AND show_to_customers = 1
        ORDER BY CASE WHEN code = 'FLASH15' THEN 0 WHEN code = 'SAVE10' THEN 1 ELSE 2 END, code ASC
        """
    ).fetchall()
    return [serialize_coupon(r) for r in rows if not is_coupon_expired(r["expires_at"])]


def get_public_coupons_map(public_coupons):
    """Convert serialized public coupons list into legacy /api/config['coupons'] dict."""
    return {
        c["code"]: {
            "type": c["discount_type"],
            "value": c["discount_value"],
            "minOrder": c["min_order_amount"],
            "maxDiscount": c["max_discount"],
            "label": c["label"],
        }
        for c in public_coupons
    }


def evaluate_coupon(db, coupon_code, subtotal):
    """Validate and compute discount for a coupon code against subtotal.

    Returns (discount_amount, applied_code, error_message).
    """
    code = (coupon_code or "").strip().upper()
    if not code:
        return 0, "", None

    row = db.execute("SELECT * FROM coupons WHERE UPPER(code) = ?", (code,)).fetchone()
    if not row:
        return 0, "", f"Coupon code '{code}' is invalid."
    if not bool(row["is_active"]):
        return 0, "", f"Coupon '{code}' is currently disabled."
    if is_coupon_expired(row["expires_at"]):
        return 0, "", f"Coupon '{code}' has expired."

    min_order = int(row["min_order_amount"] or 0)
    if subtotal < min_order:
        return 0, "", f"Coupon '{code}' requires a minimum order of ₹{min_order:,}."

    dtype = (row["discount_type"] or "percent").lower()
    dval = float(row["discount_value"] or 0)
    if dtype == "percent":
        discount = round(subtotal * (dval / 100.0))
        max_disc = row["max_discount"]
        if max_disc is not None and int(max_disc) > 0:
            discount = min(discount, int(max_disc))
    else:
        discount = int(round(dval))
    discount = max(0, min(int(subtotal), int(discount)))
    return discount, row["code"], None


def serialize_user(row):
    if not row:
        return None
    keys = row.keys()
    return {
        "id": row["id"],
        "name": row["name"],
        "email": row["email"],
        "phone": row["phone"],
        "street": row["street"],
        "city": row["city"],
        "pin": row["pin"],
        "role": row["role"] if "role" in keys and row["role"] else "customer",
        "avatar_url": (row["avatar_url"] or "") if "avatar_url" in keys else "",
    }


def get_seller_store_map(db):
    """Return mapping of user_id -> store_name for seller profiles."""
    rows = db.execute("SELECT user_id, store_name FROM seller_profiles").fetchall()
    return {r["user_id"]: r["store_name"] for r in rows}


def serialize_seller_profile(row):
    if not row:
        return None
    keys = row.keys()
    return {
        "id": row["id"],
        "user_id": row["user_id"],
        "store_name": row["store_name"],
        "description": row["description"] or "",
        "phone": row["phone"] or "",
        "pickup_address": row["pickup_address"] or "",
        "status": row["status"] or "pending",
        "commission_rate": float(row["commission_rate"]) if row["commission_rate"] is not None else 10.0,
        "sells_groceries": bool(row["sells_groceries"]) if "sells_groceries" in keys and row["sells_groceries"] is not None else False,
        "fssai_number": (row["fssai_number"] or "") if "fssai_number" in keys else "",
        "created_at": str(row["created_at"]) if "created_at" in keys and row["created_at"] else "",
        "reviewed_at": str(row["reviewed_at"]) if "reviewed_at" in keys and row["reviewed_at"] else "",
    }


def serialize_review(row, current_user=None):
    keys = row.keys()
    author_name = (row["author_name"] if "author_name" in keys and row["author_name"] else None) or row["author"]
    comment = (row["comment"] if "comment" in keys and row["comment"] else None) or row["text"]
    user_id = row["user_id"] if "user_id" in keys else None
    image_url = row["image_url"] if "image_url" in keys and row["image_url"] else ""
    verified = bool(row["verified_purchase"]) if "verified_purchase" in keys and row["verified_purchase"] is not None else False
    created_at = str(row["created_at"]) if "created_at" in keys and row["created_at"] else ""
    can_delete = False
    if current_user:
        is_admin = (current_user["role"] or "customer") == "admin"
        can_delete = is_admin or (user_id is not None and user_id == current_user["id"])
    return {
        "id": row["id"],
        "product_id": row["product_id"],
        "user_id": user_id,
        "author": author_name,
        "author_name": author_name,
        "rating": int(row["rating"]),
        "text": comment,
        "comment": comment,
        "image_url": image_url,
        "verified_purchase": verified,
        "created_at": created_at,
        "can_delete": can_delete,
    }


def compute_review_stats(reviews_list):
    breakdown = {"5": 0, "4": 0, "3": 0, "2": 0, "1": 0}
    total = 0
    for r in reviews_list:
        rating = int(r.get("rating", 0) or 0)
        if 1 <= rating <= 5:
            breakdown[str(rating)] += 1
            total += rating
    count = sum(breakdown.values())
    avg_rating = round(total / count, 1) if count > 0 else 0.0
    return avg_rating, count, breakdown


def normalize_product_images(primary_image=None, images_raw=None, max_images=6):
    """Normalize product images into a deduplicated list (max 6) with primary first."""
    parsed = []
    if isinstance(images_raw, (list, tuple)):
        parsed = list(images_raw)
    elif isinstance(images_raw, str):
        raw_str = images_raw.strip()
        if raw_str:
            try:
                loaded = json.loads(raw_str)
                if isinstance(loaded, list):
                    parsed = loaded
            except (TypeError, ValueError):
                parsed = []

    result = []
    seen = set()

    def _add(val):
        if not isinstance(val, str):
            return
        url = val.strip()
        if not url or url in seen or len(result) >= max_images:
            return
        seen.add(url)
        result.append(url)

    _add(primary_image)
    for item in parsed:
        _add(item)
    return result


def serialize_product(row, reviews_list, seller_store_name=None):
    keys = row.keys()
    seller_id = row["seller_id"] if "seller_id" in keys else None
    store_name = seller_store_name or (row["seller_store_name"] if "seller_store_name" in keys and row["seller_store_name"] else "ShopEase Official")
    avg_rating, review_count, _breakdown = compute_review_stats(reviews_list)
    images_list = normalize_product_images(
        row["image"],
        row["images"] if "images" in keys else None,
    )
    return {
        "id": row["id"],
        "name": row["name"],
        "category": row["category"],
        "price": row["price"],
        "mrp": row["mrp"],
        "rating": row["rating"],
        "reviews": row["reviews_count"],
        "avg_rating": avg_rating,
        "review_count": review_count,
        "variants": json.loads(row["variants_json"]),
        "image": row["image"],
        "images": images_list,
        "fallback": row["fallback"],
        "description": row["description"],
        "specs": json.loads(row["specs_json"]),
        "isCustom": bool(row["is_custom"]),
        "brand": row["brand"] if "brand" in keys and row["brand"] else "ShopEase",
        "deliveryDays": row["delivery_days"] if "delivery_days" in keys and row["delivery_days"] is not None else 2,
        "badge": row["badge"] if "badge" in keys and row["badge"] else "",
        "boughtLabel": row["bought_label"] if "bought_label" in keys and row["bought_label"] else "",
        "tags": row["tags"] if "tags" in keys and row["tags"] else "",
        "stock": row["stock"] if "stock" in keys and row["stock"] is not None else 15,
        "unit_label": (row["unit_label"] or "") if "unit_label" in keys else "",
        "dietary_type": (row["dietary_type"] or "") if "dietary_type" in keys else "",
        "is_perishable": bool(row["is_perishable"]) if "is_perishable" in keys and row["is_perishable"] is not None else False,
        "shelf_life_days": int(row["shelf_life_days"]) if "shelf_life_days" in keys and row["shelf_life_days"] is not None else 0,
        "store_section": (row["store_section"] if "store_section" in keys and row["store_section"] else "mall"),
        "seller_id": seller_id,
        "seller_store_name": store_name,
        "reviewsList": reviews_list,
    }


def serialize_return_request(row):
    if not row:
        return None
    keys = row.keys()
    return {
        "id": row["id"],
        "order_id": row["order_id"],
        "user_id": row["user_id"],
        "reason": row["reason"],
        "details": row["details"] or "",
        "status": row["status"] or "requested",
        "refund_amount": float(row["refund_amount"] or 0),
        "razorpay_payment_id": row["razorpay_payment_id"] or "",
        "razorpay_refund_id": row["razorpay_refund_id"] or "",
        "refund_mode": row["refund_mode"] or "",
        "admin_note": row["admin_note"] or "",
        "restocked": bool(row["restocked"]),
        "created_at": str(row["created_at"]) if "created_at" in keys and row["created_at"] else "",
        "updated_at": str(row["updated_at"]) if "updated_at" in keys and row["updated_at"] else "",
    }


def serialize_order(row, return_request=None):
    keys = row.keys()
    refund_status = row["refund_status"] if "refund_status" in keys and row["refund_status"] else ""
    rzp_payment_id = row["razorpay_payment_id"] if "razorpay_payment_id" in keys and row["razorpay_payment_id"] else ""
    rzp_refund_id = row["razorpay_refund_id"] if "razorpay_refund_id" in keys and row["razorpay_refund_id"] else ""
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
        "razorpayOrderId": row["razorpay_order_id"] if "razorpay_order_id" in keys and row["razorpay_order_id"] else "",
        "razorpayPaymentId": rzp_payment_id,
        "razorpay_payment_id": rzp_payment_id,
        "paymentStatus": row["payment_status"] if "payment_status" in keys and row["payment_status"] else "paid",
        "refundStatus": refund_status,
        "refund_status": refund_status,
        "razorpayRefundId": rzp_refund_id,
        "razorpay_refund_id": rzp_refund_id,
        "return_request": return_request,
        "subtotal": row["subtotal"] if "subtotal" in keys and row["subtotal"] else 0,
        "discount": row["discount"] if "discount" in keys and row["discount"] else 0,
        "shipping": row["shipping"] if "shipping" in keys and row["shipping"] is not None else 0,
        "couponCode": row["coupon_code"] if "coupon_code" in keys and row["coupon_code"] else "",
    }
