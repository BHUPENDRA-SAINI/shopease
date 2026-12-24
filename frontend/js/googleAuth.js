/**
 * Google Identity Services (GSI) helper for ShopEase:
 * - Lazy loads https://accounts.google.com/gsi/client only when GOOGLE_CLIENT_ID is set.
 * - Supports Google One Tap (1-tap) and the official "Continue with Google" button (2-tap).
 * - Guards credential submission with an in-flight lock.
 */

import { config, state } from "./state.js";

const GSI_SCRIPT_SRC = "https://accounts.google.com/gsi/client";
const DISMISS_SESSION_KEY = "shopease_gsi_dismissed";

let gsiLoadPromise = null;
let gsiInitializedFor = "";
let credentialCallback = null;
let errorCallback = null;
let isSubmitting = false;

function hasGsi() {
    return Boolean(window.google && window.google.accounts && window.google.accounts.id);
}

export function isGoogleAuthEnabled() {
    return Boolean(config.googleClientId && String(config.googleClientId).trim());
}

export function loadGsiScript() {
    if (!isGoogleAuthEnabled()) return Promise.resolve(false);
    if (hasGsi()) return Promise.resolve(true);
    if (gsiLoadPromise) return gsiLoadPromise;

    gsiLoadPromise = new Promise((resolve) => {
        const existing = document.querySelector(`script[src="${GSI_SCRIPT_SRC}"]`);
        if (existing) {
            existing.addEventListener("load", () => resolve(hasGsi()), { once: true });
            existing.addEventListener("error", () => resolve(false), { once: true });
            return;
        }
        const script = document.createElement("script");
        script.src = GSI_SCRIPT_SRC;
        script.async = true;
        script.defer = true;
        script.onload = () => resolve(hasGsi());
        script.onerror = () => resolve(false);
        document.head.appendChild(script);
    });
    return gsiLoadPromise;
}

async function handleGsiResponse(response) {
    if (isSubmitting) return;
    const credential = response && response.credential ? String(response.credential).trim() : "";
    if (!credential) return;
    isSubmitting = true;
    try {
        if (typeof credentialCallback === "function") {
            await credentialCallback(credential);
        }
    } catch (err) {
        if (typeof errorCallback === "function") {
            errorCallback(err);
        }
    } finally {
        isSubmitting = false;
    }
}

export async function initGoogleIdentity({ onCredential, onError } = {}) {
    credentialCallback = onCredential || credentialCallback;
    errorCallback = onError || errorCallback;

    if (!isGoogleAuthEnabled()) return false;
    const loaded = await loadGsiScript();
    if (!loaded || !hasGsi()) return false;

    const clientId = String(config.googleClientId).trim();
    if (gsiInitializedFor !== clientId) {
        window.google.accounts.id.initialize({
            client_id: clientId,
            callback: handleGsiResponse,
            auto_select: false,
            cancel_on_tap_outside: true,
            context: "signin",
            itp_support: true
        });
        gsiInitializedFor = clientId;
    }
    return true;
}

export async function maybePromptGoogleOneTap() {
    if (state.user || !isGoogleAuthEnabled()) return;
    try {
        if (sessionStorage.getItem(DISMISS_SESSION_KEY) === "1") return;
    } catch {
        // ignore storage errors
    }

    const ready = await initGoogleIdentity();
    if (!ready || !hasGsi() || state.user) return;

    try {
        window.google.accounts.id.prompt((notification) => {
            if (!notification) return;
            const dismissed = typeof notification.isDismissedMoment === "function" && notification.isDismissedMoment();
            const skipped = typeof notification.isSkippedMoment === "function" && notification.isSkippedMoment();
            if (dismissed || skipped) {
                try {
                    sessionStorage.setItem(DISMISS_SESSION_KEY, "1");
                } catch {
                    // ignore
                }
            }
        });
    } catch {
        // Fail silently when browser blocks One Tap
    }
}

export function cancelGoogleOneTap() {
    if (!hasGsi()) return;
    try {
        window.google.accounts.id.cancel();
    } catch {
        // ignore
    }
}

export function disableGoogleAutoSelect() {
    if (!hasGsi()) return;
    try {
        window.google.accounts.id.disableAutoSelect();
        sessionStorage.removeItem(DISMISS_SESSION_KEY);
    } catch {
        // ignore
    }
}

export async function renderGoogleButton(containerId = "google-signin-btn-wrap") {
    const container = document.getElementById(containerId);
    if (!container) return;

    if (!isGoogleAuthEnabled()) {
        container.classList.add("hidden");
        container.innerHTML = "";
        return;
    }

    const ready = await initGoogleIdentity();
    if (!ready || !hasGsi()) {
        container.classList.add("hidden");
        container.innerHTML = "";
        return;
    }

    // Measure visible container width and clamp to GSI supported range [240, 360]
    const slot = container.querySelector("#google-signin-btn-slot") || container;
    const rawWidth = Math.round(slot.getBoundingClientRect().width || container.getBoundingClientRect().width || 0);
    if (rawWidth <= 0) return;

    const clampedWidth = Math.max(240, Math.min(360, rawWidth));
    const isDark = document.documentElement.classList.contains("dark");

    container.classList.remove("hidden");
    slot.innerHTML = "";
    try {
        window.google.accounts.id.renderButton(slot, {
            theme: isDark ? "filled_black" : "outline",
            size: "large",
            shape: "pill",
            text: "continue_with",
            logo_alignment: "left",
            width: clampedWidth
        });
    } catch {
        container.classList.add("hidden");
        slot.innerHTML = "";
    }
}

// Re-render official Google button dynamically when user toggles Light/Dark mode
window.addEventListener("shopease:themechange", () => {
    const modal = document.getElementById("auth-modal");
    if (modal && !modal.classList.contains("hidden") && !state.user && state.authTab !== "forgot") {
        renderGoogleButton("google-signin-btn-wrap");
    }
});
