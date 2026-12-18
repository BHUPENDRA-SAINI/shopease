import { state } from "./state.js";

export const formatINR = (n) => "₹" + Number(n).toLocaleString("en-IN");

export const escapeHTML = (str) => String(str || "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[m]));

let toastTimer;
export function showToast(message) {
    const el = document.getElementById("toast");
    if (!el) return;
    el.textContent = message;
    el.classList.remove("opacity-0", "translate-y-2");
    el.classList.add("opacity-100", "translate-y-0");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        el.classList.add("opacity-0", "translate-y-2");
        el.classList.remove("opacity-100", "translate-y-0");
    }, 2600);
}

export function copyCoupon(code) {
    navigator.clipboard?.writeText(code).catch(() => {});
    showToast(`Copied coupon code: ${code}`);
}

export function startFlashTimer() {
    let seconds = 4 * 3600 + 59 * 60 + 59;
    const el = document.getElementById("flash-timer");
    const heroEl = document.getElementById("hero-flash-timer");
    setInterval(() => {
        if (seconds <= 0) seconds = 5 * 3600;
        seconds--;
        const h = String(Math.floor(seconds / 3600)).padStart(2, "0");
        const m = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
        const s = String(seconds % 60).padStart(2, "0");
        const text = `${h}:${m}:${s}`;
        if (el) el.textContent = text;
        if (heroEl) heroEl.textContent = text;
    }, 1000);
}

export function syncThemeIcons() {
    const isDark = document.documentElement.classList.contains("dark");
    const icon = isDark ? "☀️" : "🌙";
    const desktop = document.getElementById("theme-icon-desktop");
    const mobile = document.getElementById("theme-icon-mobile");
    if (desktop) desktop.textContent = icon;
    if (mobile) mobile.textContent = icon;
}

export function toggleTheme() {
    const isDark = document.documentElement.classList.toggle("dark");
    localStorage.setItem("shopease_theme", isDark ? "dark" : "light");
    syncThemeIcons();
    showToast(isDark ? "Dark mode enabled" : "Light mode enabled");
}

export function createNavigator(renderers, onNavigate) {
    return function navigate(view, options = {}) {
        state.currentView = view;
        document.querySelectorAll(".app-view").forEach((el) => el.classList.add("hidden"));
        const target = document.getElementById(`view-${view}`);
        if (target) {
            target.classList.remove("hidden");
            target.classList.remove("view-fade");
            void target.offsetWidth;
            target.classList.add("view-fade");
        }

        document.querySelectorAll(".nav-btn").forEach((btn) => {
            const active = btn.dataset.nav === view;
            btn.classList.toggle("bg-indigo-50", active);
            btn.classList.toggle("dark:bg-indigo-950/60", active);
            btn.classList.toggle("text-indigo-600", active);
            btn.classList.toggle("dark:text-indigo-400", active);
            btn.classList.toggle("font-bold", active);
        });

        if (!options.skipHistory && onNavigate) {
            onNavigate(view);
        }

        window.scrollTo({ top: 0, behavior: "smooth" });
        if (renderers[view]) renderers[view]();
    };
}

