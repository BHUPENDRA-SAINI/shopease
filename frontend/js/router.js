import { isPriceFilterActive, MALL_CATEGORIES, MINUTES_CATEGORIES, state } from "./state.js";
import { syncBodyScrollLock } from "./ui.js";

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
    if (state.storeSection === "minutes") params.set("store_section", "minutes");
    if (state.searchQuery) params.set("q", state.searchQuery);
    if (state.categories && state.categories.length > 0) {
        params.set("category", state.categories.join(","));
    } else if (state.category && state.category !== "All") {
        params.set("category", state.category);
    }
    const { minActive, maxActive } = isPriceFilterActive();
    if (minActive) params.set("min_price", String(state.minPrice));
    if (maxActive) params.set("max_price", String(state.maxPrice));
    if (state.minRating > 0) params.set("min_rating", String(state.minRating));
    if (state.inStockOnly) params.set("in_stock", "true");
    if (state.sellerId) params.set("seller_id", String(state.sellerId));
    if (state.selectedBrands && state.selectedBrands.length > 0) params.set("brand", state.selectedBrands.join(","));
    if (state.minDiscount > 0) params.set("min_discount", String(state.minDiscount));
    if (state.freeShippingOnly) params.set("free_shipping", "true");
    if (state.maxDeliveryDays) params.set("max_delivery_days", String(state.maxDeliveryDays));
    if (state.narrowTag) params.set("tag", state.narrowTag);
    const defaultSort = state.searchQuery ? "relevance" : "newest";
    if (state.sort && state.sort !== defaultSort) params.set("sort", state.sort);
    if (state.page && state.page > 1) params.set("page", String(state.page));
    const qs = params.toString();
    return qs ? `/?${qs}` : "/";
}

export function syncSearchUrl(replace = true) {
    if (state.currentView !== "home") return;
    syncUrl(buildSearchUrl(), replace);
}

function syncSearchInputs(rawQuery, category) {
    const searchIn = document.getElementById("search-input");
    const catSel = document.getElementById("header-cat-select");
    const clearBtn = document.getElementById("clear-search-btn");
    if (searchIn) searchIn.value = rawQuery;
    if (catSel) {
        const hasSingle = category && category !== "All" && !category.includes(",");
        catSel.value = hasSingle ? category : "All";
    }
    if (clearBtn) clearBtn.classList.toggle("hidden", !rawQuery.trim());
}

