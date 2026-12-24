import json
import os
import sqlite3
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
        return self._conn.rollback()

    def close(self):
        return self._conn.close()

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
        "brand": "SoundCore",
        "delivery_days": 1,
        "badge": "ShopEase Pick",
        "bought_label": "2K+ bought in past month",
        "tags": "Wireless,Over-ear,Noise Cancelling,Bluetooth,Audio",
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
        "brand": "FitPulse",
        "delivery_days": 1,
        "badge": "Bestseller",
        "bought_label": "1K+ bought in past month",
        "tags": "AMOLED,Fitness,Waterproof,Bluetooth Calling,Smartwatch",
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
        "brand": "UrbanStride",
        "delivery_days": 2,
        "badge": "Top Rated",
        "bought_label": "500+ bought in past month",
        "tags": "Running,Lightweight,Breathable,Gym,Sneakers",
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
        "brand": "GearCraft",
        "delivery_days": 2,
        "badge": "",
        "bought_label": "300+ bought in past month",
        "tags": "Laptop,Water-Resistant,Commuter,24L,Travel",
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
        "brand": "NovaTech",
        "delivery_days": 5,
        "badge": "Bestseller",
        "bought_label": "1K+ bought in past month",
        "tags": "Mechanical,RGB,Hot-Swappable,Gaming,USB-C",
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
        "brand": "SunVibe",
        "delivery_days": 4,
        "badge": "",
        "bought_label": "200+ bought in past month",
        "tags": "Polarized,UV400,Aviator,Driving,Unisex",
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
        "brand": "SoundCore",
        "delivery_days": 1,
        "badge": "ShopEase Pick",
        "bought_label": "800+ bought in past month",
        "tags": "Wireless,Waterproof,20W Bass,Portable,Audio",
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
        "brand": "UrbanStride",
        "delivery_days": 2,
        "badge": "",
        "bought_label": "400+ bought in past month",
        "tags": "Casual,Vegan Leather,Low-Top,Everyday,Sneakers",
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
        "brand": "LumiHome",
        "delivery_days": 3,
        "badge": "Top Rated",
        "bought_label": "150+ bought in past month",
        "tags": "LED,Wireless Charger,Eye-Care,Desk,Study",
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
        "brand": "SoundCore",
        "delivery_days": 1,
        "badge": "Bestseller",
        "bought_label": "3K+ bought in past month",
        "tags": "Wireless,Gaming,ENC Mic,Sweat Proof,Earbuds",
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
        "brand": "LumiHome",
        "delivery_days": 3,
        "badge": "",
        "bought_label": "600+ bought in past month",
        "tags": "Insulated,Stainless Steel,1L,Leakproof,Travel",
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
        "brand": "NovaTech",
        "delivery_days": 5,
        "badge": "",
        "bought_label": "500+ bought in past month",
        "tags": "Wireless,Silent Click,Ergonomic,4000 DPI,Office",
    },
    # --- 16 New Seeded Products (Total: 28) ---
    {
        "name": "Ultra-Slim 65W GaN Fast Charger",
        "category": "Electronics",
        "price": 1499,
        "mrp": 2499,
        "rating": 4.7,
        "reviews_count": 318,
        "variants": ["Obsidian Black", "Pearl White"],
        "image": "https://images.unsplash.com/photo-1583863788434-e58a36330cf0?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=65W+GaN+Charger",
        "description": "Compact 3-port GaN wall charger with dual USB-C PD 3.0 and USB-A fast charging for laptops and phones.",
        "specs": ["65W GaN Tech", "3-Port Simultaneous", "Foldable Plug", "Over-Voltage Protection"],
        "brand": "NovaTech",
        "delivery_days": 1,
        "badge": "ShopEase Pick",
        "bought_label": "1K+ bought in past month",
        "tags": "GaN,Fast Charger,USB-C,65W,Travel",
    },
    {
        "name": "Studio Condenser USB Microphone",
        "category": "Electronics",
        "price": 2299,
        "mrp": 4499,
        "rating": 4.6,
        "reviews_count": 194,
        "variants": ["Matte Black", "Gunmetal"],
        "image": "https://images.unsplash.com/photo-1590602847861-f357a9332bbc?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=USB+Microphone",
        "description": "Cardioid studio condenser microphone with zero-latency monitoring, gain knob, and desk tripod.",
        "specs": ["Cardioid Polar Pattern", "Plug & Play USB-C", "Pop Filter Included", "24-bit/96kHz Audio"],
        "brand": "SoundCore",
        "delivery_days": 2,
        "badge": "Bestseller",
        "bought_label": "400+ bought in past month",
        "tags": "Microphone,Podcast,Streaming,USB-C,Audio",
    },
    {
        "name": '27" 4K IPS Productivity Monitor',
        "category": "Electronics",
        "price": 18999,
        "mrp": 27999,
        "rating": 4.8,
        "reviews_count": 142,
        "variants": ["27-inch 4K"],
        "image": "https://images.unsplash.com/photo-1527443224154-c4a3942d3acf?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=4K+Monitor",
        "description": "Ultra-thin bezel 4K UHD IPS display with 99% sRGB color accuracy and USB-C 65W single-cable hub.",
        "specs": ["3840x2160 4K IPS", "99% sRGB", "USB-C 65W Hub", "Height Adjustable"],
        "brand": "NovaTech",
        "delivery_days": 4,
        "badge": "Top Rated",
        "bought_label": "200+ bought in past month",
        "tags": "4K,Monitor,IPS,USB-C,Productivity",
    },
    {
        "name": "ANC Over-Ear Studio Headphones Pro",
        "category": "Electronics",
        "price": 3499,
        "mrp": 6999,
        "rating": 4.9,
        "reviews_count": 486,
        "variants": ["Deep Wine", "Obsidian Black"],
        "image": "https://images.unsplash.com/photo-1546435770-a3e426bf472b?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=Studio+ANC+Pro",
        "description": "Flagship hybrid ANC headphones with spatial audio, memory foam earcups, and 45-hour battery.",
        "specs": ["Hybrid 42dB ANC", "45-Hour Battery", "Multipoint BT 5.3", "Hard Travel Case"],
        "brand": "SoundCore",
        "delivery_days": 1,
        "badge": "ShopEase Pick",
        "bought_label": "2K+ bought in past month",
        "tags": "Wireless,ANC,Over-ear,Studio,Audio",
    },
    {
        "name": "Titanium GPS Sports Smartwatch",
        "category": "Wearables",
        "price": 4999,
        "mrp": 8999,
        "rating": 4.8,
        "reviews_count": 267,
        "variants": ["Titanium Grey", "Alpine Orange"],
        "image": "https://images.unsplash.com/photo-1579586337278-3befd40fd17a?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=GPS+Smartwatch",
        "description": "Rugged dual-band GPS sports watch with titanium bezel, offline maps, and 14-day battery.",
        "specs": ["Dual-Band GPS", "5ATM Waterproof", "14-Day Battery", "Titanium Bezel"],
        "brand": "FitPulse",
        "delivery_days": 2,
        "badge": "Top Rated",
        "bought_label": "500+ bought in past month",
        "tags": "GPS,Titanium,Smartwatch,Sports,Fitness",
    },
    {
        "name": "Smart Health Ring Gen 2",
        "category": "Wearables",
        "price": 3999,
        "mrp": 7999,
        "rating": 4.5,
        "reviews_count": 119,
        "variants": ["Size 8", "Size 9", "Size 10", "Size 11"],
        "image": "https://images.unsplash.com/photo-1611591437281-460bfbe1220a?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=Smart+Ring",
        "description": "Featherlight titanium smart ring tracking sleep stages, HRV, recovery, and daily readiness.",
        "specs": ["Sleep & HRV Tracking", "7-Day Battery", "100m Water Resistant", "Charging Dock"],
        "brand": "FitPulse",
        "delivery_days": 3,
        "badge": "Bestseller",
        "bought_label": "300+ bought in past month",
        "tags": "Smart Ring,Sleep,HRV,Minimalist,Fitness",
    },
    {
        "name": "Minimalist Hybrid Analog Smartwatch",
        "category": "Wearables",
        "price": 2799,
        "mrp": 4999,
        "rating": 4.4,
        "reviews_count": 98,
        "variants": ["Midnight Leather", "Champagne Mesh"],
        "image": "https://images.unsplash.com/photo-1524805444758-089113d48a6d?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=Hybrid+Watch",
        "description": "Classic analog hands paired with hidden OLED notifications, step tracking, and 30-day battery.",
        "specs": ["Sapphire Glass", "30-Day Battery", "Hidden OLED", "Quick-Release Strap"],
        "brand": "AeroTime",
        "delivery_days": 3,
        "badge": "",
        "bought_label": "150+ bought in past month",
        "tags": "Analog,Hybrid,Smartwatch,Minimalist,Luxury",
    },
    {
        "name": "Knit Cloud Slip-On Sneakers",
        "category": "Footwear",
        "price": 1599,
        "mrp": 3199,
        "rating": 4.6,
        "reviews_count": 231,
        "variants": ["UK 7", "UK 8", "UK 9", "UK 10"],
        "image": "https://images.unsplash.com/photo-1560769629-975ec94e6a86?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=Slip-On+Sneakers",
        "description": "Sock-like breathable knit slip-ons with cloud-foam soles built for effortless all-day walking.",
        "specs": ["3D Knit Upper", "Cloud-Foam Sole", "Slip-On Collar", "Machine Washable"],
        "brand": "UrbanStride",
        "delivery_days": 1,
        "badge": "Bestseller",
        "bought_label": "900+ bought in past month",
        "tags": "Slip-On,Sneakers,Lightweight,Walking,Breathable",
    },
    {
        "name": "Trail Grip Waterproof Hiking Boots",
        "category": "Footwear",
        "price": 2999,
        "mrp": 4999,
        "rating": 4.7,
        "reviews_count": 134,
        "variants": ["UK 7", "UK 8", "UK 9", "UK 10"],
        "image": "https://images.unsplash.com/photo-1520639888713-7851133b1ed0?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=Hiking+Boots",
        "description": "All-weather waterproof trail boots with deep-lug rubber outsoles and ankle support.",
        "specs": ["Waterproof Membrane", "High-Traction Lugs", "Padded Ankle", "Toe Cap Guard"],
        "brand": "UrbanStride",
        "delivery_days": 4,
        "badge": "",
        "bought_label": "200+ bought in past month",
        "tags": "Hiking,Waterproof,Boots,Outdoor,Trail",
    },
    {
        "name": "Classic Suede Everyday Loafers",
        "category": "Footwear",
        "price": 2499,
        "mrp": 4499,
        "rating": 4.5,
        "reviews_count": 112,
        "variants": ["UK 7", "UK 8", "UK 9", "UK 10"],
        "image": "https://images.unsplash.com/photo-1533867617858-e7b97e060509?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=Suede+Loafers",
        "description": "Hand-stitched vegan suede loafers with cushioned leather-lined footbeds for smart-casual wear.",
        "specs": ["Soft Suede Upper", "Cushioned Footbed", "Flexible Crepe Sole", "Smart-Casual"],
        "brand": "Veloce",
        "delivery_days": 3,
        "badge": "",
        "bought_label": "150+ bought in past month",
        "tags": "Loafers,Suede,Casual,Office,Luxury",
    },
    {
        "name": "Full-Grain Leather Slim RFID Wallet",
        "category": "Accessories",
        "price": 899,
        "mrp": 1999,
        "rating": 4.7,
        "reviews_count": 305,
        "variants": ["Espresso Brown", "Jet Black"],
        "image": "https://images.unsplash.com/photo-1627123424574-724758594e93?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=RFID+Wallet",
        "description": "Ultra-slim bifold wallet crafted from full-grain leather with RFID-blocking shield for 8 cards.",
        "specs": ["RFID Blocking", "Full-Grain Leather", "8 Card Slots", "Gift Box Included"],
        "brand": "GearCraft",
        "delivery_days": 1,
        "badge": "ShopEase Pick",
        "bought_label": "1K+ bought in past month",
        "tags": "RFID,Leather,Wallet,Slim,Gift",
    },
    {
        "name": "Polarized Aviator Titanium Sunglasses",
        "category": "Accessories",
        "price": 1299,
        "mrp": 2599,
        "rating": 4.6,
        "reviews_count": 176,
        "variants": ["Champagne Gold", "Matte Gunmetal"],
        "image": "https://images.unsplash.com/photo-1511499767150-a48a237f0083?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=Titanium+Aviators",
        "description": "Featherweight titanium-frame aviators with anti-glare polarized UV400 lenses.",
        "specs": ["Titanium Frame", "UV400 Polarized", "Anti-Reflective", "Hard Case"],
        "brand": "SunVibe",
        "delivery_days": 2,
        "badge": "",
        "bought_label": "300+ bought in past month",
        "tags": "Polarized,Titanium,Aviator,Sunglasses,Driving",
    },
    {
        "name": "Hard-Shell Cabin Carry-On Trolley",
        "category": "Accessories",
        "price": 3799,
        "mrp": 6999,
        "rating": 4.8,
        "reviews_count": 211,
        "variants": ["Deep Plum", "Charcoal Black"],
        "image": "https://images.unsplash.com/photo-1565026057447-bc90a3dceb87?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=Cabin+Trolley",
        "description": "Polycarbonate 55cm cabin luggage with 360° silent spinner wheels and TSA combination lock.",
        "specs": ["100% Polycarbonate", "TSA Lock", "360° Silent Wheels", "5-Year Warranty"],
        "brand": "GearCraft",
        "delivery_days": 5,
        "badge": "Top Rated",
        "bought_label": "400+ bought in past month",
        "tags": "Luggage,Travel,Cabin,TSA Lock,Hard-Shell",
    },
    {
        "name": "Ceramic Matte Pour-Over Coffee Set",
        "category": "Home",
        "price": 1399,
        "mrp": 2299,
        "rating": 4.8,
        "reviews_count": 164,
        "variants": ["Matte Black", "Stone Mist"],
        "image": "https://images.unsplash.com/photo-1514432324607-a09d9b4aefdd?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=Pour-Over+Set",
        "description": "Hand-glazed matte ceramic dripper and 600ml server carafe for café-grade pour-over coffee.",
        "specs": ["600ml Carafe", "Matte Ceramic", "40 Paper Filters", "Dishwasher Safe"],
        "brand": "LumiHome",
        "delivery_days": 3,
        "badge": "ShopEase Pick",
        "bought_label": "300+ bought in past month",
        "tags": "Coffee,Ceramic,Pour-Over,Kitchen,Minimalist",
    },
    {
        "name": "Smart Aroma Ultrasonic Diffuser",
        "category": "Home",
        "price": 1199,
        "mrp": 2399,
        "rating": 4.5,
        "reviews_count": 148,
        "variants": ["Dark Walnut", "Matte White"],
        "image": "https://images.unsplash.com/photo-1602928321679-560bb453f190?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=Aroma+Diffuser",
        "description": "Whisper-quiet 400ml ultrasonic essential oil diffuser with warm ambient LED and auto shut-off.",
        "specs": ["400ml Tank", "7 Ambient LEDs", "Auto Shut-Off", "Whisper Quiet"],
        "brand": "LumiHome",
        "delivery_days": 2,
        "badge": "",
        "bought_label": "250+ bought in past month",
        "tags": "Aroma,Diffuser,LED,Home,Relax",
    },
    {
        "name": "Ergonomic Aluminum Laptop Stand",
        "category": "Home",
        "price": 999,
        "mrp": 1999,
        "rating": 4.7,
        "reviews_count": 389,
        "variants": ["Space Grey", "Silver"],
        "image": "https://images.unsplash.com/photo-1587825140708-dfaf72ae4b04?w=600&q=80",
        "fallback": "https://placehold.co/600x450/e4e4ec/44142c?text=Laptop+Stand",
        "description": "CNC-machined anodized aluminum laptop riser with silicone pads and open-back airflow cooling.",
        "specs": ['Fits 11"-17" Laptops', "Anodized Aluminum", "Silicone Grip", "Foldable Design"],
        "brand": "NovaTech",
        "delivery_days": 1,
        "badge": "Bestseller",
        "bought_label": "1K+ bought in past month",
        "tags": "Laptop Stand,Aluminum,Ergonomic,Desk,Office",
    },
]


