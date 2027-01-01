import { api } from "./api.js";
import { config, state } from "./state.js";
import { escapeHTML, showToast, syncBodyScrollLock } from "./ui.js";
import { loadOrders } from "./orders.js";
import { clearCartState, mergeGuestCartAfterAuth, prefillCheckoutAddress, syncCartFromServer } from "./cart.js";
import {
    cancelGoogleOneTap,
    disableGoogleAutoSelect,
    initGoogleIdentity,
    isGoogleAuthEnabled,
    renderGoogleButton
} from "./googleAuth.js";

export function isAdmin() {
    return Boolean(state.user && state.user.role === "admin");
}

export function isSellerOrAdmin() {
    return Boolean(state.user && (state.user.role === "seller" || state.user.role === "admin"));
}

export function updateAuthUI() {
    const desktopBtn = document.getElementById("auth-btn-desktop");
    const checkoutHint = document.getElementById("checkout-login-hint");
    const deliverTo = document.getElementById("header-deliver-to");
    const locationText = document.getElementById("header-location-text");
    const navSellBtn = document.getElementById("nav-sell-btn");
    const navAdminBtn = document.getElementById("nav-admin-btn");
    const navBecomeSellerBtn = document.getElementById("nav-become-seller-btn");
    const subnavSellerDivider = document.getElementById("subnav-seller-divider");
    const footerSellBtn = document.getElementById("footer-sell-btn");

    const admin = isAdmin();
    const canSell = isSellerOrAdmin();
    const isCustomer = Boolean(state.user && (state.user.role || "customer") === "customer");
    if (navSellBtn) navSellBtn.classList.toggle("hidden", !canSell);
    if (navAdminBtn) navAdminBtn.classList.toggle("hidden", !canSell);
    if (navBecomeSellerBtn) navBecomeSellerBtn.classList.toggle("hidden", !isCustomer);
    if (subnavSellerDivider) {
        subnavSellerDivider.className = (canSell || isCustomer)
            ? "hidden sm:block h-4 w-px bg-black/10 dark:bg-white/12"
            : "hidden";
    }
    if (footerSellBtn) footerSellBtn.classList.toggle("hidden", !canSell);

    if (state.user) {
        const firstName = state.user.name.split(" ")[0];
        const roleBadge = admin
            ? `<span class="px-1.5 py-0.5 rounded bg-[#111114] text-white dark:bg-[#162036] dark:text-[#7FB0FA] dark:border dark:border-[#3B82F6]/28 text-[9px] font-extrabold tracking-wider">ADMIN</span>`
            : state.user.role === "seller"
                ? `<span class="px-1.5 py-0.5 rounded bg-emerald-500/15 text-[#0C831F] dark:text-[#22C55E] dark:border dark:border-[#22C55E]/30 text-[9px] font-extrabold tracking-wider">SELLER</span>`
                : "";
        if (desktopBtn) {
            desktopBtn.innerHTML = `<div class="text-[10px] font-medium text-[#4B5563] dark:text-[#A8A8B8]">Hello, ${escapeHTML(firstName)}</div><div class="text-xs font-bold text-[#111114] dark:text-[#F5F5F7] flex items-center gap-1.5"><span>Account</span>${roleBadge}</div>`;
        }
        if (checkoutHint) checkoutHint.textContent = `Signed in as ${firstName}`;
        if (deliverTo) deliverTo.textContent = `Deliver to ${firstName}`;
        if (locationText) {
            const loc = [state.user.city, state.user.pin].filter(Boolean).join(" ");
            locationText.textContent = loc || "Set location";
        }
    } else {
        if (desktopBtn) {
            desktopBtn.innerHTML = `<div class="text-[10px] font-medium text-[#4B5563] dark:text-[#A8A8B8]">Hello, Guest</div><div class="text-xs font-bold text-[#111114] dark:text-[#F5F5F7]">Account</div>`;
        }
        if (checkoutHint) checkoutHint.textContent = "Login to auto-fill";
        if (deliverTo) deliverTo.textContent = "Deliver to Guest";
        if (locationText) locationText.textContent = "Set location";
    }
}

export async function loadSessionUser() {
    const data = await api("/api/auth/me");
    state.user = data.user;
    updateAuthUI();
    if (state.user) {
        await syncCartFromServer();
    }
}

export function openAuthModal() {
    renderAuthModal();
    document.getElementById("auth-modal")?.classList.remove("hidden");
    syncBodyScrollLock();
}

const resetOtpState = {
    step: 1,
    email: "",
    otp: "",
    expiresAt: 0,
    resendAt: 0,
    timerId: null,
    error: "",
    busy: false,
    loginPrefillEmail: "",
    loginSuccessBanner: ""
};

function clearResetOtpTimer() {
    if (resetOtpState.timerId) {
        clearInterval(resetOtpState.timerId);
        resetOtpState.timerId = null;
    }
}

function formatMMSS(totalSeconds) {
    const secs = Math.max(0, Math.floor(totalSeconds));
    const m = String(Math.floor(secs / 60)).padStart(2, "0");
    const s = String(secs % 60).padStart(2, "0");
    return `${m}:${s}`;
}

