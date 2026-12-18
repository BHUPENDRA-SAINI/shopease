import { api } from "./api.js";
import { config, state } from "./state.js";
import { escapeHTML, showToast } from "./ui.js";
import { loadOrders } from "./orders.js";
import { prefillCheckoutAddress } from "./cart.js";

export function isAdmin() {
    return Boolean(state.user && state.user.role === "admin");
}

export function updateAuthUI() {
    const desktopBtn = document.getElementById("auth-btn-desktop");
    const mobileBtn = document.getElementById("auth-btn-mobile");
    const checkoutHint = document.getElementById("checkout-login-hint");
    const deliverTo = document.getElementById("header-deliver-to");
    const locationText = document.getElementById("header-location-text");
    const navSellBtn = document.getElementById("nav-sell-btn");
    const navAdminBtn = document.getElementById("nav-admin-btn");
    const footerSellBtn = document.getElementById("footer-sell-btn");

    const admin = isAdmin();
    if (navSellBtn) navSellBtn.classList.toggle("hidden", !admin);
    if (navAdminBtn) navAdminBtn.classList.toggle("hidden", !admin);
    if (footerSellBtn) footerSellBtn.classList.toggle("hidden", !admin);

    if (state.user) {
        const firstName = state.user.name.split(" ")[0];
        if (desktopBtn) {
            desktopBtn.innerHTML = `<div class="text-[10px] text-slate-500 dark:text-slate-400">Hello, ${escapeHTML(firstName)}</div><div class="text-xs font-bold text-slate-900 dark:text-white flex items-center gap-1.5"><span>Account</span>${admin ? `<span class="px-1.5 py-0.2 rounded bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-[9px] font-extrabold tracking-wider">ADMIN</span>` : ""}</div>`;
        }
        if (mobileBtn) mobileBtn.textContent = firstName;
        if (checkoutHint) checkoutHint.textContent = `Signed in as ${firstName}`;
        if (deliverTo) deliverTo.textContent = `Deliver to ${firstName}`;
        if (locationText) {
            const loc = [state.user.city, state.user.pin].filter(Boolean).join(" ");
            locationText.textContent = loc || "Set location";
        }
    } else {
        if (desktopBtn) {
            desktopBtn.innerHTML = `<div class="text-[10px] text-slate-500 dark:text-slate-400">Hello, Guest</div><div class="text-xs font-bold text-slate-900 dark:text-white">Account</div>`;
        }
        if (mobileBtn) mobileBtn.textContent = "Login";
        if (checkoutHint) checkoutHint.textContent = "Login to auto-fill";
        if (deliverTo) deliverTo.textContent = "Deliver to Guest";
        if (locationText) locationText.textContent = "Set location";
    }
}

export async function loadSessionUser() {
    const data = await api("/api/auth/me");
    state.user = data.user;
    updateAuthUI();
}

export function openAuthModal() {
    renderAuthModal();
    document.getElementById("auth-modal")?.classList.remove("hidden");
}

export function closeAuthModal() {
    document.getElementById("auth-modal")?.classList.add("hidden");
}

export function switchAuthTab(tab) {
    state.authTab = tab;
    renderAuthModal();
}

export async function loginDemoUser() {
    try {
        const data = await api("/api/auth/demo", { method: "POST" });
        state.user = data.user;
        updateAuthUI();
        await loadOrders();
        closeAuthModal();
        prefillCheckoutAddress(true);
        showToast(`Logged in as ${state.user.name}`);
    } catch (err) {
        showToast(err.message);
    }
}

export async function loginDemoAdmin() {
    try {
        const data = await api("/api/auth/demo-admin", { method: "POST" });
        state.user = data.user;
        updateAuthUI();
        await loadOrders();
        closeAuthModal();
        prefillCheckoutAddress(true);
        showToast(`Logged in as ${state.user.name} (Admin)`);
    } catch (err) {
        showToast(err.message);
    }
}