def _connect(db_path=None, database_url=None):
    if database_url:
        if psycopg is None:
            raise RuntimeError("psycopg is required when DATABASE_URL is set.")
        conn = psycopg.connect(database_url, row_factory=dict_row, prepare_threshold=None)
        return DatabaseConnection(conn, is_postgres=True)
    target_path = db_path or DEFAULT_DB_PATH
    conn = sqlite3.connect(target_path)
    conn.row_factory = sqlite3.Row
    return DatabaseConnection(conn, is_postgres=False)


def get_db():
    """Return a per-request database connection."""
    if "db" not in g:
        db_path = current_app.config.get("DB_PATH", DEFAULT_DB_PATH)
        database_url = current_app.config.get("DATABASE_URL", "")
        g.db = _connect(db_path=db_path, database_url=database_url)
    return g.db


def close_db(exception=None):
    """Close the per-request database connection."""
    db = g.pop("db", None)
    if db is not None:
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
                seller_id INTEGER REFERENCES users(id) ON DELETE SET NULL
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
        db.execute("CREATE INDEX IF NOT EXISTS idx_products_category ON products (category)")
        db.execute("CREATE INDEX IF NOT EXISTS idx_products_price ON products (price)")
        db.execute("CREATE INDEX IF NOT EXISTS idx_users_google_sub ON users (google_sub)")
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
        }
        for col, col_def in migrations.items():
            if col not in existing_cols:
                db.execute(f"ALTER TABLE products ADD COLUMN {col} {col_def}")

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
        db.execute("CREATE INDEX IF NOT EXISTS idx_products_category ON products (category)")
        db.execute("CREATE INDEX IF NOT EXISTS idx_products_price ON products (price)")
        db.execute("CREATE INDEX IF NOT EXISTS idx_users_google_sub ON users (google_sub)")
        _apply_sql_migration(db, "migrations/agent_tables_sqlite.sql")

    for p in SEED_PRODUCTS:
        existing = db.execute("SELECT id FROM products WHERE name = ?", (p["name"],)).fetchone()
        if not existing:
            db.execute(
                """
                INSERT INTO products
                    (name, category, price, mrp, rating, reviews_count, variants_json, image, fallback, description, specs_json, is_custom, brand, delivery_days, badge, bought_label, tags)
                VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, ?, ?, ?, ?, ?)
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
                ),
            )
        else:
            db.execute(
                """
                UPDATE products
                SET tags = CASE WHEN COALESCE(tags, '') = '' THEN ? ELSE tags END,
                    brand = CASE WHEN COALESCE(brand, '') IN ('', 'ShopEase') THEN ? ELSE brand END,
                    delivery_days = CASE WHEN delivery_days IS NULL OR delivery_days = 2 THEN ? ELSE delivery_days END,
                    badge = CASE WHEN COALESCE(badge, '') = '' THEN ? ELSE badge END,
                    bought_label = CASE WHEN COALESCE(bought_label, '') = '' THEN ? ELSE bought_label END
                WHERE id = ? AND is_custom = 0
                """,
                (
                    p.get("tags", ""),
                    p.get("brand", "ShopEase"),
                    p.get("delivery_days", 2),
                    p.get("badge", ""),
                    p.get("bought_label", ""),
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

    db.commit()
    db.close()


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