function updateResetOtpTimers() {
    const expEl = document.getElementById("otp-expiry-countdown");
    const resendBtn = document.getElementById("otp-resend-btn");
    const now = Date.now();
    if (expEl && resetOtpState.expiresAt) {
        const rem = Math.max(0, Math.ceil((resetOtpState.expiresAt - now) / 1000));
        expEl.textContent = rem > 0 ? `Code expires in ${formatMMSS(rem)}` : "Code expired — request a new OTP";
        expEl.classList.toggle("text-red-600", rem === 0);
        expEl.classList.toggle("dark:text-red-400", rem === 0);
    }
    if (resendBtn) {
        const wait = Math.max(0, Math.ceil((resetOtpState.resendAt - now) / 1000));
        if (wait > 0) {
            resendBtn.disabled = true;
            resendBtn.textContent = `Resend in ${wait}s`;
            resendBtn.classList.add("opacity-50", "cursor-not-allowed");
        } else {
            resendBtn.disabled = false;
            resendBtn.textContent = "Resend OTP";
            resendBtn.classList.remove("opacity-50", "cursor-not-allowed");
        }
    }
}

function startResetOtpTimer() {
    clearResetOtpTimer();
    updateResetOtpTimers();
    resetOtpState.timerId = setInterval(updateResetOtpTimers, 1000);
}

function getOtpInputValue() {
    return Array.from(document.querySelectorAll(".otp-digit-input"))
        .map((el) => (el.value || "").replace(/\D/g, ""))
        .join("")
        .slice(0, 6);
}

export function wireOtpDigitInputs() {
    const boxes = Array.from(document.querySelectorAll(".otp-digit-input"));
    if (!boxes.length) return;
    boxes.forEach((box, idx) => {
        box.addEventListener("input", () => {
            const digits = (box.value || "").replace(/\D/g, "");
            if (digits.length > 1) {
                digits.slice(0, boxes.length).split("").forEach((ch, j) => {
                    if (boxes[j]) boxes[j].value = ch;
                });
                boxes[Math.min(digits.length, boxes.length) - 1]?.focus();
                resetOtpState.otp = getOtpInputValue();
                return;
            }
            box.value = digits.slice(0, 1);
            resetOtpState.otp = getOtpInputValue();
            if (box.value && idx < boxes.length - 1) {
                boxes[idx + 1].focus();
            }
        });
        box.addEventListener("keydown", (e) => {
            if (e.key === "Backspace" && !box.value && idx > 0) {
                boxes[idx - 1].value = "";
                boxes[idx - 1].focus();
                resetOtpState.otp = getOtpInputValue();
            } else if (e.key === "ArrowLeft" && idx > 0) {
                boxes[idx - 1].focus();
            } else if (e.key === "ArrowRight" && idx < boxes.length - 1) {
                boxes[idx + 1].focus();
            }
        });
        box.addEventListener("paste", (e) => {
            const pasted = (e.clipboardData?.getData("text") || "").replace(/\D/g, "").slice(0, 6);
            if (!pasted) return;
            e.preventDefault();
            pasted.split("").forEach((ch, j) => {
                if (boxes[j]) boxes[j].value = ch;
            });
            resetOtpState.otp = getOtpInputValue();
            boxes[Math.min(pasted.length, boxes.length) - 1]?.focus();
        });
    });
}

export function togglePasswordVisibility(inputId, btn) {
    const input = document.getElementById(inputId);
    if (!input) return;
    const show = input.type === "password";
    input.type = show ? "text" : "password";
    if (btn) {
        btn.setAttribute("aria-label", show ? "Hide password" : "Show password");
        btn.textContent = show ? "Hide" : "Show";
    }
}

export function resetForgotOtpFlow(step = 1) {
    resetOtpState.step = step;
    resetOtpState.error = "";
    resetOtpState.busy = false;
    if (step === 1) {
        clearResetOtpTimer();
        resetOtpState.otp = "";
    }
    renderAuthModal();
}

export function closeAuthModal() {
    clearResetOtpTimer();
    document.getElementById("auth-modal")?.classList.add("hidden");
    syncBodyScrollLock();
}

export function closeSellerApplyModal() {
    document.getElementById("seller-apply-modal")?.classList.add("hidden");
    syncBodyScrollLock();
}

