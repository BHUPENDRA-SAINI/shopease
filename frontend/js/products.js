import { api } from "./api.js";
import { getActiveAdminTab, renderAIReviewQueue } from "./agent.js";
import { addToCart, syncPublicCoupons } from "./cart.js";
import { isPriceFilterActive, MALL_CATEGORIES, MINUTES_CATEGORIES, config, getProduct, saveLocalState, state, updateBadges } from "./state.js";
import { escapeHTML, formatINR, showToast, syncBodyScrollLock, syncFlashTimer } from "./ui.js";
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

const BOLT_SVG_XS = `<svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"/></svg>`;
const BOLT_SVG_XXS = `<svg class="w-3 h-3 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"/></svg>`;
const SHIELD_SVG_LG = `<svg class="w-7 h-7" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z"/></svg>`;
const SHIELD_SVG_XS = `<svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z"/></svg>`;
const SPARKLE_SVG_XS = `<svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9.813 15.904 9 18.75l-.813-2.846a4.5 4.5 0 0 0-3.09-3.09L2.25 12l2.846-.813a4.5 4.5 0 0 0 3.09-3.09L9 5.25l.813 2.846a4.5 4.5 0 0 0 3.09 3.09L15.75 12l-2.846.813a4.5 4.5 0 0 0-3.09 3.09ZM18.259 8.715 18 9.75l-.259-1.035a3.375 3.375 0 0 0-2.455-2.456L14.25 6l1.036-.259a3.375 3.375 0 0 0 2.455-2.456L18 2.25l.259 1.035a3.375 3.375 0 0 0 2.456 2.456L21.75 6l-1.035.259a3.375 3.375 0 0 0-2.456 2.456Z"/></svg>`;
const CLOSE_SVG_SM = `<svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg>`;
const CHECK_SVG_XS = `<svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 6 6 9-13.5"/></svg>`;
const WARN_SVG_XS = `<svg class="w-4 h-4 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z"/></svg>`;
const STAR_SVG_XS = `<svg class="w-3 h-3 shrink-0 inline-block text-amber-400" fill="currentColor" viewBox="0 0 20 20" aria-hidden="true"><path d="M9.049 2.927c.3-.921 1.603-.921 1.902 0l1.07 3.292a1 1 0 0 0 .95.69h3.462c.969 0 1.371 1.24.588 1.81l-2.8 2.034a1 1 0 0 0-.364 1.118l1.07 3.292c.3.921-.755 1.688-1.54 1.118l-2.8-2.034a1 1 0 0 0-1.175 0l-2.8 2.034c-.784.57-1.838-.197-1.539-1.118l1.07-3.292a1 1 0 0 0-.364-1.118L2.98 8.72c-.783-.57-.38-1.81.588-1.81h3.461a1 1 0 0 0 .951-.69l1.07-3.292Z"/></svg>`;
const HEART_SVG_SM = (filled) => `<svg class="w-4 h-4 ${filled ? "text-rose-500" : "text-[#111114] dark:text-[#F5F5F7]"}" fill="${filled ? "currentColor" : "none"}" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"/></svg>`;

