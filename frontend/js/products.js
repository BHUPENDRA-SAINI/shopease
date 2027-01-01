import { api } from "./api.js";
import { getActiveAdminTab, renderAIReviewQueue } from "./agent.js";
import { addToCart, syncPublicCoupons } from "./cart.js";
import { MALL_CATEGORIES, MINUTES_CATEGORIES, config, getProduct, saveLocalState, state } from "./state.js";
import { escapeHTML, formatINR, showToast, syncFlashTimer } from "./ui.js";
import { buildSearchUrl, syncSearchUrl, syncUrl } from "./router.js";

let stageChartInstance = null;
let topProductsChartInstance = null;
let adminOverviewSubTab = "overview";
let adminInvSearch = "";
let adminInvCategory = "";
let adminInvStockFilter = "";
let adminInvSectionFilter = "";
let adminOrderStatusFilter = "";
let quickEditProductId = null;
let isSubmittingProduct = false;
let sellerAdvanceBusyIds = new Set();
let adminCouponFormOpen = false;
let adminCouponEditingCode = "";
let adminCouponBusyCodes = new Set();
let isSubmittingCoupon = false;
let searchAbortController = null;
let searchQueryTimer = null;
let priceInputTimer = null;
let storeSectionRequestId = 0;

function getSectionProducts() {
    if (Array.isArray(state.sectionProducts) && state.sectionProducts.length > 0) {
        return state.sectionProducts;
    }
    const sec = state.storeSection === "minutes" ? "minutes" : "mall";
    return state.products.filter((p) => (p.store_section || "mall") === sec);
}

function getSectionCategories(section = state.storeSection) {
    return section === "minutes" ? MINUTES_CATEGORIES : MALL_CATEGORIES;
}

function inferStoreSectionFromCategory(category) {
    return MINUTES_CATEGORIES.includes(String(category || "").trim()) ? "minutes" : "mall";
}

export function syncAdmGroceryFieldsVisibility(section) {
    const wrap = document.getElementById("adm-grocery-fields");
    if (!wrap) return;
    wrap.classList.toggle("hidden", section !== "minutes");
}

function renderStoreSwitcherUI() {
    const isMinutes = state.storeSection === "minutes";
    const mallTab = document.getElementById("store-tab-mall");
    const minTab = document.getElementById("store-tab-minutes");
    if (mallTab) {
        mallTab.setAttribute("aria-pressed", String(!isMinutes));
        mallTab.className = !isMinutes
            ? "px-2 sm:px-3 py-1.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-extrabold whitespace-nowrap transition cursor-pointer bg-[#642444] text-white shadow-sm min-h-[34px] sm:min-h-0"
            : "px-2 sm:px-3 py-1.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-extrabold whitespace-nowrap transition cursor-pointer text-[#E4E4EC] hover:text-white min-h-[34px] sm:min-h-0";
    }
    if (minTab) {
        minTab.setAttribute("aria-pressed", String(isMinutes));
        minTab.className = isMinutes
            ? "px-2 sm:px-3 py-1.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-extrabold whitespace-nowrap transition cursor-pointer bg-[#2ECC8B] text-[#0C0C14] shadow-sm min-h-[34px] sm:min-h-0"
            : "px-2 sm:px-3 py-1.5 sm:py-1 rounded-full text-[11px] sm:text-xs font-extrabold whitespace-nowrap transition cursor-pointer text-[#E4E4EC] hover:text-white min-h-[34px] sm:min-h-0";
    }

    const searchIn = document.getElementById("search-input");
    if (searchIn) {
        searchIn.placeholder = isMinutes
            ? "Search fruits, dairy, snacks..."
            : "Search tech, wearables, shoes...";
    }

    const heroTitle = document.getElementById("hero-title");
    const heroSubtitle = document.getElementById("hero-subtitle");
    if (heroTitle) {
        heroTitle.innerHTML = isMinutes
            ? `Groceries &amp; Snacks in <span class="font-editorial text-[#2ECC8B]">15–20</span> Mins.`
            : `Elevated Tech &amp; <span class="font-editorial text-[#D9B06C]">Everyday</span> Essentials.`;
    }
    if (heroSubtitle) {
        heroSubtitle.innerHTML = isMinutes
            ? `Fresh produce, dairy, chips &amp; drinks at everyday prices — or switch to <button onclick="setStoreSection('mall')" class="underline font-bold text-[#D9B06C] cursor-pointer">ShopEase Mall</button> for tech &amp; fashion.`
            : `Curated electronics, wearables, and home gear — or switch to <button onclick="setStoreSection('minutes')" class="underline font-bold text-[#2ECC8B] cursor-pointer">⚡ Minutes</button> for groceries in 15–20 mins.`;
    }

    const cats = getSectionCategories(state.storeSection);
    const subnavCats = document.getElementById("subnav-category-buttons");
    if (subnavCats) {
        subnavCats.innerHTML = cats.map((cat) =>
            `<button type="button" data-subnav-cat="${escapeHTML(cat)}" class="subnav-cat-btn px-2.5 py-1 rounded-md border border-transparent hover:border-white/30 whitespace-nowrap cursor-pointer">${escapeHTML(cat)}</button>`
        ).join("");
    }

    const headerSel = document.getElementById("header-cat-select");
    if (headerSel) {
        const cur = state.categories?.length === 1 ? state.categories[0] : "All";
        headerSel.innerHTML = `<option value="All">All</option>` + cats
            .map((cat) => `<option value="${escapeHTML(cat)}">${escapeHTML(cat)}</option>`)
            .join("");
        headerSel.value = cats.includes(cur) ? cur : "All";
    }

    const bracketsWrap = document.getElementById("sidebar-price-brackets");
    if (bracketsWrap) {
        bracketsWrap.innerHTML = isMinutes
            ? `
                <button onclick="setPriceBracket(0, 50)" class="block text-left py-0.5 hover:text-[#642444] dark:hover:text-white cursor-pointer">Under ₹50</button>
                <button onclick="setPriceBracket(50, 150)" class="block text-left py-0.5 hover:text-[#642444] dark:hover:text-white cursor-pointer">₹50 – ₹150</button>
                <button onclick="setPriceBracket(150, 300)" class="block text-left py-0.5 hover:text-[#642444] dark:hover:text-white cursor-pointer">₹150 – ₹300</button>
                <button onclick="setPriceBracket(300, state.catalogMaxPrice)" class="block text-left py-0.5 hover:text-[#642444] dark:hover:text-white cursor-pointer">₹300+</button>`
            : `
                <button onclick="setPriceBracket(0, 999)" class="block text-left py-0.5 hover:text-[#642444] dark:hover:text-white cursor-pointer">Under ₹999</button>
                <button onclick="setPriceBracket(1000, 2999)" class="block text-left py-0.5 hover:text-[#642444] dark:hover:text-white cursor-pointer">₹1,000 – ₹2,999</button>
                <button onclick="setPriceBracket(3000, state.catalogMaxPrice)" class="block text-left py-0.5 hover:text-[#642444] dark:hover:text-white cursor-pointer">₹3,000+</button>`;
    }
}

export async function setStoreSection(section, options = {}) {
    const next = section === "minutes" ? "minutes" : "mall";
    const { navigateHome = true, preserveQuery = false } = options;
    const reqId = ++storeSectionRequestId;
    const carriedQuery = preserveQuery ? (state.searchQuery || "").trim() : "";

    state.storeSection = next;
    try {
        localStorage.setItem("shopease_store_section", next);
    } catch {
        // ignore storage errors
    }

    // Abort any stale search & reset active filters so Mall/Minutes never bleed into each other
    if (searchAbortController) {
        searchAbortController.abort();
        searchAbortController = null;
    }
    clearTimeout(searchDebounceTimer);
    clearTimeout(searchQueryTimer);
    clearTimeout(priceInputTimer);
    lastSuggestionQuery = "";
    state.searchQuery = carriedQuery;
    state.searchItems = null;
    state.searchFacets = null;
    state.category = "All";
    state.categories = [];
    state.selectedBrands = [];
    state.showAllBrands = false;
    state.narrowTag = null;
    state.minPrice = 0;
    state.minPriceSet = false;
    state.maxPriceSet = false;
    state.minRating = 0;
    state.minDiscount = 0;
    state.maxDeliveryDays = null;
    state.freeShippingOnly = false;
    state.inStockOnly = false;
    state.sellerId = null;
    state.sellerStoreName = "";
    state.sort = carriedQuery ? "relevance" : "newest";
    state.page = 1;

    const searchIn = document.getElementById("search-input");
    if (searchIn) searchIn.value = carriedQuery;
    document.getElementById("clear-search-btn")?.classList.toggle("hidden", !carriedQuery);
    hideSearchDropdown();
    const minIn = document.getElementById("min-price-input");
    const maxIn = document.getElementById("max-price-input");
    if (minIn) minIn.value = "";
    if (maxIn) maxIn.value = "";
    const sortEl = document.getElementById("sort-select");
    if (sortEl) sortEl.value = state.sort;
    const freeEl = document.getElementById("filter-freeship");
    const inStockEl = document.getElementById("filter-instock");
    if (freeEl) freeEl.checked = false;
    if (inStockEl) inStockEl.checked = false;
    document.querySelectorAll(".discount-filter-btn").forEach((b) => b.classList.remove("bg-[#642444]", "text-white", "font-bold"));

    renderStoreSwitcherUI();
    document.getElementById("empty-products")?.classList.add("hidden");
    renderSkeletons(false);

    if (navigateHome && typeof window.navigate === "function" && state.currentView !== "home") {
        window.navigate("home");
    }

    try {
        const fetched = await api(`/api/products?store_section=${encodeURIComponent(next)}`);
        if (reqId !== storeSectionRequestId) return;
        state.sectionProducts = fetched;
    } catch {
        if (reqId !== storeSectionRequestId) return;
        state.sectionProducts = state.products.filter((p) => (p.store_section || "mall") === next);
    }
    syncPriceRangeBounds(true);
    loadFacets();
    renderCategories();
    renderBrandFilters();
    renderHeroFeatured();
    syncSearchUrl(true);
    await fetchSearchResults();
}

function buildSearchApiParams() {
    const params = new URLSearchParams();
    params.set("store_section", state.storeSection === "minutes" ? "minutes" : "mall");
    if (state.searchQuery) params.set("q", state.searchQuery);
    if (state.categories && state.categories.length > 0) {
        params.set("category", state.categories.join(","));
    } else if (state.category && state.category !== "All") {
        params.set("category", state.category);
    }
    if (state.minPriceSet || state.minPrice > 0) {
        params.set("min_price", String(state.minPrice));
    }
    if (state.maxPriceSet || (state.catalogMaxPrice && state.maxPrice < state.catalogMaxPrice)) {
        params.set("max_price", String(state.maxPrice));
    }
    if (state.minRating > 0) params.set("min_rating", String(state.minRating));
    if (state.inStockOnly) params.set("in_stock", "true");
    if (state.sellerId) params.set("seller_id", String(state.sellerId));
    if (state.selectedBrands && state.selectedBrands.length > 0) {
        params.set("brand", state.selectedBrands.join(","));
    }
    if (state.minDiscount > 0) params.set("min_discount", String(state.minDiscount));
    if (state.freeShippingOnly) params.set("free_shipping", "true");
    if (state.maxDeliveryDays) params.set("max_delivery_days", String(state.maxDeliveryDays));
    if (state.narrowTag) params.set("tag", state.narrowTag);
    const effectiveSort = state.sort || (state.searchQuery ? "relevance" : "newest");
    params.set("sort", effectiveSort);
    params.set("page", String(state.page || 1));
    params.set("per_page", String(state.perPage || 12));
    return params;
}

