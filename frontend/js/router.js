import { state } from "./state.js";

let isHandlingPopState = false;

export function syncUrl(path, replace = false) {
    if (isHandlingPopState) return;
    const current = window.location.pathname + window.location.search;
    if (current === path) return;
    if (replace) {
        window.history.replaceState({}, "", path);
    } else {
        window.history.pushState({}, "", path);
    }
}

export function buildSearchUrl() {
    const params = new URLSearchParams();
    if (state.searchQuery) params.set("q", state.searchQuery);
    if (state.category && state.category !== "All") params.set("category", state.category);
    const qs = params.toString();
    return qs ? `/search?${qs}` : "/";
}

export function syncSearchUrl(replace = false) {
    if (state.currentView !== "home") return;
    syncUrl(buildSearchUrl(), replace);
}

function syncSearchInputs(rawQuery, category) {
    const searchIn = document.getElementById("search-input");
    const catSel = document.getElementById("header-cat-select");
    const clearBtn = document.getElementById("clear-search-btn");
    if (searchIn) searchIn.value = rawQuery;
    if (catSel) catSel.value = category;
    if (clearBtn) clearBtn.classList.toggle("hidden", !rawQuery.trim());
}

export function createRouter({ navigate, openProductModal, closeProductModal, closeAuthModal, closeAdminModal, closeCartDrawer, renderProducts, renderCategories }) {
    function handleRoute(pathname = window.location.pathname, search = window.location.search) {
        isHandlingPopState = true;
        try {
            closeProductModal(true);
            closeAuthModal();
            closeAdminModal();
            closeCartDrawer();

            if (pathname === "/cart") {
                navigate("cart", { skipHistory: true });
                return;
            }
            if (pathname === "/orders") {
                navigate("orders", { skipHistory: true });
                return;
            }
            if (pathname === "/admin") {
                navigate("admin", { skipHistory: true });
                return;
            }
            if (pathname === "/reset-password") {
                navigate("reset-password", { skipHistory: true });
                return;
            }
            const policyPaths = ["/privacy", "/terms", "/refund-policy", "/shipping-policy", "/contact"];
            if (policyPaths.includes(pathname)) {
                state.policyKey = pathname.slice(1);
                navigate("policy", { skipHistory: true });
                return;
            }
            if (pathname === "/wishlist") {
                navigate("wishlist", { skipHistory: true });
                return;
            }
            if (pathname === "/checkout") {
                navigate("checkout", { skipHistory: true });
                return;
            }

            const productMatch = pathname.match(/^\/product\/(\d+)$/);
            if (productMatch) {
                navigate("home", { skipHistory: true });
                openProductModal(Number(productMatch[1]), null, { skipHistory: true });
                return;
            }

            if (pathname === "/search") {
                const params = new URLSearchParams(search);
                const rawQuery = params.get("q") || "";
                state.searchQuery = rawQuery.trim().toLowerCase();
                state.category = params.get("category") || "All";
                syncSearchInputs(rawQuery, state.category);
                navigate("home", { skipHistory: true });
                renderCategories();
                renderProducts();
                return;
            }

            state.searchQuery = "";
            state.category = "All";
            syncSearchInputs("", "All");
            navigate("home", { skipHistory: true });
            renderCategories();
            renderProducts();
        } finally {
            isHandlingPopState = false;
        }
    }

    window.addEventListener("popstate", () => {
        handleRoute(window.location.pathname, window.location.search);
    });

    return { handleRoute };
}
