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
    if (state.minPrice > 0) params.set("min_price", String(state.minPrice));
    if (state.catalogMaxPrice && state.maxPrice < state.catalogMaxPrice) params.set("max_price", String(state.maxPrice));
    if (state.minRating > 0) params.set("min_rating", String(state.minRating));
    if (state.inStockOnly) params.set("in_stock", "1");
    if (state.sellerId) params.set("seller_id", String(state.sellerId));
    if (state.sort && state.sort !== "featured") params.set("sort", state.sort);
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
                state.minPrice = params.get("min_price") ? Math.max(0, Number(params.get("min_price")) || 0) : 0;
                state.maxPrice = params.get("max_price") ? Math.max(0, Number(params.get("max_price")) || (state.catalogMaxPrice || 25000)) : (state.catalogMaxPrice || 25000);
                state.minRating = params.get("min_rating") ? Math.max(0, Number(params.get("min_rating")) || 0) : 0;
                state.inStockOnly = ["1", "true", "yes"].includes((params.get("in_stock") || "").toLowerCase());
                state.sellerId = params.get("seller_id") ? (Number(params.get("seller_id")) || null) : null;
                state.sort = params.get("sort") || "featured";
                syncSearchInputs(rawQuery, state.category);
                const inStockEl = document.getElementById("filter-instock");
                if (inStockEl) inStockEl.checked = state.inStockOnly;
                const sortEl = document.getElementById("sort-select");
                if (sortEl) sortEl.value = state.sort;
                navigate("home", { skipHistory: true });
                renderCategories();
                renderProducts();
                return;
            }

            state.searchQuery = "";
            state.category = "All";
            state.minPrice = 0;
            state.maxPrice = state.catalogMaxPrice || 25000;
            state.minRating = 0;
            state.inStockOnly = false;
            state.sellerId = null;
            state.sellerStoreName = "";
            state.sort = "featured";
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