export async function openSellerApplyModal() {
    if (!state.user) {
        openAuthModal();
        showToast("Sign in to apply as a seller");
        return;
    }
    const modal = document.getElementById("seller-apply-modal");
    const body = document.getElementById("seller-apply-modal-body");
    if (!modal || !body) return;
    body.innerHTML = `<div class="text-sm text-[#3F3F4A] dark:text-[#9A9AA6] py-6 text-center">Loading seller status...</div>`;
    modal.classList.remove("hidden");
    syncBodyScrollLock();

    try {
        const data = await api("/api/seller/status");
        const p = data.profile;
        const statusBanner = p
            ? p.status === "pending"
                ? `<div class="mb-4 p-3 rounded-xl bg-amber-500/12 border border-amber-500/25 text-xs text-amber-700 dark:text-amber-400 font-semibold">Pending Approval — Your application for <strong>${escapeHTML(p.store_name)}</strong> is awaiting founder review.</div>`
                : p.status === "rejected"
                    ? `<div class="mb-4 p-3 rounded-xl bg-red-500/12 border border-red-500/25 text-xs text-red-600 dark:text-red-400 font-semibold">Application Rejected — You can update your details below and re-apply.</div>`
                    : p.status === "suspended"
                        ? `<div class="mb-4 p-3 rounded-xl bg-red-500/12 border border-red-500/25 text-xs text-red-600 dark:text-red-400 font-semibold">Store Suspended — Contact support@shopease.com for review.</div>`
                        : `<div class="mb-4 p-3 rounded-xl bg-emerald-500/12 border border-emerald-500/25 text-xs text-[#0C831F] dark:text-[#22C55E] font-semibold">Approved — Your store <strong>${escapeHTML(p.store_name)}</strong> is active.</div>`
            : "";

        const rawExistingFssai = String(p?.fssai_number || "").trim();
        const maskedFssai = rawExistingFssai
            ? (rawExistingFssai.length >= 4 ? `••••••••••${rawExistingFssai.slice(-4)}` : "On file")
            : "";
        const fssaiStatusNote = p
            ? `<div class="mb-4 px-3 py-2 rounded-xl bg-[#EFEFF2]/50 dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] text-[11px] text-slate-600 dark:text-[#F5F5F7]">
                    Groceries Seller: <strong>${p.sells_groceries ? "Yes" : "No"}</strong> • FSSAI License: <strong>${maskedFssai ? escapeHTML(maskedFssai) : "Not provided"}</strong>
               </div>`
            : "";
        const sellsGroceriesChecked = p ? Boolean(p.sells_groceries) : true;

        body.innerHTML = `
            <button onclick="closeSellerApplyModal()" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-[#EFEFF2] dark:bg-[#1B1B21] text-[#111114] dark:text-[#F5F5F7] flex items-center justify-center cursor-pointer"><svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg></button>
            <h2 class="text-xl font-extrabold text-[#111114] dark:text-white">Become a Seller</h2>
            <p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6] mt-1 mb-4">List your grocery and household products on ShopEase (10% platform commission on completed sales).</p>
            ${statusBanner}
            ${fssaiStatusNote}
            ${p && p.status === "approved" ? `
                <button onclick="closeSellerApplyModal(); navigate('admin');" class="w-full btn-wine font-bold py-3 rounded-xl text-sm cursor-pointer">Open Seller Hub →</button>
            ` : `
            <form onsubmit="handleSellerApplySubmit(event)" class="space-y-3">
                <div>
                    <label for="seller-store-name" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Store Name *</label>
                    <input id="seller-store-name" required value="${escapeHTML(p?.store_name || "")}" placeholder="e.g. Fresh Mart Groceries" class="w-full px-3.5 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                </div>
                <div>
                    <label for="seller-store-desc" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Business Description</label>
                    <textarea id="seller-store-desc" rows="2" placeholder="Tell buyers what you sell..." class="w-full px-3.5 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">${escapeHTML(p?.description || "")}</textarea>
                </div>
                <div>
                    <label for="seller-phone" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Contact Phone *</label>
                    <input id="seller-phone" required value="${escapeHTML(p?.phone || state.user.phone || "")}" placeholder="10-digit mobile number" class="w-full px-3.5 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                </div>
                <div>
                    <label for="seller-pickup-address" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Business / Pickup Address *</label>
                    <input id="seller-pickup-address" required value="${escapeHTML(p?.pickup_address || [state.user.street, state.user.city, state.user.pin].filter(Boolean).join(", "))}" placeholder="Street, City, Pincode" class="w-full px-3.5 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                </div>
                <label for="seller-sells-groceries" class="flex items-center gap-2 px-3 py-2.5 rounded-xl bg-[#EFEFF2]/50 dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] text-xs font-semibold text-[#111114] dark:text-[#F5F5F7] cursor-pointer">
                    <input id="seller-sells-groceries" type="checkbox" ${sellsGroceriesChecked ? "checked" : ""} class="accent-[#111114] dark:accent-[#2563EB] w-4 h-4 rounded">
                    <span>I sell groceries / food items</span>
                </label>
                <div>
                    <label for="seller-fssai-number" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">FSSAI License Number (14 digits)</label>
                    <input id="seller-fssai-number" type="text" inputmode="numeric" maxlength="14" value="${escapeHTML(rawExistingFssai)}" placeholder="e.g. 12345678901234" class="w-full px-3.5 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm font-mono outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                    <p class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6] mt-1">Optional for household-only sellers; 14 digits required if entered.</p>
                </div>
                <button type="submit" class="w-full btn-wine font-bold py-3 rounded-xl text-sm cursor-pointer">${p ? "Update Application" : "Submit Seller Application"}</button>
            </form>`}`;
    } catch (err) {
        body.innerHTML = `<div class="text-sm text-red-600 dark:text-red-400">${escapeHTML(err.message)}</div>`;
    }
}

export async function handleSellerApplySubmit(e) {
    e.preventDefault();
    const rawFssai = (document.getElementById("seller-fssai-number")?.value || "").trim();
    const cleanFssai = rawFssai.replace(/[\s-]+/g, "");
    if (cleanFssai && !/^\d{14}$/.test(cleanFssai)) {
        showToast("FSSAI License Number must be exactly 14 digits.");
        return;
    }
    const payload = {
        store_name: document.getElementById("seller-store-name").value.trim(),
        description: document.getElementById("seller-store-desc").value.trim(),
        phone: document.getElementById("seller-phone").value.trim(),
        pickup_address: document.getElementById("seller-pickup-address").value.trim(),
        sells_groceries: Boolean(document.getElementById("seller-sells-groceries")?.checked),
        fssai_number: cleanFssai
    };
    try {
        await api("/api/seller/apply", { method: "POST", body: JSON.stringify(payload) });
        showToast("Seller application submitted! Pending admin approval.");
        openSellerApplyModal();
    } catch (err) {
        showToast(err.message);
    }
}