export function hydrateFiltersFromSearch(search = window.location.search) {
    const params = new URLSearchParams(search);
    const rawSection = (params.get("store_section") || "").trim().toLowerCase();
    if (rawSection === "mall" || rawSection === "minutes") {
        state.storeSection = rawSection;
        try { localStorage.setItem("shopease_store_section", rawSection); } catch { /* ignore */ }
    }
    const rawQuery = params.get("q") || "";
    state.searchQuery = rawQuery.trim();
    const allowedCats = state.storeSection === "minutes" ? MINUTES_CATEGORIES : MALL_CATEGORIES;
    const rawCat = (params.get("category") || "").trim();
    state.categories = rawCat
        ? rawCat.split(",").map((c) => c.trim()).filter((c) => c && c.toLowerCase() !== "all" && allowedCats.includes(c))
        : [];
    state.category = state.categories.length === 1 ? state.categories[0] : (state.categories.length > 1 ? state.categories.join(",") : "All");

    const rawMinP = params.get("min_price");
    if (rawMinP !== null && rawMinP.trim() !== "" && Number.isFinite(Number(rawMinP)) && Number(rawMinP) >= 0) {
        state.minPrice = Number(rawMinP);
        state.minPriceSet = true;
    } else {
        state.minPrice = 0;
        state.minPriceSet = false;
    }

    const rawMaxP = params.get("max_price");
    if (rawMaxP !== null && rawMaxP.trim() !== "" && Number.isFinite(Number(rawMaxP)) && Number(rawMaxP) >= 0) {
        state.maxPrice = Number(rawMaxP);
        state.maxPriceSet = true;
    } else {
        state.maxPrice = state.catalogMaxPrice || 25000;
        state.maxPriceSet = false;
    }

    state.minRating = params.get("min_rating") ? Math.max(0, Math.min(5, Number(params.get("min_rating")) || 0)) : 0;
    state.inStockOnly = ["1", "true", "yes", "on"].includes((params.get("in_stock") || "").toLowerCase());
    state.sellerId = params.get("seller_id") ? (Number(params.get("seller_id")) || null) : null;
    state.selectedBrands = params.get("brand") ? params.get("brand").split(",").map((b) => b.trim()).filter(Boolean) : [];
    state.minDiscount = params.get("min_discount") ? Math.max(0, Number(params.get("min_discount")) || 0) : 0;
    state.freeShippingOnly = ["1", "true", "yes", "on"].includes((params.get("free_shipping") || "").toLowerCase());
    state.maxDeliveryDays = params.get("max_delivery_days") ? (Number(params.get("max_delivery_days")) || null) : null;
    state.narrowTag = params.get("tag") || null;
    state.sort = params.get("sort") || (state.searchQuery ? "relevance" : "newest");
    state.page = params.get("page") ? Math.max(1, parseInt(params.get("page"), 10) || 1) : 1;

    syncSearchInputs(rawQuery, state.category);
    const inStockEl = document.getElementById("filter-instock");
    if (inStockEl) inStockEl.checked = state.inStockOnly;
    const freeEl = document.getElementById("filter-freeship");
    if (freeEl) freeEl.checked = state.freeShippingOnly;
    const sortEl = document.getElementById("sort-select");
    if (sortEl) sortEl.value = state.sort;
    const minIn = document.getElementById("min-price-input");
    const maxIn = document.getElementById("max-price-input");
    if (minIn) minIn.value = state.minPriceSet ? String(state.minPrice) : "";
    if (maxIn) maxIn.value = state.maxPriceSet ? String(state.maxPrice) : "";
}

export function createRouter({
    navigate,
    openProductModal,
    closeProductModal,
    closeAuthModal,
    closeAdminModal,
    closeCartDrawer,
    fetchSearchResults,
    renderCategories,
    renderStoreSwitcherUI,
    syncPriceRangeBounds,
    renderBrandFilters,
    renderHeroFeatured,
    loadFacets
}) {
    function handleRoute(pathname = window.location.pathname, search = window.location.search) {
        isHandlingPopState = true;
        try {
            closeProductModal(true);
            closeAuthModal();
            closeAdminModal();
            closeCartDrawer();
            document.getElementById("coupons-modal")?.classList.add("hidden");
            document.getElementById("seller-apply-modal")?.classList.add("hidden");
            document.getElementById("return-request-modal")?.classList.add("hidden");
            document.getElementById("filter-sidebar")?.classList.remove("is-open");
            document.getElementById("filter-backdrop")?.classList.remove("is-open");
            document.getElementById("filter-drawer-footer")?.classList.remove("is-open");
            syncBodyScrollLock();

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

            const prevSection = state.storeSection;
            hydrateFiltersFromSearch(pathname === "/search" || search ? search : "");
            if (state.storeSection !== prevSection) {
                state.sectionProducts = state.products.filter((p) => (p.store_section || "mall") === state.storeSection);
            }
            navigate("home", { skipHistory: true });
            if (typeof renderStoreSwitcherUI === "function") renderStoreSwitcherUI();
            if (typeof syncPriceRangeBounds === "function") syncPriceRangeBounds(false);
            if (typeof loadFacets === "function") loadFacets();
            renderCategories();
            if (typeof renderBrandFilters === "function") renderBrandFilters();
            if (typeof renderHeroFeatured === "function") renderHeroFeatured();
            fetchSearchResults({ scrollToTop: false });
        } finally {
            isHandlingPopState = false;
        }
    }

    window.addEventListener("popstate", () => {
        handleRoute(window.location.pathname, window.location.search);
    });

    return { handleRoute };
}