export async function handleAuthSubmit(e) {
    e.preventDefault();
    const isSignup = state.authTab === "signup";
    const payload = {
        email: document.getElementById("auth-email").value.trim(),
        password: document.getElementById("auth-password").value
    };
    if (isSignup) {
        payload.name = document.getElementById("auth-name").value.trim();
        payload.phone = document.getElementById("auth-phone").value.trim();
    }

    try {
        const endpoint = isSignup ? "/api/auth/signup" : "/api/auth/login";
        const data = await api(endpoint, { method: "POST", body: JSON.stringify(payload) });
        state.user = data.user;
        updateAuthUI();
        await loadOrders();
        closeAuthModal();
        prefillCheckoutAddress(true);
        showToast(`Welcome, ${state.user.name}!`);
    } catch (err) {
        showToast(err.message);
    }
}

export async function handleSaveProfile(e) {
    e.preventDefault();
    const payload = {
        name: document.getElementById("prof-name").value.trim(),
        email: document.getElementById("prof-email").value.trim(),
        phone: document.getElementById("prof-phone").value.trim(),
        street: document.getElementById("prof-street").value.trim(),
        city: document.getElementById("prof-city").value.trim(),
        pin: document.getElementById("prof-pin").value.trim()
    };

    try {
        const data = await api("/api/auth/profile", { method: "PUT", body: JSON.stringify(payload) });
        state.user = data.user;
        updateAuthUI();
        prefillCheckoutAddress(true);
        closeAuthModal();
        showToast("Profile saved to database!");
    } catch (err) {
        showToast(err.message);
    }
}

export async function logoutUser() {
    try {
        await api("/api/auth/logout", { method: "POST" });
        state.user = null;
        updateAuthUI();
        await loadOrders();
        closeAuthModal();
        showToast("Logged out successfully");
    } catch (err) {
        showToast(err.message);
    }
}

export async function handleForgotPassword(e) {
    e.preventDefault();
    const email = (document.getElementById("forgot-email")?.value || "").trim();
    const resultEl = document.getElementById("forgot-result");
    try {
        const data = await api("/api/auth/forgot-password", {
            method: "POST",
            body: JSON.stringify({ email })
        });
        if (resultEl) {
            const devLink = data.devResetUrl
                ? `<div class="mt-2 p-2.5 rounded-lg bg-[#312E81]/20 border border-[#4F46E5]"><div class="text-[11px] text-[#6366F1] font-bold mb-1">Local Dev Reset Link:</div><a href="${escapeHTML(data.devResetUrl)}" class="underline break-all text-white">${escapeHTML(data.devResetUrl)}</a></div>`
                : "";
            resultEl.innerHTML = `<div class="p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 font-medium">${escapeHTML(data.message)}</div>${devLink}`;
        }
    } catch (err) {
        if (resultEl) resultEl.innerHTML = `<div class="text-red-600 dark:text-red-400">${escapeHTML(err.message)}</div>`;
    }
}

export function renderResetPasswordView() {
    const el = document.getElementById("reset-password-content");
    if (!el) return;
    const params = new URLSearchParams(window.location.search);
    const token = params.get("token") || "";
    if (!token) {
        el.innerHTML = `
            <h1 class="text-xl font-extrabold text-slate-900 dark:text-white mb-2">Invalid Reset Link</h1>
            <p class="text-sm text-slate-500 mb-4">This password reset link is missing a token.</p>
            <button onclick="navigate('home')" class="btn-primary font-bold px-5 py-2.5 rounded-full text-sm cursor-pointer">Return Home</button>`;
        return;
    }
    el.innerHTML = `
        <h1 class="text-2xl font-extrabold text-slate-900 dark:text-white mb-1">Set New Password</h1>
        <p class="text-xs text-slate-500 mb-5">Enter a new password (6+ characters) for your ShopEase account.</p>
        <form onsubmit="handleResetPasswordSubmit(event)" class="space-y-3.5">
            <input id="reset-token" type="hidden" value="${escapeHTML(token)}">
            <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-[#F1F5F9] mb-1">New Password</label>
                <input id="reset-new-password" required type="password" minlength="6" placeholder="At least 6 characters" class="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
            </div>
            <button type="submit" class="w-full btn-primary font-bold py-3 rounded-xl text-sm cursor-pointer">Update Password</button>
        </form>
        <div id="reset-result" class="mt-4 text-xs"></div>`;
}