export function switchAuthTab(tab) {
    if (tab === "forgot") {
        const typedEmail = (document.getElementById("auth-email")?.value || "").trim();
        resetOtpState.email = typedEmail || resetOtpState.email || "";
        resetOtpState.step = 1;
        resetOtpState.otp = "";
        resetOtpState.error = "";
        resetOtpState.busy = false;
        clearResetOtpTimer();
    } else {
        clearResetOtpTimer();
        if (tab !== "login") resetOtpState.loginSuccessBanner = "";
    }
    state.authTab = tab;
    renderAuthModal();
}

export async function loginDemoUser() {
    try {
        const data = await api("/api/auth/demo", { method: "POST" });
        state.user = data.user;
        cancelGoogleOneTap();
        updateAuthUI();
        await Promise.all([loadOrders(), mergeGuestCartAfterAuth()]);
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
        cancelGoogleOneTap();
        updateAuthUI();
        await Promise.all([loadOrders(), mergeGuestCartAfterAuth()]);
        closeAuthModal();
        prefillCheckoutAddress(true);
        showToast(`Logged in as ${state.user.name} (Admin)`);
    } catch (err) {
        showToast(err.message);
    }
}

export async function handleGoogleCredential(credential) {
    try {
        const data = await api("/api/auth/google", {
            method: "POST",
            body: JSON.stringify({ credential })
        });
        state.user = data.user;
        cancelGoogleOneTap();
        updateAuthUI();
        await Promise.all([loadOrders(), mergeGuestCartAfterAuth()]);
        closeAuthModal();
        prefillCheckoutAddress(true);
        showToast(data.is_new_user ? `Welcome to ShopEase, ${state.user.name}!` : "Signed in with Google");
    } catch (err) {
        const errBox = document.getElementById("google-auth-error");
        if (errBox) {
            errBox.textContent = err.message || "Google Sign-In failed.";
            errBox.classList.remove("hidden");
        }
        showToast(err.message || "Google Sign-In failed");
    }
}

export function setupGoogleAuthCallbacks() {
    return initGoogleIdentity({
        onCredential: handleGoogleCredential,
        onError: (err) => showToast(err?.message || "Google Sign-In failed")
    });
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
        cancelGoogleOneTap();
        updateAuthUI();
        await Promise.all([loadOrders(), mergeGuestCartAfterAuth()]);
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
        disableGoogleAutoSelect();
        clearCartState();
        updateAuthUI();
        await loadOrders();
        closeAuthModal();
        showToast("Logged out successfully");
    } catch (err) {
        showToast(err.message);
    }
}

export async function handleForgotPassword(e) {
    if (e) e.preventDefault();
    const emailInput = document.getElementById("forgot-email");
    const email = ((emailInput ? emailInput.value : resetOtpState.email) || "").trim().toLowerCase();
    if (!email) {
        resetOtpState.error = "Please enter your registered email address.";
        renderAuthModal();
        return;
    }
    resetOtpState.email = email;
    resetOtpState.error = "";
    resetOtpState.busy = true;
    renderAuthModal();

    try {
        const data = await api("/api/auth/forgot-password", {
            method: "POST",
            body: JSON.stringify({ email })
        });
        resetOtpState.busy = false;
        resetOtpState.step = 2;
        resetOtpState.otp = "";
        resetOtpState.expiresAt = Date.now() + ((data.expires_in || 600) * 1000);
        resetOtpState.resendAt = Date.now() + ((data.resend_after || 60) * 1000);
        renderAuthModal();
        startResetOtpTimer();
        showToast(data.message || "6-digit OTP sent to your email");
        setTimeout(() => document.querySelector(".otp-digit-input")?.focus(), 40);
    } catch (err) {
        resetOtpState.busy = false;
        resetOtpState.error = err.message || "Failed to send OTP email.";
        renderAuthModal();
    }
}

export async function handleVerifyResetOtp(e) {
    if (e) e.preventDefault();
    const otp = getOtpInputValue();
    resetOtpState.otp = otp;
    if (otp.length !== 6) {
        resetOtpState.error = "Please enter all 6 digits of the verification code.";
        renderAuthModal();
        setTimeout(() => document.querySelector(".otp-digit-input")?.focus(), 40);
        return;
    }
    resetOtpState.error = "";
    resetOtpState.busy = true;
    renderAuthModal();

    try {
        await api("/api/auth/verify-reset-otp", {
            method: "POST",
            body: JSON.stringify({ email: resetOtpState.email, otp })
        });
        resetOtpState.busy = false;
        resetOtpState.step = 3;
        clearResetOtpTimer();
        renderAuthModal();
        setTimeout(() => document.getElementById("reset-new-password")?.focus(), 40);
    } catch (err) {
        resetOtpState.busy = false;
        resetOtpState.error = err.message || "Invalid OTP code.";
        renderAuthModal();
        setTimeout(() => document.querySelector(".otp-digit-input")?.focus(), 40);
    }
}

export async function handleResendResetOtp() {
    if (resetOtpState.busy || Date.now() < resetOtpState.resendAt) return;
    resetOtpState.error = "";
    resetOtpState.busy = true;
    renderAuthModal();
    try {
        const data = await api("/api/auth/forgot-password", {
            method: "POST",
            body: JSON.stringify({ email: resetOtpState.email })
        });
        resetOtpState.busy = false;
        resetOtpState.otp = "";
        resetOtpState.expiresAt = Date.now() + ((data.expires_in || 600) * 1000);
        resetOtpState.resendAt = Date.now() + ((data.resend_after || 60) * 1000);
        renderAuthModal();
        startResetOtpTimer();
        showToast("A new 6-digit OTP has been sent.");
        setTimeout(() => document.querySelector(".otp-digit-input")?.focus(), 40);
    } catch (err) {
        resetOtpState.busy = false;
        resetOtpState.error = err.message || "Unable to resend OTP right now.";
        renderAuthModal();
        startResetOtpTimer();
    }
}

