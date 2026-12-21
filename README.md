# ShopEase

[![Live Demo](https://img.shields.io/badge/Live%20Demo-shopease--1gp6.onrender.com-642444?style=for-the-badge)](https://shopease-1gp6.onrender.com/)
[![Tests](https://github.com/BHUPENDRA-SAINI/shopease/actions/workflows/tests.yml/badge.svg)](https://github.com/BHUPENDRA-SAINI/shopease/actions/workflows/tests.yml)

**ShopEase** is a full-stack luxury e-commerce web application built with **Flask**, **PostgreSQL (Neon) / SQLite**, **Tailwind CSS**, **Chart.js**, and modular **ES Modules**. It features a 5-zone discovery search workspace, server-side Razorpay checkout with HMAC-SHA256 verification and webhooks, Cloudinary image uploads, live inventory stock management, and role-based Seller Hub analytics.

- **Live Demo:** https://shopease-1gp6.onrender.com/
- **Demo Shopper:** `aarav@shopease.demo` / `demo1234` (or use the 1-Click Demo Login button)

---

## Feature Highlights

- **Auth & Forgot Password Flow:** Session-based auth with salted password hashes (`werkzeug.security`), 6+ char password validation, profile management, and SHA-256 expiring password reset tokens (30 min TTL) via Resend REST API (or local dev reset links when unconfigured).
- **Real-Time Stock Management:** Server-side stock checks on order creation & Razorpay checkout, atomic conditional SQL stock deduction (`WHERE stock >= ?`) on confirmation, race-safe cancellation status transition with automatic stock restoration, client-side cart stock limits, plus `Out of Stock` and `Only X left` badges.
- **Product Variants:** Interactive variant selectors inside Quick View, server-side variant validation against `variants_json`, separate cart line items keyed by `productId + variant`, preserved end-to-end across cart, checkout, order history, and invoices.
- **Razorpay Test/Live Mode & Webhooks:** Server-side order creation (`POST /api/orders/razorpay/create`), HMAC-SHA256 signature verification (`POST /api/orders/razorpay/verify`), unverified non-COD payment blocking when Razorpay is enabled, idempotent order updates, live webhook handler (`POST /api/webhooks/razorpay`), and automatic simulated fallback when keys are absent.
- **Cloudinary Image Uploads:** Signed stdlib uploads (`POST /api/products/upload-image`) with magic-byte, MIME, URL scheme, and 5 MB size validation, plus automatic local `frontend/uploads/` fallback in dev.
- **Downloadable Order Invoices:** One-click formatted HTML invoice view backed by persisted order pricing snapshots (`subtotal`, `discount`, `shipping`, `coupon_code`) with `@media print` CSS and save-as-PDF prompt—zero OS-level PDF binary dependencies.
- **Seller Hub Analytics (Chart.js):** Admin-only `/api/admin/analytics` endpoint feeding 4 KPI cards (`Total Revenue`, `Total Orders`, `Avg Order Value`, `Low Stock Alerts`), an **Orders by Stage** doughnut chart, and a **Top Selling Products** horizontal bar chart.
- **Production Security Lockdown:** `ENABLE_DEMO_ADMIN` / `ALLOW_DEMO_ADMIN` disables 1-click demo admin login on Render/production; `ADMIN_EMAIL` / `ADMIN_PASSWORD` provision a real admin account.
- **Cold-Start Loading State:** Animated skeleton cards with a 3-second free-tier wake-up notice and Retry action on failure.

---

## Tech Stack

| Layer | Technology |
| --- | --- |
| Backend | Python 3.12+, Flask 3 (Blueprints), Gunicorn, Werkzeug ProxyFix |
| Database | PostgreSQL (Neon / `psycopg[binary]`) in prod; SQLite locally & in `pytest` |
| Payments | Razorpay Checkout + HMAC-SHA256 signature & webhook verification |
| Media | Cloudinary signed REST API (stdlib `urllib.request`) + local fallback |
| Email | Resend REST API (stdlib `urllib.request`) for password resets |
| Frontend | Vanilla ES Modules, History API router, Tailwind CSS v4 (Play CDN), Chart.js 4.6.3 |
| CI & Testing | GitHub Actions (`3.12.7`), `pytest` |

---

## Database Schema Overview

- **`users`**: `id`, `name`, `email` (unique), `password_hash`, `phone`, `street`, `city`, `pin`, `role` (`customer` / `admin`), `created_at`
- **`products`**: `id`, `name`, `category`, `brand`, `price`, `mrp`, `stock`, `rating`, `reviews_count`, `variants_json`, `image`, `fallback`, `description`, `specs_json`, `delivery_days`, `badge`, `bought_label`, `tags`, `is_custom`
- **`orders`**: `order_id` (PK), `user_id` (FK), `payment_id`, `razorpay_order_id`, `payment_status`, `subtotal`, `discount`, `shipping`, `coupon_code`, `date`, `items_json`, `total`, `payment_method`, `stage_index`, `status`, `address_json`, `created_at`
- **`reviews`**: `id`, `product_id` (FK), `author`, `rating`, `text`, `created_at`
- **`password_reset_tokens`**: `id`, `user_id` (FK), `token_hash` (SHA-256), `expires_at`, `used`, `created_at`

Schema initialization (`init_db()`) is idempotent on both SQLite and PostgreSQL using `CREATE TABLE IF NOT EXISTS`, column existence checks, and a Postgres transaction advisory lock (`pg_advisory_xact_lock`).

---

## Local Setup (macOS / Linux)

```bash
git clone https://github.com/BHUPENDRA-SAINI/shopease.git
cd shopease
python3 -m venv venv
venv/bin/pip install -r requirements.txt -r requirements-dev.txt
cp .env.example .env
venv/bin/python -m flask --app app run --debug --port 5001
```

Open `http://127.0.0.1:5001`.

### Running Tests

```bash
venv/bin/python -m pytest -v
```

### Environment Variables

| Variable | Required | Purpose |
| --- | --- | --- |
| `SECRET_KEY` | Prod | Flask session signing key |
| `DATABASE_URL` | Prod | PostgreSQL (Neon) connection URI; defaults to SQLite when unset |
| `RAZORPAY_KEY_ID` / `RAZORPAY_KEY_SECRET` | Optional | Enables live/test Razorpay Checkout; simulated fallback when unset |
| `RAZORPAY_WEBHOOK_SECRET` | Optional | Secret for `POST /api/webhooks/razorpay` HMAC verification |
| `CLOUDINARY_CLOUD_NAME` / `API_KEY` / `API_SECRET` | Optional | Enables Cloudinary product image uploads; local fallback when unset |
| `ENABLE_DEMO_ADMIN` | Optional | Set `false` in prod (auto-disabled when `RENDER` or `PRODUCTION=1`) |
| `ADMIN_EMAIL` / `ADMIN_PASSWORD` | Prod | Seeds/updates the real administrator account |
| `RESEND_API_KEY` / `MAIL_FROM` / `APP_BASE_URL` | Optional | Enables password reset emails via Resend |

### Production Start (Render / Gunicorn)

```bash
gunicorn --bind 0.0.0.0:$PORT wsgi:app
```

---

## Razorpay Test Mode Walkthrough

1. Set `RAZORPAY_KEY_ID=rzp_test_...` and `RAZORPAY_KEY_SECRET=...` on the server.
2. Add an item to your cart and open **Checkout**. The payment badge updates from `DEMO` to `TEST`.
3. Select **Razorpay** and submit. In the Razorpay popup choose **UPI** and enter `success@razorpay` to simulate a successful payment.
4. ShopEase verifies the HMAC-SHA256 signature on `POST /api/orders/razorpay/verify`, deducts product stock, and confirms your order with status `paid`.

---

## Screenshots

- `docs/home.png` — Storefront Home
- `docs/search.png` — 5-Zone Discovery Search Workspace
