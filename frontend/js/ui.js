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
            btn.classList.toggle("border-[#642444]", active);
            btn.classList.toggle("bg-[#44142C]/40", active);
            btn.classList.toggle("font-bold", active);
        });

        if (!options.skipHistory && onNavigate) {
            onNavigate(view);
        }

        window.scrollTo({ top: 0, behavior: "smooth" });
        if (renderers[view]) renderers[view]();
    };
}

export function scrollToProducts(navigate) {
    if (state.currentView !== "home") navigate("home");
    setTimeout(() => {
        document.getElementById("products-section")?.scrollIntoView({ behavior: "smooth" });
    }, 60);
}
