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
                state.searchQuery = "";
            state.category = "All";
            const searchIn = document.getElementById("search-input");
            const catSel = document.getElementById("header-cat-select");
            if (searchIn) searchIn.value = "";
            if (catSel) catSel.value = "All";
            document.getElementById("clear-search-btn")?.classList.add("hidden");
            navigate("home", { skipHistory: true });
            renderCategories();
            renderProducts();
                openProductModal(Number(productMatch[1]), null, { skipHistory: true });
                return;
            }

            if (pathname === "/search") {
                const params = new URLSearchParams(search);
                state.searchQuery = (params.get("q") || "").trim().toLowerCase();
                state.category = params.get("category") || "All";
                const searchIn = document.getElementById("search-input");
                const catSel = document.getElementById("header-cat-select");
                if (searchIn) searchIn.value = params.get("q") || "";
                if (catSel) catSel.value = state.category;
                state.searchQuery = "";
            state.category = "All";
            const searchIn = document.getElementById("search-input");
            const catSel = document.getElementById("header-cat-select");
            if (searchIn) searchIn.value = "";
            if (catSel) catSel.value = "All";
            document.getElementById("clear-search-btn")?.classList.add("hidden");
            navigate("home", { skipHistory: true });
            renderCategories();
            renderProducts();
                renderCategories();
                renderProducts();
                return;
            }

            state.searchQuery = "";
            state.category = "All";
            const searchIn = document.getElementById("search-input");
            const catSel = document.getElementById("header-cat-select");
            if (searchIn) searchIn.value = "";
            if (catSel) catSel.value = "All";
            document.getElementById("clear-search-btn")?.classList.add("hidden");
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