export function renderResetPasswordView() {
    const el = document.getElementById("reset-password-content");
    if (!el) return;
    el.innerHTML = `
        <h1 class="text-2xl font-extrabold text-[#111114] dark:text-white mb-1">Reset Password</h1>
        <p class="text-sm text-[#3F3F4A] dark:text-[#9A9AA6] mb-5">We now use a quick 6-digit email OTP to verify your identity and update your password.</p>
        <button type="button" onclick="switchAuthTab('forgot'); openAuthModal();" class="w-full min-h-[44px] btn-wine font-bold py-3 rounded-xl text-sm cursor-pointer">Open Password Reset OTP</button>
        <button type="button" onclick="navigate('home')" class="mt-3 w-full text-center text-xs font-semibold text-[#2563EB] dark:text-[#8AB4F8] hover:underline cursor-pointer">← Return Home</button>`;
}

export async function handleResetPasswordSubmit(e, navigate) {
    e.preventDefault();
    const new_password = document.getElementById("reset-new-password")?.value || "";
    const confirm_password = document.getElementById("reset-confirm-password")?.value || "";

    if (new_password.length < 6) {
        resetOtpState.error = "New password must be at least 6 characters.";
        renderAuthModal();
        return;
    }
    if (new_password !== confirm_password) {
        resetOtpState.error = "Passwords do not match.";
        renderAuthModal();
        return;
    }

    resetOtpState.error = "";
    resetOtpState.busy = true;
    renderAuthModal();
    try {
        const data = await api("/api/auth/reset-password", {
            method: "POST",
            body: JSON.stringify({
                email: resetOtpState.email,
                otp: resetOtpState.otp,
                new_password
            })
        });
        const emailDone = resetOtpState.email;
        clearResetOtpTimer();
        resetOtpState.busy = false;
        resetOtpState.step = 1;
        resetOtpState.otp = "";
        resetOtpState.loginPrefillEmail = emailDone;
        resetOtpState.loginSuccessBanner = data.message || "Password updated successfully. You can now sign in.";
        showToast(resetOtpState.loginSuccessBanner);
        if (navigate) navigate("home");
        state.authTab = "login";
        renderAuthModal();
        setTimeout(() => {
            const pwEl = document.getElementById("auth-password");
            if (pwEl) {
                pwEl.value = "";
                pwEl.focus();
            }
        }, 50);
    } catch (err) {
        resetOtpState.busy = false;
        resetOtpState.error = err.message || "Failed to update password.";
        renderAuthModal();
    }
}

