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

let flashIntervalId = null;

function hideFlashBadges() {
    const pill = document.getElementById("flash-timer-pill");
    const heroWrap = document.getElementById("hero-flash-timer-wrap");
    const heroDot = document.getElementById("hero-flash-dot");
    if (pill) {
        pill.classList.add("hidden");
        pill.classList.remove("md:inline-flex", "sm:flex");
    }
    if (heroWrap) heroWrap.classList.add("hidden");
    if (heroDot) heroDot.classList.add("hidden");
}

export function syncFlashTimer(enabled, endsAt) {
    if (flashIntervalId) {
        clearInterval(flashIntervalId);
        flashIntervalId = null;
    }

    const endMs = endsAt ? Date.parse(endsAt) : 0;
    if (!enabled || !endMs || endMs <= Date.now()) {
        hideFlashBadges();
        return;
    }

    const pill = document.getElementById("flash-timer-pill");
    const heroWrap = document.getElementById("hero-flash-timer-wrap");
    const heroDot = document.getElementById("hero-flash-dot");
    const el = document.getElementById("flash-timer");
    const heroEl = document.getElementById("hero-flash-timer");

    const tick = () => {
        const remaining = Math.floor((endMs - Date.now()) / 1000);
        if (remaining <= 0) {
            clearInterval(flashIntervalId);
            flashIntervalId = null;
            hideFlashBadges();
            return;
        }
        const h = String(Math.floor(remaining / 3600)).padStart(2, "0");
        const m = String(Math.floor((remaining % 3600) / 60)).padStart(2, "0");
        const s = String(remaining % 60).padStart(2, "0");
        const text = `${h}:${m}:${s}`;
        if (el) el.textContent = text;
        if (heroEl) heroEl.textContent = text;
    };

    if (pill) {
        pill.classList.remove("hidden");
        pill.classList.add("md:inline-flex");
    }
    if (heroWrap) heroWrap.classList.remove("hidden");
    if (heroDot) heroDot.classList.remove("hidden");

    tick();
    flashIntervalId = setInterval(tick, 1000);
}

export function startFlashTimer() {
    hideFlashBadges();
}

const SUN_ICON_SVG = `<svg class="w-[18px] h-[18px]" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 3v2.25m6.364.386-1.591 1.591M21 12h-2.25m-.386 6.364-1.591-1.591M12 18.75V21m-4.773-4.227-1.591 1.591M5.25 12H3m4.227-4.773L5.636 5.636M15.75 12a3.75 3.75 0 1 1-7.5 0 3.75 3.75 0 0 1 7.5 0Z"/></svg>`;
const MOON_ICON_SVG = `<svg class="w-[18px] h-[18px]" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M21.752 15.002A9.72 9.72 0 0 1 18 15.75c-5.385 0-9.75-4.365-9.75-9.75 0-1.33.266-2.597.748-3.752A9.753 9.753 0 0 0 3 11.25C3 16.635 7.365 21 12.75 21a9.753 9.753 0 0 0 9.002-5.998Z"/></svg>`;

export function syncThemeIcons() {
    const isDark = document.documentElement.classList.contains("dark");
    const svg = isDark ? SUN_ICON_SVG : MOON_ICON_SVG;
    const desktop = document.getElementById("theme-icon-desktop");
    if (desktop) desktop.innerHTML = svg;
    const mobile = document.getElementById("theme-icon-mobile");
    if (mobile) mobile.innerHTML = svg;
}

const SCROLL_LOCK_OVERLAY_IDS = [
    "cart-drawer-backdrop",
    "product-modal",
    "auth-modal",
    "admin-modal",
    "seller-apply-modal",
    "return-request-modal",
    "coupons-modal"
];

let _savedScrollPaddingRight = "";
let _isBodyScrollLocked = false;

export function syncBodyScrollLock() {
    const hasOpenModal = SCROLL_LOCK_OVERLAY_IDS.some((id) => {
        const el = document.getElementById(id);
        return el && !el.classList.contains("hidden");
    });
    const filterOpen = Boolean(document.getElementById("filter-sidebar")?.classList.contains("is-open"));
    const shouldLock = hasOpenModal || filterOpen;

    if (shouldLock && !_isBodyScrollLocked) {
        const scrollbarWidth = window.innerWidth - document.documentElement.clientWidth;
        _savedScrollPaddingRight = document.body.style.paddingRight || "";
        if (scrollbarWidth > 0) {
            document.body.style.paddingRight = `${scrollbarWidth}px`;
        }
        document.documentElement.style.overflow = "hidden";
        document.body.style.overflow = "hidden";
        _isBodyScrollLocked = true;
    } else if (!shouldLock && _isBodyScrollLocked) {
        document.documentElement.style.overflow = "";
        document.body.style.overflow = "";
        document.body.style.paddingRight = _savedScrollPaddingRight;
        _isBodyScrollLocked = false;
    }
}