export async function fetchSearchResults(options = {}) {
    const { scrollToTop = false } = options;
    if (searchAbortController) {
        searchAbortController.abort();
    }
    const controller = new AbortController();
    searchAbortController = controller;
    state.searchLoading = true;

    const params = buildSearchApiParams();
    try {
        const res = await fetch(`/api/products/search?${params.toString()}`, {
            credentials: "same-origin",
            signal: controller.signal
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Search failed (${res.status})`);
        if (controller.signal.aborted) return;

        state.searchItems = Array.isArray(data.items) ? data.items : [];
        state.total = Number(data.total || 0);
        state.page = Number(data.page || 1);
        state.perPage = Number(data.per_page || 12);
        state.totalPages = Number(data.total_pages || 0);
        state.searchFacets = data.facets || null;
        state.searchLoading = false;

        renderFacetControls();
        renderProducts();
        if (scrollToTop) {
            document.getElementById("products-section")?.scrollIntoView({ behavior: "smooth", block: "start" });
        }
    } catch (err) {
        if (err && err.name === "AbortError") return;
        state.searchLoading = false;
        showToast(err.message || "Unable to load search results");
    }
}

export function setPage(nextPage) {
    const target = Math.max(1, Number(nextPage) || 1);
    if (state.totalPages && target > state.totalPages) return;
    if (target === state.page) return;
    state.page = target;
    syncSearchUrl(true);
    fetchSearchResults({ scrollToTop: true });
}

export function toggleCategoryFacet(catName, checked) {
    const list = Array.isArray(state.categories) ? [...state.categories] : [];
    const idx = list.findIndex((c) => c.toLowerCase() === catName.toLowerCase());
    if (checked && idx === -1) {
        list.push(catName);
    } else if (!checked && idx !== -1) {
        list.splice(idx, 1);
    }
    state.categories = list;
    state.category = list.length === 1 ? list[0] : (list.length > 1 ? list.join(",") : "All");
    state.page = 1;
    const sel = document.getElementById("header-cat-select");
    if (sel) sel.value = list.length === 1 ? list[0] : "All";
    renderCategories();
    syncSearchUrl(true);
    fetchSearchResults();
}

export function schedulePriceInputApply() {
    clearTimeout(priceInputTimer);
    priceInputTimer = setTimeout(() => {
        applyMinMaxInputs();
    }, 350);
}

function renderFacetControls() {
    const facets = state.searchFacets;
    if (!facets) return;

    // 1. Disjunctive category checkboxes with counts
    const catWrap = document.getElementById("category-facet-filters");
    if (catWrap && Array.isArray(facets.categories)) {
        const selectedLower = new Set((state.categories || []).map((c) => c.toLowerCase()));
        catWrap.innerHTML = facets.categories.map((cat) => {
            const checked = selectedLower.has(cat.name.toLowerCase());
            const disabled = cat.count === 0 && !checked;
            return `
                <label class="filter-tap-row flex items-center justify-between gap-2 px-1 py-0.5 rounded-lg ${disabled ? "opacity-45 cursor-not-allowed" : "hover:bg-[#44142C]/10 cursor-pointer"}">
                    <span class="flex items-center gap-2 min-w-0">
                        <input type="checkbox" data-cat-facet="${escapeHTML(cat.name)}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""} class="category-facet-checkbox accent-[#642444] rounded w-4 h-4 shrink-0">
                        <span class="truncate text-[#0C0C14] dark:text-[#E4E4EC] ${checked ? "font-bold text-[#642444] dark:text-[#D9B06C]" : ""}">${escapeHTML(cat.name)}</span>
                    </span>
                    <span class="text-[11px] text-slate-500 dark:text-[#9E9EB3] tabular-nums shrink-0">${cat.count}</span>
                </label>`;
        }).join("") || `<div class="text-[11px] text-slate-500 dark:text-[#9E9EB3]">No categories</div>`;
    }

    // 2. Price range placeholder hints (keep concise so narrow sidebar inputs never clip)
    if (facets.price_range) {
        const minIn = document.getElementById("min-price-input");
        const maxIn = document.getElementById("max-price-input");
        if (minIn) {
            minIn.placeholder = "Min ₹";
            minIn.title = facets.price_range.min ? `Minimum catalog price: ₹${facets.price_range.min}` : "Minimum price";
        }
        if (maxIn) {
            maxIn.placeholder = "Max ₹";
            maxIn.title = facets.price_range.max ? `Maximum catalog price: ₹${facets.price_range.max}` : "Maximum price";
        }
    }

    // 3. Rating radio/pill counts & active highlight
    const ratings = facets.ratings || {};
    document.querySelectorAll("#rating-facet-filters .rating-filter-btn").forEach((btn) => {
        const rVal = Number(btn.dataset.rating || 0);
        const active = Number(state.minRating || 0) === rVal;
        btn.classList.toggle("bg-[#642444]", active);
        btn.classList.toggle("text-white", active);
        btn.classList.toggle("font-bold", active);
        btn.classList.toggle("hover:bg-[#44142C]/20", !active);
        const countEl = btn.querySelector(".rating-count");
        if (countEl && rVal > 0) {
            const cnt = Number(ratings[String(rVal)] ?? 0);
            countEl.textContent = `(${cnt})`;
            countEl.classList.toggle("text-white/80", active);
            countEl.classList.toggle("text-slate-500", !active);
            countEl.classList.toggle("dark:text-[#9E9EB3]", !active);
        }
    });

    // 4. In stock only count
    const inStockCountEl = document.getElementById("instock-facet-count");
    if (inStockCountEl) {
        inStockCountEl.textContent = `(${Number(facets.in_stock_count ?? 0)})`;
    }
}

function renderPagination() {
    const el = document.getElementById("pagination-controls");
    if (!el) return;
    const totalPages = Number(state.totalPages || 0);
    const page = Number(state.page || 1);
    if (totalPages <= 1) {
        el.innerHTML = "";
        el.classList.add("hidden");
        return;
    }

    const pages = [];
    const start = Math.max(1, page - 2);
    const end = Math.min(totalPages, page + 2);
    if (start > 1) {
        pages.push(1);
        if (start > 2) pages.push("...");
    }
    for (let i = start; i <= end; i++) pages.push(i);
    if (end < totalPages) {
        if (end < totalPages - 1) pages.push("...");
        pages.push(totalPages);
    }

    el.classList.remove("hidden");
    el.innerHTML = `
        <button type="button" ${page <= 1 ? "disabled" : ""} onclick="setPage(${page - 1})" class="pagination-btn px-3 py-1.5 rounded-lg border border-[#D5D5E0] dark:border-white/15 bg-white dark:bg-[#141420] text-xs font-semibold text-[#0C0C14] dark:text-[#E4E4EC] ${page <= 1 ? "opacity-40 cursor-not-allowed" : "hover:border-[#642444] cursor-pointer"}">← Previous</button>
        ${pages.map((p) => p === "..."
            ? `<span class="px-1.5 text-xs text-slate-500 dark:text-[#9E9EB3]">…</span>`
            : `<button type="button" onclick="setPage(${p})" aria-current="${p === page ? "page" : "false"}" class="pagination-btn min-w-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-bold tabular-nums cursor-pointer ${p === page ? "bg-[#642444] border-[#642444] text-white shadow-sm" : "bg-white dark:bg-[#141420] border-[#D5D5E0] dark:border-white/15 text-[#0C0C14] dark:text-[#E4E4EC] hover:border-[#642444]"}">${p}</button>`
        ).join("")}
        <button type="button" ${page >= totalPages ? "disabled" : ""} onclick="setPage(${page + 1})" class="pagination-btn px-3 py-1.5 rounded-lg border border-[#D5D5E0] dark:border-white/15 bg-white dark:bg-[#141420] text-xs font-semibold text-[#0C0C14] dark:text-[#E4E4EC] ${page >= totalPages ? "opacity-40 cursor-not-allowed" : "hover:border-[#642444] cursor-pointer"}">Next →</button>
    `;
}

function syncPriceRangeBounds(forceResetMax = false) {
    const isMinutes = state.storeSection === "minutes";
    const sectionList = getSectionProducts();
    let roundedMax;
    if (isMinutes) {
        const maxCatalog = sectionList.length
            ? Math.max(1000, ...sectionList.map((p) => Number(p.price) || 0))
            : 1000;
        roundedMax = Math.ceil(maxCatalog / 100) * 100;
    } else {
        const maxCatalog = sectionList.length
            ? Math.max(6000, ...sectionList.map((p) => Number(p.price) || 0))
            : 25000;
        roundedMax = Math.ceil(maxCatalog / 1000) * 1000;
    }
    const prevMax = state.catalogMaxPrice;
    state.catalogMaxPrice = roundedMax;
    if (forceResetMax || !state.maxPriceSet || state.maxPrice >= prevMax || state.maxPrice < 0) {
        state.maxPrice = roundedMax;
    }
    const rangeEl = document.getElementById("price-range");
    const labelEl = document.getElementById("price-range-label");
    if (rangeEl) {
        rangeEl.min = isMinutes ? "10" : "500";
        rangeEl.max = String(roundedMax);
        rangeEl.step = isMinutes ? "10" : "100";
        rangeEl.value = String(Math.min(roundedMax, state.maxPrice));
    }
    if (labelEl) labelEl.textContent = formatINR(state.maxPrice);
}

function renderStars(rating) {
    const filled = Math.max(0, Math.min(5, Math.round(Number(rating) || 0)));
    return "★".repeat(filled) + "☆".repeat(5 - filled);
}

export async function loadProducts() {
    renderSkeletons(false);
    renderStoreSwitcherUI();
    const wakeTimer = setTimeout(() => {
        renderSkeletons(true);
    }, 3000);

    try {
        const sec = state.storeSection === "minutes" ? "minutes" : "mall";
        const [allItems, secItems] = await Promise.all([
            api("/api/products"),
            api(`/api/products?store_section=${encodeURIComponent(sec)}`)
        ]);
        state.products = allItems;
        state.sectionProducts = secItems;
        clearTimeout(wakeTimer);
        renderStoreSwitcherUI();
        syncPriceRangeBounds(false);
        loadFacets();
        renderCategories();
        renderBrandFilters();
        renderHeroFeatured();
        await fetchSearchResults();
        renderRecentlyViewed();
    } catch (err) {
        clearTimeout(wakeTimer);
        const grid = document.getElementById("product-grid");
        if (grid) {
            grid.className = "space-y-4";
            grid.innerHTML = `
                <div class="bg-white dark:bg-[#151522] rounded-2xl border border-[#E05263]/40 p-10 text-center">
                    <div class="text-3xl mb-2">⚠️</div>
                    <h3 class="text-base font-bold text-[#0C0C14] dark:text-white">Unable to load products</h3>
                    <p class="text-xs text-slate-500 dark:text-[#9E9EB3] mt-1 mb-4">${escapeHTML(err.message || "The server may still be waking up. Please try again.")}</p>
                    <button onclick="loadProducts()" class="btn-wine text-xs font-bold px-5 py-2.5 rounded-full cursor-pointer">Retry</button>
                </div>`;
        }
        throw err;
    }
}

function renderSkeletons(showWakeMessage = false) {
    const grid = document.getElementById("product-grid");
    if (!grid) return;
    grid.className = "space-y-4";
    const notice = showWakeMessage
        ? `<div class="bg-[#44142C]/15 dark:bg-[#44142C]/45 border border-[#642444] text-[#642444] dark:text-[#D9B06C] rounded-xl px-4 py-2.5 text-xs font-semibold flex items-center gap-2">
                <span class="inline-block w-2 h-2 rounded-full bg-[#D9B06C] animate-pulse"></span>
                <span>Waking up server... First load on free hosting can take up to 50 seconds.</span>
           </div>`
        : "";
    grid.innerHTML = notice + [1, 2, 3].map(() => `
        <div class="bg-white dark:bg-[#151522] rounded-2xl border border-[#D6D6E2] dark:border-white/10 p-4 flex flex-col sm:flex-row gap-4">
            <div class="w-full sm:w-44 h-40 sm:h-36 rounded-xl skeleton-shimmer shrink-0"></div>
            <div class="flex-1 space-y-3 py-1">
                <div class="h-3 w-24 rounded skeleton-shimmer"></div>
                <div class="h-5 w-3/4 rounded skeleton-shimmer"></div>
                <div class="h-3 w-1/2 rounded skeleton-shimmer"></div>
                <div class="h-10 w-full sm:w-32 rounded-full skeleton-shimmer mt-4"></div>
            </div>
        </div>`).join("");
}

function renderHeroFeatured() {
    const el = document.getElementById("hero-featured-card");
    const pool = getSectionProducts();
    if (!el || pool.length === 0) return;
    const p = [...pool].sort((a, b) => b.rating - a.rating)[0];
    const discountPct = p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
    const specLine = (p.specs && p.specs.length) ? p.specs.slice(0, 2).join(" • ") : p.category;
    const deliveryHint = p.store_section === "minutes"
        ? "⚡ 15–20 mins delivery"
        : (p.price >= 499 ? "FREE Delivery" : "Fast Dispatch");
    el.innerHTML = `
        <div class="flex items-center justify-between mb-1.5 md:mb-2">
            <span class="text-[11px] font-bold uppercase tracking-wider text-[#9A6B16] dark:text-[#D9B06C]">✦ ShopEase Pick</span>
            <span class="text-[11px] font-bold text-[#0F7650] dark:text-[#2ECC8B]">★ ${p.rating} (${p.reviews})</span>
        </div>
        <div class="flex items-center gap-3 my-auto">
            <div onclick="openProductModal(${p.id})" class="w-20 h-20 sm:w-24 sm:h-24 rounded-xl bg-[#E4E4EC] dark:bg-[#1E1E2E] p-1.5 shrink-0 cursor-pointer overflow-hidden flex items-center justify-center">
                <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-contain rounded-lg">
            </div>
            <div class="min-w-0 flex-1">
                <div class="text-[11px] text-slate-500 dark:text-[#9E9EB3] font-semibold">${escapeHTML(p.brand || "ShopEase")}</div>
                <h3 onclick="openProductModal(${p.id})" class="text-sm font-bold text-[#0C0C14] dark:text-white truncate cursor-pointer hover:text-[#642444] dark:hover:text-[#D9B06C]">${escapeHTML(p.name)}</h3>
                <p class="text-[11px] text-slate-500 dark:text-[#9E9EB3] truncate mt-0.5">${escapeHTML(specLine)}</p>
                <div class="flex items-baseline gap-2 mt-1 tabular-nums">
                    <span class="text-base font-extrabold text-[#0C0C14] dark:text-white">${formatINR(p.price)}</span>
                    ${discountPct > 0 ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#642444] text-white">${discountPct}% OFF</span>` : ""}
                </div>
                <div class="text-[11px] text-[#0F7650] dark:text-[#2ECC8B] font-semibold mt-0.5">${deliveryHint}</div>
            </div>
        </div>
        <button onclick="addToCart(${p.id})" class="mt-2 md:mt-3 w-full btn-wine text-xs font-bold py-2 rounded-full cursor-pointer">Quick Add to Cart</button>`;
}

export function renderRecentlyViewed() {
    const el = document.getElementById("recently-viewed-section");
    if (!el) return;
    let recentIds = [];
    try {
        const parsed = JSON.parse(localStorage.getItem("shopease_recent") || "[]");
        recentIds = Array.isArray(parsed) ? parsed : [];
    } catch {
        recentIds = [];
    }
    const items = recentIds.map((id) => getProduct(id)).filter(Boolean);
    if (items.length === 0) {
        el.classList.add("hidden");
        return;
    }
    el.classList.remove("hidden");
    el.innerHTML = `
        <h2 class="text-base font-extrabold text-[#0C0C14] dark:text-white mb-3">Recently Viewed</h2>
        <div class="touch-carousel flex gap-3 overflow-x-auto no-scrollbar pb-2">
            ${items.map((p) => `
                <div onclick="openProductModal(${p.id})" class="snap-start min-w-[160px] max-w-[160px] sm:min-w-[180px] sm:max-w-[180px] bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-xl p-2.5 cursor-pointer hover:border-[#642444] transition shrink-0">
                    <div class="bg-[#E4E4EC] dark:bg-[#1E1E2E] rounded-lg h-28 overflow-hidden mb-2 p-1 flex items-center justify-center">
                        <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-contain">
                    </div>
                    <div class="text-xs font-bold text-[#0C0C14] dark:text-white truncate">${escapeHTML(p.name)}</div>
                    <div class="text-xs font-extrabold text-[#642444] dark:text-[#D9B06C] mt-0.5 tabular-nums">${formatINR(p.price)}</div>
                </div>`).join("")}
        </div>`;
}

const DEFAULT_PRODUCT_CATEGORY = "Fruits & Vegetables";

function renderDietaryBadge(dietaryType) {
    const dt = String(dietaryType || "").trim().toLowerCase();
    if (dt === "veg") {
        return `<span title="Vegetarian" aria-label="Vegetarian" class="inline-flex items-center justify-center w-3.5 h-3.5 border border-[#16a34a] rounded-[3px] shrink-0 bg-white dark:bg-[#141420]"><span class="w-1.5 h-1.5 rounded-full bg-[#16a34a]"></span></span>`;
    }
    if (dt === "non_veg") {
        return `<span title="Non-Vegetarian" aria-label="Non-Vegetarian" class="inline-flex items-center justify-center w-3.5 h-3.5 border border-[#dc2626] rounded-[3px] shrink-0 bg-white dark:bg-[#141420]"><span class="w-1.5 h-1.5 rounded-full bg-[#dc2626]"></span></span>`;
    }
    return "";
}

function renderUnitBadge(unitLabel) {
    const label = String(unitLabel || "").trim();
    if (!label) return "";
    return `<span class="inline-block px-1.5 py-0.5 rounded bg-[#E4E4EC] dark:bg-white/10 text-[10px] font-semibold text-slate-600 dark:text-[#E4E4EC] whitespace-nowrap">${escapeHTML(label)}</span>`;
}

function renderFreshBadge(isPerishable) {
    if (!isPerishable) return "";
    return `<span class="inline-block px-1.5 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] text-[10px] font-bold whitespace-nowrap">Fresh</span>`;
}

function getStockBadge(stock) {
    const qty = Number(stock ?? 15);
    if (qty <= 0) {
        return `<span class="inline-block px-2 py-0.5 rounded-full bg-[#E05263]/15 text-[#E05263] text-[10px] font-bold">Out of Stock</span>`;
    }
    if (qty <= 5) {
        return `<span class="inline-block px-2 py-0.5 rounded-full bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] text-[10px] font-bold">Only ${qty} left</span>`;
    }
    return "";
}

function canManageCatalog() {
    return state.user?.role === "admin" || state.user?.role === "seller";
}

let admGallery = [];
let admGallerySeq = 0;
let admUploadQueueRunning = 0;
let admUploadWaiters = [];
let admModalMode = "create";
let carouselObserver = null;
let carouselActiveIndex = 0;
let carouselTotalSlides = 0;

function setAdmFieldError(inputId, message = "") {
    const input = document.getElementById(inputId);
    const errEl = document.getElementById(`err-${inputId}`);
    if (input) {
        input.classList.toggle("border-[#E05263]", Boolean(message));
        input.classList.toggle("border-[#D6D6E2]", !message);
        input.classList.toggle("dark:border-white/15", !message);
        input.setAttribute("aria-invalid", message ? "true" : "false");
    }
    if (errEl) {
        errEl.textContent = message;
        errEl.classList.toggle("hidden", !message);
    }
}

export function clearAdmFieldError(inputId) {
    setAdmFieldError(inputId, "");
    showAdmFormError("");
}

function showAdmFormError(message = "") {
    const box = document.getElementById("adm-form-error");
    if (!box) return;
    box.textContent = message;
    box.classList.toggle("hidden", !message);
}

function clearAllAdmFieldErrors() {
    ["adm-name", "adm-price", "adm-mrp", "adm-stock", "adm-desc"].forEach((id) => setAdmFieldError(id, ""));
    showAdmFormError("");
}

function setAdmSubmitBusy(busy) {
    isSubmittingProduct = Boolean(busy);
    const submitBtn = document.getElementById("adm-submit-btn");
    if (!submitBtn) return;
    if (isSubmittingProduct) {
        submitBtn.disabled = true;
        submitBtn.classList.add("opacity-70", "cursor-not-allowed");
        submitBtn.setAttribute("aria-busy", "true");
        submitBtn.innerHTML = `<span class="inline-flex items-center justify-center gap-2"><span class="media-spinner" style="width:16px;height:16px;border-width:2px;"></span><span>${admModalMode === "edit" ? "Saving Changes..." : "Publishing..."}</span></span>`;
    } else {
        submitBtn.setAttribute("aria-busy", "false");
        syncAdminSubmitLock();
    }
}

function showAdminUploadError(msg) {
    const box = document.getElementById("adm-upload-error");
    const txt = document.getElementById("adm-upload-error-text");
    if (txt) txt.textContent = msg || "Upload failed";
    if (box) box.classList.remove("hidden");
}

export function dismissAdminUploadError() {
    document.getElementById("adm-upload-error")?.classList.add("hidden");
}

function syncAdminSubmitLock() {
    const submitBtn = document.getElementById("adm-submit-btn");
    const statusEl = document.getElementById("adm-upload-status");
    const uploadingCount = admGallery.filter((g) => g.status === "uploading").length;
    if (!submitBtn) return;
    if (uploadingCount > 0) {
        submitBtn.disabled = true;
        submitBtn.classList.add("opacity-60", "cursor-not-allowed");
        submitBtn.textContent = "Uploading photos...";
        if (statusEl) statusEl.textContent = `Uploading ${uploadingCount}...`;
    } else {
        submitBtn.disabled = false;
        submitBtn.classList.remove("opacity-60", "cursor-not-allowed");
        submitBtn.textContent = admModalMode === "edit" ? "Save Changes" : "Publish Product to Store";
        const errCount = admGallery.filter((g) => g.status === "error").length;
        if (statusEl) {
            statusEl.textContent = errCount > 0
                ? `${errCount} failed — retry or remove`
                : "Auto-optimized • Max 8MB";
        }
    }
}

function revokePreviewIfBlob(item) {
    if (item && item.previewUrl && item.previewUrl.startsWith("blob:")) {
        try { URL.revokeObjectURL(item.previewUrl); } catch { /* ignore */ }
    }
}

function clearAdmGallery() {
    admGallery.forEach(revokePreviewIfBlob);
    admGallery = [];
    admUploadWaiters = [];
}

function renderAdminImagesGrid() {
    const grid = document.getElementById("adm-images-grid");
    const countEl = document.getElementById("adm-images-count");
    if (countEl) countEl.textContent = `(${admGallery.length}/6)`;
    syncAdminSubmitLock();
    if (!grid) return;
    if (admGallery.length === 0) {
        grid.innerHTML = `<div class="col-span-3 text-[11px] text-slate-500 dark:text-[#9E9EB3] text-center py-1.5">No photos added yet — auto placeholder will be used if left blank.</div>`;
        return;
    }
    grid.innerHTML = admGallery.map((item, idx) => {
        const displaySrc = item.url || item.previewUrl || "https://placehold.co/120x120/e4e4ec/44142c?text=Image";
        const isUploading = item.status === "uploading";
        const isError = item.status === "error";
        const borderCls = isError
            ? "border-[#E05263] ring-1 ring-[#E05263]"
            : (idx === 0 ? "border-[#642444] ring-1 ring-[#642444]" : "border-[#D6D6E2] dark:border-white/15");
        return `
        <div class="relative rounded-lg overflow-hidden border ${borderCls} bg-white dark:bg-[#151522] aspect-square">
            <img src="${escapeHTML(displaySrc)}" onerror="this.src='https://placehold.co/120x120/e4e4ec/44142c?text=Image'" alt="Product photo ${idx + 1}" class="w-full h-full object-cover ${isUploading ? "opacity-60" : ""}">
            <button type="button" onclick="removeAdminImage(${idx})" aria-label="Remove photo ${idx + 1}" class="absolute top-1 right-1 z-10 w-6 h-6 rounded-full bg-[#0C0C14]/85 text-white text-xs font-bold flex items-center justify-center hover:bg-[#E05263] cursor-pointer">×</button>
            ${idx === 0 && !isError
                ? `<span class="absolute top-1 left-1 z-10 px-1.5 py-0.5 rounded bg-[#642444] text-white text-[9px] font-bold uppercase tracking-wide shadow">COVER</span>`
                : ""}
            ${isUploading ? `
                <div class="absolute inset-0 bg-[#0C0C14]/45 flex flex-col items-center justify-center gap-1">
                    <div class="media-spinner"></div>
                    <span class="text-[9px] font-bold text-white">Uploading...</span>
                </div>` : ""}
            ${isError ? `
                <div class="absolute inset-0 bg-[#0C0C14]/70 flex flex-col items-center justify-center gap-1.5 p-1.5 text-center">
                    <span class="text-[9px] font-bold text-[#FCA5A5] leading-tight line-clamp-2">${escapeHTML(item.error || "Upload failed")}</span>
                    <button type="button" onclick="retryAdminImageUpload(${item.id})" class="px-2 py-0.5 rounded bg-[#E05263] hover:bg-[#cf3e50] text-white text-[10px] font-bold cursor-pointer">Retry</button>
                </div>` : ""}
            ${!isUploading && !isError ? `
                <div class="absolute inset-x-0 bottom-0 bg-[#0C0C14]/75 backdrop-blur-xs flex items-center justify-between gap-0.5 px-1 py-0.5">
                    <button type="button" ${idx === 0 ? "disabled" : ""} onclick="moveAdminImage(${idx}, -1)" aria-label="Move photo left" class="px-1.5 py-0.5 text-white text-[11px] font-bold ${idx === 0 ? "opacity-30 cursor-not-allowed" : "hover:text-[#D9B06C] cursor-pointer"}">‹</button>
                    ${idx === 0
                        ? `<span class="text-[8px] font-bold text-[#D9B06C] uppercase tracking-wider">Cover</span>`
                        : `<button type="button" onclick="setAdminCoverImage(${idx})" class="text-[8px] font-bold text-white hover:text-[#D9B06C] uppercase tracking-tight cursor-pointer whitespace-nowrap">Set Cover</button>`}
                    <button type="button" ${idx === admGallery.length - 1 ? "disabled" : ""} onclick="moveAdminImage(${idx}, 1)" aria-label="Move photo right" class="px-1.5 py-0.5 text-white text-[11px] font-bold ${idx === admGallery.length - 1 ? "opacity-30 cursor-not-allowed" : "hover:text-[#D9B06C] cursor-pointer"}">›</button>
                </div>` : ""}
        </div>`;
    }).join("");
}

export function addAdminImageUrl() {
    const input = document.getElementById("adm-image");
    const url = (input?.value || "").trim();
    if (!url) return;
    if (admGallery.length >= 6) {
        showToast("Maximum 6 photos allowed per product");
        return;
    }
    if (!/^https?:\/\//i.test(url) && !url.startsWith("/uploads/")) {
        showAdminUploadError("Image URL must start with http(s):// or /uploads/");
        return;
    }
    if (admGallery.some((g) => g.url === url)) {
        showToast("This photo URL is already added");
        if (input) input.value = "";
        return;
    }
    dismissAdminUploadError();
    admGallery.push({ id: ++admGallerySeq, url, previewUrl: url, file: null, status: "ready", error: "" });
    if (input) input.value = "";
    renderAdminImagesGrid();
}

export function removeAdminImage(idx) {
    const [removed] = admGallery.splice(idx, 1);
    revokePreviewIfBlob(removed);
    renderAdminImagesGrid();
}

export function setAdminCoverImage(idx) {
    if (idx <= 0 || idx >= admGallery.length) return;
    const [picked] = admGallery.splice(idx, 1);
    admGallery.unshift(picked);
    renderAdminImagesGrid();
}

export function moveAdminImage(idx, delta) {
    const target = idx + delta;
    if (target < 0 || target >= admGallery.length) return;
    const [picked] = admGallery.splice(idx, 1);
    admGallery.splice(target, 0, picked);
    renderAdminImagesGrid();
}

async function compressImageFile(file) {
    // Skip animated GIFs and small files
    if (!file || file.type === "image/gif") return file;
    const shouldTry = file.size > 1024 * 1024;
    if (!shouldTry && !["image/jpeg", "image/png", "image/webp"].includes(file.type)) {
        return file;
    }
    if (typeof createImageBitmap !== "function" && typeof Image === "undefined") {
        return file;
    }
    try {
        const objectUrl = URL.createObjectURL(file);
        const img = await new Promise((resolve, reject) => {
            const el = new Image();
            el.onload = () => resolve(el);
            el.onerror = reject;
            el.src = objectUrl;
        });
        URL.revokeObjectURL(objectUrl);

        const maxDim = 1600;
        let { width, height } = img;
        if (!width || !height) return file;
        const needsResize = width > maxDim || height > maxDim;
        if (!needsResize && file.size <= 1024 * 1024) return file;

        if (needsResize) {
            const scale = maxDim / Math.max(width, height);
            width = Math.max(1, Math.round(width * scale));
            height = Math.max(1, Math.round(height * scale));
        }

        const canvas = document.createElement("canvas");
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext("2d");
        if (!ctx) return file;
        ctx.drawImage(img, 0, 0, width, height);

        const targetMime = file.type === "image/jpeg" ? "image/jpeg" : "image/webp";
        const blob = await new Promise((resolve) => canvas.toBlob(resolve, targetMime, 0.85));
        if (!blob || blob.size === 0 || (blob.size >= file.size && !needsResize)) {
            return file;
        }
        const ext = targetMime === "image/webp" ? ".webp" : ".jpg";
        const baseName = (file.name || "photo").replace(/\.[^.]+$/, "");
        return new File([blob], `${baseName}${ext}`, { type: targetMime });
    } catch {
        return file;
    }
}

function enqueueSingleUpload(item) {
    admUploadWaiters.push(item);
    pumpUploadQueue();
}

function pumpUploadQueue() {
    while (admUploadQueueRunning < 2 && admUploadWaiters.length > 0) {
        const nextItem = admUploadWaiters.shift();
        if (!admGallery.includes(nextItem)) continue;
        admUploadQueueRunning += 1;
        uploadGalleryItem(nextItem).finally(() => {
            admUploadQueueRunning = Math.max(0, admUploadQueueRunning - 1);
            pumpUploadQueue();
        });
    }
}

async function uploadGalleryItem(item) {
    try {
        const prepared = await compressImageFile(item.file);
        const formData = new FormData();
        formData.append("image", prepared);

        const res = await fetch("/api/upload/image", {
            method: "POST",
            credentials: "same-origin",
            body: formData
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) {
            throw new Error(data.error || `Upload failed (HTTP ${res.status})`);
        }
        if (!admGallery.includes(item)) {
            revokePreviewIfBlob(item);
            return;
        }
        const oldPreview = item.previewUrl;
        item.url = data.url;
        item.previewUrl = data.url;
        item.status = "ready";
        item.error = "";
        if (oldPreview && oldPreview.startsWith("blob:")) {
            try { URL.revokeObjectURL(oldPreview); } catch { /* ignore */ }
        }
        renderAdminImagesGrid();
    } catch (err) {
        if (!admGallery.includes(item)) return;
        const msg = err?.message || "Upload failed";
        item.status = "error";
        item.error = msg;
        showAdminUploadError(msg);
        renderAdminImagesGrid();
    }
}

export function retryAdminImageUpload(itemId) {
    const item = admGallery.find((g) => g.id === itemId);
    if (!item || !item.file) return;
    item.status = "uploading";
    item.error = "";
    dismissAdminUploadError();
    renderAdminImagesGrid();
    enqueueSingleUpload(item);
}

function queueImageFiles(fileList) {
    const files = Array.from(fileList || []).filter((f) => f && f.size >= 0);
    if (files.length === 0) return;
    dismissAdminUploadError();

    const remaining = 6 - admGallery.length;
    if (remaining <= 0) {
        showToast("Maximum 6 photos allowed per product");
        return;
    }
    const selected = files.slice(0, remaining);
    if (files.length > remaining) {
        showToast(`Only ${remaining} more photo${remaining === 1 ? "" : "s"} can be added (max 6)`);
    }

    const allowedExts = /\.(jpe?g|png|webp|gif|avif)$/i;
    for (const file of selected) {
        if (file.size === 0) {
            showAdminUploadError(`"${file.name}" is empty.`);
            continue;
        }
        if (file.type && !file.type.startsWith("image/") && !allowedExts.test(file.name)) {
            showAdminUploadError(`"${file.name}" is not a supported image format.`);
            continue;
        }
        const previewUrl = URL.createObjectURL(file);
        const item = {
            id: ++admGallerySeq,
            url: "",
            previewUrl,
            file,
            status: "uploading",
            error: ""
        };
        admGallery.push(item);
        enqueueSingleUpload(item);
    }
    renderAdminImagesGrid();
}

export function handleAdmDragOver(e) {
    e.preventDefault();
    e.stopPropagation();
    document.getElementById("adm-dropzone")?.classList.add("is-dragover");
}

export function handleAdmDragLeave(e) {
    e.preventDefault();
    e.stopPropagation();
    document.getElementById("adm-dropzone")?.classList.remove("is-dragover");
}

export function handleAdmDrop(e) {
    e.preventDefault();
    e.stopPropagation();
    document.getElementById("adm-dropzone")?.classList.remove("is-dragover");
    queueImageFiles(e.dataTransfer?.files);
}

export function openAdminModal() {
    if (!canManageCatalog()) {
        showToast("Seller or admin access required");
        return;
    }
    const form = document.getElementById("admin-form");
    if (form) form.reset();
    clearAdmGallery();
    admModalMode = "create";
    dismissAdminUploadError();
    clearAllAdmFieldErrors();
    const idEl = document.getElementById("adm-product-id");
    const sectionEl = document.getElementById("adm-store-section");
    const catEl = document.getElementById("adm-category");
    const stockEl = document.getElementById("adm-stock");
    const deliveryEl = document.getElementById("adm-delivery");
    const unitEl = document.getElementById("adm-unit-label");
    const dietEl = document.getElementById("adm-dietary-type");
    const shelfEl = document.getElementById("adm-shelf-life-days");
    const perishEl = document.getElementById("adm-is-perishable");
    const titleEl = document.getElementById("adm-modal-title");
    const subEl = document.getElementById("adm-modal-subtitle");
    const defaultSection = state.storeSection === "minutes" ? "minutes" : "mall";
    const defaultCat = defaultSection === "minutes" ? MINUTES_CATEGORIES[0] : MALL_CATEGORIES[0];
    if (idEl) idEl.value = "";
    if (sectionEl) sectionEl.value = defaultSection;
    if (catEl) catEl.value = defaultCat;
    if (stockEl) stockEl.value = "15";
    if (deliveryEl) deliveryEl.value = defaultSection === "minutes" ? "1" : "2";
    if (unitEl) unitEl.value = "";
    if (dietEl) dietEl.value = "";
    if (shelfEl) shelfEl.value = "";
    if (perishEl) perishEl.checked = false;
    syncAdmGroceryFieldsVisibility(defaultSection);
    if (titleEl) titleEl.textContent = "Add New Product";
    if (subEl) subEl.textContent = "List a Mall or Minutes item directly into the ShopEase catalog.";
    renderAdminImagesGrid();
    document.getElementById("admin-modal")?.classList.remove("hidden");
}

export function handleImageFileUpload(input) {
    queueImageFiles(input?.files);
    if (input) input.value = "";
}

export function openEditProductModal(id) {
    if (!canManageCatalog()) {
        showToast("Seller or admin access required");
        return;
    }
    const p = getProduct(id);
    if (!p) return;
    if (state.user?.role !== "admin" && p.seller_id !== state.user?.id) {
        showToast("You can only edit your own products");
        return;
    }
    clearAdmGallery();
    admModalMode = "edit";
    dismissAdminUploadError();
    clearAllAdmFieldErrors();
    document.getElementById("adm-product-id").value = String(p.id);
    document.getElementById("adm-name").value = p.name || "";
    document.getElementById("adm-brand").value = p.brand || "";
    const itemSection = p.store_section || inferStoreSectionFromCategory(p.category);
    const sectionEl = document.getElementById("adm-store-section");
    if (sectionEl) sectionEl.value = itemSection;
    document.getElementById("adm-category").value = p.category || (itemSection === "minutes" ? MINUTES_CATEGORIES[0] : MALL_CATEGORIES[0]);
    syncAdmGroceryFieldsVisibility(itemSection);
    document.getElementById("adm-price").value = p.price ?? "";
    document.getElementById("adm-mrp").value = p.mrp ?? p.price ?? "";
    document.getElementById("adm-stock").value = p.stock ?? 15;
    document.getElementById("adm-delivery").value = p.deliveryDays ?? 2;
    const unitEl = document.getElementById("adm-unit-label");
    if (unitEl) unitEl.value = p.unit_label || "";
    const dietEl = document.getElementById("adm-dietary-type");
    if (dietEl) dietEl.value = p.dietary_type || "";
    const shelfEl = document.getElementById("adm-shelf-life-days");
    if (shelfEl) shelfEl.value = p.shelf_life_days > 0 ? String(p.shelf_life_days) : "";
    const perishEl = document.getElementById("adm-is-perishable");
    if (perishEl) perishEl.checked = Boolean(p.is_perishable);
    document.getElementById("adm-tags").value = Array.isArray(p.tags) ? p.tags.join(", ") : (p.tags || "");
    const variantsEl = document.getElementById("adm-variants");
    if (variantsEl) {
        variantsEl.value = Array.isArray(p.variants) ? p.variants.join(", ") : "";
    }
    const existingUrls = Array.isArray(p.images) && p.images.length
        ? p.images
        : (p.image ? [p.image] : []);
    admGallery = existingUrls.slice(0, 6).map((url) => ({
        id: ++admGallerySeq,
        url,
        previewUrl: url,
        file: null,
        status: "ready",
        error: ""
    }));
    const urlInput = document.getElementById("adm-image");
    if (urlInput) urlInput.value = "";
    renderAdminImagesGrid();
    document.getElementById("adm-desc").value = p.description || "";
    const titleEl = document.getElementById("adm-modal-title");
    const subEl = document.getElementById("adm-modal-subtitle");
    if (titleEl) titleEl.textContent = "Edit Product";
    if (subEl) subEl.textContent = `Update pricing, details, or live stock for "${p.name}".`;
    document.getElementById("admin-modal")?.classList.remove("hidden");
}

export function closeAdminModal() {
    document.getElementById("admin-modal")?.classList.add("hidden");
}

export async function deleteProduct(id) {
    if (!canManageCatalog()) {
        showToast("Seller or admin access required");
        return;
    }
    const p = getProduct(id);
    if (p && state.user?.role !== "admin" && p.seller_id !== state.user?.id) {
        showToast("You can only delete your own products");
        return;
    }
    const label = p ? `"${p.name}"` : `product #${id}`;
    if (!window.confirm(`Delete ${label} from the catalog?`)) return;

    try {
        await api(`/api/products/${id}`, { method: "DELETE" });
        state.products = state.products.filter((item) => item.id !== id);
        renderCategories();
        renderBrandFilters();
        fetchSearchResults();
        if (state.currentView === "admin") renderAdminDashboard();
        showToast(`Deleted ${label}`);
    } catch (err) {
        showToast(err.message);
    }
}

export async function approveSellerApp(profileId) {
    try {
        await api(`/api/admin/seller-applications/${profileId}/approve`, { method: "POST" });
        showToast("Seller application approved!");
        renderAdminDashboard();
    } catch (err) {
        showToast(err.message);
    }
}

export async function rejectSellerApp(profileId) {
    try {
        await api(`/api/admin/seller-applications/${profileId}/reject`, { method: "POST" });
        showToast("Seller application rejected");
        renderAdminDashboard();
    } catch (err) {
        showToast(err.message);
    }
}

export async function suspendSellerAccount(profileId) {
    if (!window.confirm("Suspend this seller and revert their account to customer?")) return;
    try {
        await api(`/api/admin/sellers/${profileId}/suspend`, { method: "POST" });
        showToast("Seller suspended");
        renderAdminDashboard();
    } catch (err) {
        showToast(err.message);
    }
}

let adminReturnsFilter = "";

export function filterAdminReturns(status) {
    adminReturnsFilter = status || "";
    renderAdminDashboard();
}

export async function approveReturnRequest(returnId) {
    const admin_note = window.prompt("Optional note for customer (Approve):", "") ?? "";
    try {
        await api(`/api/returns/${returnId}/approve`, {
            method: "POST",
            body: JSON.stringify({ admin_note })
        });
        showToast("Return request approved!");
        renderAdminDashboard();
    } catch (err) {
        showToast(err.message);
    }
}

export async function rejectReturnRequest(returnId) {
    const admin_note = window.prompt("Reason / note for rejecting return:", "") ?? "";
    try {
        await api(`/api/returns/${returnId}/reject`, {
            method: "POST",
            body: JSON.stringify({ admin_note })
        });
        showToast("Return request rejected");
        renderAdminDashboard();
    } catch (err) {
        showToast(err.message);
    }
}

export async function toggleFlashSaleSetting(enable) {
    const durationEl = document.getElementById("admin-flash-duration");
    const duration_hours = durationEl ? Number(durationEl.value || 5) : 5;
    try {
        const res = await api("/api/admin/flash-sale", {
            method: "PUT",
            body: JSON.stringify({ enabled: Boolean(enable), duration_hours })
        });
        config.flashSaleEnabled = Boolean(res.flash_sale_enabled);
        config.flashSaleEndsAt = res.flash_sale_ends_at || "";
        syncFlashTimer(config.flashSaleEnabled, config.flashSaleEndsAt);
        showToast(config.flashSaleEnabled ? `Flash Sale timer is now Live (${duration_hours}h)` : "Flash Sale timer hidden from customers");
        renderAdminDashboard();
    } catch (err) {
        showToast(err.message);
    }
}

export async function issueRefundRequest(returnId) {
    if (!window.confirm("Issue refund and restock returned items?")) return;
    try {
        const res = await api(`/api/returns/${returnId}/refund`, { method: "POST" });
        const refId = res.razorpay_refund_id || "";
        showToast(`Refund processed (${refId}) — stock restored!`);
        await loadProducts();
        renderAdminDashboard();
    } catch (err) {
        showToast(err.message);
    }
}

export function openQuickEditProduct(productId) {
    quickEditProductId = quickEditProductId === productId ? null : productId;
    renderAdminDashboard();
}

export function cancelQuickEditProduct() {
    quickEditProductId = null;
    renderAdminDashboard();
}

export async function saveQuickEditProduct(productId) {
    const priceInput = document.getElementById(`quick-price-${productId}`);
    const stockInput = document.getElementById(`quick-stock-${productId}`);
    const saveBtn = document.getElementById(`quick-save-${productId}`);
    const errEl = document.getElementById(`quick-err-${productId}`);
    if (errEl) { errEl.textContent = ""; errEl.classList.add("hidden"); }

    const rawPrice = (priceInput?.value || "").trim();
    const rawStock = (stockInput?.value || "").trim();
    const price = Number(rawPrice);
    const stock = Number(rawStock);
    if (!rawPrice || !Number.isInteger(price) || price < 1) {
        if (errEl) { errEl.textContent = "Price must be a whole number ≥ ₹1"; errEl.classList.remove("hidden"); }
        priceInput?.focus();
        return;
    }
    if (rawStock === "" || !Number.isInteger(stock) || stock < 0) {
        if (errEl) { errEl.textContent = "Stock must be a whole number ≥ 0"; errEl.classList.remove("hidden"); }
        stockInput?.focus();
        return;
    }

    if (saveBtn) { saveBtn.disabled = true; saveBtn.textContent = "Saving..."; saveBtn.classList.add("opacity-60"); }
    try {
        const updated = await api(`/api/products/${productId}`, {
            method: "PUT",
            body: JSON.stringify({ price, stock })
        });
        state.products = state.products.map((p) => (p.id === updated.id ? updated : p));
        state.sectionProducts = state.products.filter((p) => (p.store_section || "mall") === state.storeSection);
        quickEditProductId = null;
        showToast(`Updated "${updated.name}" (${formatINR(updated.price)}, ${updated.stock} in stock)`);
        if (state.currentView === "home") fetchSearchResults();
        renderAdminDashboard();
    } catch (err) {
        if (errEl) { errEl.textContent = err.message || "Update failed"; errEl.classList.remove("hidden"); }
        if (saveBtn) { saveBtn.disabled = false; saveBtn.textContent = "Save"; saveBtn.classList.remove("opacity-60"); }
    }
}

export async function advanceSellerOrder(orderId) {
    if (sellerAdvanceBusyIds.has(orderId)) return;
    sellerAdvanceBusyIds.add(orderId);
    const btn = document.getElementById(`hub-advance-${orderId}`);
    if (btn) {
        btn.disabled = true;
        btn.classList.add("opacity-60", "cursor-not-allowed");
        btn.textContent = "Updating...";
    }
    try {
        const updated = await api(`/api/orders/${encodeURIComponent(orderId)}/advance`, { method: "PATCH" });
        showToast(`Order ${orderId} updated to ${updated.status}`);
        await renderAdminDashboard();
    } catch (err) {
        showToast(err.message || "Unable to advance order");
        if (btn) {
            btn.disabled = false;
            btn.classList.remove("opacity-60", "cursor-not-allowed");
        }
        await renderAdminDashboard();
    } finally {
        sellerAdvanceBusyIds.delete(orderId);
    }
}

export function jumpToAdminInventory(stockFilter = "", sectionFilter = "") {
    adminOverviewSubTab = "inventory";
    adminInvStockFilter = stockFilter;
    adminInvSectionFilter = sectionFilter;
    renderAdminDashboard();
}

export function jumpToAdminOrders(statusFilter = "") {
    adminOverviewSubTab = "orders";
    adminOrderStatusFilter = statusFilter;
    renderAdminDashboard();
}

export function toggleAdminCouponForm(forceOpen = null) {
    adminCouponFormOpen = forceOpen !== null ? Boolean(forceOpen) : !adminCouponFormOpen;
    if (!adminCouponFormOpen) adminCouponEditingCode = "";
    renderAdminDashboard();
}

export function editAdminCoupon(code) {
    adminCouponEditingCode = String(code || "").trim().toUpperCase();
    adminCouponFormOpen = true;
    renderAdminDashboard();
    setTimeout(() => document.getElementById("adm-coupon-title")?.focus(), 40);
}

export function resetAdminCouponForm() {
    adminCouponEditingCode = "";
    adminCouponFormOpen = false;
    renderAdminDashboard();
}

export async function toggleAdminCouponField(code, field, nextValue) {
    const cleanCode = String(code || "").trim().toUpperCase();
    const lockKey = `${cleanCode}:${field}`;
    if (adminCouponBusyCodes.has(lockKey)) return;
    adminCouponBusyCodes.add(lockKey);
    try {
        const res = await api(`/api/admin/coupons/${encodeURIComponent(cleanCode)}`, {
            method: "PATCH",
            body: JSON.stringify({ [field]: Boolean(nextValue) })
        });
        if (Array.isArray(res.public_coupons)) {
            const disabling = field === "is_active" && !nextValue;
            syncPublicCoupons(res.public_coupons, {
                clearIfMissing: disabling,
                invalidatedCodes: disabling ? [cleanCode] : []
            });
        }
        const label = field === "show_to_customers"
            ? (nextValue ? `${cleanCode} is now visible on storefront` : `${cleanCode} hidden from storefront`)
            : (nextValue ? `${cleanCode} enabled at checkout` : `${cleanCode} disabled at checkout`);
        showToast(label);
        renderAdminDashboard();
    } catch (err) {
        showToast(err.message || "Failed to update coupon");
        renderAdminDashboard();
    } finally {
        adminCouponBusyCodes.delete(lockKey);
    }
}

export async function deleteAdminCoupon(code) {
    const cleanCode = String(code || "").trim().toUpperCase();
    if (!window.confirm(`Delete coupon "${cleanCode}"? This cannot be undone.`)) return;
    if (adminCouponBusyCodes.has(cleanCode)) return;
    adminCouponBusyCodes.add(cleanCode);
    try {
        const res = await api(`/api/admin/coupons/${encodeURIComponent(cleanCode)}`, { method: "DELETE" });
        if (Array.isArray(res.public_coupons)) {
            syncPublicCoupons(res.public_coupons, { clearIfMissing: true, invalidatedCodes: [cleanCode] });
        }
        if (adminCouponEditingCode === cleanCode) {
            adminCouponEditingCode = "";
            adminCouponFormOpen = false;
        }
        showToast(`Deleted coupon ${cleanCode}`);
        renderAdminDashboard();
    } catch (err) {
        showToast(err.message || "Failed to delete coupon");
    } finally {
        adminCouponBusyCodes.delete(cleanCode);
    }
}

export async function submitAdminCouponForm(e) {
    e.preventDefault();
    if (isSubmittingCoupon) return;
    const errEl = document.getElementById("adm-coupon-form-err");
    const submitBtn = document.getElementById("adm-coupon-submit-btn");
    const showErr = (msg) => {
        if (!errEl) return;
        errEl.textContent = msg;
        errEl.classList.toggle("hidden", !msg);
    };
    showErr("");

    const isEdit = Boolean(adminCouponEditingCode);
    const originalCode = adminCouponEditingCode;
    const code = (document.getElementById("adm-coupon-code")?.value || "").trim().toUpperCase();
    const title = (document.getElementById("adm-coupon-title")?.value || "").trim();
    const description = (document.getElementById("adm-coupon-desc")?.value || "").trim();
    const discount_type = (document.getElementById("adm-coupon-type")?.value || "percent").trim().toLowerCase();
    const rawVal = (document.getElementById("adm-coupon-value")?.value || "").trim();
    const discount_value = Number(rawVal);
    const rawMin = (document.getElementById("adm-coupon-min")?.value || "").trim();
    const min_order_amount = rawMin === "" ? 0 : Number(rawMin);
    const rawMax = (document.getElementById("adm-coupon-max")?.value || "").trim();
    const max_discount = rawMax === "" ? null : Number(rawMax);
    const rawExpiry = (document.getElementById("adm-coupon-expiry")?.value || "").trim();
    const show_to_customers = Boolean(document.getElementById("adm-coupon-visible")?.checked);
    const is_active = Boolean(document.getElementById("adm-coupon-active")?.checked);

    if (!/^[A-Z0-9]{3,20}$/.test(code)) {
        return showErr("Code must be 3–20 uppercase letters or digits (no spaces).");
    }
    if (!title) return showErr("Coupon title is required.");
    if (!rawVal || !Number.isFinite(discount_value) || discount_value <= 0) {
        return showErr("Enter a positive discount value.");
    }
    if (discount_type === "percent" && (discount_value < 1 || discount_value > 90)) {
        return showErr("Percentage discount must be between 1 and 90.");
    }
    if (!Number.isInteger(min_order_amount) || min_order_amount < 0) {
        return showErr("Minimum order must be a whole number ≥ ₹0.");
    }
    if (max_discount !== null && (!Number.isInteger(max_discount) || max_discount <= 0)) {
        return showErr("Max discount cap must be a whole number > ₹0 or left empty.");
    }

    const payload = {
        code,
        title,
        description,
        discount_type,
        discount_value,
        min_order_amount,
        max_discount: discount_type === "percent" ? max_discount : null,
        expires_at: rawExpiry ? `${rawExpiry}T23:59:59Z` : "",
        show_to_customers,
        is_active
    };

    isSubmittingCoupon = true;
    if (submitBtn) {
        submitBtn.disabled = true;
        submitBtn.classList.add("opacity-70", "cursor-not-allowed");
        submitBtn.textContent = isEdit ? "Saving..." : "Creating...";
    }
    try {
        const res = isEdit
            ? await api(`/api/admin/coupons/${encodeURIComponent(originalCode)}`, { method: "PATCH", body: JSON.stringify(payload) })
            : await api("/api/admin/coupons", { method: "POST", body: JSON.stringify(payload) });
        if (Array.isArray(res.public_coupons)) {
            const invalidatedCodes = [];
            if (isEdit && originalCode !== code) invalidatedCodes.push(originalCode);
            if (isEdit && !is_active) invalidatedCodes.push(code);
            syncPublicCoupons(res.public_coupons, {
                clearIfMissing: isEdit && (!is_active || originalCode !== code),
                invalidatedCodes
            });
        }
        adminCouponFormOpen = false;
        adminCouponEditingCode = "";
        showToast(
            isEdit
                ? (originalCode !== code ? `Coupon renamed ${originalCode} → ${code}!` : `Coupon ${code} updated!`)
                : `Coupon ${code} created!`
        );
        renderAdminDashboard();
    } catch (err) {
        showErr(err.message || "Unable to save coupon.");
        if (submitBtn) {
            submitBtn.disabled = false;
            submitBtn.classList.remove("opacity-70", "cursor-not-allowed");
            submitBtn.textContent = isEdit ? "Save Coupon" : "Create Coupon";
        }
    } finally {
        isSubmittingCoupon = false;
    }
}

export async function renderAdminDashboard() {
    const el = document.getElementById("admin-dashboard-content");
    if (!el) return;

    const roleBadgeEl = document.getElementById("hub-role-badge");
    if (roleBadgeEl) {
        roleBadgeEl.textContent = state.user?.role === "admin" ? "ADMIN" : "SELLER";
    }

    if (!canManageCatalog()) {
        el.innerHTML = `
            <div class="bg-white dark:bg-[#151522] rounded-2xl border border-[#D6D6E2] dark:border-white/10 p-10 text-center max-w-lg mx-auto">
                <div class="text-4xl mb-3">🛡️</div>
                <h2 class="text-lg font-extrabold text-[#0C0C14] dark:text-white">Seller or admin access required</h2>
                <p class="text-sm text-slate-500 dark:text-[#9E9EB3] mt-1 mb-5">Sign in as an approved seller or administrator to manage inventory, earnings, and store metrics.</p>
                ${config.demoAdminEnabled ? `
                <button onclick="loginDemoAdmin().then(() => renderAdminDashboard())" class="btn-wine font-bold px-6 py-2.5 rounded-full text-sm cursor-pointer">
                    🛡️ 1-Click Demo Admin Login
                </button>` : `
                <button onclick="switchAuthTab('login'); openAuthModal();" class="btn-wine font-bold px-6 py-2.5 rounded-full text-sm cursor-pointer">
                    Sign In
                </button>`}
            </div>`;
        return;
    }

    const isAdminUser = state.user?.role === "admin";
    el.innerHTML = `<div class="text-sm text-slate-500 dark:text-[#9E9EB3] py-6">Loading store analytics...</div>`;

    try {
        const returnsUrl = adminReturnsFilter ? `/api/returns?status=${encodeURIComponent(adminReturnsFilter)}` : "/api/returns";
        const ordersUrl = isAdminUser ? "/api/orders" : "/api/orders?scope=seller";
        const requests = [
            api("/api/admin/analytics"),
            api("/api/seller/earnings"),
            api(returnsUrl),
            api(ordersUrl)
        ];
        if (isAdminUser) {
            requests.push(api("/api/admin/seller-applications"));
            requests.push(api("/api/admin/coupons"));
        }
        const [analytics, earnings, returnItems = [], hubOrders = [], applications = [], adminCouponsResp = {}] = await Promise.all(requests);
        const adminCoupons = Array.isArray(adminCouponsResp?.coupons) ? adminCouponsResp.coupons : [];

        const visibleProducts = isAdminUser
            ? state.products
            : state.products.filter((p) => p.seller_id === state.user.id);

        const activeListingsCount = earnings.active_listings ?? visibleProducts.length;
        const lowStockOnlyCount = visibleProducts.filter((p) => {
            const s = Number(p.stock ?? 15);
            return s > 0 && s <= 5;
        }).length;
        const outOfStockCount = visibleProducts.filter((p) => Number(p.stock ?? 15) <= 0).length;
        const lowStockTotalCount = earnings.low_stock_count ?? (lowStockOnlyCount + outOfStockCount);
        const pendingOrdersCount = earnings.pending_orders_count ?? hubOrders.filter((o) => !["Delivered", "Cancelled"].includes(o.status)).length;

        const inventoryCategories = [...new Set(visibleProducts.map((p) => p.category).filter(Boolean))].sort();
        if (adminInvCategory && !inventoryCategories.includes(adminInvCategory)) {
            adminInvCategory = "";
        }

        const buildProductRowHtml = (p) => {
            const stock = Number(p.stock ?? 15);
            const isMinutes = (p.store_section || "mall") === "minutes";
            const stockBadge = stock <= 0
                ? `<span class="px-2.5 py-0.5 rounded-full bg-[#E05263]/15 text-[#E05263] text-[11px] font-bold">Out of Stock</span>`
                : stock <= 5
                    ? `<span class="px-2.5 py-0.5 rounded-full bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] text-[11px] font-bold">${stock} left</span>`
                    : `<span class="px-2.5 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] text-[11px] font-bold">${stock} in stock</span>`;
            const isQuickEditing = quickEditProductId === p.id;
            const quickRowHtml = isQuickEditing ? `
                <tr class="bg-[#44142C]/6 dark:bg-[#44142C]/25 border-t border-[#642444]/30">
                    <td colspan="5" class="px-4 py-3">
                        <div class="flex flex-wrap items-end gap-3">
                            <div>
                                <label for="quick-price-${p.id}" class="block text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-[#D9B06C] mb-1">Price (₹)</label>
                                <input id="quick-price-${p.id}" type="number" min="1" step="1" value="${p.price}" class="w-28 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs font-bold text-[#0C0C14] dark:text-white outline-none focus:border-[#642444]">
                            </div>
                            <div>
                                <label for="quick-stock-${p.id}" class="block text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-[#D9B06C] mb-1">Stock Qty</label>
                                <input id="quick-stock-${p.id}" type="number" min="0" step="1" value="${stock}" class="w-24 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs font-bold text-[#0C0C14] dark:text-white outline-none focus:border-[#642444]">
                            </div>
                            <div class="flex items-center gap-2">
                                <button id="quick-save-${p.id}" type="button" onclick="saveQuickEditProduct(${p.id})" class="min-h-[34px] px-3.5 py-1.5 rounded-lg btn-wine text-xs font-bold cursor-pointer">Save</button>
                                <button type="button" onclick="cancelQuickEditProduct()" class="min-h-[34px] px-3 py-1.5 rounded-lg border border-[#D6D6E2] dark:border-white/15 text-xs font-semibold text-[#0C0C14] dark:text-[#E4E4EC] cursor-pointer">Cancel</button>
                            </div>
                            <p id="quick-err-${p.id}" role="alert" class="hidden text-[11px] font-semibold text-[#E05263] w-full"></p>
                        </div>
                    </td>
                </tr>` : "";
            return `
                <tr class="border-t border-[#D6D6E2] dark:border-white/10 hover:bg-[#E4E4EC]/30 dark:hover:bg-[#1E1E2E]/60 transition">
                    <td class="px-4 py-3">
                        <div class="flex items-center gap-3">
                            <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-10 h-10 rounded-lg object-contain bg-[#E4E4EC] dark:bg-[#1E1E2E] p-0.5 shrink-0">
                            <div class="min-w-0">
                                <div class="font-bold text-[#0C0C14] dark:text-white truncate max-w-[220px]">${escapeHTML(p.name)}</div>
                                <div class="text-[11px] text-slate-500 dark:text-[#9E9EB3]">${escapeHTML(p.brand || "ShopEase")} • #${p.id}</div>
                            </div>
                        </div>
                    </td>
                    <td class="px-4 py-3 text-xs text-slate-600 dark:text-[#E4E4EC] whitespace-nowrap">
                        <div>${escapeHTML(p.category)}</div>
                        <span class="mt-0.5 inline-block px-1.5 py-0.5 rounded-full text-[9px] font-bold ${isMinutes ? "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B]" : "bg-[#642444]/15 text-[#642444] dark:text-[#D9B06C]"}">${isMinutes ? "⚡ Minutes" : "Mall"}</span>
                    </td>
                    <td class="px-4 py-3 font-bold text-[#0C0C14] dark:text-white tabular-nums whitespace-nowrap">${formatINR(p.price)}</td>
                    <td class="px-4 py-3 whitespace-nowrap">${stockBadge}</td>
                    <td class="px-4 py-3 text-right whitespace-nowrap">
                        <div class="inline-flex items-center gap-1.5">
                            <button type="button" onclick="openQuickEditProduct(${p.id})" class="min-h-[34px] px-2.5 py-1.5 rounded-lg border ${isQuickEditing ? "border-[#642444] bg-[#642444]/15 text-[#642444] dark:text-[#D9B06C]" : "border-[#D6D6E2] dark:border-white/15 text-[#0C0C14] dark:text-[#E4E4EC] hover:border-[#642444]"} text-xs font-bold cursor-pointer">Quick Edit</button>
                            <button type="button" onclick="draftProductWithAI(${p.id}, 'listing_seo')" class="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[#642444]/12 dark:bg-[#642444]/35 border border-[#642444]/35 hover:bg-[#642444]/25 text-xs font-bold text-[#642444] dark:text-[#D9B06C] cursor-pointer">Draft with AI</button>
                            <button type="button" onclick="draftProductWithAI(${p.id}, 'listing_policy')" class="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-[#E5A93B]/15 dark:bg-[#E5A93B]/20 border border-[#E5A93B]/40 hover:bg-[#E5A93B]/25 text-xs font-bold text-[#8A5A12] dark:text-[#D9B06C] cursor-pointer">Policy Audit</button>
                            <button type="button" onclick="openEditProductModal(${p.id})" class="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-[#D6D6E2] dark:border-white/15 hover:border-[#642444] text-xs font-semibold text-[#0C0C14] dark:text-[#E4E4EC] cursor-pointer">Edit</button>
                            <button type="button" onclick="deleteProduct(${p.id})" class="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-[#E05263]/40 text-xs font-semibold text-[#E05263] hover:bg-[#E05263]/10 cursor-pointer">Delete</button>
                        </div>
                    </td>
                </tr>${quickRowHtml}`;
        };

        const getFilteredInventory = () => {
            const q = adminInvSearch.trim().toLowerCase();
            return visibleProducts.filter((p) => {
                if (q) {
                    const hay = `${p.name || ""} ${p.brand || ""} ${p.id || ""}`.toLowerCase();
                    if (!hay.includes(q)) return false;
                }
                if (adminInvCategory && p.category !== adminInvCategory) return false;
                if (adminInvSectionFilter && (p.store_section || "mall") !== adminInvSectionFilter) return false;
                const stock = Number(p.stock ?? 15);
                if (adminInvStockFilter === "in" && stock <= 5) return false;
                if (adminInvStockFilter === "low" && (stock < 1 || stock > 5)) return false;
                if (adminInvStockFilter === "low_or_out" && stock > 5) return false;
                if (adminInvStockFilter === "out" && stock !== 0) return false;
                return true;
            });
        };

        const initialFiltered = getFilteredInventory();
        const rowsHtml = initialFiltered.length
            ? initialFiltered.map(buildProductRowHtml).join("")
            : visibleProducts.length === 0
                ? `<tr><td colspan="5" class="px-4 py-10 text-center space-y-2.5"><div class="text-sm font-bold text-[#0C0C14] dark:text-white">No listings yet</div><p class="text-xs text-slate-500 dark:text-[#9E9EB3]">Add your first Mall or Minutes product to start selling.</p><button type="button" onclick="openAdminModal()" class="mt-2 btn-wine px-4 py-2 rounded-full text-xs font-bold cursor-pointer">+ Add Your First Product</button></td></tr>`
                : `<tr><td colspan="5" class="px-4 py-8 text-center text-xs text-slate-500 dark:text-[#9E9EB3]">No products match your inventory filters.</td></tr>`;

        // Orders tab counts & rendering
        const orderStatuses = ["All", "Confirmed", "Packed", "Shipped", "Delivered", "Cancelled"];
        const orderCounts = { All: hubOrders.length };
        orderStatuses.slice(1).forEach((st) => {
            orderCounts[st] = hubOrders.filter((o) => o.status === st).length;
        });
        const filteredHubOrders = adminOrderStatusFilter
            ? hubOrders.filter((o) => o.status === adminOrderStatusFilter)
            : hubOrders;

        const renderHubOrderCard = (o) => {
            const cancelled = o.status === "Cancelled";
            const delivered = o.status === "Delivered";
            const idx = Number(o.stageIndex ?? 0);
            const nextStage = config.orderStages[idx + 1] || null;
            const isMixed = Boolean(o.isMixedSeller);
            const canAdvance = isAdminUser
                ? (!cancelled && !delivered && Boolean(nextStage))
                : Boolean(o.canAdvance && !isMixed && nextStage);
            const amountLabel = isAdminUser ? "Order Total" : "Your Subtotal";
            const amountValue = isAdminUser ? o.total : (o.sellerSubtotal ?? o.total);
            const statusCls = cancelled
                ? "bg-[#E05263]/15 text-[#E05263]"
                : delivered
                    ? "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B]"
                    : "bg-[#642444]/15 dark:bg-[#642444]/40 text-[#642444] dark:text-[#D9B06C]";

            const actionHtml = (!cancelled && !delivered && nextStage)
                ? (canAdvance
                    ? `<button id="hub-advance-${escapeHTML(o.orderId)}" type="button" onclick="advanceSellerOrder('${escapeHTML(o.orderId)}')" class="min-h-[38px] px-3.5 py-1.5 rounded-full btn-wine text-xs font-bold cursor-pointer whitespace-nowrap">Mark as ${escapeHTML(nextStage)} →</button>`
                    : `<button type="button" disabled title="Mixed-seller order — fulfilled by Admin" class="min-h-[38px] px-3.5 py-1.5 rounded-full border border-[#D6D6E2] dark:border-white/15 bg-[#E4E4EC]/60 dark:bg-[#1E1E2E] text-slate-500 dark:text-[#9E9EB3] text-xs font-semibold cursor-not-allowed whitespace-nowrap">Admin Fulfillment Only</button>`)
                : "";

            return `
                <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl overflow-hidden shadow-sm">
                    <div class="bg-[#E4E4EC]/50 dark:bg-[#1E1E2E] px-4 py-3 border-b border-[#D6D6E2] dark:border-white/10 flex flex-wrap items-center justify-between gap-2.5 text-xs">
                        <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
                            <div><span class="text-slate-500 dark:text-[#9E9EB3]">Order:</span> <strong class="text-[#0C0C14] dark:text-white">${escapeHTML(o.orderId)}</strong></div>
                            <div class="text-slate-600 dark:text-[#9E9EB3]">${escapeHTML(o.date)}</div>
                            <div><span class="text-slate-500 dark:text-[#9E9EB3]">${amountLabel}:</span> <strong class="text-[#642444] dark:text-[#D9B06C] tabular-nums">${formatINR(amountValue)}</strong></div>
                            <div class="text-slate-500 dark:text-[#9E9EB3]">${escapeHTML(o.paymentMethod)}</div>
                        </div>
                        <div class="flex flex-wrap items-center gap-2">
                            <span class="px-2.5 py-0.5 rounded-full font-bold ${statusCls}">${escapeHTML(o.status)}</span>
                            ${isMixed ? `<span class="px-2 py-0.5 rounded-full bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] text-[10px] font-bold" title="Contains items from other sellers">Mixed-Seller</span>` : ""}
                            ${actionHtml}
                        </div>
                    </div>
                    <div class="p-4 space-y-2.5">
                        ${(o.items || []).map((it) => {
                            const sec = it.store_section || getProduct(it.id)?.store_section || "mall";
                            const isMin = sec === "minutes";
                            return `
                                <div class="flex items-center justify-between gap-2.5 text-xs">
                                    <div class="flex items-center gap-2.5 min-w-0">
                                        <img src="${it.image}" onerror="this.src='${it.fallback}'" class="w-10 h-10 rounded-lg object-contain bg-[#E4E4EC] dark:bg-[#1E1E2E] p-0.5 shrink-0">
                                        <div class="min-w-0">
                                            <div class="flex items-center gap-1.5 flex-wrap">
                                                <span class="font-bold text-[#0C0C14] dark:text-white truncate">${escapeHTML(it.name)}</span>
                                                <span class="px-1.5 py-0.5 rounded text-[9px] font-bold ${isMin ? "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B]" : "bg-[#642444]/12 dark:bg-[#642444]/40 text-[#642444] dark:text-[#D9B06C]"}">${isMin ? "⚡ 15–20 min" : "Mall"}</span>
                                            </div>
                                            <div class="text-slate-500 dark:text-[#9E9EB3]">${escapeHTML(it.variant || "Standard")} × ${it.qty} (${formatINR(it.price)} each)</div>
                                        </div>
                                    </div>
                                    <span class="font-bold text-[#0C0C14] dark:text-white tabular-nums shrink-0">${formatINR(it.price * it.qty)}</span>
                                </div>`;
                        }).join("")}
                        <div class="pt-2.5 border-t border-[#D6D6E2]/70 dark:border-white/10 text-[11px] text-slate-600 dark:text-[#9E9EB3]">
                            <strong class="text-[#0C0C14] dark:text-[#E4E4EC]">Ship to:</strong> ${escapeHTML(o.address?.name || "")}, ${escapeHTML(o.address?.street || "")}, ${escapeHTML(o.address?.city || "")} - ${escapeHTML(o.address?.pin || "")}${o.address?.phone ? ` (${escapeHTML(o.address.phone)})` : ""}
                        </div>
                    </div>
                </div>`;
        };

        const ordersTabHtml = `
            <div class="space-y-4">
                <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-1">
                    ${orderStatuses.map((st) => {
                        const val = st === "All" ? "" : st;
                        const active = adminOrderStatusFilter === val;
                        return `<button type="button" data-hub-order-status="${val}" class="hub-order-filter-btn min-h-[36px] px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer border transition ${active ? "bg-[#642444] text-white border-[#642444]" : "bg-white dark:bg-[#151522] text-slate-600 dark:text-[#E4E4EC] border-[#D6D6E2] dark:border-white/15 hover:border-[#642444]/40"}">${st} <span class="opacity-80 tabular-nums">(${orderCounts[st] || 0})</span></button>`;
                    }).join("")}
                </div>
                <div id="admin-orders-list" class="space-y-3">
                    ${filteredHubOrders.length
                        ? filteredHubOrders.map(renderHubOrderCard).join("")
                        : `<div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-8 text-center space-y-1.5">
                               <div class="text-sm font-bold text-[#0C0C14] dark:text-white">${hubOrders.length === 0 ? "No orders yet" : "No orders match this status"}</div>
                               <p class="text-xs text-slate-500 dark:text-[#9E9EB3]">${hubOrders.length === 0 ? "Orders containing your products will appear here for fulfillment." : "Try selecting another status filter above."}</p>
                           </div>`}
                </div>
            </div>`;

        const pendingAppsCount = isAdminUser ? applications.filter((a) => a.status === "pending").length : 0;
        const openReturnsCount = returnItems.filter((rr) => rr.status === "requested" || rr.status === "approved").length;
        const moderationCount = pendingAppsCount + openReturnsCount;

        const subTabBtnClass = (key) =>
            `min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer transition inline-flex items-center gap-1.5 whitespace-nowrap ${
                adminOverviewSubTab === key
                    ? "bg-[#642444]/15 dark:bg-[#642444]/40 text-[#642444] dark:text-[#D9B06C] border border-[#642444]/40 dark:border-[#D9B06C]/40"
                    : "bg-white dark:bg-[#151522] text-slate-600 dark:text-[#E4E4EC] border border-[#D6D6E2] dark:border-white/15 hover:border-[#642444]/40"
            }`;

        const subTabsHtml = `
            <div class="flex items-center gap-2 overflow-x-auto no-scrollbar mb-5 pb-3 border-b border-[#D6D6E2] dark:border-white/10">
                <button type="button" data-admin-subtab="overview" class="${subTabBtnClass("overview")}">Overview &amp; Analytics</button>
                <button type="button" data-admin-subtab="inventory" class="${subTabBtnClass("inventory")}">Inventory (${visibleProducts.length})</button>
                <button type="button" data-admin-subtab="orders" class="${subTabBtnClass("orders")}">Orders ${pendingOrdersCount > 0 ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-[#642444] text-white tabular-nums">${pendingOrdersCount}</span>` : `<span class="text-[10px] text-slate-400 tabular-nums">(${hubOrders.length})</span>`}</button>
                <button type="button" data-admin-subtab="moderation" class="${subTabBtnClass("moderation")}">Sellers &amp; Returns ${moderationCount > 0 ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-[#E5A93B]/25 text-[#8A5A12] dark:text-[#D9B06C] tabular-nums">${moderationCount}</span>` : `<span class="text-[10px] text-slate-400 tabular-nums">(0)</span>`}</button>
            </div>`;

        const lowStockAlertStrip = lowStockTotalCount > 0 ? `
            <div class="bg-[#E5A93B]/15 border border-[#E5A93B]/45 rounded-2xl px-4 py-3 mb-5 flex flex-wrap items-center justify-between gap-2.5">
                <div class="text-xs sm:text-sm font-semibold text-[#8A5A12] dark:text-[#D9B06C]">
                    ⚠️ <strong>${lowStockTotalCount}</strong> product${lowStockTotalCount === 1 ? "" : "s"} need restocking${outOfStockCount > 0 ? ` (${outOfStockCount} out of stock)` : ""}.
                </div>
                <button type="button" onclick="jumpToAdminInventory('low_or_out', '')" class="min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#642444] hover:bg-[#822F59] text-white text-xs font-bold cursor-pointer whitespace-nowrap">Review Low Stock →</button>
            </div>` : "";

        const newSellerEmptyHtml = (visibleProducts.length === 0 || (earnings.orders_count === 0 && !isAdminUser)) ? `
            <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-6 mb-5 text-center space-y-2">
                <div class="text-3xl">${visibleProducts.length === 0 ? "🛍️" : "📈"}</div>
                <h3 class="text-base font-extrabold text-[#0C0C14] dark:text-white">${visibleProducts.length === 0 ? "Welcome to your Seller Hub!" : "No sales recorded yet"}</h3>
                <p class="text-xs text-slate-500 dark:text-[#9E9EB3] max-w-md mx-auto">${visibleProducts.length === 0 ? "List your first Mall or Minutes product to start receiving customer orders." : "Your active listings are live on ShopEase. Once customers purchase them, sales and payouts appear here."}</p>
                ${visibleProducts.length === 0 ? `<button type="button" onclick="openAdminModal()" class="mt-2 btn-wine px-5 py-2.5 rounded-full text-xs font-bold cursor-pointer">+ Add Your First Product</button>` : `<button type="button" onclick="jumpToAdminInventory('', '')" class="mt-2 px-4 py-2 rounded-full border border-[#642444]/50 text-[#642444] dark:text-[#D9B06C] text-xs font-bold cursor-pointer">View Inventory →</button>`}
            </div>` : "";

        const quickPillCls = (active) =>
            `min-h-[34px] px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer border whitespace-nowrap transition ${active ? "bg-[#642444] text-white border-[#642444]" : "bg-white dark:bg-[#151522] text-slate-600 dark:text-[#E4E4EC] border-[#D6D6E2] dark:border-white/15 hover:border-[#642444]/40"}`;

        const isPillAll = !adminInvSectionFilter && !adminInvStockFilter;

        const flashCardHtml = isAdminUser ? `
            <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-5 shadow-sm mb-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                    <div class="flex items-center gap-2">
                        <h3 class="text-sm font-extrabold text-[#0C0C14] dark:text-white">Flash Sale Timer</h3>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${config.flashSaleEnabled ? "bg-[#2ECC8B]/15 text-[#2ECC8B]" : "bg-[#E4E4EC] dark:bg-[#1E1E2E] text-slate-500 dark:text-[#9E9EB3]"}">${config.flashSaleEnabled ? "Live" : "Hidden"}</span>
                    </div>
                    <p class="text-xs text-slate-500 dark:text-[#9E9EB3] mt-0.5">${config.flashSaleEnabled && config.flashSaleEndsAt ? `Countdown active until ${escapeHTML(config.flashSaleEndsAt.slice(0, 16).replace("T", " "))} UTC` : "Hidden from storefront visitors by default."}</p>
                </div>
                <div class="flex items-center gap-2.5">
                    <select id="admin-flash-duration" aria-label="Flash sale duration" class="px-2.5 py-2 rounded-lg bg-[#E4E4EC] dark:bg-[#1E1E2E] border border-[#D6D6E2] dark:border-white/15 text-xs font-semibold text-[#0C0C14] dark:text-white outline-none">
                        <option value="1">1h</option>
                        <option value="3">3h</option>
                        <option value="5" selected>5h</option>
                        <option value="12">12h</option>
                        <option value="24">24h</option>
                    </select>
                    <button type="button" onclick="toggleFlashSaleSetting(${config.flashSaleEnabled ? "false" : "true"})" class="${config.flashSaleEnabled ? "px-4 py-2 rounded-full border border-[#E05263]/50 text-[#E05263] hover:bg-[#E05263]/10 text-xs font-bold cursor-pointer" : "btn-wine px-4 py-2 rounded-full text-xs font-bold cursor-pointer"}">
                        ${config.flashSaleEnabled ? "Hide from Customers" : "Show to Customers"}
                    </button>
                </div>
            </div>` : "";

        const editingCoupon = adminCouponEditingCode
            ? adminCoupons.find((c) => c.code === adminCouponEditingCode) || null
            : null;
        const couponFormHtml = (isAdminUser && adminCouponFormOpen) ? `
            <form id="adm-coupon-form" novalidate onsubmit="submitAdminCouponForm(event)" class="p-4 bg-[#E4E4EC]/40 dark:bg-[#1E1E2E] border-b border-[#D6D6E2] dark:border-white/10 space-y-3">
                <div class="flex items-center justify-between gap-2">
                    <h4 class="text-xs font-extrabold uppercase tracking-wider text-[#642444] dark:text-[#D9B06C]">${editingCoupon ? `Edit Coupon: ${escapeHTML(editingCoupon.code)}` : "Create New Coupon"}</h4>
                    <button type="button" onclick="resetAdminCouponForm()" class="text-xs font-semibold text-slate-500 hover:text-[#0C0C14] dark:hover:text-white cursor-pointer">Cancel</button>
                </div>
                <div id="adm-coupon-form-err" role="alert" class="hidden rounded-lg border border-[#E05263]/50 bg-[#E05263]/10 px-3 py-2 text-xs font-semibold text-[#E05263]"></div>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                        <label for="adm-coupon-code" class="block text-[11px] font-semibold text-slate-600 dark:text-[#E4E4EC] mb-1">Code *</label>
                        <input id="adm-coupon-code" type="text" maxlength="20" value="${escapeHTML(editingCoupon?.code || "")}" placeholder="e.g. FESTIVE20" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs uppercase font-mono outline-none focus:border-[#642444]">
                        ${editingCoupon ? `<p class="text-[10px] text-slate-500 dark:text-[#9E9EB3] mt-1 leading-snug">Renaming updates the storefront code; past orders keep their original code.</p>` : ""}
                    </div>
                    <div class="sm:col-span-2">
                        <label for="adm-coupon-title" class="block text-[11px] font-semibold text-slate-600 dark:text-[#E4E4EC] mb-1">Title *</label>
                        <input id="adm-coupon-title" type="text" maxlength="80" value="${escapeHTML(editingCoupon?.title || "")}" placeholder="e.g. Festive 20% Off" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs outline-none focus:border-[#642444]">
                    </div>
                </div>
                <div>
                    <label for="adm-coupon-desc" class="block text-[11px] font-semibold text-slate-600 dark:text-[#E4E4EC] mb-1">Description</label>
                    <input id="adm-coupon-desc" type="text" maxlength="240" value="${escapeHTML(editingCoupon?.description || "")}" placeholder="Short promo text shown on storefront coupon card" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs outline-none focus:border-[#642444]">
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div>
                        <label for="adm-coupon-type" class="block text-[11px] font-semibold text-slate-600 dark:text-[#E4E4EC] mb-1">Type</label>
                        <select id="adm-coupon-type" class="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs font-semibold outline-none focus:border-[#642444]">
                            <option value="percent" ${editingCoupon?.discount_type === "flat" ? "" : "selected"}>Percent (%)</option>
                            <option value="flat" ${editingCoupon?.discount_type === "flat" ? "selected" : ""}>Flat (₹)</option>
                        </select>
                    </div>
                    <div>
                        <label for="adm-coupon-value" class="block text-[11px] font-semibold text-slate-600 dark:text-[#E4E4EC] mb-1">Value *</label>
                        <input id="adm-coupon-value" type="number" min="1" step="1" value="${editingCoupon ? editingCoupon.discount_value : ""}" placeholder="15" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs outline-none focus:border-[#642444]">
                    </div>
                    <div>
                        <label for="adm-coupon-min" class="block text-[11px] font-semibold text-slate-600 dark:text-[#E4E4EC] mb-1">Min Order (₹)</label>
                        <input id="adm-coupon-min" type="number" min="0" step="1" value="${editingCoupon ? editingCoupon.min_order_amount : 0}" placeholder="0" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs outline-none focus:border-[#642444]">
                    </div>
                    <div>
                        <label for="adm-coupon-max" class="block text-[11px] font-semibold text-slate-600 dark:text-[#E4E4EC] mb-1">Max Cap (₹)</label>
                        <input id="adm-coupon-max" type="number" min="1" step="1" value="${editingCoupon?.max_discount ?? ""}" placeholder="Optional" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs outline-none focus:border-[#642444]">
                    </div>
                </div>
                <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div class="flex flex-wrap items-center gap-3 text-xs">
                        <div>
                            <label for="adm-coupon-expiry" class="text-[11px] font-semibold text-slate-600 dark:text-[#E4E4EC] mr-1.5">Expiry (optional):</label>
                            <input id="adm-coupon-expiry" type="date" value="${escapeHTML(editingCoupon?.expires_at ? String(editingCoupon.expires_at).slice(0, 10) : "")}" class="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs outline-none">
                        </div>
                        <label class="inline-flex items-center gap-1.5 font-semibold text-[#0C0C14] dark:text-[#E4E4EC] cursor-pointer">
                            <input id="adm-coupon-active" type="checkbox" ${!editingCoupon || editingCoupon.is_active ? "checked" : ""} class="accent-[#642444] w-4 h-4 rounded">
                            <span>Active at checkout</span>
                        </label>
                        <label class="inline-flex items-center gap-1.5 font-semibold text-[#0C0C14] dark:text-[#E4E4EC] cursor-pointer">
                            <input id="adm-coupon-visible" type="checkbox" ${editingCoupon?.show_to_customers ? "checked" : ""} class="accent-[#642444] w-4 h-4 rounded">
                            <span>Show to customers</span>
                        </label>
                    </div>
                    <button id="adm-coupon-submit-btn" type="submit" class="min-h-[36px] px-4 py-1.5 rounded-full btn-wine text-xs font-bold cursor-pointer">${editingCoupon ? "Save Coupon" : "Create Coupon"}</button>
                </div>
            </form>` : "";

        const couponsCardHtml = isAdminUser ? `
            <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl overflow-hidden shadow-sm mb-6">
                <div class="px-4 sm:px-5 py-4 border-b border-[#D6D6E2] dark:border-white/10 flex flex-wrap items-center justify-between gap-2.5">
                    <div>
                        <h3 class="text-sm font-extrabold text-[#0C0C14] dark:text-white">Coupons &amp; Promos (${adminCoupons.length})</h3>
                        <p class="text-xs text-slate-500 dark:text-[#9E9EB3] mt-0.5">Control storefront visibility and checkout redemption in real time.</p>
                    </div>
                    <button type="button" onclick="toggleAdminCouponForm()" class="min-h-[36px] px-3.5 py-1.5 rounded-full ${adminCouponFormOpen ? "border border-[#D6D6E2] dark:border-white/20 text-[#0C0C14] dark:text-white" : "btn-wine"} text-xs font-bold cursor-pointer whitespace-nowrap">${adminCouponFormOpen ? "Close Form" : "+ Create Coupon"}</button>
                </div>
                ${couponFormHtml}
                <div class="divide-y divide-[#D6D6E2]/70 dark:divide-white/10">
                    ${adminCoupons.length === 0
                        ? `<div class="p-6 text-center text-xs text-slate-500 dark:text-[#9E9EB3]">No coupons configured yet.</div>`
                        : adminCoupons.map((c) => {
                            const statusPill = !c.is_active
                                ? `<span class="px-2 py-0.5 rounded-full bg-[#E05263]/15 text-[#E05263] text-[10px] font-bold">Disabled</span>`
                                : c.is_expired
                                    ? `<span class="px-2 py-0.5 rounded-full bg-[#E05263]/15 text-[#E05263] text-[10px] font-bold">Expired</span>`
                                    : c.show_to_customers
                                        ? `<span class="px-2 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] text-[10px] font-bold">Live on Storefront</span>`
                                        : `<span class="px-2 py-0.5 rounded-full bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] text-[10px] font-bold">Code-Only / Hidden</span>`;
                            return `
                                <div class="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                                    <div class="min-w-0">
                                        <div class="flex items-center gap-2 flex-wrap">
                                            <span class="font-mono text-xs font-extrabold px-2 py-0.5 rounded bg-[#44142C] text-[#D9B06C]">${escapeHTML(c.code)}</span>
                                            <span class="text-xs font-bold text-[#0C0C14] dark:text-white">${escapeHTML(c.label)}</span>
                                            ${statusPill}
                                            <span class="text-[11px] text-slate-500 dark:text-[#9E9EB3] tabular-nums">${c.redemptions || 0} redeemed</span>
                                            ${c.expires_at ? `<span class="text-[10px] text-slate-500 dark:text-[#9E9EB3]">Exp: ${escapeHTML(String(c.expires_at).slice(0, 10))}</span>` : ""}
                                        </div>
                                        <div class="text-xs text-slate-500 dark:text-[#9E9EB3] mt-1">${escapeHTML(c.title)}${c.description ? ` — ${escapeHTML(c.description)}` : ""}</div>
                                    </div>
                                    <div class="flex flex-wrap items-center gap-3 shrink-0">
                                        <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0C0C14] dark:text-[#E4E4EC] cursor-pointer whitespace-nowrap">
                                            <input type="checkbox" ${c.show_to_customers ? "checked" : ""} onchange="toggleAdminCouponField('${escapeHTML(c.code)}', 'show_to_customers', this.checked)" class="accent-[#2ECC8B] w-4 h-4 rounded cursor-pointer">
                                            <span>Show to Customers</span>
                                        </label>
                                        <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#0C0C14] dark:text-[#E4E4EC] cursor-pointer whitespace-nowrap">
                                            <input type="checkbox" ${c.is_active ? "checked" : ""} onchange="toggleAdminCouponField('${escapeHTML(c.code)}', 'is_active', this.checked)" class="accent-[#642444] w-4 h-4 rounded cursor-pointer">
                                            <span>Active at Checkout</span>
                                        </label>
                                        <div class="inline-flex items-center gap-1.5">
                                            <button type="button" onclick="editAdminCoupon('${escapeHTML(c.code)}')" class="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#D6D6E2] dark:border-white/15 hover:border-[#642444] text-xs font-semibold text-[#0C0C14] dark:text-[#E4E4EC] cursor-pointer">Edit</button>
                                            <button type="button" onclick="deleteAdminCoupon('${escapeHTML(c.code)}')" class="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E05263]/40 text-xs font-semibold text-[#E05263] hover:bg-[#E05263]/10 cursor-pointer">Delete</button>
                                        </div>
                                    </div>
                                </div>`;
                        }).join("")}
                </div>
            </div>` : "";

        const appsSectionHtml = isAdminUser ? `
            <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl overflow-hidden shadow-sm mb-6">
                <div class="px-5 py-4 border-b border-[#D6D6E2] dark:border-white/10 flex items-center justify-between">
                    <h2 class="text-base font-extrabold text-[#0C0C14] dark:text-white">Seller Applications (${applications.length})</h2>
                    <span class="text-xs text-slate-500 dark:text-[#9E9EB3]">Founder Moderation</span>
                </div>
                <div class="table-scroll-wrap">
                    <table class="w-full min-w-[560px] text-sm text-left">
                        <thead class="bg-[#E4E4EC]/60 dark:bg-[#1E1E2E] text-[11px] uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">
                            <tr>
                                <th class="px-4 py-3">Store</th>
                                <th class="px-4 py-3">Owner</th>
                                <th class="px-4 py-3">Status</th>
                                <th class="px-4 py-3 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${applications.length === 0
                                ? `<tr><td colspan="4" class="px-4 py-6 text-center text-xs text-slate-500 dark:text-[#9E9EB3]">No seller applications yet.</td></tr>`
                                : applications.map((a) => {
                                    const badge = a.status === "approved"
                                        ? `<span class="px-2.5 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] text-[11px] font-bold">Approved</span>`
                                        : a.status === "pending"
                                            ? `<span class="px-2.5 py-0.5 rounded-full bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] text-[11px] font-bold">Pending</span>`
                                            : `<span class="px-2.5 py-0.5 rounded-full bg-[#E05263]/15 text-[#E05263] text-[11px] font-bold">${escapeHTML(a.status)}</span>`;
                                    const fssaiBadge = a.sells_groceries
                                        ? (a.fssai_number
                                            ? `<span class="mt-1 inline-block px-2 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] text-[10px] font-bold">FSSAI Provided</span>`
                                            : `<span class="mt-1 inline-block px-2 py-0.5 rounded-full bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] text-[10px] font-bold">No FSSAI</span>`)
                                        : "";
                                    return `
                                    <tr class="border-t border-[#D6D6E2] dark:border-white/10 hover:bg-[#E4E4EC]/30 dark:hover:bg-[#1E1E2E]/60 transition">
                                        <td class="px-4 py-3"><div class="font-bold text-[#0C0C14] dark:text-white">${escapeHTML(a.store_name)}</div><div class="text-[11px] text-slate-500 dark:text-[#9E9EB3]">${escapeHTML(a.phone)} • ${escapeHTML(a.pickup_address)}</div>${fssaiBadge}</td>
                                        <td class="px-4 py-3 text-xs"><div class="font-semibold text-[#0C0C14] dark:text-white">${escapeHTML(a.user_name || "")}</div><div class="text-slate-500 dark:text-[#9E9EB3]">${escapeHTML(a.user_email || "")}</div></td>
                                        <td class="px-4 py-3 whitespace-nowrap">${badge}</td>
                                        <td class="px-4 py-3 text-right whitespace-nowrap">
                                            <div class="inline-flex items-center gap-1.5">
                                                <button type="button" onclick="triageSellerWithAI(${a.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#642444]/12 dark:bg-[#642444]/35 border border-[#642444]/35 hover:bg-[#642444]/25 text-xs font-bold text-[#642444] dark:text-[#D9B06C] cursor-pointer">✨ AI Triage</button>
                                                ${a.status !== "approved" ? `<button onclick="approveSellerApp(${a.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#2ECC8B]/20 text-[#0F7650] dark:text-[#2ECC8B] text-xs font-bold cursor-pointer">Approve</button>` : ""}
                                                ${a.status === "pending" ? `<button onclick="rejectSellerApp(${a.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E05263]/40 text-[#E05263] text-xs font-bold cursor-pointer">Reject</button>` : ""}
                                                ${a.status === "approved" && a.user_role !== "admin" ? `<button onclick="suspendSellerAccount(${a.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E05263]/40 text-[#E05263] text-xs font-bold cursor-pointer">Suspend</button>` : ""}
                                            </div>
                                        </td>
                                    </tr>`;
                                }).join("")}
                        </tbody>
                    </table>
                </div>
            </div>` : "";

        const currentAdminTab = isAdminUser ? getActiveAdminTab() : "overview";
        const tabBarHtml = isAdminUser ? `
            <div class="flex flex-wrap items-center gap-2 mb-5">
                <button id="admin-tab-btn-overview" type="button" onclick="switchAdminTab('overview')" class="min-h-[38px] px-4 py-1.5 rounded-full border text-xs font-bold cursor-pointer transition ${currentAdminTab === "overview" ? "bg-[#642444] text-white border-[#642444]" : "bg-white dark:bg-[#151522] text-[#0C0C14] dark:text-[#E4E4EC] border-[#D6D6E2] dark:border-white/15"}">Overview &amp; Inventory</button>
                <button id="admin-tab-btn-ai" type="button" onclick="switchAdminTab('ai')" class="min-h-[38px] px-4 py-1.5 rounded-full border text-xs font-bold cursor-pointer transition ${currentAdminTab === "ai" ? "bg-[#642444] text-white border-[#642444]" : "bg-white dark:bg-[#151522] text-[#0C0C14] dark:text-[#E4E4EC] border-[#D6D6E2] dark:border-white/15"}">AI Review Queue</button>
            </div>` : "";

        el.innerHTML = `
            ${tabBarHtml}
            <div id="admin-tab-overview" class="${currentAdminTab === "overview" ? "" : "hidden"}">
                ${subTabsHtml}

                <div id="admin-subtab-overview" class="${adminOverviewSubTab === "overview" ? "" : "hidden"}">
                    ${lowStockAlertStrip}
                    ${newSellerEmptyHtml}
                    <div class="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4 mb-6">
                        <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 hover:border-[#642444]/50 transition rounded-2xl p-4 sm:p-5 shadow-sm">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Gross Sales</div>
                            <div class="text-xl sm:text-2xl font-extrabold text-[#0C0C14] dark:text-white mt-1 tabular-nums">${formatINR(earnings.gross_sales)}</div>
                            <div class="text-[11px] text-slate-500 dark:text-[#9E9EB3] mt-0.5 tabular-nums">${earnings.orders_count || 0} active order${earnings.orders_count === 1 ? "" : "s"}</div>
                        </div>
                        <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 hover:border-[#642444]/50 transition rounded-2xl p-4 sm:p-5 shadow-sm">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Platform Commission</div>
                            <div class="text-xl sm:text-2xl font-extrabold text-[#9A6310] dark:text-[#E5A93B] mt-1 tabular-nums">${formatINR(earnings.platform_fee)}</div>
                            <div class="text-[11px] text-slate-500 dark:text-[#9E9EB3] mt-0.5">${isAdminUser ? "Platform earned" : `${earnings.commission_rate ?? 10}% commission`}</div>
                        </div>
                        <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 hover:border-[#642444]/50 transition rounded-2xl p-4 sm:p-5 shadow-sm">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Net Payout</div>
                            <div class="text-xl sm:text-2xl font-extrabold text-[#0F7650] dark:text-[#2ECC8B] mt-1 tabular-nums">${formatINR(earnings.net_payout)}</div>
                            <div class="text-[11px] text-slate-500 dark:text-[#9E9EB3] mt-0.5">Avg order: ${formatINR(analytics.averageOrderValue || 0)}</div>
                        </div>
                        <button type="button" onclick="jumpToAdminInventory('', '')" class="text-left bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 hover:border-[#642444]/50 transition rounded-2xl p-4 sm:p-5 shadow-sm cursor-pointer">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Active Listings</div>
                            <div class="text-xl sm:text-2xl font-extrabold text-[#0C0C14] dark:text-white mt-1 tabular-nums">${activeListingsCount}</div>
                            <div class="text-[11px] text-[#642444] dark:text-[#D9B06C] font-semibold mt-0.5">Manage catalog →</div>
                        </button>
                        <button type="button" onclick="jumpToAdminInventory('low_or_out', '')" class="text-left bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 hover:border-[#E5A93B]/60 transition rounded-2xl p-4 sm:p-5 shadow-sm cursor-pointer">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Low-Stock Count</div>
                            <div class="text-xl sm:text-2xl font-extrabold ${lowStockTotalCount > 0 ? "text-[#9A6310] dark:text-[#E5A93B]" : "text-[#0F7650] dark:text-[#2ECC8B]"} mt-1 tabular-nums">${lowStockTotalCount}</div>
                            <div class="text-[11px] text-slate-500 dark:text-[#9E9EB3] mt-0.5">Stock ≤ 5 • Review →</div>
                        </button>
                        <button type="button" onclick="jumpToAdminOrders('Confirmed')" class="text-left bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 hover:border-[#642444]/50 transition rounded-2xl p-4 sm:p-5 shadow-sm cursor-pointer">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Pending Orders to Fulfill</div>
                            <div class="text-xl sm:text-2xl font-extrabold ${pendingOrdersCount > 0 ? "text-[#642444] dark:text-[#D9B06C]" : "text-[#0F7650] dark:text-[#2ECC8B]"} mt-1 tabular-nums">${pendingOrdersCount}</div>
                            <div class="text-[11px] text-[#642444] dark:text-[#D9B06C] font-semibold mt-0.5">View orders →</div>
                        </button>
                    </div>

                    ${flashCardHtml}
                    ${couponsCardHtml}

                    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-4 sm:p-5 shadow-sm">
                            <h3 class="text-sm font-extrabold text-[#0C0C14] dark:text-white mb-3">Orders by Stage</h3>
                            <div class="h-56 relative"><canvas id="chart-orders-stage"></canvas></div>
                        </div>
                        <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-4 sm:p-5 shadow-sm">
                            <h3 class="text-sm font-extrabold text-[#0C0C14] dark:text-white mb-3">Top Selling Products</h3>
                            <div class="h-56 relative"><canvas id="chart-top-products"></canvas></div>
                        </div>
                    </div>
                </div>

                <div id="admin-subtab-inventory" class="${adminOverviewSubTab === "inventory" ? "" : "hidden"}">
                    <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl overflow-hidden shadow-sm">
                        <div class="px-4 sm:px-5 py-4 border-b border-[#D6D6E2] dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                            <div class="flex flex-wrap items-center gap-2.5">
                                <h2 class="text-base font-extrabold text-[#0C0C14] dark:text-white">Inventory Management</h2>
                                <span id="admin-inv-count" class="text-xs text-slate-500 dark:text-[#9E9EB3] tabular-nums">Showing ${initialFiltered.length} of ${visibleProducts.length} products</span>
                            </div>
                            <button type="button" onclick="jumpToAdminOrders('')" class="text-xs font-semibold text-[#642444] dark:text-[#D9B06C] hover:underline cursor-pointer">Fulfill Orders →</button>
                        </div>
                        <div class="px-4 sm:px-5 py-3 border-b border-[#D6D6E2] dark:border-white/10 bg-[#E4E4EC]/30 dark:bg-[#1E1E2E]/40 space-y-2.5">
                            <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                                <button type="button" onclick="jumpToAdminInventory('', '')" class="${quickPillCls(isPillAll)}">All</button>
                                <button type="button" onclick="jumpToAdminInventory('', 'mall')" class="${quickPillCls(adminInvSectionFilter === "mall" && !adminInvStockFilter)}">Mall</button>
                                <button type="button" onclick="jumpToAdminInventory('', 'minutes')" class="${quickPillCls(adminInvSectionFilter === "minutes" && !adminInvStockFilter)}">⚡ Minutes</button>
                                <button type="button" onclick="jumpToAdminInventory('low_or_out', '')" class="${quickPillCls(adminInvStockFilter === "low_or_out" || adminInvStockFilter === "low")}">Low Stock (${lowStockTotalCount})</button>
                                <button type="button" onclick="jumpToAdminInventory('out', '')" class="${quickPillCls(adminInvStockFilter === "out")}">Out of Stock (${outOfStockCount})</button>
                            </div>
                            <div class="flex flex-wrap items-center gap-2.5">
                                <input id="admin-inv-search" type="search" value="${escapeHTML(adminInvSearch)}" placeholder="Search by name, brand, or ID..." aria-label="Search inventory" class="flex-1 min-w-[180px] px-3 py-2 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs text-[#0C0C14] dark:text-white outline-none focus:border-[#642444]">
                                <select id="admin-inv-category" aria-label="Filter inventory by category" class="px-3 py-2 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs font-semibold text-[#0C0C14] dark:text-white outline-none focus:border-[#642444]">
                                    <option value="">All Categories</option>
                                    ${inventoryCategories.map((c) => `<option value="${escapeHTML(c)}" ${adminInvCategory === c ? "selected" : ""}>${escapeHTML(c)}</option>`).join("")}
                                </select>
                                <select id="admin-inv-stock" aria-label="Filter inventory by stock" class="px-3 py-2 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs font-semibold text-[#0C0C14] dark:text-white outline-none focus:border-[#642444]">
                                    <option value="" ${adminInvStockFilter === "" ? "selected" : ""}>All Stock</option>
                                    <option value="in" ${adminInvStockFilter === "in" ? "selected" : ""}>In Stock (&gt;5)</option>
                                    <option value="low_or_out" ${adminInvStockFilter === "low_or_out" ? "selected" : ""}>Needs Restock (≤5)</option>
                                    <option value="low" ${adminInvStockFilter === "low" ? "selected" : ""}>Low Stock (1-5)</option>
                                    <option value="out" ${adminInvStockFilter === "out" ? "selected" : ""}>Out of Stock (0)</option>
                                </select>
                                <button id="admin-inv-reset" type="button" class="px-3 py-2 rounded-lg border border-[#D6D6E2] dark:border-white/15 hover:border-[#642444] text-xs font-bold text-[#642444] dark:text-[#D9B06C] cursor-pointer ${(adminInvSearch || adminInvCategory || adminInvStockFilter || adminInvSectionFilter) ? "" : "hidden"}">Reset Filters</button>
                            </div>
                        </div>
                        <div class="table-scroll-wrap">
                            <table class="w-full min-w-[740px] text-sm text-left">
                                <thead class="bg-[#E4E4EC]/60 dark:bg-[#1E1E2E] text-[11px] uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">
                                    <tr>
                                        <th class="px-4 py-3">Product</th>
                                        <th class="px-4 py-3">Category</th>
                                        <th class="px-4 py-3">Price</th>
                                        <th class="px-4 py-3">Stock</th>
                                        <th class="px-4 py-3 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody id="admin-inv-tbody">${rowsHtml}</tbody>
                            </table>
                        </div>
                    </div>
                </div>

                <div id="admin-subtab-orders" class="${adminOverviewSubTab === "orders" ? "" : "hidden"}">
                    ${ordersTabHtml}
                </div>

                <div id="admin-subtab-moderation" class="${adminOverviewSubTab === "moderation" ? "" : "hidden"}">
                    ${appsSectionHtml}

                    <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl overflow-hidden shadow-sm">
                        <div class="px-5 py-4 border-b border-[#D6D6E2] dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                            <h2 class="text-base font-extrabold text-[#0C0C14] dark:text-white">Returns &amp; Refunds (${returnItems.length})</h2>
                            <div class="flex flex-wrap gap-1.5 text-[11px] font-bold">
                                ${[["", "All"], ["requested", "Requested"], ["approved", "Approved"], ["refunded", "Refunded"], ["rejected", "Rejected"]].map(([val, label]) => `
                                    <button onclick="filterAdminReturns('${val}')" class="px-2.5 py-1 rounded-full cursor-pointer ${adminReturnsFilter === val ? "bg-[#642444] text-white" : "bg-[#E4E4EC] dark:bg-[#1E1E2E] text-slate-600 dark:text-[#E4E4EC]"}">${label}</button>`).join("")}
                            </div>
                        </div>
                        <div class="table-scroll-wrap">
                            <table class="w-full min-w-[680px] text-sm text-left">
                                <thead class="bg-[#E4E4EC]/60 dark:bg-[#1E1E2E] text-[11px] uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">
                                    <tr>
                                        <th class="px-4 py-3">Order</th>
                                        <th class="px-4 py-3">Customer</th>
                                        <th class="px-4 py-3">Reason</th>
                                        <th class="px-4 py-3">Amount</th>
                                        <th class="px-4 py-3">Status / Ref</th>
                                        <th class="px-4 py-3 text-right">Actions</th>
                                    </tr>
                                </thead>
                                <tbody>
                                    ${returnItems.length === 0
                                        ? `<tr><td colspan="6" class="px-4 py-6 text-center text-xs text-slate-500 dark:text-[#9E9EB3]">No return requests found.</td></tr>`
                                        : returnItems.map((rr) => {
                                            const badge = rr.status === "refunded"
                                                ? `<span class="px-2 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] text-[11px] font-bold">Refunded</span>`
                                                : rr.status === "approved"
                                                    ? `<span class="px-2 py-0.5 rounded-full bg-[#642444]/15 dark:bg-[#642444]/35 text-[#642444] dark:text-[#D9B06C] text-[11px] font-bold">Approved</span>`
                                                    : rr.status === "rejected"
                                                        ? `<span class="px-2 py-0.5 rounded-full bg-[#E05263]/15 text-[#E05263] text-[11px] font-bold">Rejected</span>`
                                                        : `<span class="px-2 py-0.5 rounded-full bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] text-[11px] font-bold">Requested</span>`;
                                            return `
                                            <tr class="border-t border-[#D6D6E2] dark:border-white/10 hover:bg-[#E4E4EC]/30 dark:hover:bg-[#1E1E2E]/60 transition">
                                                <td class="px-4 py-3 font-bold text-[#0C0C14] dark:text-white whitespace-nowrap">${escapeHTML(rr.order_id)}</td>
                                                <td class="px-4 py-3 text-xs"><div class="font-semibold text-[#0C0C14] dark:text-white">${escapeHTML(rr.customer_name || "")}</div><div class="text-slate-500 dark:text-[#9E9EB3]">${escapeHTML(rr.customer_email || "")}</div></td>
                                                <td class="px-4 py-3 text-xs"><div class="font-semibold text-[#0C0C14] dark:text-white">${escapeHTML(rr.reason)}</div>${rr.details ? `<div class="text-slate-500 dark:text-[#9E9EB3] max-w-[200px] truncate">${escapeHTML(rr.details)}</div>` : ""}</td>
                                                <td class="px-4 py-3 font-bold text-[#0C0C14] dark:text-white tabular-nums whitespace-nowrap">${formatINR(rr.refund_amount)}</td>
                                                <td class="px-4 py-3 whitespace-nowrap">${badge}${rr.razorpay_refund_id ? `<div class="font-mono text-[10px] text-slate-500 dark:text-[#9E9EB3] mt-0.5">${escapeHTML(rr.razorpay_refund_id)}</div>` : ""}</td>
                                                <td class="px-4 py-3 text-right whitespace-nowrap">
                                                    <div class="inline-flex items-center gap-1.5">
                                                        ${rr.status === "requested" ? `<button onclick="approveReturnRequest(${rr.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#2ECC8B]/20 text-[#0F7650] dark:text-[#2ECC8B] text-xs font-bold cursor-pointer">Approve</button><button onclick="rejectReturnRequest(${rr.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg border border-[#E05263]/40 text-[#E05263] text-xs font-bold cursor-pointer">Reject</button>` : ""}
                                                        ${rr.status === "approved" && isAdminUser ? `<button onclick="issueRefundRequest(${rr.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg btn-wine text-xs font-bold cursor-pointer">Issue Refund</button>` : ""}
                                                    </div>
                                                </td>
                                            </tr>`;
                                        }).join("")}
                                </tbody>
                            </table>
                        </div>
                    </div>
                </div>
            </div>
            ${isAdminUser ? `<div id="admin-tab-ai" class="${currentAdminTab === "ai" ? "" : "hidden"}"></div>` : ""}`;

        if (isAdminUser && currentAdminTab === "ai") {
            renderAIReviewQueue(document.getElementById("admin-tab-ai"));
        }

        const renderAdminCharts = () => {
            if (stageChartInstance) { stageChartInstance.destroy(); stageChartInstance = null; }
            if (topProductsChartInstance) { topProductsChartInstance.destroy(); topProductsChartInstance = null; }

            if (typeof Chart === "undefined") return;
            const isDark = document.documentElement.classList.contains("dark");
            const textColor = isDark ? "#E4E4EC" : "#0C0C14";
            const gridColor = isDark ? "rgba(228,228,236,0.08)" : "rgba(12,12,20,0.08)";

            const stageCtx = document.getElementById("chart-orders-stage")?.getContext("2d");
            if (stageCtx) {
                const stageLabels = Object.keys(analytics.ordersByStage || {});
                const stageValues = Object.values(analytics.ordersByStage || {});
                const stageColorMap = {
                    Confirmed: "#7c1d43",
                    Packed: "#3b82f6",
                    Shipped: "#f59e0b",
                    Delivered: "#10b981",
                    Cancelled: "#ef4444"
                };
                const stageColors = stageLabels.map((lbl, i) => stageColorMap[lbl] || ["#7c1d43", "#3b82f6", "#f59e0b", "#10b981", "#ef4444"][i % 5]);
                stageChartInstance = new Chart(stageCtx, {
                    type: "doughnut",
                    data: {
                        labels: stageLabels,
                        datasets: [{
                            data: stageValues,
                            backgroundColor: stageColors,
                            borderWidth: isDark ? 2 : 1,
                            borderColor: isDark ? "#151522" : "#FFFFFF"
                        }]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { position: "bottom", labels: { color: textColor, font: { size: 11 }, usePointStyle: true, pointStyle: "circle" } } }
                    }
                });
            }

            const topCtx = document.getElementById("chart-top-products")?.getContext("2d");
            if (topCtx) {
                const top = analytics.topProducts || [];
                const fullNames = top.length ? top.map((p) => p.name) : ["No sales yet"];
                const shortLabels = fullNames.map((n) => (n.length > 20 ? `${n.slice(0, 19)}…` : n));
                topProductsChartInstance = new Chart(topCtx, {
                    type: "bar",
                    data: {
                        labels: shortLabels,
                        datasets: [{
                            label: "Units Sold",
                            data: top.length ? top.map((p) => p.unitsSold) : [0],
                            backgroundColor: isDark ? "#9F2C59" : "#7c1d43",
                            borderColor: isDark ? "rgba(217,176,108,0.4)" : "#7c1d43",
                            borderWidth: isDark ? 1 : 0,
                            borderRadius: 6
                        }]
                    },
                    options: {
                        indexAxis: "y",
                        responsive: true,
                        maintainAspectRatio: false,
                        scales: {
                            x: { ticks: { color: textColor, precision: 0 }, grid: { color: gridColor } },
                            y: { ticks: { color: textColor, font: { size: 11 } }, grid: { display: false } }
                        },
                        plugins: {
                            legend: { display: false },
                            tooltip: {
                                callbacks: {
                                    title: (items) => {
                                        const idx = items?.[0]?.dataIndex ?? 0;
                                        return fullNames[idx] || "";
                                    }
                                }
                            }
                        }
                    }
                });
            }
        };

        const applyInventoryFilters = () => {
            const filtered = getFilteredInventory();
            const tbody = document.getElementById("admin-inv-tbody");
            const countEl = document.getElementById("admin-inv-count");
            const resetBtn = document.getElementById("admin-inv-reset");
            if (tbody) {
                tbody.innerHTML = filtered.length
                    ? filtered.map(buildProductRowHtml).join("")
                    : `<tr><td colspan="5" class="px-4 py-8 text-center text-xs text-slate-500 dark:text-[#9E9EB3]">No products match your inventory filters.</td></tr>`;
            }
            if (countEl) countEl.textContent = `Showing ${filtered.length} of ${visibleProducts.length} products`;
            if (resetBtn) resetBtn.classList.toggle("hidden", !(adminInvSearch || adminInvCategory || adminInvStockFilter || adminInvSectionFilter));
        };

        el.querySelectorAll("[data-admin-subtab]").forEach((btn) => {
            btn.addEventListener("click", () => {
                const target = btn.dataset.adminSubtab;
                adminOverviewSubTab = target;
                ["overview", "inventory", "orders", "moderation"].forEach((key) => {
                    const panel = document.getElementById(`admin-subtab-${key}`);
                    if (panel) panel.classList.toggle("hidden", key !== target);
                });
                el.querySelectorAll("[data-admin-subtab]").forEach((b) => {
                    const active = b.dataset.adminSubtab === target;
                    b.className = `min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer transition inline-flex items-center gap-1.5 whitespace-nowrap ${
                        active
                            ? "bg-[#642444]/15 dark:bg-[#642444]/40 text-[#642444] dark:text-[#D9B06C] border border-[#642444]/40 dark:border-[#D9B06C]/40"
                            : "bg-white dark:bg-[#151522] text-slate-600 dark:text-[#E4E4EC] border border-[#D6D6E2] dark:border-white/15 hover:border-[#642444]/40"
                    }`;
                });
                if (target === "overview") renderAdminCharts();
            });
        });

        el.querySelectorAll(".hub-order-filter-btn").forEach((btn) => {
            btn.addEventListener("click", () => {
                adminOrderStatusFilter = btn.dataset.hubOrderStatus || "";
                const listEl = document.getElementById("admin-orders-list");
                const filtered = adminOrderStatusFilter
                    ? hubOrders.filter((o) => o.status === adminOrderStatusFilter)
                    : hubOrders;
                if (listEl) {
                    listEl.innerHTML = filtered.length
                        ? filtered.map(renderHubOrderCard).join("")
                        : `<div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-8 text-center space-y-1.5">
                               <div class="text-sm font-bold text-[#0C0C14] dark:text-white">${hubOrders.length === 0 ? "No orders yet" : "No orders match this status"}</div>
                               <p class="text-xs text-slate-500 dark:text-[#9E9EB3]">${hubOrders.length === 0 ? "Orders containing your products will appear here for fulfillment." : "Try selecting another status filter above."}</p>
                           </div>`;
                }
                el.querySelectorAll(".hub-order-filter-btn").forEach((b) => {
                    const active = (b.dataset.hubOrderStatus || "") === adminOrderStatusFilter;
                    b.className = `hub-order-filter-btn min-h-[36px] px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer border transition ${active ? "bg-[#642444] text-white border-[#642444]" : "bg-white dark:bg-[#151522] text-slate-600 dark:text-[#E4E4EC] border-[#D6D6E2] dark:border-white/15 hover:border-[#642444]/40"}`;
                });
            });
        });

        document.getElementById("admin-inv-search")?.addEventListener("input", (evt) => {
            adminInvSearch = evt.target.value;
            applyInventoryFilters();
        });
        document.getElementById("admin-inv-category")?.addEventListener("change", (evt) => {
            adminInvCategory = evt.target.value;
            applyInventoryFilters();
        });
        document.getElementById("admin-inv-stock")?.addEventListener("change", (evt) => {
            adminInvStockFilter = evt.target.value;
            applyInventoryFilters();
        });
        document.getElementById("admin-inv-reset")?.addEventListener("click", () => {
            adminInvSearch = "";
            adminInvCategory = "";
            adminInvStockFilter = "";
            adminInvSectionFilter = "";
            renderAdminDashboard();
        });

        if (adminOverviewSubTab === "overview") {
            renderAdminCharts();
        }
    } catch (err) {
        el.innerHTML = `<div class="bg-white dark:bg-[#151522] rounded-2xl border border-[#E05263]/40 p-6 text-sm text-[#E05263]">${escapeHTML(err.message)}</div>`;
    }
}

export async function handleAddProduct(e) {
    e.preventDefault();
    if (isSubmittingProduct) return;
    clearAllAdmFieldErrors();

    const editId = (document.getElementById("adm-product-id")?.value || "").trim();
    const name = (document.getElementById("adm-name")?.value || "").trim();
    const rawPrice = (document.getElementById("adm-price")?.value || "").trim();
    const price = Number(rawPrice);
    const rawMrp = (document.getElementById("adm-mrp")?.value || "").trim();
    const mrp = rawMrp === "" ? price : Number(rawMrp);
    const rawStock = (document.getElementById("adm-stock")?.value || "").trim();
    const stock = rawStock === "" ? 15 : Number(rawStock);
    const description = (document.getElementById("adm-desc")?.value || "").trim();

    let firstInvalidId = null;
    const markError = (id, msg) => {
        setAdmFieldError(id, msg);
        if (msg && !firstInvalidId) firstInvalidId = id;
    };
    if (name.length < 2) markError("adm-name", "Product name is required (min 2 characters).");
    if (!rawPrice || !Number.isInteger(price) || price < 1) markError("adm-price", "Enter a whole price ≥ ₹1.");
    if (rawMrp !== "" && (!Number.isInteger(mrp) || mrp < 1)) markError("adm-mrp", "M.R.P. must be a whole number ≥ ₹1.");
    if (rawStock !== "" && (!Number.isInteger(stock) || stock < 0)) markError("adm-stock", "Stock must be a whole number ≥ 0.");
    if (description.length < 3) markError("adm-desc", "Please add a short product description.");
    if (firstInvalidId) {
        document.getElementById(firstInvalidId)?.focus();
        return;
    }

    const rawShelfLife = (document.getElementById("adm-shelf-life-days")?.value || "").trim();
    const shelfLifeDays = rawShelfLife === "" ? 0 : Number(rawShelfLife);
    if (!Number.isInteger(shelfLifeDays) || shelfLifeDays < 0) {
        showAdmFormError("Shelf life must be a non-negative whole number of days.");
        return;
    }
    if (admGallery.some((g) => g.status === "uploading")) {
        showAdmFormError("Please wait for photos to finish uploading.");
        return;
    }
    const readyUrls = admGallery
        .filter((g) => g.status === "ready" && g.url)
        .map((g) => g.url);
    const pendingUrl = (document.getElementById("adm-image")?.value || "").trim();
    if (pendingUrl && !readyUrls.includes(pendingUrl) && readyUrls.length < 6) {
        readyUrls.push(pendingUrl);
    }
    const chosenCat = document.getElementById("adm-category")?.value || DEFAULT_PRODUCT_CATEGORY;
    const chosenSection = document.getElementById("adm-store-section")?.value || inferStoreSectionFromCategory(chosenCat);
    const payload = {
        name,
        brand: (document.getElementById("adm-brand")?.value || "").trim() || "Independent",
        category: chosenCat,
        store_section: chosenSection,
        price,
        mrp: Math.max(price, mrp),
        stock: Math.max(0, stock),
        delivery_days: Number(document.getElementById("adm-delivery")?.value) || (chosenSection === "minutes" ? 1 : 2),
        tags: (document.getElementById("adm-tags")?.value || "").trim(),
        variants: (document.getElementById("adm-variants")?.value || "").trim(),
        unit_label: chosenSection === "minutes" ? (document.getElementById("adm-unit-label")?.value || "").trim().slice(0, 40) : "",
        dietary_type: chosenSection === "minutes" ? (document.getElementById("adm-dietary-type")?.value || "").trim() : "",
        is_perishable: chosenSection === "minutes" ? Boolean(document.getElementById("adm-is-perishable")?.checked) : false,
        shelf_life_days: chosenSection === "minutes" ? shelfLifeDays : 0,
        image: readyUrls[0] || "",
        images: [...readyUrls],
        description
    };

    setAdmSubmitBusy(true);
    try {
        if (editId) {
            const updated = await api(`/api/products/${editId}`, { method: "PUT", body: JSON.stringify(payload) });
            state.products = state.products.map((p) => (p.id === updated.id ? updated : p));
            state.sectionProducts = state.products.filter((p) => (p.store_section || "mall") === state.storeSection);
            e.target.reset();
            closeAdminModal();
            renderCategories();
            renderBrandFilters();
            fetchSearchResults();
            if (state.currentView === "admin") renderAdminDashboard();
            showToast(`"${updated.name}" updated!`);
        } else {
            const created = await api("/api/products", { method: "POST", body: JSON.stringify(payload) });
            state.products.unshift(created);
            state.sectionProducts = state.products.filter((p) => (p.store_section || "mall") === state.storeSection);
            e.target.reset();
            closeAdminModal();
            renderCategories();
            renderBrandFilters();
            fetchSearchResults();
            if (state.currentView === "admin") renderAdminDashboard();
            showToast(`"${created.name}" published to catalog!`);
        }
    } catch (err) {
        showAdmFormError(err.message || "Unable to save product.");
        showToast(err.message);
    } finally {
        setAdmSubmitBusy(false);
    }
}

let searchDebounceTimer = null;
let lastSuggestionQuery = "";

export async function loadFacets() {
    try {
        const sec = state.storeSection === "minutes" ? "minutes" : "mall";
        const facets = await api(`/api/products/facets?store_section=${encodeURIComponent(sec)}`);
        if (sec !== state.storeSection) return;
        state.facets = facets;
        const sel = document.getElementById("header-cat-select");
        if (sel && Array.isArray(facets.categories) && facets.categories.length) {
            const current = state.categories?.length === 1 ? state.categories[0] : (state.category || "All");
            sel.innerHTML = `<option value="All">All</option>` + facets.categories
                .map((c) => `<option value="${escapeHTML(c.name)}">${escapeHTML(c.name)} (${c.count})</option>`)
                .join("");
            sel.value = facets.categories.some((c) => c.name === current) ? current : "All";
        }
    } catch {
        // Non-fatal; catalog still renders from loaded products
    }
}

export function handleSearch(val) {
    const trimmed = val.trim();
    const prevHadQuery = Boolean(state.searchQuery);
    state.searchQuery = trimmed;
    state.page = 1;

    if (trimmed && (!prevHadQuery || state.sort === "newest")) {
        state.sort = "relevance";
    } else if (!trimmed && prevHadQuery && state.sort === "relevance") {
        state.sort = "newest";
    }
    const sortEl = document.getElementById("sort-select");
    if (sortEl) sortEl.value = state.sort;

    const desktopInput = document.getElementById("search-input");
    if (desktopInput && desktopInput.value !== val) desktopInput.value = val;

    document.getElementById("clear-search-btn")?.classList.toggle("hidden", !val);
    clearTimeout(searchDebounceTimer);
    clearTimeout(searchQueryTimer);

    if (trimmed.length < 2) {
        renderSearchDropdown([]);
    } else {
        searchDebounceTimer = setTimeout(() => {
            fetchAndRenderSuggestions(trimmed.toLowerCase());
        }, 250);
    }

    searchQueryTimer = setTimeout(() => {
        syncSearchUrl(true);
        fetchSearchResults();
    }, 250);
}

async function fetchAndRenderSuggestions(query) {
    lastSuggestionQuery = query;
    try {
        const sec = state.storeSection === "minutes" ? "minutes" : "mall";
        const matches = await api(`/api/products/suggestions?q=${encodeURIComponent(query)}&store_section=${encodeURIComponent(sec)}`);
        if (lastSuggestionQuery === query && state.searchQuery.toLowerCase() === query) {
            renderSearchDropdown(matches);
        }
    } catch {
        renderSearchDropdown();
    }
}

export function clearSearch() {
    clearTimeout(searchDebounceTimer);
    clearTimeout(searchQueryTimer);
    lastSuggestionQuery = "";
    state.searchQuery = "";
    state.page = 1;
    if (state.sort === "relevance") state.sort = "newest";
    const desktopInput = document.getElementById("search-input");
    if (desktopInput) desktopInput.value = "";
    const sortEl = document.getElementById("sort-select");
    if (sortEl) sortEl.value = state.sort;
    document.getElementById("clear-search-btn")?.classList.add("hidden");
    hideSearchDropdown();
    syncSearchUrl(true);
    fetchSearchResults();
}

export function renderSearchDropdown(apiMatches = null) {
    const dropdown = document.getElementById("search-dropdown");
    if (!dropdown) return;
    const q = (state.searchQuery || "").toLowerCase();
    if (!q || q.length < 2) {
        dropdown.classList.add("hidden");
        return;
    }

    const matches = Array.isArray(apiMatches)
        ? apiMatches
        : getSectionProducts()
            .filter((p) =>
                p.name.toLowerCase().includes(q) ||
                p.category.toLowerCase().includes(q) ||
                (p.seller_store_name || "").toLowerCase().includes(q)
            )
            .slice(0, 6);

    if (matches.length === 0) {
        const isMinutes = state.storeSection === "minutes";
        const otherSec = isMinutes ? "mall" : "minutes";
        const otherLabel = isMinutes ? "ShopEase Mall" : "⚡ Minutes";
        dropdown.innerHTML = `
            <div class="p-4 text-sm text-slate-500 dark:text-[#9E9EB3] text-center space-y-2.5">
                <div>No matching items for "${escapeHTML(q)}" in ${isMinutes ? "Minutes" : "Mall"}</div>
                <button type="button" onclick="setStoreSection('${otherSec}', { preserveQuery: true }); hideSearchDropdown();" class="inline-flex items-center gap-1 px-3.5 py-2 rounded-full bg-[#642444] hover:bg-[#822F59] text-white text-xs font-bold cursor-pointer">
                    Search "${escapeHTML(q)}" in ${otherLabel} →
                </button>
            </div>`;
    } else {
        dropdown.innerHTML = matches.map((p) => {
            const title = p.title || p.name || "";
            return `
            <button onclick="openProductModal(${p.id}); hideSearchDropdown();" class="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-[#E4E4EC]/50 dark:hover:bg-[#1E1E2E] text-left transition cursor-pointer border-b border-[#D6D6E2] dark:border-white/10">
                <img src="${escapeHTML(p.image)}" onerror="this.src='${escapeHTML(p.fallback || "")}'" class="w-10 h-10 rounded-lg object-contain shrink-0 bg-[#E4E4EC] dark:bg-[#1E1E2E] p-0.5">
                <div class="flex-1 min-w-0">
                    <div class="text-sm font-semibold text-[#0C0C14] dark:text-white truncate">${escapeHTML(title)}</div>
                    <div class="text-xs text-slate-500 dark:text-[#9E9EB3]">${escapeHTML(p.category)}${p.seller_store_name ? ` · ${escapeHTML(p.seller_store_name)}` : ""}</div>
                </div>
                <div class="text-sm font-bold text-[#642444] dark:text-[#D9B06C] tabular-nums">${formatINR(p.price)}</div>
            </button>`;
        }).join("") + `
            <button onclick="hideSearchDropdown(); scrollToProducts();" class="w-full px-4 py-2.5 text-xs font-bold text-[#642444] dark:text-[#D9B06C] hover:bg-[#44142C]/10 dark:hover:bg-[#44142C]/40 text-center transition cursor-pointer">
                View all results →
            </button>`;
    }
    dropdown.classList.remove("hidden");
}

export function hideSearchDropdown() {
    document.getElementById("search-dropdown")?.classList.add("hidden");
}

export function setCategory(cat) {
    state.category = cat || "All";
    state.categories = state.category === "All"
        ? []
        : state.category.split(",").map((c) => c.trim()).filter((c) => c && c.toLowerCase() !== "all");
    state.page = 1;
    const sel = document.getElementById("header-cat-select");
    if (sel) sel.value = state.categories.length === 1 ? state.categories[0] : "All";
    renderCategories();
    syncSearchUrl(true);
    fetchSearchResults();
}

export function setMaxPrice(val) {
    state.minPrice = 0;
    state.minPriceSet = false;
    state.maxPrice = Number(val);
    state.maxPriceSet = state.maxPrice < (state.catalogMaxPrice || 1000);
    state.page = 1;
    const label = document.getElementById("price-range-label");
    const minIn = document.getElementById("min-price-input");
    const maxIn = document.getElementById("max-price-input");
    if (label) label.textContent = formatINR(state.maxPrice);
    if (minIn) minIn.value = "";
    if (maxIn) maxIn.value = state.maxPriceSet ? String(state.maxPrice) : "";
    clearTimeout(priceInputTimer);
    priceInputTimer = setTimeout(() => {
        syncSearchUrl(true);
        fetchSearchResults();
    }, 200);
}

export function setPriceBracket(min, max) {
    state.minPrice = min;
    state.maxPrice = max;
    state.minPriceSet = min > 0;
    state.maxPriceSet = max < (state.catalogMaxPrice || 1000);
    state.page = 1;
    const rangeEl = document.getElementById("price-range");
    const label = document.getElementById("price-range-label");
    const minIn = document.getElementById("min-price-input");
    const maxIn = document.getElementById("max-price-input");
    if (rangeEl) rangeEl.value = max;
    if (label) label.textContent = formatINR(max);
    if (minIn) minIn.value = state.minPriceSet ? String(min) : "";
    if (maxIn) maxIn.value = state.maxPriceSet ? String(max) : "";
    syncSearchUrl(true);
    fetchSearchResults();
}

export function setSort(val) {
    state.sort = val;
    state.page = 1;
    const sortEl = document.getElementById("sort-select");
    if (sortEl) sortEl.value = val;
    syncSearchUrl(true);
    fetchSearchResults();
}

export function setViewMode(mode) {
    state.viewMode = mode;
    const listBtn = document.getElementById("view-btn-list");
    const gridBtn = document.getElementById("view-btn-grid");
    if (listBtn && gridBtn) {
        const isList = mode === "list";
        listBtn.className = `px-2.5 py-1.5 min-h-[36px] cursor-pointer ${isList ? "bg-[#642444] text-white" : "bg-white dark:bg-[#141420] text-[#0C0C14] dark:text-[#E4E4EC]"}`;
        gridBtn.className = `px-2.5 py-1.5 min-h-[36px] cursor-pointer ${!isList ? "bg-[#642444] text-white" : "bg-white dark:bg-[#141420] text-[#0C0C14] dark:text-[#E4E4EC]"}`;
    }
    renderProducts();
}

export function closeMobileFilters() {
    document.getElementById("filter-sidebar")?.classList.remove("is-open");
    document.getElementById("filter-backdrop")?.classList.remove("is-open");
    document.getElementById("filter-drawer-footer")?.classList.remove("is-open");
    document.body.style.overflow = "";
}

export function toggleMobileFilters() {
    const sidebar = document.getElementById("filter-sidebar");
    if (!sidebar) return;
    if (sidebar.classList.contains("is-open")) {
        closeMobileFilters();
    } else {
        sidebar.classList.add("is-open");
        document.getElementById("filter-backdrop")?.classList.add("is-open");
        document.getElementById("filter-drawer-footer")?.classList.add("is-open");
        document.body.style.overflow = "hidden";
    }
}

export function toggleDeliveryFilter(days, checked) {
    state.maxDeliveryDays = checked
        ? (state.maxDeliveryDays ? Math.min(state.maxDeliveryDays, days) : days)
        : null;
    state.page = 1;
    syncSearchUrl(true);
    fetchSearchResults();
}

export function toggleFreeShipping(checked) {
    state.freeShippingOnly = checked;
    state.page = 1;
    syncSearchUrl(true);
    fetchSearchResults();
}

export function toggleInStock(checked) {
    state.inStockOnly = Boolean(checked);
    state.page = 1;
    syncSearchUrl(true);
    fetchSearchResults();
}

export function filterBySeller(sellerId, storeName = "") {
    state.sellerId = sellerId ? Number(sellerId) : null;
    state.sellerStoreName = storeName || "";
    state.page = 1;
    syncSearchUrl(true);
    fetchSearchResults({ scrollToTop: true });
}

export function setMinRating(rating) {
    state.minRating = Number(rating) || 0;
    state.page = 1;
    syncSearchUrl(true);
    fetchSearchResults();
}

export function setMinDiscount(pct) {
    state.minDiscount = state.minDiscount === pct ? 0 : pct;
    state.page = 1;
    document.querySelectorAll(".discount-filter-btn").forEach((btn) => {
        const active = Number(btn.dataset.discount) === state.minDiscount;
        btn.classList.toggle("bg-[#642444]", active);
        btn.classList.toggle("text-white", active);
        btn.classList.toggle("font-bold", active);
    });
    syncSearchUrl(true);
    fetchSearchResults();
}

export function toggleShowAllBrands() {
    state.showAllBrands = !state.showAllBrands;
    renderBrandFilters();
}

export function applyMinMaxInputs() {
    clearTimeout(priceInputTimer);
    const cap = state.catalogMaxPrice || 1000;
    const rawMin = (document.getElementById("min-price-input")?.value || "").trim();
    const rawMax = (document.getElementById("max-price-input")?.value || "").trim();
    const minVal = rawMin === "" ? 0 : Math.max(0, Number(rawMin) || 0);
    const maxVal = rawMax === "" ? cap : Math.max(0, Number(rawMax) || cap);
    if (rawMin !== "" && rawMax !== "" && minVal > maxVal) {
        showToast("Min price cannot be greater than Max price");
        return;
    }
    state.minPrice = minVal;
    state.maxPrice = rawMax === "" ? cap : maxVal;
    state.minPriceSet = rawMin !== "";
    state.maxPriceSet = rawMax !== "";
    state.page = 1;
    const rangeEl = document.getElementById("price-range");
    const labelEl = document.getElementById("price-range-label");
    if (rangeEl) rangeEl.value = Math.min(cap, state.maxPrice);
    if (labelEl) labelEl.textContent = formatINR(state.maxPrice);
    syncSearchUrl(true);
    fetchSearchResults();
}

export function toggleNarrowTag(tag) {
    state.narrowTag = state.narrowTag === tag ? null : tag;
    state.page = 1;
    syncSearchUrl(true);
    fetchSearchResults();
}

export function scrollSpotlight(dir) {
    const track = document.getElementById("spotlight-track");
    if (track) track.scrollBy({ left: dir * 340, behavior: "smooth" });
}

export function scrollNarrowStrip(dir) {
    const track = document.getElementById("narrow-track");
    if (track) track.scrollBy({ left: dir * 240, behavior: "smooth" });
}

export function toggleBrand(brand, checked) {
    if (checked) {
        if (!state.selectedBrands.includes(brand)) state.selectedBrands.push(brand);
    } else {
        state.selectedBrands = state.selectedBrands.filter((b) => b !== brand);
    }
    state.page = 1;
    syncSearchUrl(true);
    fetchSearchResults();
}

export function renderBrandFilters() {
    const container = document.getElementById("brand-filters");
    if (!container) return;
    const brands = [...new Set(getSectionProducts().map((p) => p.brand || "ShopEase"))].sort();
    const visible = state.showAllBrands ? brands : brands.slice(0, 6);
    container.innerHTML = visible.map((b) => `
        <label class="flex items-center gap-2 text-[#0C0C14] dark:text-[#E4E4EC] cursor-pointer">
            <input type="checkbox" data-brand="${escapeHTML(b)}" ${state.selectedBrands.includes(b) ? "checked" : ""} class="brand-filter-checkbox accent-[#642444] rounded">
            <span>${escapeHTML(b)}</span>
        </label>
    `).join("") + (brands.length > 6 ? `
        <button onclick="toggleShowAllBrands()" class="text-[11px] font-bold text-[#642444] dark:text-[#E4E4EC] hover:underline mt-1 cursor-pointer">
            ${state.showAllBrands ? "See less" : `See more (${brands.length - 6})`}
        </button>` : "");
}

export function resetFilters() {
    clearTimeout(searchDebounceTimer);
    clearTimeout(searchQueryTimer);
    clearTimeout(priceInputTimer);
    const cap = state.catalogMaxPrice || 1000;
    state.searchQuery = "";
    state.category = "All";
    state.categories = [];
    state.minPrice = 0;
    state.maxPrice = cap;
    state.minPriceSet = false;
    state.maxPriceSet = false;
    state.minRating = 0;
    state.minDiscount = 0;
    state.selectedBrands = [];
    state.narrowTag = null;
    state.maxDeliveryDays = null;
    state.freeShippingOnly = false;
    state.inStockOnly = false;
    state.sellerId = null;
    state.sellerStoreName = "";
    state.sort = "newest";
    state.page = 1;
    const searchIn = document.getElementById("search-input");
    const sel = document.getElementById("header-cat-select");
    const rangeEl = document.getElementById("price-range");
    const labelEl = document.getElementById("price-range-label");
    const sortEl = document.getElementById("sort-select");
    const free = document.getElementById("filter-freeship");
    const inStockEl = document.getElementById("filter-instock");
    const minIn = document.getElementById("min-price-input");
    const maxIn = document.getElementById("max-price-input");
    if (searchIn) searchIn.value = "";
    document.getElementById("clear-search-btn")?.classList.add("hidden");
    hideSearchDropdown();
    if (sel) sel.value = "All";
    if (rangeEl) {
        rangeEl.max = String(cap);
        rangeEl.value = String(cap);
    }
    if (labelEl) labelEl.textContent = formatINR(cap);
    if (sortEl) sortEl.value = "newest";
    if (free) free.checked = false;
    if (inStockEl) inStockEl.checked = false;
    if (minIn) minIn.value = "";
    if (maxIn) maxIn.value = "";
    document.querySelectorAll(".discount-filter-btn").forEach((b) => b.classList.remove("bg-[#642444]", "text-white", "font-bold"));
    renderCategories();
    renderBrandFilters();
    syncSearchUrl(true);
    fetchSearchResults();
}

export function renderCategories() {
    const categories = ["All", ...getSectionCategories(state.storeSection)];
    const container = document.getElementById("category-pills");
    const activeSet = new Set(
        Array.isArray(state.categories) && state.categories.length > 0
            ? state.categories.map((c) => c.toLowerCase())
            : (state.category && state.category !== "All" ? [state.category.toLowerCase()] : [])
    );
    document.querySelectorAll(".subnav-cat-btn").forEach((btn) => {
        const cat = (btn.dataset.subnavCat || "").toLowerCase();
        const isActive = activeSet.has(cat);
        btn.classList.toggle("bg-white/20", isActive);
        btn.classList.toggle("border-white/40", isActive);
        btn.classList.toggle("font-bold", isActive);
        btn.classList.toggle("border-transparent", !isActive);
    });
    if (!container) return;
    container.innerHTML = categories.map((cat) => {
        const active = cat === "All" ? activeSet.size === 0 : activeSet.has(cat.toLowerCase());
        return `<button data-category="${escapeHTML(cat)}" class="category-pill-btn px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition cursor-pointer ${
            active
                ? "bg-[#642444] text-white shadow-xs"
                : "bg-[#E4E4EC] dark:bg-[#1E1E2E] text-[#0C0C14] dark:text-[#E4E4EC] hover:bg-[#44142C]/20"
        }">${escapeHTML(cat)}</button>`;
    }).join("");
}

function getDeliveryLabel(p) {
    if (p.store_section === "minutes") {
        return `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] font-bold text-[10px] sm:text-[11px]">⚡ 15–20 mins</span>`;
    }
    const days = p.deliveryDays ?? 2;
    const d = new Date();
    d.setDate(d.getDate() + days);
    const dateStr = d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
    if (p.price >= 499) {
        return `<span class="font-bold text-emerald-700 dark:text-emerald-400">FREE delivery</span> <span class="font-bold text-slate-900 dark:text-white">${dateStr}</span>`;
    }
    return `₹49 delivery <span class="font-bold text-slate-900 dark:text-white">${dateStr}</span>`;
}

function renderPopularIdeas(list) {
    const el = document.getElementById("popular-ideas");
    if (!el) return;
    const tags = [...new Set(list.flatMap((p) => (p.tags || "").split(",").map((t) => t.trim()).filter(Boolean)))].slice(0, 6);
    el.innerHTML = tags.map((t) => `
        <button data-search-tag="${escapeHTML(t)}" class="popular-idea-btn px-2.5 py-1 rounded-full border border-[#D5D5E0] dark:border-white/15 bg-[#E4E4EC]/60 dark:bg-[#0C0C14] hover:bg-[#44142C] hover:text-white text-xs font-medium transition cursor-pointer">
            ${escapeHTML(t)}
        </button>`).join("");
}

function renderActiveFilterChips() {
    const el = document.getElementById("active-filter-chips");
    const bar = document.getElementById("active-filter-bar");
    if (!el) return;
    const chips = [];
    if (state.searchQuery) chips.push({ label: `"${state.searchQuery}"`, action: "clear-query" });
    if (Array.isArray(state.categories) && state.categories.length > 0) {
        state.categories.forEach((cat) => chips.push({ label: cat, action: "clear-category-item", val: cat }));
    } else if (state.category && state.category !== "All") {
        chips.push({ label: state.category, action: "clear-category" });
    }
    if (state.minRating > 0) chips.push({ label: `${state.minRating}★ & up`, action: "clear-rating" });
    if (state.minDiscount > 0) chips.push({ label: `${state.minDiscount}%+ Off`, action: "clear-discount", val: String(state.minDiscount) });
    if (state.freeShippingOnly) chips.push({ label: "Free Shipping", action: "clear-freeship" });
    if (state.inStockOnly) chips.push({ label: "In Stock Only", action: "clear-instock" });
    if (state.minPriceSet || state.maxPriceSet || state.minPrice > 0 || (state.catalogMaxPrice && state.maxPrice < state.catalogMaxPrice)) {
        const minLbl = formatINR(state.minPrice || 0);
        const maxLbl = formatINR(state.maxPriceSet ? state.maxPrice : (state.maxPrice || state.catalogMaxPrice || 1000));
        chips.push({ label: `${minLbl}–${maxLbl}`, action: "clear-price" });
    }
    if (state.sellerId) {
        const label = state.sellerStoreName || (state.products.find((p) => p.seller_id === state.sellerId)?.seller_store_name) || `Seller #${state.sellerId}`;
        chips.push({ label: `Store: ${label}`, action: "clear-seller" });
    }
    if (state.narrowTag) chips.push({ label: state.narrowTag, action: "clear-narrow", val: state.narrowTag });
    state.selectedBrands.forEach((b) => chips.push({ label: b, action: "clear-brand", val: b }));

    el.innerHTML = chips.map((c) => `
        <button type="button" data-chip-action="${c.action}" data-chip-val="${escapeHTML(c.val || "")}" class="filter-chip-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#44142C] hover:bg-[#642444] text-white text-[11px] font-semibold cursor-pointer shrink-0">
            <span>${escapeHTML(c.label)}</span><span aria-hidden="true">×</span>
        </button>`).join("");

    if (bar) {
        bar.classList.toggle("hidden", chips.length === 0);
        bar.classList.toggle("flex", chips.length > 0);
    }

    const mobCount = document.getElementById("mobile-filters-count");
    if (mobCount) {
        const filterOnlyCount = chips.filter((c) => c.action !== "clear-query").length;
        mobCount.textContent = String(filterOnlyCount);
        mobCount.classList.toggle("hidden", filterOnlyCount === 0);
    }
}

function renderSpotlight(list) {
    const el = document.getElementById("spotlight-banner");
    if (!el) return;
    const top = [...list].sort((a, b) => b.rating - a.rating).slice(0, 4);
    if (top.length === 0) {
        el.innerHTML = "";
        return;
    }
    const leadBrand = top[0].brand || "ShopEase";
    const initial = leadBrand.charAt(0).toUpperCase();
    el.innerHTML = `
        <div class="bg-white dark:bg-[#141420] border border-[#D5D5E0] dark:border-white/10 rounded-2xl p-4 shadow-sm">
            <div class="flex items-center justify-between gap-3 mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="w-8 h-8 rounded-lg bg-signature text-white font-black text-sm flex items-center justify-center border border-[#642444]">${escapeHTML(initial)}</div>
                    <div>
                        <div class="text-sm font-extrabold text-[#0C0C14] dark:text-white">${escapeHTML(leadBrand)} Top Picks</div>
                        <button data-spotlight-brand="${escapeHTML(leadBrand)}" class="spotlight-brand-btn text-[11px] font-semibold text-[#642444] dark:text-[#E4E4EC] hover:underline cursor-pointer">
                            Featured Collection · Shop ${escapeHTML(leadBrand)} ›
                        </button>
                    </div>
                </div>
                <div class="flex items-center gap-1.5">
                    <button onclick="scrollSpotlight(-1)" aria-label="Previous" class="w-7 h-7 rounded-full border border-[#D5D5E0] dark:border-white/15 flex items-center justify-center text-sm hover:bg-[#44142C] hover:text-white cursor-pointer">‹</button>
                    <button onclick="scrollSpotlight(1)" aria-label="Next" class="w-7 h-7 rounded-full border border-[#D5D5E0] dark:border-white/15 flex items-center justify-center text-sm hover:bg-[#44142C] hover:text-white cursor-pointer">›</button>
                </div>
            </div>
            <div id="spotlight-track" class="touch-carousel flex gap-3 overflow-x-auto no-scrollbar scroll-smooth">
                ${top.map((p) => `
                    <div onclick="openProductModal(${p.id})" class="w-[86%] sm:w-[calc(50%-0.375rem)] shrink-0 snap-start flex items-center gap-3 p-2.5 rounded-xl bg-[#E4E4EC]/50 dark:bg-[#0C0C14] border border-[#D5D5E0] dark:border-white/10 hover:border-[#642444] cursor-pointer transition">
                        <div class="w-20 h-20 rounded-lg bg-[#E4E4EC] dark:bg-[#1E1E2E] shrink-0 overflow-hidden p-1 flex items-center justify-center">
                            <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-contain">
                        </div>
                        <div class="min-w-0 flex-1">
                            <div class="text-xs font-bold text-[#0C0C14] dark:text-white line-clamp-2">${escapeHTML(p.name)}</div>
                            <div class="text-[11px] text-amber-500 dark:text-amber-400 font-bold mt-0.5">★ ${p.rating} <span class="text-slate-500 dark:text-[#9E9EB3] font-normal">(${p.reviews})</span></div>
                            <div class="flex items-baseline gap-1.5 mt-1 tabular-nums">
                                <span class="text-sm font-extrabold text-[#0C0C14] dark:text-white">${formatINR(p.price)}</span>
                                ${p.mrp > p.price ? `<span class="text-[11px] text-slate-500 dark:text-[#9E9EB3] line-through">${formatINR(p.mrp)}</span>` : ""}
                            </div>
                        </div>
                    </div>`).join("")}
            </div>
        </div>`;
}

function renderNarrowSearchStrip(list) {
    const el = document.getElementById("narrow-search-strip");
    if (!el || list.length === 0) {
        if (el) el.innerHTML = "";
        return;
    }

    const pills = [];
    const seen = new Set();
    const parseTags = (t) => Array.isArray(t) ? t : String(t || "").split(",").map((s) => s.trim()).filter(Boolean);
    // Round-robin across distinct products so thumbnails are diverse
    for (let round = 0; round < 3 && pills.length < 8; round++) {
        for (const p of list) {
            const pTags = parseTags(p.tags);
            const tag = pTags[round];
            if (tag && !seen.has(tag) && pills.length < 8) {
                seen.add(tag);
                pills.push({ label: tag, image: p.image, fallback: p.fallback });
            }
        }
    }

    el.innerHTML = `
        <div class="flex items-center justify-between mb-2">
            <h3 class="text-sm font-extrabold text-[#0C0C14] dark:text-white">Narrow your search</h3>
            <button onclick="scrollNarrowStrip(1)" aria-label="Scroll right" class="w-6 h-6 rounded-full border border-[#D5D5E0] dark:border-white/15 flex items-center justify-center text-xs hover:bg-[#44142C] hover:text-white cursor-pointer">›</button>
        </div>
        <div id="narrow-track" class="touch-carousel flex gap-2.5 overflow-x-auto no-scrollbar scroll-smooth pb-1">
            ${pills.map((pill) => {
                const active = state.narrowTag === pill.label;
                return `
                    <button data-narrow-tag="${escapeHTML(pill.label)}" class="narrow-tag-btn snap-start shrink-0 flex items-center gap-2 pr-3 pl-1.5 py-1 rounded-full border text-xs font-semibold transition cursor-pointer ${
                        active
                            ? "bg-[#642444] border-[#642444] text-white"
                            : "bg-white dark:bg-[#141420] border-[#D5D5E0] dark:border-white/15 text-[#0C0C14] dark:text-[#E4E4EC] hover:border-[#642444]"
                    }">
                        <img src="${pill.image}" onerror="this.src='${pill.fallback}'" class="w-6 h-6 rounded-full object-cover bg-[#E4E4EC] dark:bg-[#1E1E2E]">
                        <span class="whitespace-nowrap">${escapeHTML(pill.label)}</span>
                    </button>`;
            }).join("")}
        </div>`;
}

export function renderProducts() {
    const usingServer = Array.isArray(state.searchItems);
    const list = usingServer ? state.searchItems : state.products;
    const total = usingServer ? Number(state.total || 0) : list.length;
    const page = Number(state.page || 1);
    const perPage = Number(state.perPage || 12);

    const hasActiveFilters = (state.categories && state.categories.length > 0) ||
        state.category !== "All" || state.minPriceSet || state.maxPriceSet ||
        state.minPrice > 0 || (state.catalogMaxPrice && state.maxPrice < state.catalogMaxPrice) ||
        state.minRating > 0 || state.minDiscount > 0 || state.selectedBrands.length > 0 ||
        state.narrowTag !== null || state.maxDeliveryDays !== null ||
        state.freeShippingOnly || state.inStockOnly || Boolean(state.sellerId) || Boolean(state.searchQuery);

    document.getElementById("clear-filters-wrap")?.classList.toggle("hidden", !hasActiveFilters);
    document.getElementById("hero-banner")?.classList.toggle("hidden", hasActiveFilters);

    const grid = document.getElementById("product-grid");
    const empty = document.getElementById("empty-products");
    const countLabel = document.getElementById("results-count");
    const headingCount = document.getElementById("results-heading-count");
    if (headingCount) headingCount.textContent = `(${total})`;
    if (countLabel) {
        const startIdx = total === 0 ? 0 : (page - 1) * perPage + 1;
        const endIdx = total === 0 ? 0 : Math.min(total, startIdx + list.length - 1);
        const rangeText = total > 0
            ? `Showing ${startIdx}–${endIdx} of ${total} results`
            : `Showing 0 of 0 results`;
        countLabel.innerHTML = state.searchQuery
            ? `${rangeText} for <span class="font-bold px-1.5 py-0.5 rounded bg-[#44142C] text-white">"${escapeHTML(state.searchQuery)}"</span>`
            : rangeText;
    }

    renderPopularIdeas(getSectionProducts());
    renderActiveFilterChips();
    renderSpotlight(list);
    renderNarrowSearchStrip(list);
    renderPagination();
    if (!grid || !empty) return;

    if (list.length === 0) {
        grid.innerHTML = "";
        const isMinutes = state.storeSection === "minutes";
        const otherSec = isMinutes ? "mall" : "minutes";
        const otherLabel = isMinutes ? "ShopEase Mall" : "⚡ Minutes";
        const curLabel = isMinutes ? "Minutes groceries" : "ShopEase Mall";
        const suggestedTerms = isMinutes
            ? ["Mangoes", "Milk", "Basmati", "Coffee"]
            : ["Headphones", "Smartwatch", "Shoes", "Backpack"];
        const titleEl = document.getElementById("empty-products-title");
        const copyEl = document.getElementById("empty-products-copy");
        const suggEl = document.getElementById("empty-products-suggestions");
        const switchBtn = document.getElementById("empty-products-switch-btn");
        if (titleEl) {
            titleEl.textContent = state.searchQuery
                ? `No matches for "${state.searchQuery}" in ${curLabel}`
                : `No products match your filters in ${curLabel}`;
        }
        if (copyEl) {
            copyEl.textContent = state.searchQuery
                ? `Try searching ${otherLabel}, clear filters, or pick a popular ${isMinutes ? "grocery" : "Mall"} search:`
                : `Try a popular ${isMinutes ? "grocery" : "Mall"} search, clear your filters, or browse ${otherLabel}:`;
        }
        if (suggEl) {
            suggEl.innerHTML = suggestedTerms.map((term) => `
                <button type="button" onclick="resetFilters(); handleSearch('${term}');" class="min-h-[38px] px-3.5 py-1.5 rounded-full border border-[#D6D6E2] dark:border-white/15 text-xs font-semibold hover:bg-[#44142C] hover:text-white cursor-pointer">${term}</button>
            `).join("");
        }
        if (switchBtn) {
            switchBtn.textContent = state.searchQuery
                ? `Search in ${otherLabel} →`
                : `Switch to ${otherLabel} →`;
            switchBtn.onclick = () => setStoreSection(otherSec, { preserveQuery: Boolean(state.searchQuery) });
        }
        empty.classList.remove("hidden");
        return;
    }

    empty.classList.add("hidden");
    const isList = state.viewMode === "list";
    grid.className = isList
        ? "w-full max-w-full min-w-0 space-y-3 sm:space-y-4"
        : "product-grid-view w-full max-w-full min-w-0 grid grid-cols-2 lg:grid-cols-3 gap-2.5 sm:gap-5";

    grid.innerHTML = list.map((p) => {
        const discountPct = Math.round(((p.mrp - p.price) / p.mrp) * 100);
        const isWished = state.wishlist.includes(p.id);
        const badgeText = p.badge || (discountPct >= 35 ? "Limited time deal" : "");
        const isMinutesItem = p.store_section === "minutes";

        if (isList) {
            return `
                <article class="product-card product-list-card bg-white dark:bg-[#141420] rounded-2xl border border-[#D5D5E0] dark:border-white/10 overflow-hidden shadow-sm hover:border-[#642444] flex flex-col sm:flex-row">
                    <div class="product-list-media relative w-full sm:w-[230px] shrink-0 bg-[#E4E4EC] dark:bg-[#1E1E2E] sm:p-3 flex items-center justify-center">
                        <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" onclick="openProductModal(${p.id})" class="w-full h-48 sm:h-48 object-cover object-center sm:rounded-xl cursor-pointer hover:scale-105 transition-transform duration-300 block">
                        ${badgeText ? `<span class="product-card-badge absolute top-2 left-2 sm:top-3 sm:left-3 bg-[#44142C] text-white text-[10px] font-bold px-2 py-0.5 sm:px-2.5 rounded-full shadow truncate">${escapeHTML(badgeText)}</span>` : ""}
                        <button onclick="toggleWishlist(${p.id})" title="Save to Wishlist" aria-label="Save to Wishlist" class="product-wish-btn press-scale absolute top-2 right-2 sm:top-3 sm:right-3 w-8 h-8 rounded-full bg-white/95 shadow-sm border border-[#0C0C14]/10 flex items-center justify-center cursor-pointer">
                            <svg class="w-4 h-4 ${isWished ? "text-[#642444] fill-[#642444]" : "text-[#44142C]"}" fill="${isWished ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"/></svg>
                        </button>
                    </div>
                    <div class="product-list-body sm:p-5 flex-1 min-w-0 flex flex-col justify-between gap-2 sm:gap-3">
                        <div class="min-w-0">
                            <div class="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#A1A1B5] truncate">${isMinutesItem ? renderDietaryBadge(p.dietary_type) : ""}<span class="truncate">${escapeHTML(p.brand || "ShopEase")} · ${escapeHTML(p.category)}</span></div>
                            <h3 onclick="openProductModal(${p.id})" class="text-sm sm:text-lg font-bold text-[#0C0C14] dark:text-white hover:text-[#642444] dark:hover:text-[#E4E4EC] cursor-pointer leading-snug mt-0.5 line-clamp-2">${escapeHTML(p.name)}</h3>
                            <div class="text-[11px] text-slate-500 dark:text-[#9E9EB3] mt-0.5 truncate">Sold by <button type="button" onclick="filterBySeller(${p.seller_id || "null"})" class="font-semibold text-[#642444] dark:text-[#D9B06C] hover:underline cursor-pointer">${escapeHTML(p.seller_store_name || "ShopEase Official")}</button></div>
                            <div class="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs mt-1 flex-wrap">
                                ${renderCardRating(p, true)}
                                ${p.boughtLabel ? `<span class="hidden sm:inline text-slate-500 dark:text-[#A1A1B5]">• ${escapeHTML(p.boughtLabel)}</span>` : ""}
                                ${isMinutesItem ? renderFreshBadge(p.is_perishable) : ""}
                                ${getStockBadge(p.stock)}
                            </div>
                            ${discountPct >= 20 ? `<span class="inline-block mt-1.5 sm:mt-2 bg-[#642444] text-white text-[10px] font-bold px-2 py-0.5 rounded">Limited time deal</span>` : ""}
                        </div>
                        <div class="product-list-price-row flex flex-col sm:flex-row sm:items-end justify-between gap-2 sm:gap-3 pt-0.5 sm:pt-1">
                            <div class="min-w-0">
                                <div class="flex items-baseline gap-1.5 sm:gap-2 flex-wrap tabular-nums">
                                    <span class="text-lg sm:text-xl font-extrabold text-[#0C0C14] dark:text-white">${formatINR(p.price)}</span>
                                    ${isMinutesItem ? renderUnitBadge(p.unit_label) : ""}
                                    ${p.mrp > p.price ? `<span class="text-[11px] sm:text-xs text-slate-500 dark:text-[#A1A1B5] line-through">M.R.P.: ${formatINR(p.mrp)}</span> <span class="text-[11px] sm:text-xs font-bold text-[#642444] dark:text-[#E4E4EC]">(${discountPct}% off)</span>` : ""}
                                </div>
                                <div class="text-[11px] sm:text-xs text-slate-600 dark:text-[#A1A1B5] mt-0.5">${getDeliveryLabel(p)}</div>
                            </div>
                            <div class="product-list-actions-desktop hidden sm:flex items-center gap-2 shrink-0">
                                ${(() => {
                                    if ((p.stock ?? 15) <= 0) {
                                        return `<button disabled class="px-5 py-2.5 rounded-full bg-slate-200 dark:bg-white/10 text-slate-500 dark:text-[#9E9EB3] text-xs font-bold cursor-not-allowed">Out of Stock</button>`;
                                    }
                                    const cartItem = state.cart.find((c) => c.id === p.id);
                                    if (cartItem) {
                                        const stock = Number(p.stock ?? 15);
                                        const totalForProd = state.cart.filter((c) => c.id === p.id).reduce((s, c) => s + c.qty, 0);
                                        const atMax = totalForProd >= stock;
                                        return `<div class="inline-flex items-center justify-center rounded-full border border-[#642444] bg-[#44142C]/20 dark:bg-[#44142C] text-xs font-bold">
                                            <button data-cart-action="dec" data-cart-key="${escapeHTML(cartItem.key)}" aria-label="Decrease quantity" class="cart-action-btn px-3.5 py-2 hover:text-[#D9B06C] cursor-pointer">−</button>
                                            <span class="px-2 tabular-nums">${cartItem.qty}</span>
                                            <button data-cart-action="inc" data-cart-key="${escapeHTML(cartItem.key)}" ${atMax ? "disabled title='Maximum stock reached'" : ""} aria-label="${atMax ? "Maximum stock reached" : "Increase quantity"}" class="cart-action-btn px-3.5 py-2 ${atMax ? "opacity-40 cursor-not-allowed" : "hover:text-[#D9B06C] cursor-pointer"}">+</button>
                                        </div>`;
                                    }
                                    return `<button onclick="addToCart(${p.id})" class="btn-wine text-xs font-bold px-5 py-2.5 rounded-full shadow cursor-pointer">Add to Cart</button>`;
                                })()}
                                <button onclick="openProductModal(${p.id})" class="press-scale px-4 py-2.5 rounded-full border border-[#D5D5E0] dark:border-white/20 text-xs font-semibold text-[#0C0C14] dark:text-[#E4E4EC] hover:border-[#642444] cursor-pointer">Quick View</button>
                            </div>
                        </div>
                    </div>
                    <div class="product-list-actions-mobile product-card-actions sm:hidden">
                        ${(() => {
                            if ((p.stock ?? 15) <= 0) {
                                return `<button disabled class="w-full px-4 py-2 rounded-full bg-slate-200 dark:bg-white/10 text-slate-500 dark:text-[#9E9EB3] text-xs font-bold cursor-not-allowed">Out of Stock</button>`;
                            }
                            const cartItem = state.cart.find((c) => c.id === p.id);
                            if (cartItem) {
                                const stock = Number(p.stock ?? 15);
                                const totalForProd = state.cart.filter((c) => c.id === p.id).reduce((s, c) => s + c.qty, 0);
                                const atMax = totalForProd >= stock;
                                return `<div class="inline-flex items-center justify-center rounded-full border border-[#642444] bg-[#44142C]/20 dark:bg-[#44142C] text-xs font-bold min-h-[40px]">
                                    <button data-cart-action="dec" data-cart-key="${escapeHTML(cartItem.key)}" aria-label="Decrease quantity" class="cart-action-btn min-w-[40px] min-h-[40px] flex items-center justify-center hover:text-[#D9B06C] cursor-pointer">−</button>
                                    <span class="px-2 tabular-nums">${cartItem.qty}</span>
                                    <button data-cart-action="inc" data-cart-key="${escapeHTML(cartItem.key)}" ${atMax ? "disabled title='Maximum stock reached'" : ""} aria-label="${atMax ? "Maximum stock reached" : "Increase quantity"}" class="cart-action-btn min-w-[40px] min-h-[40px] flex items-center justify-center ${atMax ? "opacity-40 cursor-not-allowed" : "hover:text-[#D9B06C] cursor-pointer"}">+</button>
                                </div>`;
                            }
                            return `<button onclick="addToCart(${p.id})" class="w-full btn-wine text-xs font-bold px-4 py-2 rounded-full shadow cursor-pointer">Add to Cart</button>`;
                        })()}
                        <button onclick="openProductModal(${p.id})" class="press-scale px-4 py-2 rounded-full border border-[#D5D5E0] dark:border-white/20 text-xs font-semibold text-[#0C0C14] dark:text-[#E4E4EC] hover:border-[#642444] cursor-pointer whitespace-nowrap">Quick View</button>
                    </div>
                </article>`;
        }

        return `
            <article class="product-card group bg-white dark:bg-[#141420] rounded-2xl border border-[#D5D5E0] dark:border-white/10 overflow-hidden shadow-sm hover:border-[#642444] flex flex-col">
                <div class="product-grid-media relative overflow-hidden bg-[#E4E4EC] dark:bg-[#1E1E2E] p-2 sm:p-3">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" onclick="openProductModal(${p.id})" class="w-full h-full sm:h-44 object-cover object-center rounded-xl cursor-pointer group-hover:scale-105 transition-transform duration-300 block">
                    ${badgeText ? `<span class="product-card-badge absolute top-2.5 left-2.5 sm:top-3 sm:left-3 bg-[#44142C] text-white text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded-full truncate">${escapeHTML(badgeText)}</span>` : ""}
                    <button onclick="toggleWishlist(${p.id})" title="Save to Wishlist" aria-label="Save to Wishlist" class="press-scale absolute top-2.5 right-2.5 sm:top-3 sm:right-3 w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white/95 shadow-sm border border-[#0C0C14]/10 flex items-center justify-center cursor-pointer">
                        <svg class="w-3.5 h-3.5 sm:w-4 sm:h-4 ${isWished ? "text-[#642444] fill-[#642444]" : "text-[#44142C]"}" fill="${isWished ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"/></svg>
                    </button>
                </div>
                <div class="p-2.5 sm:p-4 flex flex-col flex-grow justify-between gap-2 min-w-0">
                    <div class="min-w-0">
                        <div class="flex items-center gap-1.5 text-[10px] sm:text-[11px] font-bold text-slate-500 dark:text-[#A1A1B5] truncate">${isMinutesItem ? renderDietaryBadge(p.dietary_type) : ""}<span class="truncate">${escapeHTML(p.brand || "ShopEase")}</span></div>
                        <h3 onclick="openProductModal(${p.id})" class="font-bold text-[#0C0C14] dark:text-white text-xs sm:text-sm leading-snug cursor-pointer hover:text-[#642444] line-clamp-2 mt-0.5 min-h-[2rem] sm:min-h-0">${escapeHTML(p.name)}</h3>
                        <div class="hidden sm:block text-[11px] text-slate-500 dark:text-[#9E9EB3] truncate mt-0.5">Sold by <button type="button" onclick="filterBySeller(${p.seller_id || "null"})" class="font-semibold text-[#642444] dark:text-[#D9B06C] hover:underline cursor-pointer">${escapeHTML(p.seller_store_name || "ShopEase Official")}</button></div>
                        <div class="flex items-center gap-1 text-[10px] sm:text-xs font-bold mt-1 flex-wrap">
                            ${renderCardRating(p, false)}
                            ${isMinutesItem ? renderFreshBadge(p.is_perishable) : ""}
                            ${getStockBadge(p.stock)}
                        </div>
                    </div>
                    <div class="min-w-0">
                        <div class="flex items-baseline gap-1 sm:gap-1.5 mb-0.5 sm:mb-1 tabular-nums overflow-hidden whitespace-nowrap">
                            <span class="text-sm sm:text-lg font-extrabold text-[#0C0C14] dark:text-white shrink-0">${formatINR(p.price)}</span>
                            ${isMinutesItem ? renderUnitBadge(p.unit_label) : ""}
                            ${p.mrp > p.price ? `<span class="text-[10px] sm:text-xs text-slate-500 dark:text-[#9E9EB3] line-through truncate">${formatINR(p.mrp)}</span>` : ""}
                        </div>
                        <div class="text-[10px] sm:text-[11px] text-slate-600 dark:text-[#A1A1B5] mb-2 line-clamp-1">${getDeliveryLabel(p)}</div>
                        ${(p.stock ?? 15) <= 0
                            ? `<button disabled class="product-card-cta w-full bg-slate-200 dark:bg-white/10 text-slate-500 dark:text-[#9E9EB3] text-[11px] sm:text-xs font-bold py-2 sm:py-2.5 rounded-full cursor-not-allowed">Out of Stock</button>`
                            : `<button onclick="addToCart(${p.id})" class="product-card-cta w-full btn-wine text-[11px] sm:text-xs font-bold py-2 sm:py-2.5 rounded-full cursor-pointer">Add to Cart</button>`}
                    </div>
                </div>
            </article>`;
    }).join("");
}

export function selectVariant(variant) {
    state.selectedVariant = variant;
    document.querySelectorAll(".variant-pill").forEach((btn) => {
        const active = btn.dataset.variant === variant;
        btn.classList.toggle("border-[#642444]", active);
        btn.classList.toggle("bg-[#44142C]/15", active);
        btn.classList.toggle("dark:bg-[#44142C]/60", active);
        btn.classList.toggle("text-[#642444]", active);
        btn.classList.toggle("dark:text-[#D9B06C]", active);
        btn.classList.toggle("border-[#D6D6E2]", !active);
        btn.classList.toggle("dark:border-white/15", !active);
    });
}

function syncCarouselActiveUI(index) {
    carouselActiveIndex = index;
    document.querySelectorAll(".product-carousel-dot").forEach((dot) => {
        const active = Number(dot.dataset.slide) === index;
        dot.classList.toggle("is-active", active);
        dot.setAttribute("aria-current", active ? "true" : "false");
    });
    document.querySelectorAll(".product-carousel-thumb").forEach((thumb) => {
        const active = Number(thumb.dataset.slide) === index;
        thumb.classList.toggle("border-[#642444]", active);
        thumb.classList.toggle("dark:border-[#D9B06C]", active);
        thumb.classList.toggle("ring-1", active);
        thumb.classList.toggle("ring-[#642444]", active);
        thumb.classList.toggle("opacity-60", !active);
    });
}

export function goToCarouselSlide(index) {
    const track = document.getElementById("product-carousel-track");
    if (!track || carouselTotalSlides <= 1) return;
    const target = ((index % carouselTotalSlides) + carouselTotalSlides) % carouselTotalSlides;
    const slide = track.children[target];
    if (slide) {
        track.scrollTo({ left: slide.offsetLeft, behavior: "smooth" });
        syncCarouselActiveUI(target);
    }
}

export function stepCarousel(delta) {
    if (carouselTotalSlides <= 1) return;
    goToCarouselSlide(carouselActiveIndex + delta);
}

function setupCarouselObserver() {
    if (carouselObserver) {
        carouselObserver.disconnect();
        carouselObserver = null;
    }
    const track = document.getElementById("product-carousel-track");
    if (!track || carouselTotalSlides <= 1) return;

    if (typeof IntersectionObserver !== "undefined") {
        carouselObserver = new IntersectionObserver(
            (entries) => {
                for (const entry of entries) {
                    if (entry.isIntersecting && entry.intersectionRatio >= 0.55) {
                        const idx = Number(entry.target.dataset.slide || 0);
                        syncCarouselActiveUI(idx);
                    }
                }
            },
            { root: track, threshold: [0.55, 0.8] }
        );
        Array.from(track.children).forEach((slide) => carouselObserver.observe(slide));
    } else {
        track.addEventListener("scroll", () => {
            const w = track.clientWidth || 1;
            const idx = Math.round(track.scrollLeft / w);
            syncCarouselActiveUI(Math.max(0, Math.min(carouselTotalSlides - 1, idx)));
        }, { passive: true });
    }
}

export function openProductModal(id, preselectedVariant = null, options = {}) {
    const p = getProduct(id);
    if (!p) return;
    if (!options.skipHistory) {
        syncUrl(`/product/${id}`);
    }
    let recent = [];
    try {
        const parsed = JSON.parse(localStorage.getItem("shopease_recent") || "[]");
        recent = Array.isArray(parsed) ? parsed.filter((rid) => rid !== id) : [];
        recent.unshift(id);
        localStorage.setItem("shopease_recent", JSON.stringify(recent.slice(0, 6)));
    } catch {
        // ignore storage errors
    }
    renderRecentlyViewed();
    const variants = p.variants?.length ? p.variants : ["Standard"];
    state.selectedVariant = preselectedVariant || variants[0];
    const discountPct = Math.round(((p.mrp - p.price) / p.mrp) * 100);
    const isWished = state.wishlist.includes(p.id);
    const reviews = p.reviewsList || [];

    const images = Array.isArray(p.images) && p.images.length
        ? p.images
        : (p.image ? [p.image] : [p.fallback]);
    carouselActiveIndex = 0;
    carouselTotalSlides = images.length;
    const hasMultiple = images.length > 1;

    const modalBody = document.getElementById("product-modal-body");
    if (!modalBody) return;

    modalBody.innerHTML = `
        <button type="button" onclick="closeProductModal()" aria-label="Close product view" class="press-scale sticky md:absolute top-3 right-3 float-right md:float-none z-20 mr-3 mt-3 md:mr-0 md:mt-0 w-10 h-10 rounded-full bg-white/95 dark:bg-[#1E1E2E]/95 border border-[#D6D6E2] dark:border-white/15 text-[#0C0C14] dark:text-white shadow flex items-center justify-center font-bold text-sm cursor-pointer">✕</button>
        <div class="md:grid md:grid-cols-2 -mt-13 md:mt-0">
        <div class="product-carousel-wrap bg-[#E4E4EC] dark:bg-[#1E1E2E] flex flex-col justify-center">
            <div class="relative w-full overflow-hidden">
                <div id="product-carousel-track" class="product-carousel-track">
                    ${images.map((imgUrl, idx) => `
                        <div class="product-carousel-slide bg-[#E4E4EC] dark:bg-[#1E1E2E] p-3" data-slide="${idx}">
                            <img src="${escapeHTML(imgUrl)}" onerror="this.src='${escapeHTML(p.fallback || "")}'" alt="${escapeHTML(p.name)} — photo ${idx + 1}" loading="${idx === 0 ? "eager" : "lazy"}" class="w-full h-full object-contain rounded-lg">
                        </div>`).join("")}
                </div>
                ${discountPct > 0 ? `<span class="absolute top-4 left-4 bg-[#642444] text-white text-xs font-bold px-3 py-1 rounded-full shadow pointer-events-none">${discountPct}% OFF</span>` : ""}
                ${hasMultiple ? `
                    <button type="button" onclick="stepCarousel(-1)" aria-label="Previous photo" class="hidden md:flex items-center justify-center absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 dark:bg-[#0C0C14]/80 border border-[#D6D6E2] dark:border-white/15 text-[#0C0C14] dark:text-white shadow hover:bg-white cursor-pointer text-xl leading-none">‹</button>
                    <button type="button" onclick="stepCarousel(1)" aria-label="Next photo" class="hidden md:flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 dark:bg-[#0C0C14]/80 border border-[#D6D6E2] dark:border-white/15 text-[#0C0C14] dark:text-white shadow hover:bg-white cursor-pointer text-xl leading-none">›</button>
                ` : ""}
            </div>
            ${hasMultiple ? `
                <div class="flex items-center justify-center gap-1.5 py-2.5" role="tablist" aria-label="Product photo pagination">
                    ${images.map((_, idx) => `
                        <button type="button" data-slide="${idx}" onclick="goToCarouselSlide(${idx})" aria-label="View photo ${idx + 1}" aria-current="${idx === 0 ? "true" : "false"}" class="product-carousel-dot cursor-pointer ${idx === 0 ? "is-active" : ""}"></button>`).join("")}
                </div>
                <div class="hidden md:flex items-center justify-center gap-2 px-3 pb-3 overflow-x-auto no-scrollbar">
                    ${images.map((imgUrl, idx) => `
                        <button type="button" data-slide="${idx}" onclick="goToCarouselSlide(${idx})" aria-label="Thumbnail ${idx + 1}" class="product-carousel-thumb w-12 h-12 rounded-lg overflow-hidden border bg-white dark:bg-[#151522] shrink-0 transition cursor-pointer ${idx === 0 ? "border-[#642444] dark:border-[#D9B06C] ring-1 ring-[#642444]" : "border-[#D6D6E2] dark:border-white/15 opacity-60 hover:opacity-100"}">
                            <img src="${escapeHTML(imgUrl)}" onerror="this.src='${escapeHTML(p.fallback || "")}'" alt="" loading="lazy" class="w-full h-full object-cover">
                        </button>`).join("")}
                </div>
            ` : ""}
        </div>
        <div class="p-5 sm:p-7 md:pb-6 flex flex-col justify-between gap-4">
            <div>
                <div class="flex items-center justify-between pr-8 gap-2">
                    <span class="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#642444] dark:text-[#D9B06C]">${p.store_section === "minutes" ? renderDietaryBadge(p.dietary_type) : ""}<span>${escapeHTML(p.category)}</span>${p.store_section === "minutes" ? renderFreshBadge(p.is_perishable) : ""}</span>
                    <span id="modal-header-rating" class="text-xs">${Number(p.review_count || 0) > 0 ? `<span class="text-amber-500 dark:text-amber-400 font-semibold">★ ${Number(p.avg_rating || 0).toFixed(1)} (${p.review_count} ${p.review_count === 1 ? "review" : "reviews"})</span>` : `<span class="text-slate-500 dark:text-[#9E9EB3]">No reviews yet</span>`}</span>
                </div>
                <h2 class="text-2xl font-extrabold text-[#0C0C14] dark:text-white mt-1">${escapeHTML(p.name)}</h2>
                <div class="text-xs text-slate-500 dark:text-[#9E9EB3] mt-0.5 flex items-center gap-2 flex-wrap">
                    <span>Sold by <button type="button" onclick="closeProductModal(); filterBySeller(${p.seller_id || "null"});" class="font-semibold text-[#642444] dark:text-[#D9B06C] hover:underline cursor-pointer">${escapeHTML(p.seller_store_name || "ShopEase Official")}</button></span>
                    ${p.store_section === "minutes" ? `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] font-bold text-[10px]">⚡ 15–20 mins</span>` : ""}
                </div>
                <div class="flex items-baseline gap-2.5 mt-2 tabular-nums flex-wrap">
                    <span class="text-2xl font-extrabold text-[#642444] dark:text-[#D9B06C]">${formatINR(p.price)}</span>
                    ${p.store_section === "minutes" ? renderUnitBadge(p.unit_label) : ""}
                    ${p.mrp > p.price ? `<span class="text-sm text-slate-500 dark:text-[#9E9EB3] line-through">${formatINR(p.mrp)}</span>` : ""}
                </div>
                ${p.store_section === "minutes" && Number(p.shelf_life_days || 0) > 0 ? `<div class="text-xs text-slate-500 dark:text-[#9E9EB3] mt-1.5 font-medium">Shelf life: ${Number(p.shelf_life_days)} ${Number(p.shelf_life_days) === 1 ? "day" : "days"}</div>` : ""}
                <p class="text-slate-600 dark:text-[#E4E4EC]/85 text-sm mt-3 leading-relaxed">${escapeHTML(p.description)}</p>

                <div class="mt-4">
                    <div class="text-xs font-bold text-slate-500 dark:text-[#9E9EB3] uppercase mb-2">Select Option / Size</div>
                    <div class="flex flex-wrap gap-2">
                        ${variants.map((v) => `
                            <button type="button" data-variant="${escapeHTML(v)}" class="variant-pill px-3 py-1.5 rounded-lg border text-xs font-semibold transition cursor-pointer ${v === state.selectedVariant ? "border-[#642444] bg-[#44142C]/15 dark:bg-[#44142C]/60 text-[#642444] dark:text-[#D9B06C]" : "border-[#D6D6E2] dark:border-white/15 text-slate-700 dark:text-[#E4E4EC]"}">
                                ${escapeHTML(v)}
                            </button>`).join("")}
                    </div>
                </div>

                <ul class="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600 dark:text-[#E4E4EC]/85">
                    ${(Array.isArray(p.specs) ? p.specs : []).map((s) => `<li class="flex items-center gap-1.5"><span class="text-[#2ECC8B]">✔</span> ${escapeHTML(s)}</li>`).join("")}
                </ul>

                <div class="mt-5 pt-4 border-t border-[#D6D6E2] dark:border-white/10">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3] mb-2">Customer Reviews</h4>
                    <div id="modal-reviews-section">
                        <p class="text-xs text-slate-500 dark:text-[#9E9EB3]">Loading reviews...</p>
                    </div>
                </div>
            </div>

            <div class="hidden md:block">
                <div class="flex items-center justify-between gap-2 pt-1">
                    ${getStockBadge(p.stock) || `<span class="inline-block px-2 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#2ECC8B] text-[10px] font-bold">In Stock (${p.stock ?? 15})</span>`}
                </div>
                <div class="flex gap-2.5 pt-2">
                    ${(p.stock ?? 15) <= 0
                        ? `<button disabled class="flex-1 bg-slate-200 dark:bg-white/10 text-slate-500 dark:text-[#9E9EB3] font-semibold py-3 rounded-xl text-sm cursor-not-allowed">Out of Stock</button>`
                        : `<button onclick="addModalProductToCart(${p.id})" class="flex-1 btn-wine font-semibold py-3 rounded-xl text-sm transition cursor-pointer">Add to Cart</button>`}
                    <button onclick="toggleModalWishlist(${p.id})" aria-label="Toggle wishlist" class="px-4 py-3 rounded-xl border border-[#D6D6E2] dark:border-white/20 text-sm font-semibold cursor-pointer">${isWished ? "❤️" : "🤍"}</button>
                </div>
            </div>
        </div>
        </div>
        <div class="product-modal-mobile-footer md:hidden flex items-center gap-2.5">
            <div class="shrink-0 leading-tight">
                <div class="text-[10px] text-slate-500 dark:text-[#9E9EB3] uppercase font-bold">Price</div>
                <div class="text-base font-extrabold text-[#642444] dark:text-[#D9B06C] tabular-nums">${formatINR(p.price)}</div>
            </div>
            ${(p.stock ?? 15) <= 0
                ? `<button disabled class="flex-1 bg-slate-200 dark:bg-white/10 text-slate-500 dark:text-[#9E9EB3] font-semibold py-3 rounded-xl text-sm cursor-not-allowed">Out of Stock</button>`
                : `<button onclick="addModalProductToCart(${p.id})" class="flex-1 btn-wine font-semibold py-3 rounded-xl text-sm transition cursor-pointer">Add to Cart</button>`}
            <button onclick="toggleModalWishlist(${p.id})" aria-label="Toggle wishlist" class="px-3.5 py-3 rounded-xl border border-[#D6D6E2] dark:border-white/20 text-sm font-semibold cursor-pointer shrink-0">${isWished ? "❤️" : "🤍"}</button>
        </div>`;

    document.getElementById("product-modal")?.classList.remove("hidden");
    setupCarouselObserver();
    loadProductReviews(id);
}

export function closeProductModal(skipHistory = false) {
    if (carouselObserver) {
        carouselObserver.disconnect();
        carouselObserver = null;
    }
    carouselTotalSlides = 0;
    document.getElementById("product-modal")?.classList.add("hidden");
    if (!skipHistory && window.location.pathname.startsWith("/product/")) {
        syncUrl(buildSearchUrl());
    }
}

export function addModalProductToCart(id) {
    const variant = state.selectedVariant;
    closeProductModal();
    addToCart(id, variant);
}

export function toggleModalWishlist(id) {
    toggleWishlist(id);
    openProductModal(id, state.selectedVariant, { skipHistory: true });
}

function renderCardRating(p, withStars = false) {
    const count = Number(p.review_count || 0);
    if (count > 0) {
        const avg = Number(p.avg_rating || 0).toFixed(1);
        return withStars
            ? `<span class="font-bold text-amber-400">${avg} ${renderStars(avg)}</span><span class="text-slate-500 dark:text-[#A1A1B5]">(${count})</span>`
            : `<span class="text-amber-500 dark:text-amber-400 font-bold">★ ${avg} <span class="text-slate-500 dark:text-[#9E9EB3] font-normal">(${count})</span></span>`;
    }
    return `<span class="text-slate-400 dark:text-[#9E9EB3] font-normal">No reviews yet</span>`;
}

let selectedReviewRating = 5;

export function setReviewRating(val) {
    selectedReviewRating = Math.max(1, Math.min(5, Number(val) || 5));
    const hidden = document.getElementById("rev-rating");
    if (hidden) hidden.value = String(selectedReviewRating);
    document.querySelectorAll(".rev-star-btn").forEach((btn) => {
        const starVal = Number(btn.dataset.star);
        btn.classList.toggle("text-amber-400", starVal <= selectedReviewRating);
        btn.classList.toggle("text-slate-300", starVal > selectedReviewRating);
        btn.classList.toggle("dark:text-white/20", starVal > selectedReviewRating);
    });
}

function renderModalReviewsSection(productId, data) {
    const wrap = document.getElementById("modal-reviews-section");
    if (!wrap) return;
    const reviews = data.reviews || [];
    const avg = Number(data.avg_rating || 0);
    const count = Number(data.review_count || 0);
    const breakdown = data.breakdown || { "5": 0, "4": 0, "3": 0, "2": 0, "1": 0 };

    const headerRating = document.getElementById("modal-header-rating");
    if (headerRating) {
        headerRating.innerHTML = count > 0
            ? `<span class="text-amber-400 font-semibold">★ ${avg.toFixed(1)} (${count} ${count === 1 ? "review" : "reviews"})</span>`
            : `<span class="text-slate-500 dark:text-[#9E9EB3] font-normal">No reviews yet</span>`;
    }

    const existingMine = state.user
        ? reviews.find((r) => r.user_id !== null && r.user_id === state.user.id)
        : null;
    selectedReviewRating = existingMine ? Number(existingMine.rating) : 5;

    const breakdownBars = [5, 4, 3, 2, 1].map((star) => {
        const n = Number(breakdown[String(star)] || 0);
        const pct = count > 0 ? Math.round((n / count) * 100) : 0;
        return `
            <div class="flex items-center gap-2 text-[11px] tabular-nums">
                <span class="w-6 text-right font-semibold text-slate-600 dark:text-[#E4E4EC]">${star}★</span>
                <div class="flex-1 h-2 rounded-full bg-[#D6D6E2] dark:bg-white/10 overflow-hidden">
                    <div class="h-full bg-amber-400 rounded-full" style="width:${pct}%"></div>
                </div>
                <span class="w-6 text-slate-500 dark:text-[#9E9EB3]">${n}</span>
            </div>`;
    }).join("");

    const reviewsHtml = reviews.length
        ? reviews.map((r) => {
            const dateStr = r.created_at ? String(r.created_at).slice(0, 10) : "";
            const author = r.author_name || r.author || "Verified Buyer";
            const comment = r.comment || r.text || "";
            return `
                <div class="bg-[#E4E4EC]/50 dark:bg-[#1E1E2E] p-3 rounded-xl text-xs space-y-1.5">
                    <div class="flex items-start justify-between gap-2">
                        <div class="flex flex-wrap items-center gap-1.5">
                            <span class="font-bold text-[#0C0C14] dark:text-white">${escapeHTML(author)}</span>
                            ${r.verified_purchase ? `<span class="px-1.5 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#2ECC8B] text-[10px] font-bold">✓ Verified Purchase</span>` : ""}
                            ${dateStr ? `<span class="text-[10px] text-slate-500 dark:text-[#9E9EB3]">${escapeHTML(dateStr)}</span>` : ""}
                        </div>
                        <div class="flex items-center gap-2 shrink-0">
                            <span class="text-amber-400 font-bold">${renderStars(r.rating)}</span>
                            ${r.can_delete ? `<button type="button" onclick="handleDeleteReview(${r.id}, ${productId})" class="text-[10px] font-semibold text-[#E05263] hover:underline cursor-pointer">Delete</button>` : ""}
                        </div>
                    </div>
                    <p class="text-slate-700 dark:text-[#E4E4EC]/90 leading-relaxed">${escapeHTML(comment)}</p>
                    ${r.image_url ? `<a href="${escapeHTML(r.image_url)}" target="_blank" rel="noopener" class="inline-block pt-1"><img src="${escapeHTML(r.image_url)}" alt="Review photo" class="w-16 h-16 object-cover rounded-lg border border-[#D6D6E2] dark:border-white/15 hover:opacity-90 transition"></a>` : ""}
                </div>`;
        }).join("")
        : `<p class="text-xs text-slate-500 dark:text-[#9E9EB3]">No reviews yet.</p>`;

    const formHtml = data.can_review
        ? `
            <form onsubmit="handleAddReview(event, ${productId})" class="space-y-2.5 pt-3 border-t border-[#D6D6E2] dark:border-white/10">
                <div class="flex items-center justify-between">
                    <span class="text-xs font-bold text-[#0C0C14] dark:text-white">${existingMine ? "Edit Your Review" : "Write a Verified Review"}</span>
                    <div class="flex items-center gap-0.5" role="radiogroup" aria-label="Star rating">
                        <input type="hidden" id="rev-rating" value="${selectedReviewRating}">
                        ${[1, 2, 3, 4, 5].map((s) => `
                            <button type="button" data-star="${s}" onclick="setReviewRating(${s})" class="rev-star-btn text-lg leading-none cursor-pointer ${s <= selectedReviewRating ? "text-amber-400" : "text-slate-300 dark:text-white/20"}">★</button>`).join("")}
                    </div>
                </div>
                <textarea id="rev-text" required maxlength="1000" rows="2" placeholder="Share your experience with this product..." class="w-full px-3 py-2 rounded-lg bg-[#E4E4EC]/70 dark:bg-[#1E1E2E] border border-[#D6D6E2] dark:border-white/10 text-xs outline-none focus:border-[#642444]">${escapeHTML(existingMine ? (existingMine.comment || existingMine.text || "") : "")}</textarea>
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <input id="rev-photo" type="file" accept="image/png,image/jpeg,image/webp" class="text-[11px] text-slate-600 dark:text-[#9E9EB3] max-w-[210px] file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-[11px] file:font-semibold file:bg-[#44142C]/20 file:text-[#642444] dark:file:text-[#D9B06C] file:cursor-pointer">
                    <button type="submit" class="px-4 py-1.5 rounded-lg btn-wine text-xs font-semibold cursor-pointer">${existingMine ? "Update Review" : "Submit Review"}</button>
                </div>
            </form>`
        : `<div class="mt-2 p-2.5 rounded-lg bg-[#E4E4EC]/50 dark:bg-[#1E1E2E] border border-[#D6D6E2] dark:border-white/10 text-[11px] text-slate-600 dark:text-[#9E9EB3]">${escapeHTML(data.can_review_reason || "Only verified buyers can post a review.")}</div>`;

    wrap.innerHTML = `
        <div class="flex flex-col sm:flex-row gap-4 items-start sm:items-center mb-3">
            <div class="text-center shrink-0 min-w-[72px]">
                <div class="text-2xl font-extrabold text-[#0C0C14] dark:text-white tabular-nums">${count > 0 ? avg.toFixed(1) : "—"}</div>
                <div class="text-xs text-amber-400">${count > 0 ? renderStars(avg) : "☆☆☆☆☆"}</div>
                <div class="text-[10px] text-slate-500 dark:text-[#9E9EB3]">${count} ${count === 1 ? "review" : "reviews"}</div>
            </div>
            <div class="flex-1 w-full space-y-1">${breakdownBars}</div>
        </div>
        <div id="modal-reviews-list" class="space-y-2 max-h-48 overflow-y-auto custom-scroll mb-3">${reviewsHtml}</div>
        ${formHtml}`;
}

async function loadProductReviews(productId) {
    try {
        const data = await api(`/api/products/${productId}/reviews`);
        const p = getProduct(productId);
        if (p) {
            p.avg_rating = data.avg_rating;
            p.review_count = data.review_count;
            p.reviewsList = data.reviews || [];
        }
        renderModalReviewsSection(productId, data);
    } catch (err) {
        const wrap = document.getElementById("modal-reviews-section");
        if (wrap) wrap.innerHTML = `<p class="text-xs text-[#E05263]">${escapeHTML(err.message)}</p>`;
    }
}

export async function handleDeleteReview(reviewId, productId) {
    if (!window.confirm("Delete this review?")) return;
    try {
        const data = await api(`/api/reviews/${reviewId}`, { method: "DELETE" });
        const p = getProduct(productId);
        if (p) {
            p.avg_rating = data.avg_rating;
            p.review_count = data.review_count;
            p.reviewsList = data.reviews || [];
        }
        renderProducts();
        await loadProductReviews(productId);
        showToast("Review deleted");
    } catch (err) {
        showToast(err.message);
    }
}

export async function handleAddReview(e, productId) {
    e.preventDefault();
    const rating = Number(document.getElementById("rev-rating")?.value || selectedReviewRating || 5);
    const comment = (document.getElementById("rev-text")?.value || "").trim();
    const photoInput = document.getElementById("rev-photo");
    const photoFile = photoInput?.files?.[0] || null;
    if (!comment) return;

    try {
        let data;
        if (photoFile) {
            const fd = new FormData();
            fd.append("rating", String(rating));
            fd.append("comment", comment);
            fd.append("image", photoFile);
            const res = await fetch(`/api/products/${productId}/reviews`, {
                method: "POST",
                credentials: "same-origin",
                body: fd
            });
            data = await res.json().catch(() => ({}));
            if (!res.ok) throw new Error(data.error || `Request failed (${res.status})`);
        } else {
            data = await api(`/api/products/${productId}/reviews`, {
                method: "POST",
                body: JSON.stringify({ rating, comment })
            });
        }

        const p = getProduct(productId);
        if (p) {
            p.avg_rating = data.avg_rating;
            p.review_count = data.review_count;
            p.reviewsList = data.reviews || [];
        }
        renderProducts();
        renderModalReviewsSection(productId, data);
        showToast("Verified review saved!");
    } catch (err) {
        showToast(err.message);
    }
}

export function toggleWishlist(id, forceAdd = false) {
    const exists = state.wishlist.includes(id);
    if (exists && !forceAdd) {
        state.wishlist = state.wishlist.filter((w) => w !== id);
        showToast("Removed from Wishlist");
    } else if (!exists) {
        state.wishlist.push(id);
        showToast("Saved to Wishlist ❤️");
    }
    saveLocalState();
    if (state.currentView === "home") renderProducts();
    if (state.currentView === "wishlist") renderWishlist();
}

export function renderWishlist() {
    const el = document.getElementById("wishlist-content");
    if (!el) return;
    if (state.wishlist.length === 0) {
        el.innerHTML = `
            <div class="bg-white dark:bg-[#151522] rounded-2xl border border-[#D6D6E2] dark:border-white/10 p-12 text-center">
                <div class="text-5xl mb-3">🤍</div>
                <h2 class="text-lg font-bold text-[#0C0C14] dark:text-white">Your wishlist is empty</h2>
                <button onclick="navigate('home')" class="mt-4 btn-wine font-semibold px-6 py-2.5 rounded-full cursor-pointer">Browse Products</button>
            </div>`;
        return;
    }

    el.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">` +
        state.wishlist.map((id) => {
            const p = getProduct(id);
            if (!p) return "";
            const stockBadge = getStockBadge(p.stock) || `<span class="inline-block px-2 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] text-[10px] font-bold">In Stock</span>`;
            const ratingHtml = Number(p.review_count || 0) > 0
                ? `<span class="text-xs text-amber-500 dark:text-amber-400 font-semibold">★ ${Number(p.avg_rating || 0).toFixed(1)}</span>`
                : "";
            return `
                <div class="bg-white dark:bg-[#151522] rounded-2xl border border-[#D6D6E2] dark:border-white/10 hover:border-[#642444] shadow-sm transition overflow-hidden flex flex-col">
                    <div class="w-full aspect-[4/3] bg-[#E4E4EC] dark:bg-[#1E1E2E] p-3 flex items-center justify-center cursor-pointer" onclick="openProductModal(${p.id})">
                        <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-contain">
                    </div>
                    <div class="p-4 flex flex-col flex-grow justify-between gap-3">
                        <div>
                            <div class="flex items-center justify-between gap-2 mb-1">
                                <span class="text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3] truncate">${escapeHTML(p.brand || p.category)}</span>
                                ${ratingHtml}
                            </div>
                            <h3 class="font-bold text-sm text-[#0C0C14] dark:text-white line-clamp-2 cursor-pointer" onclick="openProductModal(${p.id})">${escapeHTML(p.name)}</h3>
                            <div class="flex items-center justify-between gap-2 mt-2">
                                <div class="font-extrabold text-[#642444] dark:text-[#D9B06C] tabular-nums">${formatINR(p.price)}</div>
                                ${stockBadge}
                            </div>
                        </div>
                        <div class="flex gap-2">
                            <button onclick="addToCart(${p.id}); toggleWishlist(${p.id});" class="flex-1 min-h-[40px] btn-wine text-xs font-semibold py-2 rounded-full cursor-pointer">Move to Cart</button>
                            <button onclick="toggleWishlist(${p.id})" class="min-h-[40px] px-3.5 py-2 border border-[#E05263]/40 rounded-full text-xs font-semibold text-[#E05263] hover:bg-[#E05263]/10 cursor-pointer">Remove</button>
                        </div>
                    </div>
                </div>`;
        }).join("") + `</div>`;
}

// Keep active Chart.js instances synchronized when Light/Dark mode is toggled live
window.addEventListener("shopease:themechange", () => {
    const isDark = document.documentElement.classList.contains("dark");
    const textColor = isDark ? "#E4E4EC" : "#0C0C14";
    const gridColor = isDark ? "rgba(228,228,236,0.08)" : "rgba(12,12,20,0.08)";
    if (stageChartInstance) {
        stageChartInstance.data.datasets[0].borderColor = isDark ? "#151522" : "#FFFFFF";
        stageChartInstance.data.datasets[0].borderWidth = isDark ? 2 : 1;
        stageChartInstance.options.plugins.legend.labels.color = textColor;
        stageChartInstance.update();
    }
    if (topProductsChartInstance) {
        topProductsChartInstance.data.datasets[0].backgroundColor = isDark ? "#9F2C59" : "#7c1d43";
        topProductsChartInstance.data.datasets[0].borderColor = isDark ? "rgba(217,176,108,0.4)" : "#7c1d43";
        topProductsChartInstance.data.datasets[0].borderWidth = isDark ? 1 : 0;
        topProductsChartInstance.options.scales.x.ticks.color = textColor;
        topProductsChartInstance.options.scales.x.grid.color = gridColor;
        topProductsChartInstance.options.scales.y.ticks.color = textColor;
        topProductsChartInstance.update();
    }
});
