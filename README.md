# ShopEase — Full-Stack Multi-Vendor E-Commerce Marketplace

A full-stack multi-vendor e-commerce marketplace built with **Flask**, **PostgreSQL (Render/Neon) / SQLite**, and **modular Vanilla ES6 JavaScript**. Supports external seller onboarding and moderation, persistent guest-to-account cart merging, PostgreSQL full-text search with faceted filtering, verified customer reviews with photo uploads, Razorpay checkout/webhooks/refunds, and automated earnings accounting.

[![Python](https://img.shields.io/badge/Python-3.12+-3776AB?style=for-the-badge&logo=python&logoColor=white)](https://www.python.org/)
[![Flask](https://img.shields.io/badge/Flask-3.x-000000?style=for-the-badge&logo=flask&logoColor=white)](https://flask.palletsprojects.com/)
[![PostgreSQL](https://img.shields.io/badge/PostgreSQL-Render%20%2F%20Neon-4169E1?style=for-the-badge&logo=postgresql&logoColor=white)](https://www.postgresql.org/)
[![Vanilla ES6 JS](https://img.shields.io/badge/JavaScript-ES6%20Modules-F7DF1E?style=for-the-badge&logo=javascript&logoColor=black)](https://developer.mozilla.org/en-US/docs/Web/JavaScript)
[![Cloudinary](https://img.shields.io/badge/Cloudinary-Media%20API-3448C5?style=for-the-badge&logo=cloudinary&logoColor=white)](https://cloudinary.com/)
[![Razorpay](https://img.shields.io/badge/Razorpay-Checkout%20%26%20Refunds-0C2451?style=for-the-badge&logo=razorpay&logoColor=white)](https://razorpay.com/)
[![Pytest](https://img.shields.io/badge/Pytest-26%20Passing-0A9EDC?style=for-the-badge&logo=pytest&logoColor=white)](https://github.com/BHUPENDRA-SAINI/shopease/actions/workflows/tests.yml)
[![Render](https://img.shields.io/badge/Deployed%20on-Render-46E3B7?style=for-the-badge&logo=render&logoColor=black)](https://shopease-1gp6.onrender.com)

### [Live Demo → https://shopease-1gp6.onrender.com](https://shopease-1gp6.onrender.com)

> **Note:** Hosted on Render's free tier—the first load after inactivity may take ~30–50 seconds while the server wakes up (the storefront shows a loading skeleton and wake-up notice automatically).

---

## Screenshots Showcase

| Storefront Home | Smart Search & Faceted Filters |
| :---: | :---: |
| ![ShopEase Storefront](docs/screenshots/storefront.png) | ![Search and Faceted Filters](docs/screenshots/search-filters.png) |
| **Seller Hub & Earnings Analytics** | **Returns, Refunds & Verified Reviews** |
| ![Seller Hub Dashboard](docs/screenshots/seller-hub.png) | ![Returns and Verified Reviews](docs/screenshots/returns-reviews.png) |

*(Drop updated captures into `docs/screenshots/` to populate the 2×2 showcase above. Legacy captures remain at `docs/home.png` and `docs/search.png`.)*

---

## Feature Highlights (By Role)

### Shopper Experience
- **Responsive Mobile-First UI & Dual-Store Experience:** Two-row sticky mobile header with full-width search and non-overlapping voice/search controls, live **Mall ↔ Minutes** switching, 2-column mobile product grid (with compact List toggle), **Dark/Light** theme support, and a split-delivery Shopping Bag drawer with safe-area padding.
- **Persistent Guest-to-Account Cart Merging:** Logged-out visitors shop in `localStorage` (`shopease_cart`); on login or signup, guest items automatically merge into PostgreSQL/SQLite (`POST /api/cart/merge`), summing overlapping `(product_id, variant_key)` quantities, clamping to live stock, and ignoring deleted products.
- **Smart Full-Text Search & Faceted Filtering:** PostgreSQL GIN `tsvector` index (`weighted ts_rank` + `ILIKE` partial matching) and SQLite tokenized search fallback, debounced (~250ms) live autocomplete (`/api/products/suggestions`), multi-category / price / live-rating / `In Stock Only` / `seller_id` filters, clickable **`Sold by {store_name}`** filtering, and full History API URL state sync.
- **Verified Customer Reviews & Photo Uploads:** Only authenticated buyers with a `Delivered` order can review (self-reviews blocked). Includes 5★ → 1★ distribution breakdown bars, `✓ Verified Purchase` badges, one-review-per-user upsert, optional Cloudinary photo upload (JPG/PNG/WebP ≤ 5 MB, magic-byte checked), and author/admin delete controls.
- **Variants, Live Stock & Checkout:** Separate cart line items per `productId + variant`, client + server stock checks, atomic conditional SQL stock deduction on order confirmation, coupons (`SAVE10`, `WELCOME200`, `FLASH15`), tiered shipping (**₹49** flat / **FREE** on ₹499+), server-side Razorpay Checkout (with simulated demo fallback when keys are absent), persisted order pricing snapshots (`subtotal`, `discount`, `shipping`, `coupon_code`), and print-ready HTML/PDF invoices with a `REFUNDED` banner when refunded.
- **7-Day Returns & Refunds Tracking:** Customers can request returns on `Delivered` orders within 7 days, track status (`requested` → `approved` / `rejected` → `refunded`), and view refund reference IDs right on their order card and invoice.

### Multi-Vendor Seller Hub
- **"Become a Seller" Onboarding:** Any logged-in customer can apply with store name, description, phone, and pickup address, with real-time `Pending Approval` / `Rejected` / `Suspended` status banners.
- **Scoped Inventory & Order Management:** Approved sellers (`role = 'seller'`) manage only their own products (`403` on other sellers' items), upload images via signed Cloudinary REST API (or local fallback), and view/advance order items belonging to their store (`Confirmed → Packed → Shipped → Delivered`).
- **Analytics & Real-Time Earnings:** Chart.js doughnut (Orders by Stage) and horizontal bar (Top Selling Products) charts paired with live **Gross Sales**, **10% Platform Fee**, and **Net Payout** KPI cards (automatically excluding `Cancelled` and `refunded` orders).

### Founder / Admin Controls
- **Seller Application Moderation:** One-click **Approve** (upgrades user to `seller`), **Reject**, and **Suspend** (reverts to `customer`) actions inside **Seller Hub**.
- **Returns & Razorpay Refunds:** Approve/reject return requests and execute refunds via the **Razorpay Refunds API** (`POST /api/returns/<id>/refund` — admin-only), with automatic manual fallback (`MAN-REF-<id>`) for COD/demo orders and idempotent single-time stock restoration (`restocked` guard).
- **Production Security Lockdown:** Demo admin 1-click login auto-disables on Render (`RENDER` / `PRODUCTION=1` or `ENABLE_DEMO_ADMIN=false`), unverified non-COD orders are blocked when Razorpay is enabled, passwords require 6+ characters with salted hashes, password reset tokens are SHA-256 hashed with 30-min TTL, and legal/policy pages are built in (`/privacy`, `/terms`, `/refund-policy`, `/shipping-policy`, `/contact`).

---

## System Architecture

```mermaid
flowchart LR
    Browser["Browser (Vanilla ES6 SPA + History API + localStorage Cart)"]
    API["Flask 3 / Gunicorn REST API (Blueprints + RBAC)"]
    DB["PostgreSQL (Render / Neon) or SQLite (Local / Pytest)"]
    Cloud["Cloudinary REST API (Product & Review Photos)"]
    Rzp["Razorpay API (Checkout, Webhooks, Refunds)"]
    Resend["Resend REST API (Password Reset Emails)"]

    Browser <-->|"HTTPS JSON & Multipart"| API
    API <-->|"psycopg / sqlite3"| DB
    API -->|"Signed Uploads"| Cloud
    API <-->|"HMAC-SHA256 Orders & Refunds"| Rzp
    Rzp -->|"payment.captured / refund.processed"| API
    API -->|"Optional Email Dispatch"| Resend
```

---

## Database Schema (Entity-Relationship Diagram)

```mermaid
erDiagram
    users ||--o| seller_profiles : "applies for"
    users ||--o{ products : "sells (seller_id)"
    users ||--o{ cart_items : "persists"
    products ||--o{ cart_items : "referenced in"
    users ||--o{ orders : "places"
    users ||--o{ reviews : "authors"
    products ||--o{ reviews : "receives"
    orders ||--o{ return_requests : "has"
    users ||--o{ return_requests : "requests"

    users {
        int id PK
        string name
        string email UK
        string password_hash
        string role
    }
    seller_profiles {
        int id PK
        int user_id FK
        string store_name
        string status
        float commission_rate
    }
    products {
        int id PK
        int seller_id FK
        string name
        string category
        int price
        int stock
    }
    cart_items {
        int id PK
        int user_id FK
        int product_id FK
        string variant_key
        int quantity
    }
    orders {
        string order_id PK
        int user_id FK
        int total
        string status
        string refund_status
        string razorpay_payment_id
        string razorpay_refund_id
    }
    reviews {
        int id PK
        int product_id FK
        int user_id FK
        int rating
        string comment
        boolean verified_purchase
    }
    return_requests {
        int id PK
        string order_id FK
        int user_id FK
        string status
        float refund_amount
        boolean restocked
    }
```

---

## API Endpoints Summary

| Domain | Method & Path | Auth | Description |
| --- | --- | --- | --- |
| **System** | `GET /api/config`, `GET /api/health` | Public | Public storefront config (never exposes secrets) & DB health check |
| **Auth** | `GET /api/auth/me`, `POST /api/auth/signup`, `POST /api/auth/login`, `POST /api/auth/logout`, `PUT /api/auth/profile` | Public / User | Session-cookie auth, 6+ char password validation, profile updates |
| **Auth** | `POST /api/auth/demo`, `POST /api/auth/demo-admin` | Public | Demo shopper login; demo admin locked down in production |
| **Auth** | `POST /api/auth/forgot-password`, `POST /api/auth/reset-password` | Public | SHA-256 expiring reset tokens (30-min TTL) via Resend or local dev link |
| **Products** | `GET /api/products`, `GET /api/products/suggestions`, `GET /api/products/facets` | Public | FTS search, autocomplete, live facets, multi-filter, sort, `?mine=1` |
| **Products** | `POST /api/products`, `PUT /api/products/<id>`, `DELETE /api/products/<id>`, `POST /api/products/upload-image` | Seller / Admin | Scoped CRUD (403 for non-owners) & Cloudinary/local image upload |
| **Cart** | `GET /api/cart`, `POST /api/cart/items`, `PUT /api/cart/items`, `DELETE /api/cart/items/<product_id>`, `DELETE /api/cart`, `POST /api/cart/merge` | User | Server-side cart CRUD, stock clamping & guest cart merging |
| **Orders** | `GET /api/orders`, `POST /api/orders`, `PATCH /api/orders/<order_id>/cancel` | Public / User | Create COD/demo orders, view own (or `?scope=seller`), atomic cancel |
| **Orders** | `PATCH /api/orders/<order_id>/advance` | Seller / Admin | Advance stage (`Confirmed → Packed → Shipped → Delivered`) |
| **Payments** | `POST /api/orders/razorpay/create`, `POST /api/orders/razorpay/verify`, `POST /api/webhooks/razorpay` | Public / HMAC | Server-side order creation, HMAC verification, `payment.captured` & `refund.processed` webhooks |
| **Reviews** | `GET /api/products/<id>/reviews`, `POST /api/products/<id>/reviews`, `DELETE /api/reviews/<id>` | Public / User | Verified purchase check, breakdown, optional photo upload, upsert, author/admin delete |
| **Sellers** | `POST /api/seller/apply`, `GET /api/seller/status`, `GET /api/seller/earnings` | User / Seller / Admin | Onboarding application, status check, Gross/Fee/Net payout summary |
| **Moderation** | `GET /api/admin/seller-applications`, `POST /api/admin/seller-applications/<id>/approve`, `.../reject`, `POST /api/admin/sellers/<id>/suspend` | Admin | Founder moderation of external seller applications & suspensions |
| **Analytics** | `GET /api/admin/stats`, `GET /api/admin/analytics` | Seller / Admin | KPI totals, orders-by-stage & top-selling products (excludes refunded/cancelled) |
| **Returns** | `POST /api/orders/<order_id>/return`, `GET /api/returns/mine` | User | Request 7-day return on `Delivered` orders & view own return requests |
| **Refunds** | `GET /api/returns`, `POST /api/returns/<id>/approve`, `POST /api/returns/<id>/reject`, `POST /api/returns/<id>/refund` | Seller / Admin | Scoped moderation; admin-only Razorpay/manual refund & idempotent restock |

---

## Interactive Demo Walkthrough (For Reviewers / Recruiters)

1. **Guest Cart Merging:** On the live demo (or locally), add an item while logged out (stored in `localStorage`), then click **Account → 1-Click Demo User Login** (`aarav@shopease.demo` / `demo1234`). The guest cart merges automatically into your server cart and survives page refreshes and device changes.
2. **Smart Search & Faceted Filters:** Type `"sho"` or `"wireless"` into the search bar to see the debounced live autocomplete dropdown, combine **Category**, **Price Range**, **Customer Reviews**, and **In Stock Only**, or click **`Sold by {store_name}`** on any card. Copy the URL—all filters sync via the History API.
3. **Become a Seller:** While signed in as a customer, click **Become a Seller** in the sub-nav (or inside the Account modal), submit a store application, and observe the live **`Pending Approval`** status banner.
4. **Local Founder / Admin Mode:** Run ShopEase locally (below), click **Account → 1-Click Demo Admin Login**, open **📊 Seller Hub**, and test approving seller applications, viewing Chart.js analytics & earnings, advancing orders to `Delivered` to unlock **Verified Reviews** & **Request Return**, and issuing a **Refund** (with automatic stock restoration).

---

## Environment Variables

| Variable | Required | Purpose | Example Placeholder |
| --- | --- | --- | --- |
| `SECRET_KEY` | Prod | Flask session signing key (`SHOPEASE_SECRET_KEY` fallback supported) | `replace-with-a-long-random-secret-key` |
| `FLASK_DEBUG` | Optional | Enables Flask debug mode locally (`false` by default) | `true` |
| `PRODUCTION` / `RENDER` | Optional | Enables secure cookies & disables demo admin login (`1` in prod) | `1` |
| `DATABASE_URL` | Prod | PostgreSQL (Render/Neon) URI; unset defaults to local SQLite | `postgresql://user:pass@host/db` |
| `ENABLE_DEMO_ADMIN` | Optional | Overrides demo admin login (`ALLOW_DEMO_ADMIN` alias supported) | `true` (local) / `false` (prod) |
| `ADMIN_EMAIL` | Prod | Email for seeded/promoted admin account | `admin@shopease.demo` |
| `ADMIN_PASSWORD` | Prod | Password for seeded/promoted admin account (6+ chars) | `change-this-strong-password` |
| `RAZORPAY_KEY_ID` | Optional | Razorpay API key ID (`rzp_test_...` / `rzp_live_...`) | `rzp_test_xxxxxxxxxxxx` |
| `RAZORPAY_KEY_SECRET` | Optional | Razorpay API secret (never exposed to frontend) | `your-razorpay-key-secret` |
| `RAZORPAY_WEBHOOK_SECRET` | Optional | Secret for `POST /api/webhooks/razorpay` HMAC verification | `your-webhook-secret` |
| `CLOUDINARY_CLOUD_NAME` | Optional | Cloudinary cloud name (local `frontend/uploads/` fallback when unset) | `your-cloud-name` |
| `CLOUDINARY_API_KEY` | Optional | Cloudinary API key for signed stdlib uploads | `123456789012345` |
| `CLOUDINARY_API_SECRET` | Optional | Cloudinary API secret | `your-cloudinary-api-secret` |
| `RESEND_API_KEY` | Optional | Resend API key for password reset emails (dev link fallback when unset) | `re_xxxxxxxxxxxx` |
| `MAIL_FROM` | Optional | Sender address for password reset emails | `ShopEase <onboarding@resend.dev>` |
| `APP_BASE_URL` | Optional | Base URL used in password reset email links | `http://127.0.0.1:5001` |

---

## Local Setup & Automated Testing

```bash
# 1. Clone and enter the repository
git clone https://github.com/BHUPENDRA-SAINI/shopease.git
cd shopease

# 2. Create a virtual environment and install dependencies
python3 -m venv venv
venv/bin/pip install -r requirements.txt -r requirements-dev.txt

# 3. Configure local environment variables
cp .env.example .env

# 4. Run the full automated test suite (26 passing tests)
venv/bin/python -m pytest -v

# 5. Start the server locally
venv/bin/gunicorn -w 1 -b 127.0.0.1:5001 --reload app:app
```

Open **`http://127.0.0.1:5001`** in your browser. *(Alternative dev server: `venv/bin/python -m flask --app app run --debug --port 5001`.)*