export function toggleTheme() {
    const isDark = document.documentElement.classList.toggle("dark");
    localStorage.setItem("shopease_theme", isDark ? "dark" : "light");
    syncThemeIcons();
    window.dispatchEvent(new CustomEvent("shopease:themechange", { detail: { isDark } }));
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

        const subnavWrap = document.getElementById("storefront-subnav-wrap");
        if (subnavWrap) {
            subnavWrap.classList.toggle("hidden", view !== "home");
        }
        const subnav = document.getElementById("storefront-subnav");
        if (subnav) {
            subnav.classList.toggle("hidden", view !== "home");
        }

        document.querySelectorAll(".nav-btn").forEach((btn) => {
            const active = btn.dataset.nav === view;
            btn.classList.toggle("bg-black/[0.06]", active);
            btn.classList.toggle("dark:bg-white/[0.08]", active);
            btn.classList.toggle("font-bold", active);
        });

        document.querySelectorAll("[data-mob-nav]").forEach((btn) => {
            const navKey = btn.dataset.mobNav;
            if (navKey === "home" || navKey === "orders") {
                btn.classList.toggle("is-active", navKey === view);
            } else if (navKey === "cart") {
                btn.classList.toggle("is-active", view === "cart" || view === "checkout");
            }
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
        updated: "Last updated: January 2027",
        sections: [
            ["Information We Collect", "ShopEase collects only the details needed to fulfill your orders and maintain your account: name, email address, phone number, and delivery address. Passwords are stored exclusively as salted cryptographic hashes."],
            ["Payments & Security", "Online payments are processed securely by Razorpay over HTTPS. ShopEase never stores your credit/debit card numbers, CVV, or UPI PIN on its servers. Server-side orders are verified with HMAC-SHA256 signatures."],
            ["Cookies & Local Storage", "We use HttpOnly session cookies for authentication and browser local storage for your shopping cart, wishlist, theme preference, and recently viewed items."],
            ["Contact for Privacy Requests", "To request data export or deletion, email privacy@shopease.com from your registered account address."]
        ]
    },
    terms: {
        title: "Terms & Conditions",
        updated: "Last updated: January 2027",
        sections: [
            ["Using ShopEase", "By browsing or placing an order on ShopEase, you agree to provide accurate shipping details and comply with applicable laws in India."],
            ["Pricing & Inventory", "All prices are listed in Indian Rupees (INR). Final order totals, coupons (SAVE10, WELCOME200, FLASH15), shipping fees, and stock availability are validated server-side before an order is confirmed."],
            ["Order Acceptance", "We reserve the right to cancel or refund orders affected by pricing errors, stock shortages, or suspected fraudulent payment activity."]
        ]
    },
    "refund-policy": {
        title: "Refund & Cancellation Policy",
        updated: "Last updated: January 2027",
        sections: [
            ["Order Cancellation", "You may cancel any order from the My Orders page before it has been shipped (while in Confirmed or Packed stage). Stock is automatically restored upon cancellation."],
            ["7-Day Replacement & Returns", "Most ShopEase products qualify for a 7-day replacement or full refund from the date of delivery for damaged, defective, or incorrect items. Items must be returned in original packaging with accessories."],
            ["Refund Timeline", "Approved refunds for Razorpay/UPI/Card payments are initiated within 48 hours and typically reflect in your original payment method within 5–7 business days."],
            ["Need Help?", "Email support@shopease.com with your Order ID (e.g. SE-123456) to start a return or refund."]
        ]
    },
    "shipping-policy": {
        title: "Shipping Policy",
        updated: "Last updated: January 2027",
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
        <div class="border-b border-black/[0.08] dark:border-white/[0.08] pb-4 mb-2">
            <h1 class="text-2xl sm:text-3xl font-extrabold text-[#111114] dark:text-[#F5F5F7]">${escapeHTML(page.title)}</h1>
            <p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6] mt-1">${escapeHTML(page.updated)}</p>
        </div>
        ${page.sections.map(([heading, body]) => `
            <section class="pt-2">
                <h2 class="text-base font-bold text-[#111114] dark:text-[#F5F5F7] mb-1">${escapeHTML(heading)}</h2>
                <p class="text-[#3F3F4A] dark:text-[#9A9AA6] leading-relaxed">${escapeHTML(body)}</p>
            </section>`).join("")}
    `;
}

export function scrollToProducts(navigate) {
    if (state.currentView !== "home") navigate("home");
    setTimeout(() => {
        document.getElementById("products-section")?.scrollIntoView({ behavior: "smooth" });
    }, 60);
}