export async function handleResetPasswordSubmit(e, navigate) {
    e.preventDefault();
    const token = document.getElementById("reset-token")?.value || "";
    const new_password = document.getElementById("reset-new-password")?.value || "";
    const resultEl = document.getElementById("reset-result");
    try {
        const data = await api("/api/auth/reset-password", {
            method: "POST",
            body: JSON.stringify({ token, new_password })
        });
        showToast(data.message || "Password updated!");
        if (navigate) navigate("home");
        switchAuthTab("login");
        openAuthModal();
    } catch (err) {
        if (resultEl) resultEl.innerHTML = `<div class="text-red-600 dark:text-red-400 font-medium">${escapeHTML(err.message)}</div>`;
    }
}

export function renderAuthModal() {
    const body = document.getElementById("auth-modal-body");
    if (!body) return;

    if (state.user) {
        const initial = state.user.name.charAt(0).toUpperCase();
        body.innerHTML = `
            <button onclick="closeAuthModal()" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-[#F1F5F9] dark:bg-[#1E293B] text-slate-900 dark:text-white font-bold text-sm cursor-pointer">✕</button>
            <div class="flex items-center gap-3.5 mb-5">
                <div class="w-14 h-14 rounded-2xl bg-gradient-to-br from-[#312E81] to-[#4F46E5] text-white text-2xl font-extrabold flex items-center justify-center shadow">${escapeHTML(initial)}</div>
                <div>
                    <h2 class="text-xl font-extrabold text-slate-900 dark:text-white flex items-center gap-2">${escapeHTML(state.user.name)}${isAdmin() ? `<span class="px-2 py-0.5 rounded-full bg-indigo-100 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300 text-[10px] font-extrabold tracking-wider">ADMIN</span>` : ""}</h2>
                    <p class="text-xs text-slate-500 dark:text-slate-400">${escapeHTML(state.user.email)}</p>
                </div>
            </div>
            <div class="grid grid-cols-2 gap-3 mb-5">
                <button onclick="closeAuthModal(); navigate('orders');" class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800 text-left hover:border-indigo-500 cursor-pointer">
                    <div class="text-xs text-slate-500 dark:text-slate-400">Orders</div>
                    <div class="text-lg font-extrabold text-slate-900 dark:text-white">${state.orders.length}</div>
                </button>
                <button onclick="closeAuthModal(); navigate('wishlist');" class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800/70 border border-slate-200 dark:border-slate-800 text-left hover:border-indigo-500 cursor-pointer">
                    <div class="text-xs text-slate-500 dark:text-slate-400">Wishlist</div>
                    <div class="text-lg font-extrabold text-slate-900 dark:text-white">${state.wishlist.length}</div>
                </button>
            </div>
            <form onsubmit="handleSaveProfile(event)" class="space-y-3">
                <h3 class="text-xs font-bold uppercase tracking-wider text-slate-500">Saved Delivery Details</h3>
                <div class="grid grid-cols-2 gap-2.5">
                    <input id="prof-name" required value="${escapeHTML(state.user.name)}" placeholder="Full Name" class="px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                    <input id="prof-phone" value="${escapeHTML(state.user.phone)}" placeholder="10-digit Phone" class="px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                </div>
                <input id="prof-email" required type="email" value="${escapeHTML(state.user.email)}" placeholder="Email" class="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                <input id="prof-street" value="${escapeHTML(state.user.street)}" placeholder="Street Address" class="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                <div class="grid grid-cols-2 gap-2.5">
                    <input id="prof-city" value="${escapeHTML(state.user.city)}" placeholder="City" class="px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                    <input id="prof-pin" value="${escapeHTML(state.user.pin)}" placeholder="Pincode" class="px-3 py-2 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                </div>
                <div class="flex gap-2.5 pt-2">
                    <button type="submit" class="flex-1 btn-primary font-semibold py-2.5 rounded-xl text-sm cursor-pointer">Save Changes</button>
                    <button type="button" onclick="logoutUser()" class="px-4 py-2.5 rounded-xl border border-[#EF4444]/40 text-red-600 dark:text-red-400 font-semibold text-sm cursor-pointer">Logout</button>
                </div>
            </form>`;
        return;
    }

    if (state.authTab === "forgot") {
        body.innerHTML = `
            <button onclick="closeAuthModal()" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-[#F1F5F9] dark:bg-[#1E293B] text-slate-900 dark:text-white font-bold text-sm cursor-pointer">✕</button>
            <div class="mb-5">
                <h2 class="text-2xl font-extrabold text-slate-900 dark:text-white">Reset Password</h2>
                <p class="text-slate-500 dark:text-slate-400 text-sm mt-1">Enter your email and we will send a password reset link.</p>
            </div>
            <form onsubmit="handleForgotPassword(event)" class="space-y-3.5">
                <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-[#F1F5F9] mb-1">Email Address</label>
                    <input id="forgot-email" required type="email" placeholder="you@example.com" class="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                </div>
                <button type="submit" class="w-full btn-primary font-bold py-3 rounded-xl text-sm cursor-pointer">Send Reset Link</button>
            </form>
            <div id="forgot-result" class="mt-4 text-xs"></div>
            <button onclick="switchAuthTab('login')" class="mt-4 w-full text-center text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer">← Back to Sign In</button>`;
        return;
    }

    const isSignup = state.authTab === "signup";
    body.innerHTML = `
        <button onclick="closeAuthModal()" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-[#F1F5F9] dark:bg-[#1E293B] text-slate-900 dark:text-white font-bold text-sm cursor-pointer">✕</button>
        <div class="mb-5">
            <h2 class="text-2xl font-extrabold text-slate-900 dark:text-white">${isSignup ? "Create Account" : "Welcome Back"}</h2>
            <p class="text-slate-500 dark:text-slate-400 text-sm mt-1">Accounts are stored securely.</p>
        </div>
        <div class="grid grid-cols-2 bg-[#F1F5F9] dark:bg-[#1E293B] p-1 rounded-xl mb-5 text-sm font-semibold">
            <button onclick="switchAuthTab('login')" class="py-2 rounded-lg transition cursor-pointer ${!isSignup ? "bg-white dark:bg-[#4F46E5] text-[#4F46E5] dark:text-white shadow-sm" : "text-slate-500 dark:text-slate-400"}">Login</button>
            <button onclick="switchAuthTab('signup')" class="py-2 rounded-lg transition cursor-pointer ${isSignup ? "bg-white dark:bg-[#4F46E5] text-[#4F46E5] dark:text-white shadow-sm" : "text-slate-500 dark:text-slate-400"}">Sign Up</button>
        </div>
        <form onsubmit="handleAuthSubmit(event)" class="space-y-3.5">
            ${isSignup ? `
                <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-[#F1F5F9] mb-1">Full Name</label>
                    <input id="auth-name" required type="text" placeholder="e.g. Priya Nair" class="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                </div>
                <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-[#F1F5F9] mb-1">Mobile Number</label>
                    <input id="auth-phone" type="tel" pattern="[0-9]{10}" placeholder="10-digit mobile number" class="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                </div>` : ""}
            <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-[#F1F5F9] mb-1">Email Address</label>
                <input id="auth-email" required type="email" placeholder="you@example.com" class="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
            </div>
            <div>
                <div class="flex items-center justify-between mb-1">
                    <label class="block text-xs font-semibold text-slate-600 dark:text-[#F1F5F9]">Password</label>
                    ${!isSignup ? `<button type="button" onclick="switchAuthTab('forgot')" class="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer">Forgot password?</button>` : ""}
                </div>
                <input id="auth-password" required type="password" minlength="4" placeholder="••••••••" class="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-200 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
            </div>
            <button type="submit" class="w-full btn-primary font-bold py-3 rounded-xl text-sm transition cursor-pointer">
                ${isSignup ? "Create Account" : "Sign In"}
            </button>
        </form>
        <div class="relative my-5 text-center">
            <div class="border-t border-slate-200 dark:border-slate-800"></div>
            <span class="bg-white dark:bg-[#111827] px-3 text-xs text-slate-500 relative -top-2.5">or test quickly</span>
        </div>
        <button onclick="loginDemoUser()" class="w-full py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-sm font-semibold text-slate-800 dark:text-slate-100 transition cursor-pointer">
            ⚡ 1-Click Demo User Login
        </button>
        ${config.demoAdminEnabled ? `
        <button onclick="loginDemoAdmin()" class="mt-2.5 w-full py-2.5 rounded-xl bg-indigo-50 dark:bg-indigo-950/50 border border-indigo-200 dark:border-indigo-800 hover:bg-indigo-600 text-indigo-700 dark:text-indigo-300 hover:text-white text-sm font-semibold transition cursor-pointer">
            🛡️ 1-Click Demo Admin Login
        </button>` : ""}`;
}