export function renderStoreSwitcherUI() {
    const isMinutes = state.storeSection === "minutes";
    const mallTab = document.getElementById("store-tab-mall");
    const minTab = document.getElementById("store-tab-minutes");
    if (mallTab) {
        mallTab.setAttribute("aria-pressed", String(!isMinutes));
        mallTab.className = !isMinutes
            ? "px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold whitespace-nowrap transition cursor-pointer bg-[#111114] text-white dark:bg-[#1D4ED8] dark:text-white"
            : "px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold whitespace-nowrap transition cursor-pointer text-[#3F3F4A] dark:text-[#9A9AA6] hover:text-[#111114] dark:hover:text-[#F5F5F7]";
    }
    if (minTab) {
        minTab.setAttribute("aria-pressed", String(isMinutes));
        minTab.className = isMinutes
            ? "inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold whitespace-nowrap transition cursor-pointer bg-[#15803D] text-white dark:bg-[#15803D] dark:text-white"
            : "inline-flex items-center gap-1 px-2.5 sm:px-3 py-1 rounded-full text-[11px] sm:text-xs font-bold whitespace-nowrap transition cursor-pointer text-[#3F3F4A] dark:text-[#9A9AA6] hover:text-[#111114] dark:hover:text-[#F5F5F7]";
    }

    const searchWrap = document.getElementById("search-wrapper");
    if (searchWrap) {
        searchWrap.dataset.storeSection = isMinutes ? "minutes" : "mall";
    }
    const searchSubmitBtn = document.getElementById("header-search-submit");
    if (searchSubmitBtn) {
        searchSubmitBtn.className = isMinutes
            ? "w-[34px] h-[34px] md:w-9 md:h-9 rounded-full flex items-center justify-center text-white bg-[#0C831F] hover:bg-[#096B19] dark:bg-[#15803D] dark:hover:bg-[#166534] shadow-xs transition cursor-pointer shrink-0"
            : "w-[34px] h-[34px] md:w-9 md:h-9 rounded-full flex items-center justify-center text-white bg-[#111114] hover:bg-[#27272E] dark:bg-[#1D4ED8] dark:hover:bg-[#1E40AF] shadow-xs transition cursor-pointer shrink-0";
    }
    const headerCartBtn = document.getElementById("header-cart-btn");
    if (headerCartBtn) {
        headerCartBtn.className = isMinutes
            ? "hidden md:flex h-11 px-3.5 sm:px-4 rounded-xl bg-[#0C831F] hover:bg-[#096B19] dark:bg-[#15803D] dark:hover:bg-[#166534] text-white shadow-sm hover:shadow-md active:scale-[0.98] transition cursor-pointer items-center gap-2.5 shrink-0"
            : "hidden md:flex h-11 px-3.5 sm:px-4 rounded-xl bg-[#111114] hover:bg-[#27272E] dark:bg-[#1D4ED8] dark:hover:bg-[#1E40AF] text-white shadow-sm hover:shadow-md active:scale-[0.98] transition cursor-pointer items-center gap-2.5 shrink-0";
    }
    const searchIn = document.getElementById("search-input");
    if (searchIn) {
        searchIn.placeholder = isMinutes
            ? "Search fruits, dairy, snacks..."
            : "Search electronics, groceries...";
    }

    const heroCard = document.getElementById("hero-banner-card");
    const heroDeco = document.getElementById("hero-deco-svg");
    const heroEyebrow = document.getElementById("hero-eyebrow");
    const heroEyebrowText = document.getElementById("hero-eyebrow-text");
    const heroCtaBtn = document.getElementById("hero-cta-btn");
    const heroSwitchBtn = document.getElementById("hero-switch-btn");
    if (heroCard) {
        heroCard.dataset.heroMode = isMinutes ? "minutes" : "mall";
        heroCard.classList.toggle("is-minutes", isMinutes);
    }
    if (heroDeco) {
        heroDeco.setAttribute(
            "class",
            isMinutes
                ? "pointer-events-none select-none absolute -right-12 top-1/2 -translate-y-1/2 w-[220px] h-[220px] md:w-[340px] md:h-[340px] opacity-[0.16] dark:opacity-[0.18] text-[#0C831F] dark:text-[#4ADE80] z-0"
                : "pointer-events-none select-none absolute -right-12 top-1/2 -translate-y-1/2 w-[220px] h-[220px] md:w-[340px] md:h-[340px] opacity-[0.14] dark:opacity-[0.16] text-[#1D4ED8] dark:text-[#93C5FD] z-0"
        );
    }
    if (heroEyebrow) {
        heroEyebrow.className = isMinutes
            ? "inline-flex items-center gap-2 text-[10px] sm:text-[11px] font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-white/70 dark:bg-white/[0.08] backdrop-blur-xs border border-[#0C831F]/20 dark:border-[#22C55E]/30 text-[#0C831F] dark:text-[#4ADE80] mb-3"
            : "inline-flex items-center gap-2 text-[10px] sm:text-[11px] font-bold uppercase tracking-wider px-3 py-1 rounded-full bg-white/70 dark:bg-white/[0.08] backdrop-blur-xs border border-[#1D4ED8]/15 dark:border-[#60A5FA]/25 text-[#1D4ED8] dark:text-[#93C5FD] mb-3";
    }
    if (heroEyebrowText) {
        heroEyebrowText.textContent = isMinutes
            ? "Express Grocery • 15–20 mins"
            : "Curated Tech & Lifestyle";
    }
    if (heroCtaBtn) {
        heroCtaBtn.className = isMinutes
            ? "hero-cta-btn btn-minutes font-semibold h-[42px] px-5 rounded-full text-xs sm:text-sm whitespace-nowrap inline-flex items-center justify-center cursor-pointer shadow-md"
            : "hero-cta-btn btn-primary font-semibold h-[42px] px-5 rounded-full text-xs sm:text-sm whitespace-nowrap inline-flex items-center justify-center cursor-pointer shadow-md";
    }
    if (heroSwitchBtn) {
        heroSwitchBtn.innerHTML = isMinutes
            ? "Switch to Mall"
            : `${BOLT_SVG_XXS}Switch to Minutes`;
        heroSwitchBtn.setAttribute("onclick", `setStoreSection('${isMinutes ? "mall" : "minutes"}')`);
    }

    const heroTitle = document.getElementById("hero-title");
    const heroSubtitle = document.getElementById("hero-subtitle");
    if (heroTitle) {
        heroTitle.className = isMinutes
            ? "text-2xl sm:text-3xl md:text-4xl font-extrabold text-[#062414] dark:text-[#F0FDF4] tracking-tight leading-[1.14]"
            : "text-2xl sm:text-3xl md:text-4xl font-extrabold text-[#0F172A] dark:text-[#F8FAFC] tracking-tight leading-[1.14]";
        heroTitle.innerHTML = isMinutes
            ? `Groceries &amp; Snacks in <span class="text-[#0C831F] dark:text-[#4ADE80]">15–20 Mins</span>.`
            : `Elevated Tech &amp; Everyday Essentials.`;
    }
    if (heroSubtitle) {
        heroSubtitle.className = isMinutes
            ? "text-xs sm:text-sm font-medium text-[#14532D] dark:text-[#BBF7D0]/90 mt-2.5 max-w-xl"
            : "text-xs sm:text-sm font-medium text-[#27323F] dark:text-[#C5C9D6] mt-2.5 max-w-xl";
        heroSubtitle.textContent = isMinutes
            ? "Fresh produce, dairy, chips & drinks delivered right to your door."
            : "Curated electronics, wearables, and home gear — delivered across India.";
    }

    const cats = getSectionCategories(state.storeSection);
    const subnavCats = document.getElementById("subnav-category-buttons");
    if (subnavCats) {
        subnavCats.innerHTML = cats.map((cat) =>
            `<button type="button" data-subnav-cat="${escapeHTML(cat)}" class="subnav-cat-btn px-3 py-1.5 rounded-full md:rounded-lg text-[13px] font-medium text-[#3F3F4A] dark:text-[#A8A8B8] hover:text-[#111114] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/6 whitespace-nowrap transition cursor-pointer">${escapeHTML(cat)}</button>`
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
        const bracketCls = "price-bracket-btn block w-full text-left text-[#3F3F46] dark:text-[#C8C8D4] hover:text-[#111114] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/6 rounded-lg px-2 py-1.5 -mx-2 cursor-pointer transition";
        bracketsWrap.innerHTML = isMinutes
            ? `
                <button onclick="setPriceBracket(0, 50)" class="${bracketCls}">Under ₹50</button>
                <button onclick="setPriceBracket(50, 150)" class="${bracketCls}">₹50 – ₹150</button>
                <button onclick="setPriceBracket(150, 300)" class="${bracketCls}">₹150 – ₹300</button>
                <button onclick="setPriceBracket(300, state.catalogMaxPrice)" class="${bracketCls}">₹300+</button>`
            : `
                <button onclick="setPriceBracket(0, 999)" class="${bracketCls}">Under ₹999</button>
                <button onclick="setPriceBracket(1000, 2999)" class="${bracketCls}">₹1,000 – ₹2,999</button>
                <button onclick="setPriceBracket(3000, state.catalogMaxPrice)" class="${bracketCls}">₹3,000+</button>`;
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
    document.querySelectorAll(".discount-filter-btn").forEach((b) =>
        b.className = "discount-filter-btn block text-left w-full px-2 py-1.5 -mx-2 rounded-lg text-[#3F3F46] dark:text-[#C8C8D4] hover:text-[#111114] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/6 cursor-pointer transition"
    );

    renderStoreSwitcherUI();
    document.getElementById("empty-products")?.classList.add("hidden");

    if (navigateHome && typeof window.navigate === "function" && state.currentView !== "home") {
        window.navigate("home", { skipHistory: true });
    }

    renderSkeletons(false);
    syncSearchUrl(true);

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
    const { minActive, maxActive } = isPriceFilterActive();
    if (minActive) params.set("min_price", String(state.minPrice));
    if (maxActive) params.set("max_price", String(state.maxPrice));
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
                <label class="filter-tap-row flex items-center justify-between gap-2 px-1 py-0.5 rounded-lg ${disabled ? "opacity-45 cursor-not-allowed" : "hover:bg-black/[0.04] cursor-pointer"}">
                    <span class="flex items-center gap-2 min-w-0">
                        <input type="checkbox" data-cat-facet="${escapeHTML(cat.name)}" ${checked ? "checked" : ""} ${disabled ? "disabled" : ""} class="category-facet-checkbox accent-[#111114] dark:accent-[#2563EB] rounded w-4 h-4 shrink-0">
                        <span class="truncate text-[#111114] dark:text-[#F5F5F7] ${checked ? "font-bold text-[#2563EB] dark:text-[#8AB4F8]" : ""}">${escapeHTML(cat.name)}</span>
                    </span>
                    <span class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6] tabular-nums shrink-0">${cat.count}</span>
                </label>`;
        }).join("") || `<div class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6]">No categories</div>`;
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

    // 3. Rating radio/pill counts, inline Reset link & readable muted 0-count state
    const ratings = facets.ratings || {};
    const allZeroRatings = [4, 3, 2, 1].every((rv) => Number(ratings[String(rv)] ?? 0) === 0);
    const ratingResetBtn = document.getElementById("rating-reset-btn");
    if (ratingResetBtn) {
        ratingResetBtn.classList.toggle("hidden", Number(state.minRating || 0) <= 0);
    }
    const ratingEmptyNote = document.getElementById("rating-empty-note");
    if (ratingEmptyNote) {
        ratingEmptyNote.classList.toggle("hidden", !allZeroRatings || Number(state.minRating || 0) > 0);
    }
    document.querySelectorAll("#rating-facet-filters .rating-filter-btn").forEach((btn) => {
        const rVal = Number(btn.dataset.rating || 0);
        const cnt = rVal > 0 ? Number(ratings[String(rVal)] ?? 0) : 0;
        const active = rVal > 0 && Number(state.minRating || 0) === rVal;
        const isDisabled = rVal > 0 && cnt === 0 && !active;

        btn.disabled = isDisabled;
        if (active) {
            btn.className = "rating-filter-btn flex items-center justify-between w-full px-2 py-1.5 -mx-2 rounded-lg bg-[#111114] text-white hover:bg-[#27272E] dark:bg-[#162036] dark:text-[#7FB0FA] dark:border dark:border-[#3B82F6]/28 dark:hover:bg-[#1E2B47] font-bold cursor-pointer transition";
        } else if (isDisabled) {
            btn.className = "rating-filter-btn flex items-center justify-between w-full px-2 py-1.5 -mx-2 rounded-lg text-[#3F3F4A] dark:text-[#8A8A98] cursor-not-allowed";
        } else {
            btn.className = "rating-filter-btn flex items-center justify-between w-full px-2 py-1.5 -mx-2 rounded-lg text-[#3F3F46] dark:text-[#C8C8D4] hover:text-[#111114] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/6 cursor-pointer transition";
        }

        const starEl = btn.querySelector("span > span");
        if (starEl) {
            starEl.className = active
                ? "text-[#F59E0B]"
                : (isDisabled ? "text-[#D97706] dark:text-[#F59E0B] opacity-65" : "text-[#D97706] dark:text-[#F59E0B]");
        }

        const countEl = btn.querySelector(".rating-count");
        if (countEl && rVal > 0) {
            countEl.textContent = `(${cnt})`;
            countEl.className = active
                ? "rating-count text-[11px] tabular-nums text-white/90 dark:text-[#7FB0FA]/90"
                : "rating-count text-[11px] tabular-nums text-[#525260] dark:text-[#A1A1B0]";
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
        <button type="button" ${page <= 1 ? "disabled" : ""} onclick="setPage(${page - 1})" class="pagination-btn px-3 py-1.5 rounded-lg border border-black/[0.09] dark:border-white/[0.08] bg-white dark:bg-[#131317] text-xs font-semibold text-[#111114] dark:text-[#F5F5F7] ${page <= 1 ? "opacity-40 cursor-not-allowed" : "hover:border-black/25 dark:hover:border-white/25 cursor-pointer"}">← Previous</button>
        ${pages.map((p) => p === "..."
            ? `<span class="px-1.5 text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">…</span>`
            : `<button type="button" onclick="setPage(${p})" aria-current="${p === page ? "page" : "false"}" class="pagination-btn min-w-[36px] px-2.5 py-1.5 rounded-lg border text-xs font-bold tabular-nums cursor-pointer ${p === page ? "bg-[#111114] border-[#111114] text-white dark:bg-[#162036] dark:border-[#3B82F6]/28 dark:text-[#7FB0FA] shadow-sm" : "bg-white dark:bg-[#131317] border-black/[0.09] dark:border-white/[0.08] text-[#111114] dark:text-[#F5F5F7] hover:border-black/25 dark:hover:border-white/25"}">${p}</button>`
        ).join("")}
        <button type="button" ${page >= totalPages ? "disabled" : ""} onclick="setPage(${page + 1})" class="pagination-btn px-3 py-1.5 rounded-lg border border-black/[0.09] dark:border-white/[0.08] bg-white dark:bg-[#131317] text-xs font-semibold text-[#111114] dark:text-[#F5F5F7] ${page >= totalPages ? "opacity-40 cursor-not-allowed" : "hover:border-black/25 dark:hover:border-white/25 cursor-pointer"}">Next →</button>
    `;
}

function getPriceSliderStep() {
    return state.storeSection === "minutes" ? 10 : 100;
}

export function syncDualPriceSliderUI() {
    const minBound = Number(state.catalogMinPrice || 0);
    const maxBound = Math.max(minBound + getPriceSliderStep(), Number(state.catalogMaxPrice || 1000));
    const span = Math.max(1, maxBound - minBound);
    const curMin = Math.max(minBound, Math.min(maxBound, state.minPriceSet ? Number(state.minPrice) : minBound));
    const curMax = Math.max(curMin, Math.min(maxBound, state.maxPriceSet ? Number(state.maxPrice) : maxBound));

    const minEl = document.getElementById("price-range-min");
    const maxEl = document.getElementById("price-range");
    const fillEl = document.getElementById("price-range-fill");
    const labelEl = document.getElementById("price-range-label");
    const resetBtn = document.getElementById("reset-price-btn");

    if (minEl) {
        minEl.min = String(minBound);
        minEl.max = String(maxBound);
        minEl.step = String(getPriceSliderStep());
        minEl.value = String(curMin);
        // Prevent left thumb from getting trapped behind right thumb near top edge
        minEl.style.zIndex = curMin > minBound + span * 0.8 ? "5" : "3";
    }
    if (maxEl) {
        maxEl.min = String(minBound);
        maxEl.max = String(maxBound);
        maxEl.step = String(getPriceSliderStep());
        maxEl.value = String(curMax);
        maxEl.style.zIndex = "4";
    }
    if (fillEl) {
        const leftPct = Math.max(0, Math.min(100, ((curMin - minBound) / span) * 100));
        const rightPct = Math.max(leftPct, Math.min(100, ((curMax - minBound) / span) * 100));
        fillEl.style.left = `${leftPct}%`;
        fillEl.style.width = `${Math.max(0, rightPct - leftPct)}%`;
    }
    if (labelEl) {
        labelEl.textContent = `${formatINR(curMin)} – ${formatINR(curMax)}`;
    }
    if (resetBtn) {
        const { anyActive } = isPriceFilterActive();
        resetBtn.classList.toggle("hidden", !anyActive);
    }
}

export function syncPriceRangeBounds(forceResetMax = false) {
    const isMinutes = state.storeSection === "minutes";
    const sectionList = getSectionProducts();
    const prices = sectionList.map((p) => Number(p.price) || 0).filter((v) => v >= 0);
    const minBound = prices.length ? Math.min(...prices) : (isMinutes ? 10 : 500);
    const maxBound = prices.length ? Math.max(...prices) : (isMinutes ? 1000 : 25000);
    const safeMax = Math.max(minBound + getPriceSliderStep(), maxBound);

    state.catalogMinPrice = minBound;
    state.catalogMaxPrice = safeMax;

    if (forceResetMax || !state.minPriceSet) {
        state.minPrice = minBound;
        state.minPriceSet = false;
    } else {
        state.minPrice = Math.max(minBound, Math.min(safeMax, Number(state.minPrice)));
    }
    if (forceResetMax || !state.maxPriceSet || state.maxPrice > safeMax) {
        state.maxPrice = safeMax;
        if (forceResetMax || !state.maxPriceSet) state.maxPriceSet = false;
    } else {
        state.maxPrice = Math.max(minBound, Math.min(safeMax, Number(state.maxPrice)));
    }
    syncDualPriceSliderUI();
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
        updateBadges();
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
                <div class="bg-white dark:bg-[#131317] rounded-2xl border border-red-500/25 p-10 text-center">
                    <div class="mb-2"><svg class="w-7 h-7 mx-auto text-amber-500" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M12 9v3.75m-9.303 3.376c-.866 1.5.217 3.374 1.948 3.374h14.71c1.73 0 2.813-1.874 1.948-3.374L13.949 3.378c-.866-1.5-3.032-1.5-3.898 0L2.697 16.126ZM12 15.75h.007v.008H12v-.008Z"/></svg></div>
                    <h3 class="text-base font-bold text-[#111114] dark:text-white">Unable to load products</h3>
                    <p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6] mt-1 mb-4">${escapeHTML(err.message || "The server may still be waking up. Please try again.")}</p>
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
        ? `<div class="cold-start-notice px-3.5 py-2.5 text-xs font-semibold flex items-center gap-2.5">
                <span class="inline-block w-2 h-2 rounded-full bg-[#3B82F6] dark:bg-[#60A5FA] animate-pulse shrink-0"></span>
                <span>Waking up server... First load on free hosting can take up to 50 seconds.</span>
           </div>`
        : "";
    grid.innerHTML = notice + [1, 2, 3].map(() => `
        <div class="bg-white dark:bg-[#131317] rounded-2xl border border-black/[0.09] dark:border-white/[0.08] p-4 flex flex-col sm:flex-row gap-4">
            <div class="w-full sm:w-44 h-40 sm:h-36 rounded-xl skeleton-shimmer shrink-0"></div>
            <div class="flex-1 space-y-3 py-1">
                <div class="h-3 w-24 rounded skeleton-shimmer"></div>
                <div class="h-5 w-3/4 rounded skeleton-shimmer"></div>
                <div class="h-3 w-1/2 rounded skeleton-shimmer"></div>
                <div class="h-10 w-full sm:w-32 rounded-full skeleton-shimmer mt-4"></div>
            </div>
        </div>`).join("");
}

export function renderHeroFeatured() {
    const el = document.getElementById("hero-featured-card");
    if (!el) return;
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
        <h2 class="text-base font-extrabold text-[#111114] dark:text-white mb-3">Recently Viewed</h2>
        <div class="touch-carousel flex gap-3 overflow-x-auto no-scrollbar pb-2">
            ${items.map((p) => `
                <div onclick="openProductModal(${p.id})" class="snap-start min-w-[160px] max-w-[160px] sm:min-w-[180px] sm:max-w-[180px] bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-xl p-2.5 cursor-pointer hover:border-black/25 dark:hover:border-white/25 transition shrink-0">
                    <div class="bg-[#EFEFF2] dark:bg-[#1B1B22] ring-1 ring-inset ring-black/10 dark:ring-white/10 rounded-lg h-28 overflow-hidden mb-2 flex items-center justify-center">
                        <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-cover product-photo-soft">
                    </div>
                    <div class="text-xs font-bold text-[#111114] dark:text-white truncate">${escapeHTML(p.name)}</div>
                    <div class="text-xs font-extrabold text-[#2563EB] dark:text-[#8AB4F8] mt-0.5 tabular-nums">${formatINR(p.price)}</div>
                </div>`).join("")}
        </div>`;
}

const DEFAULT_PRODUCT_CATEGORY = "Fruits & Vegetables";

function renderDietaryBadge(dietaryType) {
    const dt = String(dietaryType || "").trim().toLowerCase();
    if (dt === "veg") {
        return `<span title="Vegetarian" aria-label="Vegetarian" class="inline-flex items-center justify-center w-3.5 h-3.5 border border-[#16a34a] rounded-[3px] shrink-0 bg-white dark:bg-[#131317]"><span class="w-1.5 h-1.5 rounded-full bg-[#16a34a]"></span></span>`;
    }
    if (dt === "non_veg") {
        return `<span title="Non-Vegetarian" aria-label="Non-Vegetarian" class="inline-flex items-center justify-center w-3.5 h-3.5 border border-[#dc2626] rounded-[3px] shrink-0 bg-white dark:bg-[#131317]"><span class="w-1.5 h-1.5 rounded-full bg-[#dc2626]"></span></span>`;
    }
    return "";
}

function renderUnitBadge(unitLabel) {
    const label = String(unitLabel || "").trim();
    if (!label) return "";
    return `<span class="inline-block px-1.5 py-0.5 rounded bg-[#EFEFF2] dark:bg-white/10 text-[10px] font-semibold text-slate-600 dark:text-[#F5F5F7] whitespace-nowrap">${escapeHTML(label)}</span>`;
}

function renderFreshBadge(isPerishable) {
    if (!isPerishable) return "";
    return `<span class="inline-block px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E] text-[10px] font-bold whitespace-nowrap">Fresh</span>`;
}

function getStockBadge(stock) {
    const qty = Number(stock ?? 15);
    if (qty <= 0) {
        return `<span class="inline-block px-2 py-0.5 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 text-[10px] font-bold">Out of Stock</span>`;
    }
    if (qty <= 5) {
        return `<span class="inline-block px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-400 text-[10px] font-bold">Only ${qty} left</span>`;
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
        input.classList.toggle("border-red-500", Boolean(message));
        input.classList.toggle("border-black/[0.09]", !message);
        input.classList.toggle("dark:border-white/[0.08]", !message);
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
        grid.innerHTML = `<div class="col-span-3 text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6] text-center py-1.5">No photos added yet — auto placeholder will be used if left blank.</div>`;
        return;
    }
    grid.innerHTML = admGallery.map((item, idx) => {
        const displaySrc = item.url || item.previewUrl || "https://placehold.co/120x120/efeff2/111114?text=Image";
        const isUploading = item.status === "uploading";
        const isError = item.status === "error";
        const borderCls = isError
            ? "border-red-500 ring-1 ring-red-500"
            : (idx === 0 ? "border-[#111114] dark:border-[#3B82F6]/28 ring-1 ring-[#2563EB] dark:ring-[#2563EB]/60" : "border-black/[0.09] dark:border-white/[0.08]");
        return `
        <div class="relative rounded-lg overflow-hidden border ${borderCls} bg-white dark:bg-[#131317] aspect-square">
            <img src="${escapeHTML(displaySrc)}" onerror="this.src='https://placehold.co/120x120/efeff2/111114?text=Image'" alt="Product photo ${idx + 1}" class="w-full h-full object-cover ${isUploading ? "opacity-60" : ""}">
            <button type="button" onclick="removeAdminImage(${idx})" aria-label="Remove photo ${idx + 1}" class="absolute top-1 right-1 z-10 w-6 h-6 rounded-full bg-[#0C0C14]/85 text-white text-xs font-bold flex items-center justify-center hover:bg-red-500 cursor-pointer">×</button>
            ${idx === 0 && !isError
                ? `<span class="absolute top-1 left-1 z-10 px-1.5 py-0.5 rounded bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12 text-[9px] font-bold uppercase tracking-wide shadow">COVER</span>`
                : ""}
            ${isUploading ? `
                <div class="absolute inset-0 bg-[#0B0B0E]/50 flex flex-col items-center justify-center gap-1">
                    <div class="media-spinner"></div>
                    <span class="text-[9px] font-bold text-white">Uploading...</span>
                </div>` : ""}
            ${isError ? `
                <div class="absolute inset-0 bg-[#0B0B0E]/70 flex flex-col items-center justify-center gap-1.5 p-1.5 text-center">
                    <span class="text-[9px] font-bold text-[#FCA5A5] leading-tight line-clamp-2">${escapeHTML(item.error || "Upload failed")}</span>
                    <button type="button" onclick="retryAdminImageUpload(${item.id})" class="px-2 py-0.5 rounded bg-red-500 hover:bg-[#cf3e50] text-white text-[10px] font-bold cursor-pointer">Retry</button>
                </div>` : ""}
            ${!isUploading && !isError ? `
                <div class="absolute inset-x-0 bottom-0 bg-[#0B0B0E]/75 backdrop-blur-xs flex items-center justify-between gap-0.5 px-1 py-0.5">
                    <button type="button" ${idx === 0 ? "disabled" : ""} onclick="moveAdminImage(${idx}, -1)" aria-label="Move photo left" class="px-1.5 py-0.5 text-white text-[11px] font-bold ${idx === 0 ? "opacity-30 cursor-not-allowed" : "hover:text-[#2563EB] dark:text-[#8AB4F8] cursor-pointer"}">‹</button>
                    ${idx === 0
                        ? `<span class="text-[8px] font-bold text-[#2563EB] dark:text-[#8AB4F8] uppercase tracking-wider">Cover</span>`
                        : `<button type="button" onclick="setAdminCoverImage(${idx})" class="text-[8px] font-bold text-white hover:text-[#2563EB] dark:text-[#8AB4F8] uppercase tracking-tight cursor-pointer whitespace-nowrap">Set Cover</button>`}
                    <button type="button" ${idx === admGallery.length - 1 ? "disabled" : ""} onclick="moveAdminImage(${idx}, 1)" aria-label="Move photo right" class="px-1.5 py-0.5 text-white text-[11px] font-bold ${idx === admGallery.length - 1 ? "opacity-30 cursor-not-allowed" : "hover:text-[#2563EB] dark:text-[#8AB4F8] cursor-pointer"}">›</button>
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
    syncBodyScrollLock();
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
    syncBodyScrollLock();
}

export function closeAdminModal() {
    document.getElementById("admin-modal")?.classList.add("hidden");
    syncBodyScrollLock();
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
            <div class="bg-white dark:bg-[#131317] rounded-2xl border border-black/[0.09] dark:border-white/[0.08] p-10 text-center max-w-lg mx-auto">
                <div class="mb-3"><svg class="w-8 h-8 mx-auto text-[#3F3F4A] dark:text-[#9A9AA6]" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z"/></svg></div>
                <h2 class="text-lg font-extrabold text-[#111114] dark:text-white">Seller or admin access required</h2>
                <p class="text-sm text-[#3F3F4A] dark:text-[#9A9AA6] mt-1 mb-5">Sign in as an approved seller or administrator to manage inventory, earnings, and store metrics.</p>
                ${config.demoAdminEnabled ? `
                <button onclick="loginDemoAdmin().then(() => renderAdminDashboard())" class="btn-wine font-bold px-6 py-2.5 rounded-full text-sm cursor-pointer">
                    <span class="inline-flex items-center justify-center gap-1.5"><svg class="w-4 h-4 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9 12.75 11.25 15 15 9.75m-3-7.036A11.959 11.959 0 0 1 3.598 6 11.99 11.99 0 0 0 3 9.749c0 5.592 3.824 10.29 9 11.623 5.176-1.332 9-6.03 9-11.622 0-1.31-.21-2.571-.598-3.751h-.152c-3.196 0-6.1-1.248-8.25-3.285Z"/></svg>1-Click Demo Admin Login</span>
                </button>` : `
                <button onclick="switchAuthTab('login'); openAuthModal();" class="btn-wine font-bold px-6 py-2.5 rounded-full text-sm cursor-pointer">
                    Sign In
                </button>`}
            </div>`;
        return;
    }

    const isAdminUser = state.user?.role === "admin";
    el.innerHTML = `<div class="text-sm text-[#3F3F4A] dark:text-[#9A9AA6] py-6">Loading store analytics...</div>`;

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
                ? `<span class="px-2.5 py-0.5 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 text-[11px] font-bold">Out of Stock</span>`
                : stock <= 5
                    ? `<span class="px-2.5 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-400 text-[11px] font-bold">${stock} left</span>`
                    : `<span class="px-2.5 py-0.5 rounded-full bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E] text-[11px] font-bold">${stock} in stock</span>`;
            const isQuickEditing = quickEditProductId === p.id;
            const quickRowHtml = isQuickEditing ? `
                <tr class="bg-black/[0.04] dark:bg-[#162036]/40 border-t border-black/[0.1]">
                    <td colspan="5" class="px-4 py-3">
                        <div class="flex flex-wrap items-end gap-3">
                            <div>
                                <label for="quick-price-${p.id}" class="block text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-[#F5F5F7] mb-1">Price (₹)</label>
                                <input id="quick-price-${p.id}" type="number" min="1" step="1" value="${p.price}" class="w-28 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs font-bold text-[#111114] dark:text-white outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                            </div>
                            <div>
                                <label for="quick-stock-${p.id}" class="block text-[10px] font-bold uppercase tracking-wider text-slate-600 dark:text-[#F5F5F7] mb-1">Stock Qty</label>
                                <input id="quick-stock-${p.id}" type="number" min="0" step="1" value="${stock}" class="w-24 px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs font-bold text-[#111114] dark:text-white outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                            </div>
                            <div class="flex items-center gap-2">
                                <button id="quick-save-${p.id}" type="button" onclick="saveQuickEditProduct(${p.id})" class="min-h-[34px] px-3.5 py-1.5 rounded-lg btn-wine text-xs font-bold cursor-pointer">Save</button>
                                <button type="button" onclick="cancelQuickEditProduct()" class="min-h-[34px] px-3 py-1.5 rounded-lg border border-black/[0.09] dark:border-white/[0.08] text-xs font-semibold text-[#111114] dark:text-[#F5F5F7] cursor-pointer">Cancel</button>
                            </div>
                            <p id="quick-err-${p.id}" role="alert" class="hidden text-[11px] font-semibold text-red-600 dark:text-red-400 w-full"></p>
                        </div>
                    </td>
                </tr>` : "";
            return `
                <tr class="border-t border-black/[0.09] dark:border-white/[0.08] hover:bg-[#EFEFF2]/30 dark:hover:bg-[#1B1B21]/70 transition">
                    <td class="px-4 py-3">
                        <div class="flex items-center gap-3">
                            <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-10 h-10 rounded-lg object-contain bg-[#EFEFF2] dark:bg-[#1B1B21] p-0.5 shrink-0">
                            <div class="min-w-0">
                                <div class="font-bold text-[#111114] dark:text-white truncate max-w-[220px]">${escapeHTML(p.name)}</div>
                                <div class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6]">${escapeHTML(p.brand || "ShopEase")} • #${p.id}</div>
                            </div>
                        </div>
                    </td>
                    <td class="px-4 py-3 text-xs text-slate-600 dark:text-[#F5F5F7] whitespace-nowrap">
                        <div>${escapeHTML(p.category)}</div>
                        <span class="mt-0.5 inline-block px-1.5 py-0.5 rounded-full text-[9px] font-bold ${isMinutes ? "bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E]" : "bg-black/[0.06] text-[#2563EB] dark:text-[#8AB4F8]"}">${isMinutes ? "Minutes" : "Mall"}</span>
                    </td>
                    <td class="px-4 py-3 font-bold text-[#111114] dark:text-white tabular-nums whitespace-nowrap">${formatINR(p.price)}</td>
                    <td class="px-4 py-3 whitespace-nowrap">${stockBadge}</td>
                    <td class="px-4 py-3 text-right whitespace-nowrap">
                        <div class="inline-flex items-center gap-1.5">
                            <button type="button" onclick="openQuickEditProduct(${p.id})" class="min-h-[34px] px-2.5 py-1.5 rounded-lg border ${isQuickEditing ? "border-[#111114] dark:border-[#3B82F6]/28 bg-black/[0.06] text-[#2563EB] dark:text-[#8AB4F8]" : "border-black/[0.09] dark:border-white/[0.08] text-[#111114] dark:text-[#F5F5F7] hover:border-black/25 dark:hover:border-white/25"} text-xs font-bold cursor-pointer">Quick Edit</button>
                            <button type="button" onclick="draftProductWithAI(${p.id}, 'listing_seo')" class="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] border border-black/[0.1] dark:border-[#3B82F6]/28 hover:bg-black/[0.08] dark:hover:bg-[#1E2B47] text-xs font-bold text-[#2563EB] dark:text-[#8AB4F8] cursor-pointer">Draft with AI</button>
                            <button type="button" onclick="draftProductWithAI(${p.id}, 'listing_policy')" class="min-h-[34px] px-2.5 py-1.5 rounded-lg bg-amber-500/12 dark:bg-amber-500/12 border border-[#E5A93B]/40 hover:bg-amber-500/25 text-xs font-bold text-amber-700 dark:text-amber-400 cursor-pointer">Policy Audit</button>
                            <button type="button" onclick="openEditProductModal(${p.id})" class="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-black/[0.09] dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/25 text-xs font-semibold text-[#111114] dark:text-[#F5F5F7] cursor-pointer">Edit</button>
                            <button type="button" onclick="deleteProduct(${p.id})" class="min-h-[34px] px-2.5 py-1.5 rounded-lg border border-red-500/25 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer">Delete</button>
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
                ? `<tr><td colspan="5" class="px-4 py-10 text-center space-y-2.5"><div class="text-sm font-bold text-[#111114] dark:text-white">No listings yet</div><p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">Add your first Mall or Minutes product to start selling.</p><button type="button" onclick="openAdminModal()" class="mt-2 btn-wine px-4 py-2 rounded-full text-xs font-bold cursor-pointer">+ Add Your First Product</button></td></tr>`
                : `<tr><td colspan="5" class="px-4 py-8 text-center text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">No products match your inventory filters.</td></tr>`;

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
                ? "bg-red-500/12 text-red-600 dark:text-red-400"
                : delivered
                    ? "bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E]"
                    : "bg-blue-500/12 text-[#2563EB] dark:text-[#8AB4F8]";

            const actionHtml = (!cancelled && !delivered && nextStage)
                ? (canAdvance
                    ? `<button id="hub-advance-${escapeHTML(o.orderId)}" type="button" onclick="advanceSellerOrder('${escapeHTML(o.orderId)}')" class="min-h-[38px] px-3.5 py-1.5 rounded-full btn-wine text-xs font-bold cursor-pointer whitespace-nowrap">Mark as ${escapeHTML(nextStage)} →</button>`
                    : `<button type="button" disabled title="Mixed-seller order — fulfilled by Admin" class="min-h-[38px] px-3.5 py-1.5 rounded-full border border-black/[0.09] dark:border-white/[0.08] bg-[#EFEFF2]/60 dark:bg-[#1B1B21] text-[#3F3F4A] dark:text-[#9A9AA6] text-xs font-semibold cursor-not-allowed whitespace-nowrap">Admin Fulfillment Only</button>`)
                : "";

            return `
                <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl overflow-hidden shadow-sm">
                    <div class="bg-[#EFEFF2]/50 dark:bg-[#1B1B21] px-4 py-3 border-b border-black/[0.09] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5 text-xs">
                        <div class="flex flex-wrap items-center gap-x-4 gap-y-1">
                            <div><span class="text-[#3F3F4A] dark:text-[#9A9AA6]">Order:</span> <strong class="text-[#111114] dark:text-white">${escapeHTML(o.orderId)}</strong></div>
                            <div class="text-slate-600 dark:text-[#9A9AA6]">${escapeHTML(o.date)}</div>
                            <div><span class="text-[#3F3F4A] dark:text-[#9A9AA6]">${amountLabel}:</span> <strong class="text-[#2563EB] dark:text-[#8AB4F8] tabular-nums">${formatINR(amountValue)}</strong></div>
                            <div class="text-[#3F3F4A] dark:text-[#9A9AA6]">${escapeHTML(o.paymentMethod)}</div>
                        </div>
                        <div class="flex flex-wrap items-center gap-2">
                            <span class="px-2.5 py-0.5 rounded-full font-bold ${statusCls}">${escapeHTML(o.status)}</span>
                            ${isMixed ? `<span class="px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-400 text-[10px] font-bold" title="Contains items from other sellers">Mixed-Seller</span>` : ""}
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
                                        <img src="${it.image}" onerror="this.src='${it.fallback}'" class="w-10 h-10 rounded-lg object-contain bg-[#EFEFF2] dark:bg-[#1B1B21] p-0.5 shrink-0">
                                        <div class="min-w-0">
                                            <div class="flex items-center gap-1.5 flex-wrap">
                                                <span class="font-bold text-[#111114] dark:text-white truncate">${escapeHTML(it.name)}</span>
                                                <span class="px-1.5 py-0.5 rounded text-[9px] font-bold ${isMin ? "bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E]" : "bg-black/[0.05] dark:bg-white/[0.08] text-[#111114] dark:text-[#F5F5F7]"}">${isMin ? "15–20 min" : "Mall"}</span>
                                            </div>
                                            <div class="text-[#3F3F4A] dark:text-[#9A9AA6]">${escapeHTML(it.variant || "Standard")} × ${it.qty} (${formatINR(it.price)} each)</div>
                                        </div>
                                    </div>
                                    <span class="font-bold text-[#111114] dark:text-white tabular-nums shrink-0">${formatINR(it.price * it.qty)}</span>
                                </div>`;
                        }).join("")}
                        <div class="pt-2.5 border-t border-black/[0.09]/70 dark:border-white/[0.08] text-[11px] text-slate-600 dark:text-[#9A9AA6]">
                            <strong class="text-[#111114] dark:text-[#F5F5F7]">Ship to:</strong> ${escapeHTML(o.address?.name || "")}, ${escapeHTML(o.address?.street || "")}, ${escapeHTML(o.address?.city || "")} - ${escapeHTML(o.address?.pin || "")}${o.address?.phone ? ` (${escapeHTML(o.address.phone)})` : ""}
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
                        return `<button type="button" data-hub-order-status="${val}" class="hub-order-filter-btn min-h-[36px] px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer border transition ${active ? "bg-[#111114] text-white border-[#111114] dark:bg-[#162036] dark:text-[#7FB0FA] dark:border-[#3B82F6]/28" : "bg-white dark:bg-[#131317] text-slate-600 dark:text-[#F5F5F7] border-black/[0.09] dark:border-white/[0.08] hover:border-black/[0.12]"}">${st} <span class="opacity-80 tabular-nums">(${orderCounts[st] || 0})</span></button>`;
                    }).join("")}
                </div>
                <div id="admin-orders-list" class="space-y-3">
                    ${filteredHubOrders.length
                        ? filteredHubOrders.map(renderHubOrderCard).join("")
                        : `<div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl p-8 text-center space-y-1.5">
                               <div class="text-sm font-bold text-[#111114] dark:text-white">${hubOrders.length === 0 ? "No orders yet" : "No orders match this status"}</div>
                               <p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">${hubOrders.length === 0 ? "Orders containing your products will appear here for fulfillment." : "Try selecting another status filter above."}</p>
                           </div>`}
                </div>
            </div>`;

        const pendingAppsCount = isAdminUser ? applications.filter((a) => a.status === "pending").length : 0;
        const openReturnsCount = returnItems.filter((rr) => rr.status === "requested" || rr.status === "approved").length;
        const moderationCount = pendingAppsCount + openReturnsCount;

        const subTabBtnClass = (key) =>
            `min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer transition inline-flex items-center gap-1.5 whitespace-nowrap ${
                adminOverviewSubTab === key
                    ? "bg-[#111114] text-white border border-[#111114] dark:bg-[#162036] dark:text-[#7FB0FA] dark:border-[#3B82F6]/28"
                    : "bg-white dark:bg-[#131317] text-slate-600 dark:text-[#9A9AA6] border border-black/[0.09] dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/20"
            }`;

        const subTabsHtml = `
            <div class="flex items-center gap-2 overflow-x-auto no-scrollbar mb-5 pb-3 border-b border-black/[0.09] dark:border-white/[0.08]">
                <button type="button" data-admin-subtab="overview" class="${subTabBtnClass("overview")}">Overview &amp; Analytics</button>
                <button type="button" data-admin-subtab="inventory" class="${subTabBtnClass("inventory")}">Inventory (${visibleProducts.length})</button>
                <button type="button" data-admin-subtab="orders" class="${subTabBtnClass("orders")}">Orders ${pendingOrdersCount > 0 ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12 tabular-nums">${pendingOrdersCount}</span>` : `<span class="text-[10px] text-[#525260] tabular-nums">(${hubOrders.length})</span>`}</button>
                <button type="button" data-admin-subtab="moderation" class="${subTabBtnClass("moderation")}">Sellers &amp; Returns ${moderationCount > 0 ? `<span class="px-1.5 py-0.5 rounded-full text-[10px] font-extrabold bg-amber-500/25 text-amber-700 dark:text-amber-400 tabular-nums">${moderationCount}</span>` : `<span class="text-[10px] text-[#525260] tabular-nums">(0)</span>`}</button>
            </div>`;

        const lowStockAlertStrip = lowStockTotalCount > 0 ? `
            <div class="bg-amber-500/12 border border-amber-500/30 rounded-2xl px-4 py-3 mb-5 flex flex-wrap items-center justify-between gap-2.5">
                <div class="text-xs sm:text-sm font-semibold text-amber-700 dark:text-amber-400">
                    <strong>${lowStockTotalCount}</strong> product${lowStockTotalCount === 1 ? "" : "s"} need restocking${outOfStockCount > 0 ? ` (${outOfStockCount} out of stock)` : ""}.
                </div>
                <button type="button" onclick="jumpToAdminInventory('low_or_out', '')" class="min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#111114] dark:bg-[#1D4ED8] hover:opacity-90 dark:hover:bg-[#1E40AF] text-white dark:text-[#F8FAFC] text-xs font-bold cursor-pointer whitespace-nowrap">Review Low Stock →</button>
            </div>` : "";

        const newSellerEmptyHtml = (visibleProducts.length === 0 || (earnings.orders_count === 0 && !isAdminUser)) ? `
            <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl p-6 mb-5 text-center space-y-2">
                <div class="text-3xl">${visibleProducts.length === 0 ? `<svg class="w-7 h-7 mx-auto text-[#3F3F4A] dark:text-[#9A9AA6]" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 10.5V6a3.75 3.75 0 1 0-7.5 0v4.5m11.356-1.993 1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 0 1-1.12-1.243l1.264-12A1.125 1.125 0 0 1 5.513 7.5h12.974c.576 0 1.059.435 1.119 1.007Z"/></svg>` : `<svg class="w-7 h-7 mx-auto text-[#3F3F4A] dark:text-[#9A9AA6]" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M2.25 18 9 11.25l4.306 4.306a11.95 11.95 0 0 1 5.814-5.518l2.74-1.22m0 0-5.94-2.281m5.94 2.28-2.28 5.941"/></svg>`}</div>
                <h3 class="text-base font-extrabold text-[#111114] dark:text-white">${visibleProducts.length === 0 ? "Welcome to your Seller Hub!" : "No sales recorded yet"}</h3>
                <p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6] max-w-md mx-auto">${visibleProducts.length === 0 ? "List your first Mall or Minutes product to start receiving customer orders." : "Your active listings are live on ShopEase. Once customers purchase them, sales and payouts appear here."}</p>
                ${visibleProducts.length === 0 ? `<button type="button" onclick="openAdminModal()" class="mt-2 btn-wine px-5 py-2.5 rounded-full text-xs font-bold cursor-pointer">+ Add Your First Product</button>` : `<button type="button" onclick="jumpToAdminInventory('', '')" class="mt-2 px-4 py-2 rounded-full border border-black/[0.14] text-[#2563EB] dark:text-[#8AB4F8] text-xs font-bold cursor-pointer">View Inventory →</button>`}
            </div>` : "";

        const quickPillCls = (active) =>
            `min-h-[34px] px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer border whitespace-nowrap transition ${active ? "bg-[#111114] text-white border-[#111114] dark:bg-[#162036] dark:text-[#7FB0FA] dark:border-[#3B82F6]/28" : "bg-white dark:bg-[#131317] text-slate-600 dark:text-[#F5F5F7] border-black/[0.09] dark:border-white/[0.08] hover:border-black/[0.12]"}`;

        const isPillAll = !adminInvSectionFilter && !adminInvStockFilter;

        const flashCardHtml = isAdminUser ? `
            <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl p-5 shadow-sm mb-6 flex flex-wrap items-center justify-between gap-4">
                <div>
                    <div class="flex items-center gap-2">
                        <h3 class="text-sm font-extrabold text-[#111114] dark:text-white">Flash Sale Timer</h3>
                        <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${config.flashSaleEnabled ? "bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E]" : "bg-[#EFEFF2] dark:bg-[#1B1B21] text-[#3F3F4A] dark:text-[#9A9AA6]"}">${config.flashSaleEnabled ? "Live" : "Hidden"}</span>
                    </div>
                    <p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6] mt-0.5">${config.flashSaleEnabled && config.flashSaleEndsAt ? `Countdown active until ${escapeHTML(config.flashSaleEndsAt.slice(0, 16).replace("T", " "))} UTC` : "Hidden from storefront visitors by default."}</p>
                </div>
                <div class="flex items-center gap-2.5">
                    <div class="relative inline-flex items-center">
                        <select id="admin-flash-duration" aria-label="Flash sale duration" class="pill-select pl-3 pr-8 py-2 rounded-lg bg-[#EFEFF2] dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] text-xs font-semibold text-[#111114] dark:text-white outline-none cursor-pointer">
                            <option value="1">1h</option>
                            <option value="3">3h</option>
                            <option value="5" selected>5h</option>
                            <option value="12">12h</option>
                            <option value="24">24h</option>
                        </select>
                        <svg class="w-3.5 h-3.5 text-[#3F3F4A] dark:text-[#9A9AA6] pointer-events-none absolute right-2.5" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m19.5 8.25-7.5 7.5-7.5-7.5"/></svg>
                    </div>
                    <button type="button" onclick="toggleFlashSaleSetting(${config.flashSaleEnabled ? "false" : "true"})" class="${config.flashSaleEnabled ? "px-4 py-2 rounded-full border border-red-500/30 text-red-600 dark:text-red-400 hover:bg-red-500/10 text-xs font-bold cursor-pointer" : "btn-wine px-4 py-2 rounded-full text-xs font-bold cursor-pointer"}">
                        ${config.flashSaleEnabled ? "Hide from Customers" : "Show to Customers"}
                    </button>
                </div>
            </div>` : "";

        const editingCoupon = adminCouponEditingCode
            ? adminCoupons.find((c) => c.code === adminCouponEditingCode) || null
            : null;
        const couponFormHtml = (isAdminUser && adminCouponFormOpen) ? `
            <form id="adm-coupon-form" novalidate onsubmit="submitAdminCouponForm(event)" class="p-4 bg-[#EFEFF2]/40 dark:bg-[#1B1B21] border-b border-black/[0.09] dark:border-white/[0.08] space-y-3">
                <div class="flex items-center justify-between gap-2">
                    <h4 class="text-xs font-extrabold uppercase tracking-wider text-[#2563EB] dark:text-[#8AB4F8]">${editingCoupon ? `Edit Coupon: ${escapeHTML(editingCoupon.code)}` : "Create New Coupon"}</h4>
                    <button type="button" onclick="resetAdminCouponForm()" class="text-xs font-semibold text-[#3F3F4A] hover:text-[#111114] dark:hover:text-white cursor-pointer">Cancel</button>
                </div>
                <div id="adm-coupon-form-err" role="alert" class="hidden rounded-lg border border-red-500/30 bg-red-500/10 px-3 py-2 text-xs font-semibold text-red-600 dark:text-red-400"></div>
                <div class="grid grid-cols-1 sm:grid-cols-3 gap-2.5">
                    <div>
                        <label for="adm-coupon-code" class="block text-[11px] font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Code *</label>
                        <input id="adm-coupon-code" type="text" maxlength="20" value="${escapeHTML(editingCoupon?.code || "")}" placeholder="e.g. FESTIVE20" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs uppercase font-mono outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                        ${editingCoupon ? `<p class="text-[10px] text-[#3F3F4A] dark:text-[#9A9AA6] mt-1 leading-snug">Renaming updates the storefront code; past orders keep their original code.</p>` : ""}
                    </div>
                    <div class="sm:col-span-2">
                        <label for="adm-coupon-title" class="block text-[11px] font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Title *</label>
                        <input id="adm-coupon-title" type="text" maxlength="80" value="${escapeHTML(editingCoupon?.title || "")}" placeholder="e.g. Festive 20% Off" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                    </div>
                </div>
                <div>
                    <label for="adm-coupon-desc" class="block text-[11px] font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Description</label>
                    <input id="adm-coupon-desc" type="text" maxlength="240" value="${escapeHTML(editingCoupon?.description || "")}" placeholder="Short promo text shown on storefront coupon card" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                </div>
                <div class="grid grid-cols-2 sm:grid-cols-4 gap-2.5">
                    <div>
                        <label for="adm-coupon-type" class="block text-[11px] font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Type</label>
                        <select id="adm-coupon-type" class="w-full px-2.5 py-2 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs font-semibold outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                            <option value="percent" ${editingCoupon?.discount_type === "flat" ? "" : "selected"}>Percent (%)</option>
                            <option value="flat" ${editingCoupon?.discount_type === "flat" ? "selected" : ""}>Flat (₹)</option>
                        </select>
                    </div>
                    <div>
                        <label for="adm-coupon-value" class="block text-[11px] font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Value *</label>
                        <input id="adm-coupon-value" type="number" min="1" step="1" value="${editingCoupon ? editingCoupon.discount_value : ""}" placeholder="15" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                    </div>
                    <div>
                        <label for="adm-coupon-min" class="block text-[11px] font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Min Order (₹)</label>
                        <input id="adm-coupon-min" type="number" min="0" step="1" value="${editingCoupon ? editingCoupon.min_order_amount : 0}" placeholder="0" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                    </div>
                    <div>
                        <label for="adm-coupon-max" class="block text-[11px] font-semibold text-slate-600 dark:text-[#F5F5F7] mb-1">Max Cap (₹)</label>
                        <input id="adm-coupon-max" type="number" min="1" step="1" value="${editingCoupon?.max_discount ?? ""}" placeholder="Optional" class="w-full px-3 py-2 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                    </div>
                </div>
                <div class="flex flex-wrap items-center justify-between gap-3 pt-1">
                    <div class="flex flex-wrap items-center gap-3 text-xs">
                        <div>
                            <label for="adm-coupon-expiry" class="text-[11px] font-semibold text-slate-600 dark:text-[#F5F5F7] mr-1.5">Expiry (optional):</label>
                            <input id="adm-coupon-expiry" type="date" value="${escapeHTML(editingCoupon?.expires_at ? String(editingCoupon.expires_at).slice(0, 10) : "")}" class="px-2.5 py-1.5 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs outline-none">
                        </div>
                        <label class="inline-flex items-center gap-1.5 font-semibold text-[#111114] dark:text-[#F5F5F7] cursor-pointer">
                            <input id="adm-coupon-active" type="checkbox" ${!editingCoupon || editingCoupon.is_active ? "checked" : ""} class="accent-[#111114] dark:accent-[#2563EB] w-4 h-4 rounded">
                            <span>Active at checkout</span>
                        </label>
                        <label class="inline-flex items-center gap-1.5 font-semibold text-[#111114] dark:text-[#F5F5F7] cursor-pointer">
                            <input id="adm-coupon-visible" type="checkbox" ${editingCoupon?.show_to_customers ? "checked" : ""} class="accent-[#111114] dark:accent-[#2563EB] w-4 h-4 rounded">
                            <span>Show to customers</span>
                        </label>
                    </div>
                    <button id="adm-coupon-submit-btn" type="submit" class="min-h-[36px] px-4 py-1.5 rounded-full btn-wine text-xs font-bold cursor-pointer">${editingCoupon ? "Save Coupon" : "Create Coupon"}</button>
                </div>
            </form>` : "";

        const couponsCardHtml = isAdminUser ? `
            <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl overflow-hidden shadow-sm mb-6">
                <div class="px-4 sm:px-5 py-4 border-b border-black/[0.09] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2.5">
                    <div>
                        <h3 class="text-sm font-extrabold text-[#111114] dark:text-white">Coupons &amp; Promos (${adminCoupons.length})</h3>
                        <p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6] mt-0.5">Control storefront visibility and checkout redemption in real time.</p>
                    </div>
                    <button type="button" onclick="toggleAdminCouponForm()" class="min-h-[36px] px-3.5 py-1.5 rounded-full ${adminCouponFormOpen ? "border border-black/[0.09] dark:border-white/[0.12] text-[#111114] dark:text-white" : "btn-wine"} text-xs font-bold cursor-pointer whitespace-nowrap">${adminCouponFormOpen ? "Close Form" : "+ Create Coupon"}</button>
                </div>
                ${couponFormHtml}
                <div class="divide-y divide-black/[0.08] dark:divide-white/[0.08]">
                    ${adminCoupons.length === 0
                        ? `<div class="p-6 text-center text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">No coupons configured yet.</div>`
                        : adminCoupons.map((c) => {
                            const statusPill = !c.is_active
                                ? `<span class="px-2 py-0.5 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 text-[10px] font-bold">Disabled</span>`
                                : c.is_expired
                                    ? `<span class="px-2 py-0.5 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 text-[10px] font-bold">Expired</span>`
                                    : c.show_to_customers
                                        ? `<span class="px-2 py-0.5 rounded-full bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E] text-[10px] font-bold">Live on Storefront</span>`
                                        : `<span class="px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-400 text-[10px] font-bold">Code-Only / Hidden</span>`;
                            return `
                                <div class="p-4 flex flex-col md:flex-row md:items-center justify-between gap-3">
                                    <div class="min-w-0">
                                        <div class="flex items-center gap-2 flex-wrap">
                                            <span class="font-mono text-xs font-extrabold px-2 py-0.5 rounded bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12">${escapeHTML(c.code)}</span>
                                            <span class="text-xs font-bold text-[#111114] dark:text-white">${escapeHTML(c.label)}</span>
                                            ${statusPill}
                                            <span class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6] tabular-nums">${c.redemptions || 0} redeemed</span>
                                            ${c.expires_at ? `<span class="text-[10px] text-[#3F3F4A] dark:text-[#9A9AA6]">Exp: ${escapeHTML(String(c.expires_at).slice(0, 10))}</span>` : ""}
                                        </div>
                                        <div class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6] mt-1">${escapeHTML(c.title)}${c.description ? ` — ${escapeHTML(c.description)}` : ""}</div>
                                    </div>
                                    <div class="flex flex-wrap items-center gap-3 shrink-0">
                                        <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#111114] dark:text-[#F5F5F7] cursor-pointer whitespace-nowrap">
                                            <input type="checkbox" ${c.show_to_customers ? "checked" : ""} onchange="toggleAdminCouponField('${escapeHTML(c.code)}', 'show_to_customers', this.checked)" class="accent-[#111114] dark:accent-[#2563EB] w-4 h-4 rounded cursor-pointer">
                                            <span>Show to Customers</span>
                                        </label>
                                        <label class="inline-flex items-center gap-1.5 text-[11px] font-semibold text-[#111114] dark:text-[#F5F5F7] cursor-pointer whitespace-nowrap">
                                            <input type="checkbox" ${c.is_active ? "checked" : ""} onchange="toggleAdminCouponField('${escapeHTML(c.code)}', 'is_active', this.checked)" class="accent-[#111114] dark:accent-[#2563EB] w-4 h-4 rounded cursor-pointer">
                                            <span>Active at Checkout</span>
                                        </label>
                                        <div class="inline-flex items-center gap-1.5">
                                            <button type="button" onclick="editAdminCoupon('${escapeHTML(c.code)}')" class="min-h-[34px] px-2.5 py-1 rounded-lg border border-black/[0.09] dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/25 text-xs font-semibold text-[#111114] dark:text-[#F5F5F7] cursor-pointer">Edit</button>
                                            <button type="button" onclick="deleteAdminCoupon('${escapeHTML(c.code)}')" class="min-h-[34px] px-2.5 py-1 rounded-lg border border-red-500/25 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer">Delete</button>
                                        </div>
                                    </div>
                                </div>`;
                        }).join("")}
                </div>
            </div>` : "";

        const appsSectionHtml = isAdminUser ? `
            <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl overflow-hidden shadow-sm mb-6">
                <div class="px-5 py-4 border-b border-black/[0.09] dark:border-white/[0.08] flex items-center justify-between">
                    <h2 class="text-base font-extrabold text-[#111114] dark:text-white">Seller Applications (${applications.length})</h2>
                    <span class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">Founder Moderation</span>
                </div>
                <div class="table-scroll-wrap">
                    <table class="w-full min-w-[560px] text-sm text-left">
                        <thead class="bg-[#EFEFF2]/60 dark:bg-[#1B1B21] text-[11px] uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6]">
                            <tr>
                                <th class="px-4 py-3">Store</th>
                                <th class="px-4 py-3">Owner</th>
                                <th class="px-4 py-3">Status</th>
                                <th class="px-4 py-3 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>
                            ${applications.length === 0
                                ? `<tr><td colspan="4" class="px-4 py-6 text-center text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">No seller applications yet.</td></tr>`
                                : applications.map((a) => {
                                    const badge = a.status === "approved"
                                        ? `<span class="px-2.5 py-0.5 rounded-full bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E] text-[11px] font-bold">Approved</span>`
                                        : a.status === "pending"
                                            ? `<span class="px-2.5 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-400 text-[11px] font-bold">Pending</span>`
                                            : `<span class="px-2.5 py-0.5 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 text-[11px] font-bold">${escapeHTML(a.status)}</span>`;
                                    const fssaiBadge = a.sells_groceries
                                        ? (a.fssai_number
                                            ? `<span class="mt-1 inline-block px-2 py-0.5 rounded-full bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E] text-[10px] font-bold">FSSAI Provided</span>`
                                            : `<span class="mt-1 inline-block px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-400 text-[10px] font-bold">No FSSAI</span>`)
                                        : "";
                                    return `
                                    <tr class="border-t border-black/[0.09] dark:border-white/[0.08] hover:bg-[#EFEFF2]/30 dark:hover:bg-[#1B1B21]/70 transition">
                                        <td class="px-4 py-3"><div class="font-bold text-[#111114] dark:text-white">${escapeHTML(a.store_name)}</div><div class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6]">${escapeHTML(a.phone)} • ${escapeHTML(a.pickup_address)}</div>${fssaiBadge}</td>
                                        <td class="px-4 py-3 text-xs"><div class="font-semibold text-[#111114] dark:text-white">${escapeHTML(a.user_name || "")}</div><div class="text-[#3F3F4A] dark:text-[#9A9AA6]">${escapeHTML(a.user_email || "")}</div></td>
                                        <td class="px-4 py-3 whitespace-nowrap">${badge}</td>
                                        <td class="px-4 py-3 text-right whitespace-nowrap">
                                            <div class="inline-flex items-center gap-1.5">
                                                <button type="button" onclick="triageSellerWithAI(${a.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg bg-black/[0.05] dark:bg-white/[0.08] border border-black/[0.1] dark:border-[#3B82F6]/28 hover:bg-black/[0.08] dark:hover:bg-[#1E2B47] text-xs font-bold text-[#2563EB] dark:text-[#8AB4F8] cursor-pointer">AI Triage</button>
                                                ${a.status !== "approved" ? `<button onclick="approveSellerApp(${a.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#0C831F] dark:bg-[#22C55E]/20 text-[#0C831F] dark:text-[#22C55E] text-xs font-bold cursor-pointer">Approve</button>` : ""}
                                                ${a.status === "pending" ? `<button onclick="rejectSellerApp(${a.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg border border-red-500/25 text-red-600 dark:text-red-400 text-xs font-bold cursor-pointer">Reject</button>` : ""}
                                                ${a.status === "approved" && a.user_role !== "admin" ? `<button onclick="suspendSellerAccount(${a.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg border border-red-500/25 text-red-600 dark:text-red-400 text-xs font-bold cursor-pointer">Suspend</button>` : ""}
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
                <button id="admin-tab-btn-overview" type="button" onclick="switchAdminTab('overview')" class="min-h-[38px] px-4 py-1.5 rounded-full border text-xs font-bold cursor-pointer transition ${currentAdminTab === "overview" ? "bg-[#111114] text-white border-[#111114] dark:bg-[#162036] dark:text-[#7FB0FA] dark:border-[#3B82F6]/28" : "bg-white dark:bg-[#131317] text-[#111114] dark:text-[#F5F5F7] border-black/[0.09] dark:border-white/[0.08]"}">Overview &amp; Inventory</button>
                <button id="admin-tab-btn-ai" type="button" onclick="switchAdminTab('ai')" class="min-h-[38px] px-4 py-1.5 rounded-full border text-xs font-bold cursor-pointer transition ${currentAdminTab === "ai" ? "bg-[#111114] text-white border-[#111114] dark:bg-[#162036] dark:text-[#7FB0FA] dark:border-[#3B82F6]/28" : "bg-white dark:bg-[#131317] text-[#111114] dark:text-[#F5F5F7] border-black/[0.09] dark:border-white/[0.08]"}">AI Review Queue</button>
            </div>` : "";

        el.innerHTML = `
            ${tabBarHtml}
            <div id="admin-tab-overview" class="${currentAdminTab === "overview" ? "" : "hidden"}">
                ${subTabsHtml}

                <div id="admin-subtab-overview" class="${adminOverviewSubTab === "overview" ? "" : "hidden"}">
                    ${lowStockAlertStrip}
                    ${newSellerEmptyHtml}
                    <div class="grid grid-cols-2 md:grid-cols-3 gap-3 sm:gap-4 mb-6">
                        <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] hover:border-black/[0.14] transition rounded-2xl p-4 sm:p-5 shadow-sm">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6]">Gross Sales</div>
                            <div class="text-xl sm:text-2xl font-extrabold text-[#111114] dark:text-white mt-1 tabular-nums">${formatINR(earnings.gross_sales)}</div>
                            <div class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6] mt-0.5 tabular-nums">${earnings.orders_count || 0} active order${earnings.orders_count === 1 ? "" : "s"}</div>
                        </div>
                        <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] hover:border-black/[0.14] transition rounded-2xl p-4 sm:p-5 shadow-sm">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6]">Platform Commission</div>
                            <div class="text-xl sm:text-2xl font-extrabold text-amber-700 dark:text-amber-400 mt-1 tabular-nums">${formatINR(earnings.platform_fee)}</div>
                            <div class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6] mt-0.5">${isAdminUser ? "Platform earned" : `${earnings.commission_rate ?? 10}% commission`}</div>
                        </div>
                        <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] hover:border-black/[0.14] transition rounded-2xl p-4 sm:p-5 shadow-sm">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6]">Net Payout</div>
                            <div class="text-xl sm:text-2xl font-extrabold text-[#0C831F] dark:text-[#22C55E] mt-1 tabular-nums">${formatINR(earnings.net_payout)}</div>
                            <div class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6] mt-0.5">Avg order: ${formatINR(analytics.averageOrderValue || 0)}</div>
                        </div>
                        <button type="button" onclick="jumpToAdminInventory('', '')" class="text-left bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] hover:border-black/[0.14] transition rounded-2xl p-4 sm:p-5 shadow-sm cursor-pointer">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6]">Active Listings</div>
                            <div class="text-xl sm:text-2xl font-extrabold text-[#111114] dark:text-white mt-1 tabular-nums">${activeListingsCount}</div>
                            <div class="text-[11px] text-[#2563EB] dark:text-[#8AB4F8] font-semibold mt-0.5">Manage catalog →</div>
                        </button>
                        <button type="button" onclick="jumpToAdminInventory('low_or_out', '')" class="text-left bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] hover:border-[#E5A93B]/60 transition rounded-2xl p-4 sm:p-5 shadow-sm cursor-pointer">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6]">Low-Stock Count</div>
                            <div class="text-xl sm:text-2xl font-extrabold ${lowStockTotalCount > 0 ? "text-amber-700 dark:text-amber-400" : "text-[#0C831F] dark:text-[#22C55E]"} mt-1 tabular-nums">${lowStockTotalCount}</div>
                            <div class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6] mt-0.5">Stock ≤ 5 • Review →</div>
                        </button>
                        <button type="button" onclick="jumpToAdminOrders('Confirmed')" class="text-left bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] hover:border-black/[0.14] transition rounded-2xl p-4 sm:p-5 shadow-sm cursor-pointer">
                            <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6]">Pending Orders to Fulfill</div>
                            <div class="text-xl sm:text-2xl font-extrabold ${pendingOrdersCount > 0 ? "text-[#2563EB] dark:text-[#8AB4F8]" : "text-[#0C831F] dark:text-[#22C55E]"} mt-1 tabular-nums">${pendingOrdersCount}</div>
                            <div class="text-[11px] text-[#2563EB] dark:text-[#8AB4F8] font-semibold mt-0.5">View orders →</div>
                        </button>
                    </div>

                    ${flashCardHtml}
                    ${couponsCardHtml}

                    <div class="grid grid-cols-1 lg:grid-cols-2 gap-4">
                        <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl p-4 sm:p-5 shadow-sm">
                            <h3 class="text-sm font-extrabold text-[#111114] dark:text-white mb-3">Orders by Stage</h3>
                            <div class="h-56 relative"><canvas id="chart-orders-stage"></canvas></div>
                        </div>
                        <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl p-4 sm:p-5 shadow-sm">
                            <h3 class="text-sm font-extrabold text-[#111114] dark:text-white mb-3">Top Selling Products</h3>
                            <div class="h-56 relative"><canvas id="chart-top-products"></canvas></div>
                        </div>
                    </div>
                </div>

                <div id="admin-subtab-inventory" class="${adminOverviewSubTab === "inventory" ? "" : "hidden"}">
                    <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl overflow-hidden shadow-sm">
                        <div class="px-4 sm:px-5 py-4 border-b border-black/[0.09] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                            <div class="flex flex-wrap items-center gap-2.5">
                                <h2 class="text-base font-extrabold text-[#111114] dark:text-white">Inventory Management</h2>
                                <span id="admin-inv-count" class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6] tabular-nums">Showing ${initialFiltered.length} of ${visibleProducts.length} products</span>
                            </div>
                            <button type="button" onclick="jumpToAdminOrders('')" class="text-xs font-semibold text-[#2563EB] dark:text-[#8AB4F8] hover:underline cursor-pointer">Fulfill Orders →</button>
                        </div>
                        <div class="px-4 sm:px-5 py-3 border-b border-black/[0.09] dark:border-white/[0.08] bg-[#EFEFF2]/30 dark:bg-[#1B1B21]/40 space-y-2.5">
                            <div class="flex items-center gap-1.5 overflow-x-auto no-scrollbar pb-0.5">
                                <button type="button" onclick="jumpToAdminInventory('', '')" class="${quickPillCls(isPillAll)}">All</button>
                                <button type="button" onclick="jumpToAdminInventory('', 'mall')" class="${quickPillCls(adminInvSectionFilter === "mall" && !adminInvStockFilter)}">Mall</button>
                                <button type="button" onclick="jumpToAdminInventory('', 'minutes')" class="${quickPillCls(adminInvSectionFilter === "minutes" && !adminInvStockFilter)}">Minutes</button>
                                <button type="button" onclick="jumpToAdminInventory('low_or_out', '')" class="${quickPillCls(adminInvStockFilter === "low_or_out" || adminInvStockFilter === "low")}">Low Stock (${lowStockTotalCount})</button>
                                <button type="button" onclick="jumpToAdminInventory('out', '')" class="${quickPillCls(adminInvStockFilter === "out")}">Out of Stock (${outOfStockCount})</button>
                            </div>
                            <div class="flex flex-wrap items-center gap-2.5">
                                <input id="admin-inv-search" type="search" value="${escapeHTML(adminInvSearch)}" placeholder="Search by name, brand, or ID..." aria-label="Search inventory" class="flex-1 min-w-[180px] px-3 py-2 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs text-[#111114] dark:text-white outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                                <select id="admin-inv-category" aria-label="Filter inventory by category" class="px-3 py-2 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs font-semibold text-[#111114] dark:text-white outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                                    <option value="">All Categories</option>
                                    ${inventoryCategories.map((c) => `<option value="${escapeHTML(c)}" ${adminInvCategory === c ? "selected" : ""}>${escapeHTML(c)}</option>`).join("")}
                                </select>
                                <select id="admin-inv-stock" aria-label="Filter inventory by stock" class="px-3 py-2 rounded-lg bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] text-xs font-semibold text-[#111114] dark:text-white outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                                    <option value="" ${adminInvStockFilter === "" ? "selected" : ""}>All Stock</option>
                                    <option value="in" ${adminInvStockFilter === "in" ? "selected" : ""}>In Stock (&gt;5)</option>
                                    <option value="low_or_out" ${adminInvStockFilter === "low_or_out" ? "selected" : ""}>Needs Restock (≤5)</option>
                                    <option value="low" ${adminInvStockFilter === "low" ? "selected" : ""}>Low Stock (1-5)</option>
                                    <option value="out" ${adminInvStockFilter === "out" ? "selected" : ""}>Out of Stock (0)</option>
                                </select>
                                <button id="admin-inv-reset" type="button" class="px-3 py-2 rounded-lg border border-black/[0.09] dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/25 text-xs font-bold text-[#2563EB] dark:text-[#8AB4F8] cursor-pointer ${(adminInvSearch || adminInvCategory || adminInvStockFilter || adminInvSectionFilter) ? "" : "hidden"}">Reset Filters</button>
                            </div>
                        </div>
                        <div class="table-scroll-wrap">
                            <table class="w-full min-w-[740px] text-sm text-left">
                                <thead class="bg-[#EFEFF2]/60 dark:bg-[#1B1B21] text-[11px] uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6]">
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

                    <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl overflow-hidden shadow-sm">
                        <div class="px-5 py-4 border-b border-black/[0.09] dark:border-white/[0.08] flex flex-wrap items-center justify-between gap-2">
                            <h2 class="text-base font-extrabold text-[#111114] dark:text-white">Returns &amp; Refunds (${returnItems.length})</h2>
                            <div class="flex flex-wrap gap-1.5 text-[11px] font-bold">
                                ${[["", "All"], ["requested", "Requested"], ["approved", "Approved"], ["refunded", "Refunded"], ["rejected", "Rejected"]].map(([val, label]) => `
                                    <button onclick="filterAdminReturns('${val}')" class="px-2.5 py-1 rounded-full cursor-pointer ${adminReturnsFilter === val ? "bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12" : "bg-[#EFEFF2] dark:bg-[#1B1B21] text-slate-600 dark:text-[#F5F5F7]"}">${label}</button>`).join("")}
                            </div>
                        </div>
                        <div class="table-scroll-wrap">
                            <table class="w-full min-w-[680px] text-sm text-left">
                                <thead class="bg-[#EFEFF2]/60 dark:bg-[#1B1B21] text-[11px] uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6]">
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
                                        ? `<tr><td colspan="6" class="px-4 py-6 text-center text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">No return requests found.</td></tr>`
                                        : returnItems.map((rr) => {
                                            const badge = rr.status === "refunded"
                                                ? `<span class="px-2 py-0.5 rounded-full bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E] text-[11px] font-bold">Refunded</span>`
                                                : rr.status === "approved"
                                                    ? `<span class="px-2 py-0.5 rounded-full bg-black/[0.06] dark:bg-white/[0.08] text-[#2563EB] dark:text-[#8AB4F8] text-[11px] font-bold">Approved</span>`
                                                    : rr.status === "rejected"
                                                        ? `<span class="px-2 py-0.5 rounded-full bg-red-500/12 text-red-600 dark:text-red-400 text-[11px] font-bold">Rejected</span>`
                                                        : `<span class="px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-400 text-[11px] font-bold">Requested</span>`;
                                            return `
                                            <tr class="border-t border-black/[0.09] dark:border-white/[0.08] hover:bg-[#EFEFF2]/30 dark:hover:bg-[#1B1B21]/70 transition">
                                                <td class="px-4 py-3 font-bold text-[#111114] dark:text-white whitespace-nowrap">${escapeHTML(rr.order_id)}</td>
                                                <td class="px-4 py-3 text-xs"><div class="font-semibold text-[#111114] dark:text-white">${escapeHTML(rr.customer_name || "")}</div><div class="text-[#3F3F4A] dark:text-[#9A9AA6]">${escapeHTML(rr.customer_email || "")}</div></td>
                                                <td class="px-4 py-3 text-xs"><div class="font-semibold text-[#111114] dark:text-white">${escapeHTML(rr.reason)}</div>${rr.details ? `<div class="text-[#3F3F4A] dark:text-[#9A9AA6] max-w-[200px] truncate">${escapeHTML(rr.details)}</div>` : ""}</td>
                                                <td class="px-4 py-3 font-bold text-[#111114] dark:text-white tabular-nums whitespace-nowrap">${formatINR(rr.refund_amount)}</td>
                                                <td class="px-4 py-3 whitespace-nowrap">${badge}${rr.razorpay_refund_id ? `<div class="font-mono text-[10px] text-[#3F3F4A] dark:text-[#9A9AA6] mt-0.5">${escapeHTML(rr.razorpay_refund_id)}</div>` : ""}</td>
                                                <td class="px-4 py-3 text-right whitespace-nowrap">
                                                    <div class="inline-flex items-center gap-1.5">
                                                        ${rr.status === "requested" ? `<button onclick="approveReturnRequest(${rr.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg bg-[#0C831F] dark:bg-[#22C55E]/20 text-[#0C831F] dark:text-[#22C55E] text-xs font-bold cursor-pointer">Approve</button><button onclick="rejectReturnRequest(${rr.id})" class="min-h-[34px] px-2.5 py-1 rounded-lg border border-red-500/25 text-red-600 dark:text-red-400 text-xs font-bold cursor-pointer">Reject</button>` : ""}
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
            const textColor = isDark ? "#F5F5F7" : "#111114";
            const gridColor = isDark ? "rgba(255,255,255,0.08)" : "rgba(12,12,16,0.08)";

            const stageCtx = document.getElementById("chart-orders-stage")?.getContext("2d");
            if (stageCtx) {
                const stageLabels = Object.keys(analytics.ordersByStage || {});
                const stageValues = Object.values(analytics.ordersByStage || {});
                const stageColorMap = {
                    Confirmed: isDark ? "#8AB4F8" : "#2563EB",
                    Packed: isDark ? "#94A3B8" : "#64748B",
                    Shipped: isDark ? "#F59E0B" : "#D97706",
                    Delivered: isDark ? "#22C55E" : "#0C831F",
                    Cancelled: isDark ? "#F87171" : "#DC2626"
                };
                const stageColors = stageLabels.map((lbl, i) => stageColorMap[lbl] || [
                    isDark ? "#22C55E" : "#0C831F",
                    isDark ? "#8AB4F8" : "#2563EB",
                    isDark ? "#F59E0B" : "#D97706",
                    isDark ? "#94A3B8" : "#64748B",
                    isDark ? "#F87171" : "#DC2626"
                ][i % 5]);
                stageChartInstance = new Chart(stageCtx, {
                    type: "doughnut",
                    data: {
                        labels: stageLabels,
                        datasets: [{
                            data: stageValues,
                            backgroundColor: stageColors,
                            borderWidth: isDark ? 2 : 1,
                            borderColor: isDark ? "#131317" : "#FFFFFF"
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
                            backgroundColor: isDark ? "#8AB4F8" : "#2563EB",
                            borderColor: isDark ? "#8AB4F8" : "#2563EB",
                            borderWidth: 0,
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
                    : `<tr><td colspan="5" class="px-4 py-8 text-center text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">No products match your inventory filters.</td></tr>`;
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
                            ? "bg-[#111114] text-white border border-[#111114] dark:bg-[#162036] dark:text-[#7FB0FA] dark:border-[#3B82F6]/28"
                            : "bg-white dark:bg-[#131317] text-slate-600 dark:text-[#9A9AA6] border border-black/[0.09] dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/20"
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
                        : `<div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl p-8 text-center space-y-1.5">
                               <div class="text-sm font-bold text-[#111114] dark:text-white">${hubOrders.length === 0 ? "No orders yet" : "No orders match this status"}</div>
                               <p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">${hubOrders.length === 0 ? "Orders containing your products will appear here for fulfillment." : "Try selecting another status filter above."}</p>
                           </div>`;
                }
                el.querySelectorAll(".hub-order-filter-btn").forEach((b) => {
                    const active = (b.dataset.hubOrderStatus || "") === adminOrderStatusFilter;
                    b.className = `hub-order-filter-btn min-h-[36px] px-3 py-1.5 rounded-full text-xs font-bold whitespace-nowrap cursor-pointer border transition ${active ? "bg-[#111114] text-white border-[#111114] dark:bg-[#162036] dark:text-[#7FB0FA] dark:border-[#3B82F6]/28" : "bg-white dark:bg-[#131317] text-slate-600 dark:text-[#F5F5F7] border-black/[0.09] dark:border-white/[0.08] hover:border-black/[0.12]"}`;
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
        el.innerHTML = `<div class="bg-white dark:bg-[#131317] rounded-2xl border border-red-500/25 p-6 text-sm text-red-600 dark:text-red-400">${escapeHTML(err.message)}</div>`;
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
        const otherLabel = isMinutes ? "ShopEase Mall" : "Minutes";
        dropdown.innerHTML = `
            <div class="p-4 text-sm text-[#3F3F4A] dark:text-[#9A9AA6] text-center space-y-2.5">
                <div>No matching items for "${escapeHTML(q)}" in ${isMinutes ? "Minutes" : "Mall"}</div>
                <button type="button" onclick="setStoreSection('${otherSec}', { preserveQuery: true }); hideSearchDropdown();" class="inline-flex items-center gap-1 px-3.5 py-2 rounded-full bg-[#111114] dark:bg-[#1D4ED8] hover:opacity-90 dark:hover:bg-[#1E40AF] text-white dark:text-[#F8FAFC] text-xs font-bold cursor-pointer">
                    Search "${escapeHTML(q)}" in ${otherLabel} →
                </button>
            </div>`;
    } else {
        dropdown.innerHTML = matches.map((p) => {
            const title = p.title || p.name || "";
            return `
            <button onclick="openProductModal(${p.id}); hideSearchDropdown();" class="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-[#EFEFF2]/50 dark:hover:bg-[#1B1B21] text-left transition cursor-pointer border-b border-black/[0.09] dark:border-white/[0.08]">
                <img src="${escapeHTML(p.image)}" onerror="this.src='${escapeHTML(p.fallback || "")}'" class="w-10 h-10 rounded-lg object-contain shrink-0 bg-[#EFEFF2] dark:bg-[#1B1B21] p-0.5">
                <div class="flex-1 min-w-0">
                    <div class="text-sm font-semibold text-[#111114] dark:text-white truncate">${escapeHTML(title)}</div>
                    <div class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">${escapeHTML(p.category)}${p.seller_store_name ? ` · ${escapeHTML(p.seller_store_name)}` : ""}</div>
                </div>
                <div class="text-sm font-bold text-[#2563EB] dark:text-[#8AB4F8] tabular-nums">${formatINR(p.price)}</div>
            </button>`;
        }).join("") + `
            <button onclick="hideSearchDropdown(); scrollToProducts();" class="w-full px-4 py-2.5 text-xs font-bold text-[#2563EB] dark:text-[#8AB4F8] hover:bg-black/[0.04] dark:hover:bg-[#162036] text-center transition cursor-pointer">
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

function scheduleDualPriceFetch() {
    clearTimeout(priceInputTimer);
    priceInputTimer = setTimeout(() => {
        syncSearchUrl(true);
        fetchSearchResults();
    }, 220);
}

export function setMinPriceSlider(val) {
    const step = getPriceSliderStep();
    const minBound = Number(state.catalogMinPrice || 0);
    const maxBound = Math.max(minBound + step, Number(state.catalogMaxPrice || 1000));
    const curMax = state.maxPriceSet ? Number(state.maxPrice) : maxBound;
    let nextMin = Number(val);
    if (!Number.isFinite(nextMin)) nextMin = minBound;
    nextMin = Math.max(minBound, Math.min(nextMin, curMax - step));
    state.minPrice = nextMin;
    state.minPriceSet = nextMin > minBound;
    state.page = 1;
    syncDualPriceSliderUI();
    scheduleDualPriceFetch();
}

export function setMaxPriceSlider(val) {
    const step = getPriceSliderStep();
    const minBound = Number(state.catalogMinPrice || 0);
    const maxBound = Math.max(minBound + step, Number(state.catalogMaxPrice || 1000));
    const curMin = state.minPriceSet ? Number(state.minPrice) : minBound;
    let nextMax = Number(val);
    if (!Number.isFinite(nextMax)) nextMax = maxBound;
    nextMax = Math.min(maxBound, Math.max(nextMax, curMin + step));
    state.maxPrice = nextMax;
    state.maxPriceSet = nextMax < maxBound;
    state.page = 1;
    syncDualPriceSliderUI();
    scheduleDualPriceFetch();
}

export function resetPriceRange() {
    clearTimeout(priceInputTimer);
    state.minPrice = Number(state.catalogMinPrice || 0);
    state.maxPrice = Number(state.catalogMaxPrice || 25000);
    state.minPriceSet = false;
    state.maxPriceSet = false;
    state.page = 1;
    syncDualPriceSliderUI();
    syncSearchUrl(true);
    fetchSearchResults();
}

export function setMaxPrice(val) {
    setMaxPriceSlider(val);
}

export function setPriceBracket(min, max) {
    const minBound = Number(state.catalogMinPrice || 0);
    const maxBound = Number(state.catalogMaxPrice || 25000);
    state.minPrice = Math.max(minBound, Number(min) || minBound);
    state.maxPrice = Math.min(maxBound, Number(max) || maxBound);
    state.minPriceSet = state.minPrice > minBound;
    state.maxPriceSet = state.maxPrice < maxBound;
    state.page = 1;
    syncDualPriceSliderUI();
    syncSearchUrl(true);
    fetchSearchResults();
}

export function setSort(val) {
    state.sort = val;
    state.page = 1;
    const sortEl = document.getElementById("sort-select");
    if (sortEl) sortEl.value = val;
    renderCategories();
    syncSearchUrl(true);
    fetchSearchResults();
}

export function setViewMode(mode) {
    state.viewMode = mode;
    const listBtn = document.getElementById("view-btn-list");
    const gridBtn = document.getElementById("view-btn-grid");
    if (listBtn && gridBtn) {
        const isList = mode === "list";
        const activeCls = "px-2.5 py-1 rounded-full cursor-pointer bg-[#111114] text-white dark:bg-[#162036] dark:text-[#7FB0FA] dark:border dark:border-[#3B82F6]/28 inline-flex items-center gap-1 transition";
        const idleCls = "px-2.5 py-1 rounded-full cursor-pointer text-[#3F3F4A] dark:text-[#9A9AA6] inline-flex items-center gap-1 transition";
        listBtn.className = isList ? activeCls : idleCls;
        gridBtn.className = !isList ? activeCls : idleCls;
    }
    renderProducts();
}

export function closeMobileFilters() {
    document.getElementById("filter-sidebar")?.classList.remove("is-open");
    document.getElementById("filter-backdrop")?.classList.remove("is-open");
    document.getElementById("filter-drawer-footer")?.classList.remove("is-open");
    syncBodyScrollLock();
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
        syncBodyScrollLock();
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
    const next = Number(rating) || 0;
    state.minRating = next > 0 && state.minRating === next ? 0 : next;
    state.page = 1;
    syncSearchUrl(true);
    fetchSearchResults();
}

export function setMinDiscount(pct) {
    state.minDiscount = state.minDiscount === pct ? 0 : pct;
    state.page = 1;
    document.querySelectorAll(".discount-filter-btn").forEach((btn) => {
        const active = Number(btn.dataset.discount) === state.minDiscount;
        btn.className = active
            ? "discount-filter-btn block text-left w-full px-2 py-1.5 -mx-2 rounded-lg bg-[#111114] text-white hover:bg-[#27272E] dark:bg-[#162036] dark:text-[#7FB0FA] dark:border dark:border-[#3B82F6]/28 dark:hover:bg-[#1E2B47] font-bold cursor-pointer transition"
            : "discount-filter-btn block text-left w-full px-2 py-1.5 -mx-2 rounded-lg text-[#3F3F46] dark:text-[#C8C8D4] hover:text-[#111114] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/6 cursor-pointer transition";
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
    syncDualPriceSliderUI();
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
        <label class="flex items-center gap-2 text-[#111114] dark:text-[#F5F5F7] cursor-pointer">
            <input type="checkbox" data-brand="${escapeHTML(b)}" ${state.selectedBrands.includes(b) ? "checked" : ""} class="brand-filter-checkbox accent-[#111114] dark:accent-[#2563EB] rounded">
            <span>${escapeHTML(b)}</span>
        </label>
    `).join("") + (brands.length > 6 ? `
        <button onclick="toggleShowAllBrands()" class="text-[11px] font-bold text-[#111114] dark:text-[#F5F5F7] hover:underline mt-1 cursor-pointer">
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
    const sortEl = document.getElementById("sort-select");
    const free = document.getElementById("filter-freeship");
    const inStockEl = document.getElementById("filter-instock");
    if (searchIn) searchIn.value = "";
    document.getElementById("clear-search-btn")?.classList.add("hidden");
    hideSearchDropdown();
    if (sel) sel.value = "All";
    state.minPrice = Number(state.catalogMinPrice || 0);
    state.maxPrice = Number(cap);
    state.minPriceSet = false;
    state.maxPriceSet = false;
    syncDualPriceSliderUI();
    if (sortEl) sortEl.value = "newest";
    if (free) free.checked = false;
    if (inStockEl) inStockEl.checked = false;
    document.querySelectorAll(".discount-filter-btn").forEach((b) =>
        b.className = "discount-filter-btn block text-left w-full px-2 py-1.5 -mx-2 rounded-lg text-[#3F3F46] dark:text-[#C8C8D4] hover:text-[#111114] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/6 cursor-pointer transition"
    );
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
    const isMinutes = state.storeSection === "minutes";
    const isDealsActive = state.sort === "discount";
    const tabIdleCls = "px-3 py-1.5 rounded-full md:rounded-lg text-[13px] font-medium text-[#3F3F4A] dark:text-[#A8A8B8] hover:text-[#111114] dark:hover:text-white hover:bg-black/5 dark:hover:bg-white/6 whitespace-nowrap transition cursor-pointer";
    const tabActiveCls = isMinutes
        ? "px-3 py-1.5 rounded-full md:rounded-lg text-[13px] font-bold bg-[#15803D] text-white dark:bg-[#15803D] dark:text-white whitespace-nowrap transition cursor-pointer"
        : "px-3 py-1.5 rounded-full md:rounded-lg text-[13px] font-semibold bg-[#111114] text-white dark:bg-[#1D4ED8] dark:text-white whitespace-nowrap transition cursor-pointer";

    const allBtn = document.getElementById("subnav-all-btn");
    if (allBtn) {
        const allActive = activeSet.size === 0 && !isDealsActive;
        allBtn.className = allActive ? tabActiveCls : tabIdleCls;
    }

    const dealsBtn = document.getElementById("subnav-deals-btn");
    if (dealsBtn) {
        dealsBtn.className = isDealsActive
            ? "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full md:rounded-lg text-xs font-bold text-[#92400E] dark:text-[#FDE68A] bg-[#F59E0B]/22 dark:bg-[#F59E0B]/22 border border-[#F59E0B]/45 ring-1 ring-inset ring-[#F59E0B]/25 whitespace-nowrap transition cursor-pointer"
            : "inline-flex items-center gap-1.5 px-3 py-1.5 rounded-full md:rounded-lg text-xs font-semibold text-[#B45309] dark:text-[#FBBF24] bg-[#F59E0B]/10 hover:bg-[#F59E0B]/18 border border-[#F59E0B]/20 whitespace-nowrap transition cursor-pointer";
    }

    document.querySelectorAll(".subnav-cat-btn").forEach((btn) => {
        const cat = (btn.dataset.subnavCat || "").toLowerCase();
        const isActive = activeSet.has(cat);
        btn.className = `subnav-cat-btn ${isActive ? tabActiveCls : tabIdleCls}`;
    });
    if (!container) return;
    container.innerHTML = categories.map((cat) => {
        const active = cat === "All" ? activeSet.size === 0 : activeSet.has(cat.toLowerCase());
        return `<button data-category="${escapeHTML(cat)}" class="category-pill-btn px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition cursor-pointer ${
            active
                ? "bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12 shadow-xs"
                : "bg-[#EFEFF2] dark:bg-[#1B1B21] text-[#111114] dark:text-[#F5F5F7] hover:bg-black/[0.06]"
        }">${escapeHTML(cat)}</button>`;
    }).join("");
}

function getDeliveryLabel(p) {
    if (p.store_section === "minutes") {
        return `<span class="inline-flex items-center gap-1 px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E] font-bold text-[10px]">${BOLT_SVG_XXS}15–20 mins</span>`;
    }
    const days = p.deliveryDays ?? 2;
    const d = new Date();
    d.setDate(d.getDate() + days);
    const dateStr = d.toLocaleDateString("en-IN", { weekday: "short", day: "numeric", month: "short" });
    if (p.price >= 499) {
        return `<span class="font-semibold text-[#0C831F] dark:text-[#22C55E]">FREE delivery</span> <span class="font-medium text-[#111114] dark:text-[#F5F5F7]">${dateStr}</span>`;
    }
    return `₹49 delivery <span class="font-medium text-[#111114] dark:text-[#F5F5F7]">${dateStr}</span>`;
}

function renderPopularIdeas(list) {
    const el = document.getElementById("popular-ideas");
    if (!el) return;
    const tags = [...new Set(list.flatMap((p) => (p.tags || "").split(",").map((t) => t.trim()).filter(Boolean)))].slice(0, 6);
    el.innerHTML = tags.map((t) => `
        <button data-search-tag="${escapeHTML(t)}" class="popular-idea-btn px-2.5 py-1 rounded-full border border-black/[0.09] dark:border-white/[0.08] bg-[#EFEFF2]/60 dark:bg-[#0B0B0E] hover:bg-[#111114] dark:hover:bg-[#1E2B47] hover:text-white dark:hover:text-[#7FB0FA] text-xs font-medium transition cursor-pointer">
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
    const { minActive, maxActive, anyActive } = isPriceFilterActive();
    if (anyActive) {
        const minBound = Number(state.catalogMinPrice || 0);
        const maxBound = Number(state.catalogMaxPrice || 25000);
        const minLbl = formatINR(minActive ? state.minPrice : minBound);
        const maxLbl = formatINR(maxActive ? state.maxPrice : maxBound);
        chips.push({ label: `${minLbl}–${maxLbl}`, action: "clear-price" });
    }
    if (state.sellerId) {
        const label = state.sellerStoreName || (state.products.find((p) => p.seller_id === state.sellerId)?.seller_store_name) || `Seller #${state.sellerId}`;
        chips.push({ label: `Store: ${label}`, action: "clear-seller" });
    }
    if (state.narrowTag) chips.push({ label: state.narrowTag, action: "clear-narrow", val: state.narrowTag });
    state.selectedBrands.forEach((b) => chips.push({ label: b, action: "clear-brand", val: b }));

    el.innerHTML = chips.map((c) => `
        <button type="button" data-chip-action="${c.action}" data-chip-val="${escapeHTML(c.val || "")}" class="filter-chip-btn inline-flex items-center gap-1 px-2.5 py-1 rounded-full bg-[#111114] dark:bg-[#1D4ED8] hover:opacity-90 dark:hover:bg-[#1E40AF] text-white dark:text-[#F8FAFC] text-[11px] font-semibold cursor-pointer shrink-0">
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
        <div class="bg-white dark:bg-[#131317] border border-black/[0.09] dark:border-white/[0.08] rounded-2xl p-4 shadow-sm">
            <div class="flex items-center justify-between gap-3 mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="w-8 h-8 rounded-lg bg-signature text-white font-black text-sm flex items-center justify-center border border-[#111114] dark:border-[#3B82F6]/28">${escapeHTML(initial)}</div>
                    <div>
                        <div class="text-sm font-extrabold text-[#111114] dark:text-white">${escapeHTML(leadBrand)} Top Picks</div>
                        <button data-spotlight-brand="${escapeHTML(leadBrand)}" class="spotlight-brand-btn text-[11px] font-semibold text-[#111114] dark:text-[#F5F5F7] hover:underline cursor-pointer">
                            Featured Collection · Shop ${escapeHTML(leadBrand)} ›
                        </button>
                    </div>
                </div>
                <div class="flex items-center gap-1.5">
                    <button onclick="scrollSpotlight(-1)" aria-label="Previous" class="w-7 h-7 rounded-full border border-black/[0.09] dark:border-white/[0.08] flex items-center justify-center text-sm hover:bg-[#111114] dark:hover:bg-[#1E2B47] hover:text-white dark:hover:text-[#7FB0FA] cursor-pointer">‹</button>
                    <button onclick="scrollSpotlight(1)" aria-label="Next" class="w-7 h-7 rounded-full border border-black/[0.09] dark:border-white/[0.08] flex items-center justify-center text-sm hover:bg-[#111114] dark:hover:bg-[#1E2B47] hover:text-white dark:hover:text-[#7FB0FA] cursor-pointer">›</button>
                </div>
            </div>
            <div id="spotlight-track" class="touch-carousel flex gap-3 overflow-x-auto no-scrollbar scroll-smooth">
                ${top.map((p) => `
                    <div onclick="openProductModal(${p.id})" class="w-[86%] sm:w-[calc(50%-0.375rem)] shrink-0 snap-start flex items-center gap-3 p-2.5 rounded-xl bg-[#EFEFF2]/50 dark:bg-[#0B0B0E] border border-black/[0.09] dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/25 cursor-pointer transition">
                        <div class="w-20 h-20 rounded-lg bg-[#EFEFF2] dark:bg-[#1B1B22] ring-1 ring-inset ring-black/10 dark:ring-white/10 shrink-0 overflow-hidden flex items-center justify-center">
                            <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-cover product-photo-soft">
                        </div>
                        <div class="min-w-0 flex-1">
                            <div class="text-xs font-bold text-[#111114] dark:text-white line-clamp-2">${escapeHTML(p.name)}</div>
                            <div class="text-[11px] mt-0.5 tabular-nums">${(() => {
                                const eff = getEffectiveRating(p);
                                return eff
                                    ? `<span class="text-amber-500 dark:text-amber-400 font-bold">★ ${eff.rating.toFixed(1)}</span> <span class="text-[#3F3F4A] dark:text-[#9A9AA6]">(${eff.count})</span>`
                                    : `<span class="text-[#3F3F4A] dark:text-[#9A9AA6]">${escapeHTML(p.category)}</span>`;
                            })()}</div>
                            <div class="flex items-baseline gap-1.5 mt-1 tabular-nums">
                                <span class="text-sm font-extrabold text-[#111114] dark:text-white">${formatINR(p.price)}</span>
                                ${p.mrp > p.price ? `<span class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6] line-through">${formatINR(p.mrp)}</span>` : ""}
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
            <h3 class="text-sm font-extrabold text-[#111114] dark:text-white">Narrow your search</h3>
            <button onclick="scrollNarrowStrip(1)" aria-label="Scroll right" class="w-6 h-6 rounded-full border border-black/[0.09] dark:border-white/[0.08] flex items-center justify-center text-xs hover:bg-[#111114] dark:hover:bg-[#1E2B47] hover:text-white dark:hover:text-[#7FB0FA] cursor-pointer">›</button>
        </div>
        <div id="narrow-track" class="touch-carousel flex gap-2.5 overflow-x-auto no-scrollbar scroll-smooth pb-1">
            ${pills.map((pill) => {
                const active = state.narrowTag === pill.label;
                return `
                    <button data-narrow-tag="${escapeHTML(pill.label)}" class="narrow-tag-btn snap-start shrink-0 flex items-center gap-2 pr-3 pl-1.5 py-1 rounded-full border text-xs font-semibold transition cursor-pointer ${
                        active
                            ? "bg-[#111114] border-[#111114] text-white dark:bg-[#162036] dark:border-[#3B82F6]/28 dark:text-[#7FB0FA]"
                            : "bg-white dark:bg-[#131317] border-black/[0.09] dark:border-white/[0.08] text-[#111114] dark:text-[#F5F5F7] hover:border-black/25 dark:hover:border-white/25"
                    }">
                        <img src="${pill.image}" onerror="this.src='${pill.fallback}'" class="w-6 h-6 rounded-full object-cover bg-[#EFEFF2] dark:bg-[#1B1B21]">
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

    const { anyActive: hasPriceFilter } = isPriceFilterActive();
    const hasActiveFilters = (state.categories && state.categories.length > 0) ||
        state.category !== "All" || hasPriceFilter ||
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
            ? `${rangeText} for <span class="font-bold px-1.5 py-0.5 rounded bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12">"${escapeHTML(state.searchQuery)}"</span>`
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
        const otherLabel = isMinutes ? "ShopEase Mall" : "Minutes";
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
                <button type="button" onclick="resetFilters(); handleSearch('${term}');" class="min-h-[38px] px-3.5 py-1.5 rounded-full border border-black/[0.09] dark:border-white/[0.08] text-xs font-semibold hover:bg-[#111114] dark:hover:bg-[#1E2B47] hover:text-white dark:hover:text-[#7FB0FA] cursor-pointer">${term}</button>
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
        ? "w-full max-w-full min-w-0 space-y-3"
        : "product-grid-view w-full max-w-full min-w-0 grid grid-cols-2 lg:grid-cols-4 gap-3 sm:gap-4";

    grid.innerHTML = list.map((p) => {
        const discountPct = p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
        const isWished = state.wishlist.includes(p.id);
        const isSoldOut = Number(p.stock ?? 15) <= 0;
        const isMinutesItem = p.store_section === "minutes";
        const singleBadge = isSoldOut
            ? "Sold out"
            : (discountPct > 0 ? `${discountPct}% OFF` : "");
        const cartItem = state.cart.find((c) => c.id === p.id);
        const totalForProd = cartItem ? state.cart.filter((c) => c.id === p.id).reduce((s, c) => s + c.qty, 0) : 0;
        const atMax = totalForProd >= Number(p.stock ?? 15);
        const effRating = getEffectiveRating(p);
        const microMeta = isMinutesItem
            ? `<span class="inline-flex items-center gap-0.5 font-semibold text-[#0C831F] dark:text-[#22C55E]">${BOLT_SVG_XXS}15–20 mins</span>`
            : (effRating
                ? `<span class="inline-flex items-center gap-0.5 text-[#3F3F4A] dark:text-[#9A9AA6] tabular-nums">${STAR_SVG_XS}<span class="font-semibold text-[#111114] dark:text-[#F5F5F7]">${effRating.rating.toFixed(1)}</span><span>(${effRating.count})</span></span>`
                : `<span class="text-[#3F3F4A] dark:text-[#9A9AA6] truncate">${escapeHTML(p.category)}</span>`);
        const subMeta = isMinutesItem
            ? (p.unit_label || p.brand || "Pack")
            : (p.brand || "ShopEase");

        const renderCompactCartControl = () => {
            if (isSoldOut) {
                return `<span class="text-[11px] font-semibold text-[#3F3F4A] dark:text-[#9A9AA6]">Sold out</span>`;
            }
            if (cartItem) {
                return `<div class="product-card-stepper inline-flex items-center rounded-full ${isMinutesItem ? "bg-[#0C831F] dark:bg-[#15803D] text-white" : "bg-[#111114] text-white dark:bg-[#1D4ED8]"} text-xs font-bold h-8 shrink-0">
                    <button data-cart-action="dec" data-cart-key="${escapeHTML(cartItem.key)}" aria-label="Decrease quantity" class="cart-action-btn w-7 h-8 flex items-center justify-center hover:opacity-80 cursor-pointer">−</button>
                    <span class="px-1.5 tabular-nums min-w-[16px] text-center">${cartItem.qty}</span>
                    <button data-cart-action="inc" data-cart-key="${escapeHTML(cartItem.key)}" ${atMax ? "disabled title='Maximum stock reached'" : ""} aria-label="${atMax ? "Maximum stock reached" : "Increase quantity"}" class="cart-action-btn w-7 h-8 flex items-center justify-center ${atMax ? "opacity-40 cursor-not-allowed" : "hover:opacity-80 cursor-pointer"}">+</button>
                </div>`;
            }
            return `<button onclick="addToCart(${p.id})" class="product-card-cta ${isMinutesItem ? "border border-[#0C831F] text-[#0C831F] bg-[#0C831F]/10 hover:bg-[#0C831F] hover:text-white dark:bg-[#15803D]/20 dark:text-[#4ADE80] dark:border-[#22C55E]/50 dark:hover:bg-[#15803D] dark:hover:text-white" : "bg-[#111114] dark:bg-[#1D4ED8] text-white dark:text-[#F8FAFC] dark:hover:bg-[#1E40AF] hover:opacity-90"} text-xs font-bold h-8 px-3.5 rounded-full transition cursor-pointer shrink-0 inline-flex items-center justify-center">Add</button>`;
        };

        if (isList) {
            return `
                <article class="product-card product-list-card rounded-2xl overflow-hidden flex flex-col sm:flex-row">
                    <div class="product-list-media relative w-full sm:w-[196px] shrink-0 bg-[#EFEFF2] dark:bg-[#1B1B21] ring-1 ring-inset ring-black/10 dark:ring-white/10 flex items-center justify-center overflow-hidden">
                        <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" onclick="openProductModal(${p.id})" class="w-full h-44 sm:h-44 object-cover object-center cursor-pointer hover:scale-105 transition-transform duration-300 block product-photo-soft">
                        ${singleBadge ? `<span class="product-card-badge absolute top-2.5 left-2.5 ${isSoldOut ? "bg-[#111114]/85 text-white" : "bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12"} text-[10px] font-bold px-2 py-0.5 rounded-full truncate">${escapeHTML(singleBadge)}</span>` : ""}
                        <button onclick="toggleWishlist(${p.id})" title="Save to Wishlist" aria-label="Save to Wishlist" class="product-wish-btn press-scale hidden md:flex absolute top-2.5 right-2.5 w-8 h-8 rounded-full bg-white/90 dark:bg-[#0B0B0E]/75 backdrop-blur-xs items-center justify-center cursor-pointer">
                            ${HEART_SVG_SM(isWished)}
                        </button>
                    </div>
                    <div class="product-list-body md:p-4 flex-1 min-w-0 flex flex-col justify-between gap-2">
                        <div class="min-w-0">
                            <div class="flex items-start justify-between gap-2 min-w-0">
                                <div class="flex items-center gap-1 text-[11px] min-w-0 truncate">${microMeta}<span class="text-[#4B5563] dark:text-[#A1A1B0] shrink-0">·</span><span class="text-[#4B5563] dark:text-[#A1A1B0] truncate">${escapeHTML(subMeta)}</span></div>
                                <button onclick="toggleWishlist(${p.id})" title="Save to Wishlist" aria-label="Save to Wishlist" class="product-list-wish-mobile press-scale md:hidden w-[30px] h-[30px] -mt-1 -mr-1 rounded-full bg-[#EFEFF2]/80 dark:bg-[#1B1B21] flex items-center justify-center shrink-0 cursor-pointer">
                                    ${HEART_SVG_SM(isWished)}
                                </button>
                            </div>
                            <h3 onclick="openProductModal(${p.id})" class="text-sm sm:text-base font-bold text-[#111114] dark:text-[#F5F5F7] hover:underline cursor-pointer leading-snug mt-0.5 line-clamp-2">${escapeHTML(p.name)}</h3>
                        </div>
                        <div class="product-list-price-row flex items-center justify-between gap-2 pt-1 min-w-0">
                            <div class="flex items-baseline gap-1.5 tabular-nums min-w-0 flex-nowrap overflow-hidden">
                                <span class="text-base sm:text-lg font-extrabold text-[#111114] dark:text-[#F5F5F7] whitespace-nowrap">${formatINR(p.price)}</span>
                                ${p.mrp > p.price ? `<span class="text-xs text-[#4B5563] dark:text-[#A1A1B0] line-through whitespace-nowrap">${formatINR(p.mrp)}</span>` : ""}
                            </div>
                            <div class="product-list-actions-inline-mobile sm:hidden flex items-center shrink-0">
                                ${renderCompactCartControl()}
                            </div>
                            <div class="product-list-actions-desktop hidden sm:flex items-center gap-2 shrink-0">
                                ${renderCompactCartControl()}
                                <button onclick="openProductModal(${p.id})" class="press-scale h-8 px-3.5 rounded-full border border-black/[0.1] dark:border-white/[0.1] text-xs font-semibold text-[#111114] dark:text-[#F5F5F7] hover:bg-black/[0.04] dark:hover:bg-white/[0.06] cursor-pointer">Details</button>
                            </div>
                        </div>
                    </div>
                </article>`;
        }

        // 5-element Blinkit / Spotify Grid Card
        return `
            <article class="product-card group rounded-2xl overflow-hidden flex flex-col">
                <div class="product-grid-media relative aspect-square overflow-hidden bg-[#EFEFF2] dark:bg-[#1B1B21] ring-1 ring-inset ring-black/10 dark:ring-white/10">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" onclick="openProductModal(${p.id})" class="w-full h-full object-cover object-center cursor-pointer group-hover:scale-105 transition-transform duration-300 block product-photo-soft">
                    ${singleBadge ? `<span class="product-card-badge absolute top-2 left-2 ${isSoldOut ? "bg-[#111114]/85 text-white" : "bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12"} text-[10px] font-bold px-2 py-0.5 rounded-full truncate">${escapeHTML(singleBadge)}</span>` : ""}
                    <button onclick="toggleWishlist(${p.id})" title="Save to Wishlist" aria-label="Save to Wishlist" class="product-grid-wish-btn press-scale absolute top-2 right-2 w-[30px] h-[30px] md:w-7 md:h-7 rounded-full bg-white/90 dark:bg-[#0B0B0E]/75 backdrop-blur-xs flex items-center justify-center cursor-pointer">
                        ${HEART_SVG_SM(isWished)}
                    </button>
                </div>
                <div class="p-2.5 sm:p-3 flex flex-col flex-grow justify-between gap-2 min-w-0">
                    <div class="min-w-0">
                        <div class="flex items-center gap-1 text-[11px] leading-none mb-1.5 min-w-0 truncate">${microMeta}<span class="text-[#4B5563] dark:text-[#A1A1B0] shrink-0">·</span><span class="text-[#4B5563] dark:text-[#A1A1B0] truncate">${escapeHTML(subMeta)}</span></div>
                        <h3 onclick="openProductModal(${p.id})" class="font-semibold text-[#111114] dark:text-[#F5F5F7] text-xs sm:text-[13px] leading-snug cursor-pointer hover:underline line-clamp-2 min-h-[2.3rem]">${escapeHTML(p.name)}</h3>
                    </div>
                    <div class="product-grid-footer flex items-center justify-between gap-2 pt-1 min-w-0">
                        <div class="flex items-baseline gap-1.5 leading-tight tabular-nums min-w-0 flex-nowrap overflow-hidden">
                            <span class="text-sm font-extrabold text-[#111114] dark:text-[#F5F5F7] whitespace-nowrap">${formatINR(p.price)}</span>
                            ${p.mrp > p.price ? `<span class="text-[11px] text-[#4B5563] dark:text-[#A1A1B0] line-through whitespace-nowrap">${formatINR(p.mrp)}</span>` : ""}
                        </div>
                        ${renderCompactCartControl()}
                    </div>
                </div>
            </article>`;
    }).join("");
}

export function selectVariant(variant) {
    state.selectedVariant = variant;
    document.querySelectorAll(".variant-pill").forEach((btn) => {
        const active = btn.dataset.variant === variant;
        btn.classList.toggle("border-[#111114]", active);
        btn.classList.toggle("dark:border-[#3B82F6]/28", active);
        btn.classList.toggle("bg-black/[0.06]", active);
        btn.classList.toggle("dark:bg-[#162036]", active);
        btn.classList.toggle("text-[#111114]", active);
        btn.classList.toggle("dark:text-[#7FB0FA]", active);
        btn.classList.toggle("border-black/[0.09]", !active);
        btn.classList.toggle("dark:border-white/[0.08]", !active);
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
        thumb.classList.toggle("border-[#111114]", active);
        thumb.classList.toggle("dark:border-[#2563EB]/70", active);
        thumb.classList.toggle("ring-1", active);
        thumb.classList.toggle("ring-[#2563EB]", active);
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
        <button type="button" onclick="closeProductModal()" aria-label="Close product view" class="press-scale sticky md:absolute top-3 right-3 float-right md:float-none z-20 mr-3 mt-3 md:mr-0 md:mt-0 w-10 h-10 rounded-full bg-white/95 dark:bg-[#1B1B21]/95 border border-black/[0.09] dark:border-white/[0.08] text-[#111114] dark:text-white shadow flex items-center justify-center font-bold text-sm cursor-pointer"><svg class="w-4 h-4" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M6 18 18 6M6 6l12 12"/></svg></button>
        <div class="md:grid md:grid-cols-2 -mt-13 md:mt-0">
        <div class="product-carousel-wrap bg-[#EFEFF2] dark:bg-[#1B1B21] flex flex-col justify-center">
            <div class="relative w-full overflow-hidden">
                <div id="product-carousel-track" class="product-carousel-track">
                    ${images.map((imgUrl, idx) => `
                        <div class="product-carousel-slide bg-[#EFEFF2] dark:bg-[#1B1B21] p-3" data-slide="${idx}">
                            <img src="${escapeHTML(imgUrl)}" onerror="this.src='${escapeHTML(p.fallback || "")}'" alt="${escapeHTML(p.name)} — photo ${idx + 1}" loading="${idx === 0 ? "eager" : "lazy"}" class="w-full h-full object-contain rounded-lg">
                        </div>`).join("")}
                </div>
                ${discountPct > 0 ? `<span class="absolute top-4 left-4 bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12 text-xs font-bold px-3 py-1 rounded-full shadow pointer-events-none">${discountPct}% OFF</span>` : ""}
                ${hasMultiple ? `
                    <button type="button" onclick="stepCarousel(-1)" aria-label="Previous photo" class="hidden md:flex items-center justify-center absolute left-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 dark:bg-[#0B0B0E]/80 border border-black/[0.09] dark:border-white/[0.08] text-[#111114] dark:text-white shadow hover:bg-white cursor-pointer text-xl leading-none">‹</button>
                    <button type="button" onclick="stepCarousel(1)" aria-label="Next photo" class="hidden md:flex items-center justify-center absolute right-2 top-1/2 -translate-y-1/2 w-9 h-9 rounded-full bg-white/90 dark:bg-[#0B0B0E]/80 border border-black/[0.09] dark:border-white/[0.08] text-[#111114] dark:text-white shadow hover:bg-white cursor-pointer text-xl leading-none">›</button>
                ` : ""}
            </div>
            ${hasMultiple ? `
                <div class="flex items-center justify-center gap-1.5 py-2.5" role="tablist" aria-label="Product photo pagination">
                    ${images.map((_, idx) => `
                        <button type="button" data-slide="${idx}" onclick="goToCarouselSlide(${idx})" aria-label="View photo ${idx + 1}" aria-current="${idx === 0 ? "true" : "false"}" class="product-carousel-dot cursor-pointer ${idx === 0 ? "is-active" : ""}"></button>`).join("")}
                </div>
                <div class="hidden md:flex items-center justify-center gap-2 px-3 pb-3 overflow-x-auto no-scrollbar">
                    ${images.map((imgUrl, idx) => `
                        <button type="button" data-slide="${idx}" onclick="goToCarouselSlide(${idx})" aria-label="Thumbnail ${idx + 1}" class="product-carousel-thumb w-12 h-12 rounded-lg overflow-hidden border bg-white dark:bg-[#131317] shrink-0 transition cursor-pointer ${idx === 0 ? "border-[#111114] dark:border-[#3B82F6]/28 ring-1 ring-[#2563EB] dark:ring-[#2563EB]/60" : "border-black/[0.09] dark:border-white/[0.08] opacity-60 hover:opacity-100"}">
                            <img src="${escapeHTML(imgUrl)}" onerror="this.src='${escapeHTML(p.fallback || "")}'" alt="" loading="lazy" class="w-full h-full object-cover">
                        </button>`).join("")}
                </div>
            ` : ""}
        </div>
        <div class="p-5 sm:p-7 md:pb-6 flex flex-col justify-between gap-4">
            <div>
                <div class="flex items-center justify-between pr-8 gap-2">
                    <span class="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#2563EB] dark:text-[#8AB4F8]">${p.store_section === "minutes" ? renderDietaryBadge(p.dietary_type) : ""}<span>${escapeHTML(p.category)}</span>${p.store_section === "minutes" ? renderFreshBadge(p.is_perishable) : ""}</span>
                    <span id="modal-header-rating" class="text-xs">${Number(p.review_count || 0) > 0 ? `<span class="text-amber-500 dark:text-amber-400 font-semibold">★ ${Number(p.avg_rating || 0).toFixed(1)} (${p.review_count} ${p.review_count === 1 ? "review" : "reviews"})</span>` : `<span class="text-[#3F3F4A] dark:text-[#9A9AA6]">No reviews yet</span>`}</span>
                </div>
                <h2 class="text-2xl font-extrabold text-[#111114] dark:text-white mt-1">${escapeHTML(p.name)}</h2>
                <div class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6] mt-1 flex items-center gap-2 flex-wrap">
                    <span>Sold by <button type="button" onclick="closeProductModal(); filterBySeller(${p.seller_id || "null"});" class="font-semibold text-[#2563EB] dark:text-[#8AB4F8] hover:underline cursor-pointer">${escapeHTML(p.seller_store_name || "ShopEase Official")}</button></span>
                    ${p.boughtLabel ? `<span>• ${escapeHTML(p.boughtLabel)}</span>` : ""}
                    <span>• ${getDeliveryLabel(p)}</span>
                </div>
                <div class="flex items-baseline gap-2.5 mt-2 tabular-nums flex-wrap">
                    <span class="text-2xl font-extrabold text-[#2563EB] dark:text-[#8AB4F8]">${formatINR(p.price)}</span>
                    ${p.store_section === "minutes" ? renderUnitBadge(p.unit_label) : ""}
                    ${p.mrp > p.price ? `<span class="text-sm text-[#3F3F4A] dark:text-[#9A9AA6] line-through">${formatINR(p.mrp)}</span>` : ""}
                </div>
                ${p.store_section === "minutes" && Number(p.shelf_life_days || 0) > 0 ? `<div class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6] mt-1.5 font-medium">Shelf life: ${Number(p.shelf_life_days)} ${Number(p.shelf_life_days) === 1 ? "day" : "days"}</div>` : ""}
                <p class="text-slate-600 dark:text-[#F5F5F7]/85 text-sm mt-3 leading-relaxed">${escapeHTML(p.description)}</p>

                <div class="mt-4">
                    <div class="text-xs font-bold text-[#3F3F4A] dark:text-[#9A9AA6] uppercase mb-2">Select Option / Size</div>
                    <div class="flex flex-wrap gap-2">
                        ${variants.map((v) => `
                            <button type="button" data-variant="${escapeHTML(v)}" class="variant-pill px-3 py-1.5 rounded-lg border text-xs font-semibold transition cursor-pointer ${v === state.selectedVariant ? "border-[#111114] dark:border-[#3B82F6]/28 bg-black/[0.06] dark:bg-white/[0.1] text-[#111114] dark:text-[#F5F5F7]" : "border-black/[0.09] dark:border-white/[0.08] text-slate-700 dark:text-[#F5F5F7]"}">
                                ${escapeHTML(v)}
                            </button>`).join("")}
                    </div>
                </div>

                <ul class="mt-4 grid grid-cols-1 sm:grid-cols-2 gap-1.5 text-xs text-slate-600 dark:text-[#F5F5F7]/85">
                    ${(Array.isArray(p.specs) ? p.specs : []).map((s) => `<li class="flex items-center gap-1.5"><span class="text-[#0C831F] dark:text-[#22C55E]"><svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m4.5 12.75 6 6 9-13.5"/></svg></span> ${escapeHTML(s)}</li>`).join("")}
                </ul>

                <div class="mt-5 pt-4 border-t border-black/[0.09] dark:border-white/[0.08]">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6] mb-2">Customer Reviews</h4>
                    <div id="modal-reviews-section">
                        <p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">Loading reviews...</p>
                    </div>
                </div>
            </div>

            <div class="hidden md:block">
                <div class="flex items-center justify-between gap-2 pt-1">
                    ${getStockBadge(p.stock) || `<span class="inline-block px-2 py-0.5 rounded-full bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E] text-[10px] font-bold">In Stock (${p.stock ?? 15})</span>`}
                </div>
                <div class="flex gap-2.5 pt-2">
                    ${(p.stock ?? 15) <= 0
                        ? `<button disabled class="flex-1 bg-slate-200 dark:bg-white/10 text-[#3F3F4A] dark:text-[#9A9AA6] font-semibold py-3 rounded-xl text-sm cursor-not-allowed">Out of Stock</button>`
                        : `<button onclick="addModalProductToCart(${p.id})" class="flex-1 btn-wine font-semibold py-3 rounded-xl text-sm transition cursor-pointer">Add to Cart</button>`}
                    <button onclick="toggleModalWishlist(${p.id})" aria-label="Toggle wishlist" class="px-4 py-3 rounded-xl border border-black/[0.09] dark:border-white/[0.12] text-sm font-semibold cursor-pointer">${HEART_SVG_SM(isWished)}</button>
                </div>
            </div>
        </div>
        </div>
        <div class="product-modal-mobile-footer md:hidden flex items-center gap-2.5">
            <div class="shrink-0 leading-tight">
                <div class="text-[10px] text-[#3F3F4A] dark:text-[#9A9AA6] uppercase font-bold">Price</div>
                <div class="text-base font-extrabold text-[#2563EB] dark:text-[#8AB4F8] tabular-nums">${formatINR(p.price)}</div>
            </div>
            ${(p.stock ?? 15) <= 0
                ? `<button disabled class="flex-1 bg-slate-200 dark:bg-white/10 text-[#3F3F4A] dark:text-[#9A9AA6] font-semibold py-3 rounded-xl text-sm cursor-not-allowed">Out of Stock</button>`
                : `<button onclick="addModalProductToCart(${p.id})" class="flex-1 btn-wine font-semibold py-3 rounded-xl text-sm transition cursor-pointer">Add to Cart</button>`}
            <button onclick="toggleModalWishlist(${p.id})" aria-label="Toggle wishlist" class="px-3.5 py-3 rounded-xl border border-black/[0.09] dark:border-white/[0.12] text-sm font-semibold cursor-pointer shrink-0">${HEART_SVG_SM(isWished)}</button>
        </div>`;

    document.getElementById("product-modal")?.classList.remove("hidden");
    syncBodyScrollLock();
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
    syncBodyScrollLock();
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

function getEffectiveRating(p) {
    const liveCount = Number(p?.review_count || 0);
    if (liveCount > 0) {
        return { rating: Number(p.avg_rating || 0), count: liveCount };
    }
    const isCustom = Boolean(p?.isCustom || p?.is_custom);
    const seedCount = Number(p?.reviews || p?.reviews_count || 0);
    const seedRating = Number(p?.rating || 0);
    if (!isCustom && seedCount > 0 && seedRating > 0) {
        return { rating: seedRating, count: seedCount };
    }
    return null;
}

function renderCardRating(p, withStars = false) {
    const eff = getEffectiveRating(p);
    if (eff) {
        const avg = eff.rating.toFixed(1);
        return withStars
            ? `<span class="font-bold text-amber-400">${avg} ${renderStars(avg)}</span><span class="text-[#3F3F4A] dark:text-[#9A9AA6]">(${eff.count})</span>`
            : `<span class="text-amber-500 dark:text-amber-400 font-bold">★ ${avg} <span class="text-[#3F3F4A] dark:text-[#9A9AA6] font-normal">(${eff.count})</span></span>`;
    }
    return `<span class="text-[#525260] dark:text-[#9A9AA6] font-normal">No reviews yet</span>`;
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
            : `<span class="text-[#3F3F4A] dark:text-[#9A9AA6] font-normal">No reviews yet</span>`;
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
                <span class="w-6 text-right font-semibold text-slate-600 dark:text-[#F5F5F7]">${star}★</span>
                <div class="flex-1 h-2 rounded-full bg-black/[0.09] dark:bg-white/10 overflow-hidden">
                    <div class="h-full bg-amber-400 rounded-full" style="width:${pct}%"></div>
                </div>
                <span class="w-6 text-[#3F3F4A] dark:text-[#9A9AA6]">${n}</span>
            </div>`;
    }).join("");

    const reviewsHtml = reviews.length
        ? reviews.map((r) => {
            const dateStr = r.created_at ? String(r.created_at).slice(0, 10) : "";
            const author = r.author_name || r.author || "Verified Buyer";
            const comment = r.comment || r.text || "";
            return `
                <div class="bg-[#EFEFF2]/50 dark:bg-[#1B1B21] p-3 rounded-xl text-xs space-y-1.5">
                    <div class="flex items-start justify-between gap-2">
                        <div class="flex flex-wrap items-center gap-1.5">
                            <span class="font-bold text-[#111114] dark:text-white">${escapeHTML(author)}</span>
                            ${r.verified_purchase ? `<span class="px-1.5 py-0.5 rounded-full bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E] text-[10px] font-bold">Verified Purchase</span>` : ""}
                            ${dateStr ? `<span class="text-[10px] text-[#3F3F4A] dark:text-[#9A9AA6]">${escapeHTML(dateStr)}</span>` : ""}
                        </div>
                        <div class="flex items-center gap-2 shrink-0">
                            <span class="text-amber-400 font-bold">${renderStars(r.rating)}</span>
                            ${r.can_delete ? `<button type="button" onclick="handleDeleteReview(${r.id}, ${productId})" class="text-[10px] font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer">Delete</button>` : ""}
                        </div>
                    </div>
                    <p class="text-slate-700 dark:text-[#F5F5F7]/90 leading-relaxed">${escapeHTML(comment)}</p>
                    ${r.image_url ? `<a href="${escapeHTML(r.image_url)}" target="_blank" rel="noopener" class="inline-block pt-1"><img src="${escapeHTML(r.image_url)}" alt="Review photo" class="w-16 h-16 object-cover rounded-lg border border-black/[0.09] dark:border-white/[0.08] hover:opacity-90 transition"></a>` : ""}
                </div>`;
        }).join("")
        : `<p class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6]">No reviews yet.</p>`;

    const formHtml = data.can_review
        ? `
            <form onsubmit="handleAddReview(event, ${productId})" class="space-y-2.5 pt-3 border-t border-black/[0.09] dark:border-white/[0.08]">
                <div class="flex items-center justify-between">
                    <span class="text-xs font-bold text-[#111114] dark:text-white">${existingMine ? "Edit Your Review" : "Write a Verified Review"}</span>
                    <div class="flex items-center gap-0.5" role="radiogroup" aria-label="Star rating">
                        <input type="hidden" id="rev-rating" value="${selectedReviewRating}">
                        ${[1, 2, 3, 4, 5].map((s) => `
                            <button type="button" data-star="${s}" onclick="setReviewRating(${s})" class="rev-star-btn text-lg leading-none cursor-pointer ${s <= selectedReviewRating ? "text-amber-400" : "text-slate-300 dark:text-white/20"}">★</button>`).join("")}
                    </div>
                </div>
                <textarea id="rev-text" required maxlength="1000" rows="2" placeholder="Share your experience with this product..." class="w-full px-3 py-2 rounded-lg bg-[#EFEFF2]/70 dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] text-xs outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">${escapeHTML(existingMine ? (existingMine.comment || existingMine.text || "") : "")}</textarea>
                <div class="flex flex-wrap items-center justify-between gap-2">
                    <input id="rev-photo" type="file" accept="image/png,image/jpeg,image/webp" class="text-[11px] text-slate-600 dark:text-[#9A9AA6] max-w-[210px] file:mr-2 file:py-1 file:px-2.5 file:rounded-lg file:border-0 file:text-[11px] file:font-semibold file:bg-black/[0.06] dark:file:bg-[#162036] file:text-[#111114] dark:file:text-[#7FB0FA] file:cursor-pointer">
                    <button type="submit" class="px-4 py-1.5 rounded-lg btn-wine text-xs font-semibold cursor-pointer">${existingMine ? "Update Review" : "Submit Review"}</button>
                </div>
            </form>`
        : `<div class="mt-2 p-2.5 rounded-lg bg-[#EFEFF2]/50 dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] text-[11px] text-slate-600 dark:text-[#9A9AA6]">${escapeHTML(data.can_review_reason || "Only verified buyers can post a review.")}</div>`;

    wrap.innerHTML = `
        <div class="flex flex-col sm:flex-row gap-4 items-start sm:items-center mb-3">
            <div class="text-center shrink-0 min-w-[72px]">
                <div class="text-2xl font-extrabold text-[#111114] dark:text-white tabular-nums">${count > 0 ? avg.toFixed(1) : "—"}</div>
                <div class="text-xs text-amber-400">${count > 0 ? renderStars(avg) : "☆☆☆☆☆"}</div>
                <div class="text-[10px] text-[#3F3F4A] dark:text-[#9A9AA6]">${count} ${count === 1 ? "review" : "reviews"}</div>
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
        if (wrap) wrap.innerHTML = `<p class="text-xs text-red-600 dark:text-red-400">${escapeHTML(err.message)}</p>`;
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
        showToast("Saved to Wishlist");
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
            <div class="bg-white dark:bg-[#131317] rounded-2xl border border-black/[0.09] dark:border-white/[0.08] p-12 text-center">
                <div class="mb-3"><svg class="w-9 h-9 mx-auto text-[#3F3F4A] dark:text-[#9A9AA6]" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"/></svg></div>
                <h2 class="text-lg font-bold text-[#111114] dark:text-white">Your wishlist is empty</h2>
                <button onclick="navigate('home')" class="mt-4 btn-wine font-semibold px-6 py-2.5 rounded-full cursor-pointer">Browse Products</button>
            </div>`;
        return;
    }

    el.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 sm:gap-6">` +
        state.wishlist.map((id) => {
            const p = getProduct(id);
            if (!p) return "";
            const stockBadge = getStockBadge(p.stock) || `<span class="inline-block px-2 py-0.5 rounded-full bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E] text-[10px] font-bold">In Stock</span>`;
            const ratingHtml = Number(p.review_count || 0) > 0
                ? `<span class="text-xs text-amber-500 dark:text-amber-400 font-semibold">★ ${Number(p.avg_rating || 0).toFixed(1)}</span>`
                : "";
            return `
                <div class="bg-white dark:bg-[#131317] rounded-2xl border border-black/[0.09] dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/25 shadow-sm transition overflow-hidden flex flex-col">
                    <div class="w-full aspect-[4/3] bg-[#EFEFF2] dark:bg-[#1B1B21] p-3 flex items-center justify-center cursor-pointer" onclick="openProductModal(${p.id})">
                        <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-contain">
                    </div>
                    <div class="p-4 flex flex-col flex-grow justify-between gap-3">
                        <div>
                            <div class="flex items-center justify-between gap-2 mb-1">
                                <span class="text-[11px] font-bold uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6] truncate">${escapeHTML(p.brand || p.category)}</span>
                                ${ratingHtml}
                            </div>
                            <h3 class="font-bold text-sm text-[#111114] dark:text-white line-clamp-2 cursor-pointer" onclick="openProductModal(${p.id})">${escapeHTML(p.name)}</h3>
                            <div class="flex items-center justify-between gap-2 mt-2">
                                <div class="font-extrabold text-[#2563EB] dark:text-[#8AB4F8] tabular-nums">${formatINR(p.price)}</div>
                                ${stockBadge}
                            </div>
                        </div>
                        <div class="flex gap-2">
                            <button onclick="addToCart(${p.id}); toggleWishlist(${p.id});" class="flex-1 min-h-[40px] btn-wine text-xs font-semibold py-2 rounded-full cursor-pointer">Move to Cart</button>
                            <button onclick="toggleWishlist(${p.id})" class="min-h-[40px] px-3.5 py-2 border border-red-500/25 rounded-full text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-red-500/10 cursor-pointer">Remove</button>
                        </div>
                    </div>
                </div>`;
        }).join("") + `</div>`;
}

// Keep active Chart.js instances synchronized when Light/Dark mode is toggled live
window.addEventListener("shopease:themechange", () => {
    const isDark = document.documentElement.classList.contains("dark");
    const textColor = isDark ? "#F5F5F7" : "#111114";
    const gridColor = isDark ? "rgba(255,255,255,0.08)" : "rgba(12,12,16,0.08)";
    if (stageChartInstance) {
        stageChartInstance.data.datasets[0].borderColor = isDark ? "#131317" : "#FFFFFF";
        stageChartInstance.data.datasets[0].borderWidth = isDark ? 2 : 1;
        stageChartInstance.options.plugins.legend.labels.color = textColor;
        stageChartInstance.update();
    }
    if (topProductsChartInstance) {
        topProductsChartInstance.data.datasets[0].backgroundColor = isDark ? "#8AB4F8" : "#2563EB";
        topProductsChartInstance.data.datasets[0].borderColor = isDark ? "#8AB4F8" : "#2563EB";
        topProductsChartInstance.data.datasets[0].borderWidth = 0;
        topProductsChartInstance.options.scales.x.ticks.color = textColor;
        topProductsChartInstance.options.scales.x.grid.color = gridColor;
        topProductsChartInstance.options.scales.y.ticks.color = textColor;
        topProductsChartInstance.update();
    }
});