export function renderAuthModal() {
    const body = document.getElementById("auth-modal-body");
    if (!body) return;

    if (state.user) {
        const initial = state.user.name.charAt(0).toUpperCase();
        body.innerHTML = `
            <button onclick="closeAuthModal()" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-[#EFEFF2] dark:bg-[#1B1B21] text-[#111114] dark:text-[#F5F5F7] flex items-center justify-center cursor-pointer"><svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg></button>
            <div class="flex items-center gap-3.5 mb-5">
                <div class="w-14 h-14 rounded-2xl bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12 text-2xl font-extrabold flex items-center justify-center">${escapeHTML(initial)}</div>
                <div>
                    <h2 class="text-xl font-extrabold text-[#111114] dark:text-white flex items-center gap-2">${escapeHTML(state.user.name)}${isAdmin() ? `<span class="px-2 py-0.5 rounded-full bg-[#111114] text-white dark:bg-[#162036] dark:text-[#7FB0FA] dark:border dark:border-[#3B82F6]/28 text-[10px] font-extrabold tracking-wider">ADMIN</span>` : ""}</h2>
                    <p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">${escapeHTML(state.user.email)}</p>
                </div>
            </div>
            <div class="grid grid-cols-2 gap-3 mb-5">
                <button onclick="closeAuthModal(); navigate('orders');" class="p-3 rounded-xl bg-[#EFEFF2]/60 dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] text-left hover:border-black/25 dark:hover:border-white/25 cursor-pointer">
                    <div class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">Orders</div>
                    <div class="text-lg font-extrabold text-[#111114] dark:text-white">${state.orders.length}</div>
                </button>
                <button onclick="closeAuthModal(); navigate('wishlist');" class="p-3 rounded-xl bg-[#EFEFF2]/60 dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] text-left hover:border-black/25 dark:hover:border-white/25 cursor-pointer">
                    <div class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">Wishlist</div>
                    <div class="text-lg font-extrabold text-[#111114] dark:text-white">${state.wishlist.length}</div>
                </button>
            </div>
            ${(state.user.role || "customer") === "customer" ? `
            <button type="button" onclick="closeAuthModal(); openSellerApplyModal();" class="mb-4 w-full py-2.5 rounded-xl bg-black/[0.04] dark:bg-[#162036] border border-black/[0.12] dark:border-[#3B82F6]/28 hover:bg-[#111114] dark:hover:bg-[#1D4ED8] text-[#111114] dark:text-[#7FB0FA] hover:text-white text-xs font-bold transition cursor-pointer">
                <span class="inline-flex items-center gap-2"><svg class="w-5 h-5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M13.5 21v-7.5a.75.75 0 0 1 .75-.75h3a.75.75 0 0 1 .75.75V21m-4.5 0H2.36m11.14 0H18m0 0h3.64m-1.39 0V9.349M3.75 21V9.349m0 0a3.001 3.001 0 0 0 3.75-.615A2.993 2.993 0 0 0 9.75 9.75c.896 0 1.7-.393 2.25-1.016a2.993 2.993 0 0 0 2.25 1.016c.896 0 1.7-.393 2.25-1.015a3.001 3.001 0 0 0 3.75.614m-16.5 0a3.004 3.004 0 0 1-.621-4.72l1.189-1.19A1.5 1.5 0 0 1 5.378 3h13.243a1.5 1.5 0 0 1 1.06.44l1.19 1.189a3 3 0 0 1-.621 4.72M6.75 18h3.75a.75.75 0 0 0 .75-.75V13.5a.75.75 0 0 0-.75-.75H6.75a.75.75 0 0 0-.75.75v3.75c0 .414.336.75.75.75Z"/></svg>Become a Seller on ShopEase</span>
            </button>` : ""}
            <form onsubmit="handleSaveProfile(event)" class="space-y-3">
                <h3 class="text-xs font-bold uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6]">Saved Delivery Details</h3>
                <div class="grid grid-cols-2 gap-2.5">
                    <div>
                        <label for="prof-name" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Full Name *</label>
                        <input id="prof-name" required value="${escapeHTML(state.user.name)}" placeholder="Full Name" class="w-full px-3 py-2 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                    </div>
                    <div>
                        <label for="prof-phone" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Phone Number</label>
                        <input id="prof-phone" value="${escapeHTML(state.user.phone)}" placeholder="10-digit Phone" class="w-full px-3 py-2 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                    </div>
                </div>
                <div>
                    <label for="prof-email" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Email *</label>
                    <input id="prof-email" required type="email" value="${escapeHTML(state.user.email)}" placeholder="Email" class="w-full px-3 py-2 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                </div>
                <div>
                    <label for="prof-street" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Street Address</label>
                    <input id="prof-street" value="${escapeHTML(state.user.street)}" placeholder="Street Address" class="w-full px-3 py-2 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                </div>
                <div class="grid grid-cols-2 gap-2.5">
                    <div>
                        <label for="prof-city" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">City</label>
                        <input id="prof-city" value="${escapeHTML(state.user.city)}" placeholder="City" class="w-full px-3 py-2 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                    </div>
                    <div>
                        <label for="prof-pin" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Pincode</label>
                        <input id="prof-pin" value="${escapeHTML(state.user.pin)}" placeholder="Pincode" class="w-full px-3 py-2 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                    </div>
                </div>
                <div class="flex gap-2.5 pt-2">
                    <button type="submit" class="flex-1 btn-wine font-semibold py-2.5 rounded-xl text-sm cursor-pointer">Save Changes</button>
                    <button type="button" onclick="logoutUser()" class="px-4 py-2.5 rounded-xl border border-red-500/25 text-red-600 dark:text-red-400 font-semibold text-sm cursor-pointer">Logout</button>
                </div>
            </form>`;
        return;
    }

    if (state.authTab === "forgot") {
        const errHtml = resetOtpState.error
            ? `<div role="alert" class="mb-3.5 rounded-xl border border-red-500/30 bg-red-500/12 px-3.5 py-2.5 text-xs font-medium text-red-600 dark:text-red-400">${escapeHTML(resetOtpState.error)}</div>`
            : "";
        const stepPills = [1, 2, 3].map((n) => `
            <span class="h-1.5 flex-1 rounded-full ${n <= resetOtpState.step ? "bg-[#111114] dark:bg-[#1D4ED8]" : "bg-black/[0.09] dark:bg-white/[0.1]"}"></span>
        `).join("");

        let stepHtml = "";
        if (resetOtpState.step === 1) {
            stepHtml = `
                <div class="mb-4">
                    <h2 class="text-2xl font-extrabold text-[#111114] dark:text-white">Reset Password</h2>
                    <p class="text-[#3F3F4A] dark:text-[#9A9AA6] text-sm mt-1">Enter your registered email and we'll send a 6-digit verification code.</p>
                </div>
                <div class="flex gap-1.5 mb-5">${stepPills}</div>
                ${errHtml}
                <form onsubmit="handleForgotPassword(event)" class="space-y-3.5">
                    <div>
                        <label for="forgot-email" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Email Address</label>
                        <input id="forgot-email" required type="email" value="${escapeHTML(resetOtpState.email)}" placeholder="you@example.com" class="w-full min-h-[44px] px-3.5 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm text-[#111114] dark:text-white outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                    </div>
                    <button type="submit" ${resetOtpState.busy ? "disabled" : ""} class="w-full min-h-[44px] btn-wine font-bold py-3 rounded-xl text-sm cursor-pointer flex items-center justify-center gap-2 ${resetOtpState.busy ? "opacity-75 cursor-not-allowed" : ""}">
                        ${resetOtpState.busy ? `<span class="media-spinner" style="width:16px;height:16px;border-width:2px;"></span><span>Sending OTP...</span>` : "Send OTP"}
                    </button>
                </form>`;
        } else if (resetOtpState.step === 2) {
            const digits = resetOtpState.otp.padEnd(6, " ").split("");
            stepHtml = `
                <div class="mb-4">
                    <h2 class="text-2xl font-extrabold text-[#111114] dark:text-white">Enter Verification Code</h2>
                    <p class="text-[#3F3F4A] dark:text-[#9A9AA6] text-sm mt-1">Enter the 6-digit code sent to <strong class="text-[#111114] dark:text-white break-all">${escapeHTML(resetOtpState.email)}</strong>. <button type="button" onclick="resetForgotOtpFlow(1)" class="text-[#2563EB] dark:text-[#8AB4F8] font-semibold hover:underline cursor-pointer">Change email</button></p>
                </div>
                <div class="flex gap-1.5 mb-5">${stepPills}</div>
                ${errHtml}
                <form onsubmit="handleVerifyResetOtp(event)" class="space-y-4">
                    <div class="grid grid-cols-6 gap-2" aria-label="6-digit OTP code">
                        ${digits.map((ch, idx) => `
                            <input type="text" inputmode="numeric" pattern="[0-9]*" autocomplete="${idx === 0 ? "one-time-code" : "off"}" maxlength="1" value="${ch.trim()}" aria-label="OTP digit ${idx + 1}" class="otp-digit-input w-full h-12 rounded-xl border border-black/[0.09] dark:border-white/[0.12] bg-white dark:bg-[#1B1B21] text-center font-mono text-lg font-extrabold text-[#111114] dark:text-white outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70 focus:ring-2 focus:ring-[#2563EB] dark:ring-[#2563EB]/60/30">
                        `).join("")}
                    </div>
                    <div class="flex items-center justify-between text-xs">
                        <span id="otp-expiry-countdown" class="text-[#3F3F4A] dark:text-[#9A9AA6] font-medium tabular-nums">Code expires in 10:00</span>
                        <button id="otp-resend-btn" type="button" onclick="handleResendResetOtp()" class="font-bold text-[#2563EB] dark:text-[#8AB4F8] hover:underline cursor-pointer">Resend OTP</button>
                    </div>
                    <button type="submit" ${resetOtpState.busy ? "disabled" : ""} class="w-full min-h-[44px] btn-wine font-bold py-3 rounded-xl text-sm cursor-pointer flex items-center justify-center gap-2 ${resetOtpState.busy ? "opacity-75 cursor-not-allowed" : ""}">
                        ${resetOtpState.busy ? `<span class="media-spinner" style="width:16px;height:16px;border-width:2px;"></span><span>Verifying...</span>` : "Verify Code"}
                    </button>
                </form>`;
        } else {
            stepHtml = `
                <div class="mb-4">
                    <h2 class="text-2xl font-extrabold text-[#111114] dark:text-white">Create New Password</h2>
                    <p class="text-[#3F3F4A] dark:text-[#9A9AA6] text-sm mt-1">Code verified for <strong class="text-[#111114] dark:text-white break-all">${escapeHTML(resetOtpState.email)}</strong>. Set a strong new password.</p>
                </div>
                <div class="flex gap-1.5 mb-5">${stepPills}</div>
                ${errHtml}
                <form onsubmit="handleResetPasswordSubmit(event)" class="space-y-3.5">
                    <div>
                        <label for="reset-new-password" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">New Password</label>
                        <div class="relative">
                            <input id="reset-new-password" required type="password" minlength="6" placeholder="At least 6 characters" class="w-full min-h-[44px] pl-3.5 pr-16 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm text-[#111114] dark:text-white outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                            <button type="button" onclick="togglePasswordVisibility('reset-new-password', this)" aria-label="Show password" class="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] px-2 text-xs font-bold text-[#2563EB] dark:text-[#8AB4F8] cursor-pointer">Show</button>
                        </div>
                    </div>
                    <div>
                        <label for="reset-confirm-password" class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Confirm New Password</label>
                        <div class="relative">
                            <input id="reset-confirm-password" required type="password" minlength="6" placeholder="Re-enter new password" class="w-full min-h-[44px] pl-3.5 pr-16 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm text-[#111114] dark:text-white outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                            <button type="button" onclick="togglePasswordVisibility('reset-confirm-password', this)" aria-label="Show password" class="absolute right-2 top-1/2 -translate-y-1/2 min-h-[34px] px-2 text-xs font-bold text-[#2563EB] dark:text-[#8AB4F8] cursor-pointer">Show</button>
                        </div>
                    </div>
                    <button type="submit" ${resetOtpState.busy ? "disabled" : ""} class="w-full min-h-[44px] btn-wine font-bold py-3 rounded-xl text-sm cursor-pointer flex items-center justify-center gap-2 ${resetOtpState.busy ? "opacity-75 cursor-not-allowed" : ""}">
                        ${resetOtpState.busy ? `<span class="media-spinner" style="width:16px;height:16px;border-width:2px;"></span><span>Updating...</span>` : "Reset Password"}
                    </button>
                </form>`;
        }

        body.innerHTML = `
            <button onclick="closeAuthModal()" aria-label="Close modal" class="absolute top-4 right-4 w-9 h-9 rounded-full bg-[#EFEFF2] dark:bg-[#1B1B21] text-[#111114] dark:text-white font-bold text-sm flex items-center justify-center cursor-pointer"><svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg></button>
            ${stepHtml}
            <button type="button" onclick="switchAuthTab('login')" class="mt-4 w-full min-h-[36px] text-center text-xs font-semibold text-[#2563EB] dark:text-[#8AB4F8] hover:underline cursor-pointer">← Back to Sign In</button>`;

        if (resetOtpState.step === 2) {
            wireOtpDigitInputs();
            if (resetOtpState.expiresAt) startResetOtpTimer();
        }
        return;
    }

    const isSignup = state.authTab === "signup";
    const loginBanner = !isSignup && resetOtpState.loginSuccessBanner
        ? `<div role="status" class="mb-4 rounded-xl border border-emerald-500/25 bg-emerald-500/12 px-3.5 py-2.5 text-xs font-semibold text-[#0C831F] dark:text-[#22C55E]">${escapeHTML(resetOtpState.loginSuccessBanner)}</div>`
        : "";
    const prefillEmail = !isSignup ? (resetOtpState.loginPrefillEmail || "") : "";
    body.innerHTML = `
        <button onclick="closeAuthModal()" aria-label="Close modal" class="absolute top-4 right-4 w-9 h-9 rounded-full bg-[#EFEFF2] dark:bg-[#1B1B21] text-[#111114] dark:text-white font-bold text-sm flex items-center justify-center cursor-pointer"><svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg></button>
        <div class="mb-5">
            <h2 class="text-2xl font-extrabold text-[#111114] dark:text-white">${isSignup ? "Create Account" : "Welcome Back"}</h2>
            <p class="text-[#3F3F4A] dark:text-[#9A9AA6] text-sm mt-1">Accounts are stored securely.</p>
        </div>
        ${loginBanner}
        <div class="grid grid-cols-2 bg-[#EFEFF2] dark:bg-[#1B1B21] p-1 rounded-xl mb-5 text-sm font-semibold">
            <button onclick="switchAuthTab('login')" class="py-2 rounded-lg transition cursor-pointer ${!isSignup ? "bg-white dark:bg-[#162036] text-[#111114] dark:text-[#7FB0FA] dark:border dark:border-[#3B82F6]/28 shadow-sm" : "text-[#3F3F4A] dark:text-[#9A9AA6]"}">Login</button>
            <button onclick="switchAuthTab('signup')" class="py-2 rounded-lg transition cursor-pointer ${isSignup ? "bg-white dark:bg-[#162036] text-[#111114] dark:text-[#7FB0FA] dark:border dark:border-[#3B82F6]/28 shadow-sm" : "text-[#3F3F4A] dark:text-[#9A9AA6]"}">Sign Up</button>
        </div>
        <form onsubmit="handleAuthSubmit(event)" class="space-y-3.5">
            ${isSignup ? `
                <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Full Name</label>
                    <input id="auth-name" required type="text" placeholder="e.g. Priya Nair" class="w-full px-3.5 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                </div>
                <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Mobile Number</label>
                    <input id="auth-phone" type="tel" pattern="[0-9]{10}" placeholder="10-digit mobile number" class="w-full px-3.5 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                </div>` : ""}
            <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Email Address</label>
                <input id="auth-email" required type="email" value="${escapeHTML(prefillEmail)}" placeholder="you@example.com" class="w-full px-3.5 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
            </div>
            <div>
                <div class="flex items-center justify-between mb-1">
                    <label class="block text-xs font-semibold text-slate-600 dark:text-[#F5F5F7]">Password</label>
                    ${!isSignup ? `<button type="button" onclick="switchAuthTab('forgot')" class="text-[11px] font-semibold text-[#2563EB] dark:text-[#8AB4F8] hover:underline cursor-pointer">Forgot password?</button>` : ""}
                </div>
                <input id="auth-password" required type="password" minlength="${isSignup ? "6" : "4"}" placeholder="••••••••" class="w-full px-3.5 py-2.5 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-sm outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
            </div>
            <button type="submit" class="w-full btn-wine font-bold py-3 rounded-xl text-sm transition cursor-pointer">
                ${isSignup ? "Create Account" : "Sign In"}
            </button>
        </form>
        <div class="relative my-5 text-center">
            <div class="border-t border-black/[0.09] dark:border-white/[0.08]"></div>
            <span class="bg-white dark:bg-[#131317] px-3 text-xs text-[#3F3F4A] dark:text-[#9A9AA6] relative -top-2.5">or continue with</span>
        </div>
        <div id="google-signin-btn-wrap" class="${isGoogleAuthEnabled() ? "" : "hidden"} mb-2.5 flex flex-col items-center">
            <div id="google-signin-btn-slot" class="w-full max-w-[360px] flex justify-center min-h-[44px]"></div>
            <div id="google-auth-error" role="alert" class="hidden mt-2 w-full rounded-xl border border-red-500/30 bg-red-500/12 px-3 py-2 text-xs font-medium text-red-600 dark:text-red-400"></div>
        </div>
        <button onclick="loginDemoUser()" class="w-full py-2.5 rounded-xl border border-black/[0.09] dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/25 text-sm font-semibold text-[#111114] dark:text-[#F5F5F7] transition cursor-pointer">
            <span class="inline-flex items-center justify-center gap-1.5"><svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"/></svg>1-Click Demo User Login</span>
        </button>
        ${config.demoAdminEnabled ? `
        <button onclick="loginDemoAdmin()" class="mt-2.5 w-full py-2.5 rounded-xl bg-black/[0.04] dark:bg-[#162036] border border-black/[0.12] dark:border-[#3B82F6]/28 hover:bg-[#111114] dark:hover:bg-[#1D4ED8] text-[#111114] dark:text-[#7FB0FA] hover:text-white text-sm font-semibold transition cursor-pointer">
            <span class="inline-flex items-center justify-center gap-1.5"><svg class="w-4 h-4 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z"/></svg>1-Click Demo Admin Login</span>
        </button>` : ""}`;
    if (isGoogleAuthEnabled()) {
        requestAnimationFrame(() => renderGoogleButton("google-signin-btn-wrap"));
    }
}