const POLICY_PAGES = {
    privacy: {
        title: "Privacy Policy",
        updated: "Last updated: December 2026",
        sections: [
            ["Information We Collect", "ShopEase collects only the details needed to fulfill your orders and maintain your account: name, email address, phone number, and delivery address. Passwords are stored exclusively as salted cryptographic hashes."],
            ["Payments & Security", "Online payments are processed securely by Razorpay over HTTPS. ShopEase never stores your credit/debit card numbers, CVV, or UPI PIN on its servers. Server-side orders are verified with HMAC-SHA256 signatures."],
            ["Cookies & Local Storage", "We use HttpOnly session cookies for authentication and browser local storage for your shopping cart, wishlist, theme preference, and recently viewed items."],
            ["Contact for Privacy Requests", "To request data export or deletion, email privacy@shopease.com from your registered account address."]
        ]
    },
    terms: {
        title: "Terms & Conditions",
        updated: "Last updated: December 2026",
        sections: [
            ["Using ShopEase", "By browsing or placing an order on ShopEase, you agree to provide accurate shipping details and comply with applicable laws in India."],
            ["Pricing & Inventory", "All prices are listed in Indian Rupees (INR). Final order totals, coupons (SAVE10, WELCOME200, FLASH15), shipping fees, and stock availability are validated server-side before an order is confirmed."],
            ["Order Acceptance", "We reserve the right to cancel or refund orders affected by pricing errors, stock shortages, or suspected fraudulent payment activity."]
        ]
    },
    "refund-policy": {
        title: "Refund & Cancellation Policy",
        updated: "Last updated: December 2026",
        sections: [
            ["Order Cancellation", "You may cancel any order from the My Orders page before it has been shipped (while in Confirmed or Packed stage). Stock is automatically restored upon cancellation."],
            ["7-Day Replacement & Returns", "Most ShopEase products qualify for a 7-day replacement or full refund from the date of delivery for damaged, defective, or incorrect items. Items must be returned in original packaging with accessories."],
            ["Refund Timeline", "Approved refunds for Razorpay/UPI/Card payments are initiated within 48 hours and typically reflect in your original payment method within 5–7 business days."],
            ["Need Help?", "Email support@shopease.com with your Order ID (e.g. SE-123456) to start a return or refund."]
        ]
    },
    "shipping-policy": {
        title: "Shipping Policy",
        updated: "Last updated: December 2026",
        sections: [
            ["Delivery Timeline", "Orders are dispatched within 24–48 hours and delivered across India in 2–5 business days depending on your pincode and product availability."],
            ["Shipping Charges", "Orders with a subtotal of ₹499 or more qualify for FREE delivery. Orders below ₹499 carry a flat ₹49 shipping fee shown clearly at checkout."],
            ["Order Tracking", "Every order includes live stage tracking (Confirmed → Packed → Shipped → Delivered) inside the My Orders page, along with a print-friendly receipt."]
        ]
    },
    contact: {
        title: "Contact Us",
        updated: "We typically respond within 1 business day",
        sections: [
            ["Customer Support", "Email: support@shopease.com | Phone: +91 98765 43210 (Mon–Sat, 9:00 AM – 7:00 PM IST)."],
            ["Registered Office", "ShopEase Commerce Pvt. Ltd., 100 Prestige Tower, UB City, Bengaluru, Karnataka 560001, India."],
            ["Order Inquiries", "For faster assistance with returns, cancellations, or payment status, please include your Order ID and registered email address."]
        ]
    }
};

export function renderPolicyPage(key) {
    const el = document.getElementById("policy-content");
    if (!el) return;
    const page = POLICY_PAGES[key] || POLICY_PAGES.privacy;
    el.innerHTML = `
        <div class="border-b border-slate-200 dark:border-slate-800 pb-4 mb-2">
            <h1 class="font-display text-2xl sm:text-3xl font-extrabold text-slate-900 dark:text-white">${escapeHTML(page.title)}</h1>
            <p class="text-xs text-slate-500 dark:text-slate-400 mt-1">${escapeHTML(page.updated)}</p>
        </div>
        ${page.sections.map(([heading, body]) => `
            <section class="pt-2">
                <h2 class="font-display text-base font-bold text-indigo-600 dark:text-indigo-400 mb-1">${escapeHTML(heading)}</h2>
                <p class="text-slate-600 dark:text-slate-300 leading-relaxed">${escapeHTML(body)}</p>
            </section>`).join("")}
    `;
}

export function scrollToProducts(navigate) {
    if (state.currentView !== "home") navigate("home");
    setTimeout(() => {
        document.getElementById("products-section")?.scrollIntoView({ behavior: "smooth" });
    }, 60);
}
