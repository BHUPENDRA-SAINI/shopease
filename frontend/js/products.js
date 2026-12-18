import { api } from "./api.js";
import { getProduct, saveLocalState, state } from "./state.js";
import { escapeHTML, formatINR, showToast } from "./ui.js";

export async function loadProducts() {
    state.products = await api("/api/products");
    renderCategories();
    renderProducts();
}

export function openAdminModal() {
    document.getElementById("admin-modal")?.classList.remove("hidden");
}

export function closeAdminModal() {
    document.getElementById("admin-modal")?.classList.add("hidden");
}

export async function handleAddProduct(e) {
    e.preventDefault();
    const payload = {
        name: document.getElementById("adm-name").value.trim(),
        category: document.getElementById("adm-category").value,
        price: Number(document.getElementById("adm-price").value),
        mrp: Number(document.getElementById("adm-mrp").value) || Number(document.getElementById("adm-price").value),
        image: document.getElementById("adm-image").value.trim(),
        description: document.getElementById("adm-desc").value.trim()
    };

    try {
        const created = await api("/api/products", { method: "POST", body: JSON.stringify(payload) });
        state.products.unshift(created);
        e.target.reset();
        closeAdminModal();
        renderCategories();
        renderProducts();
        showToast(`"${created.name}" saved to SQLite & published!`);
    } catch (err) {
        showToast(err.message);
    }
}

export function handleSearch(val) {
    state.searchQuery = val.trim().toLowerCase();
    const desktopInput = document.getElementById("search-input");
    const mobileInput = document.getElementById("mobile-search-input");
    if (desktopInput && desktopInput.value !== val) desktopInput.value = val;
    if (mobileInput && mobileInput.value !== val) mobileInput.value = val;

    document.getElementById("clear-search-btn")?.classList.toggle("hidden", !val);
    renderSearchDropdown();
    renderProducts();
}

export function clearSearch() {
    handleSearch("");
    hideSearchDropdown();
}

export function renderSearchDropdown() {
    const dropdown = document.getElementById("search-dropdown");
    if (!dropdown) return;
    const q = state.searchQuery;
    if (!q) {
        dropdown.classList.add("hidden");
        return;
    }

    const matches = state.products
        .filter((p) => p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q))
        .slice(0, 5);

    if (matches.length === 0) {
        dropdown.innerHTML = `<div class="p-4 text-sm text-slate-500 text-center">No matching products for "${escapeHTML(q)}"</div>`;
    } else {
        dropdown.innerHTML = matches.map((p) => `
            <button onclick="openProductModal(${p.id}); hideSearchDropdown();" class="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800 text-left transition cursor-pointer border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-10 h-10 rounded-lg object-cover shrink-0">
                <div class="flex-1 min-w-0">
                    <div class="text-sm font-semibold text-slate-900 dark:text-white truncate">${escapeHTML(p.name)}</div>
                    <div class="text-xs text-slate-500">${escapeHTML(p.category)}</div>
                </div>
                <div class="text-sm font-bold text-indigo-600 dark:text-indigo-400">${formatINR(p.price)}</div>
            </button>`).join("");
    }
    dropdown.classList.remove("hidden");
}

export function hideSearchDropdown() {
    document.getElementById("search-dropdown")?.classList.add("hidden");
}

export function setCategory(cat) {
    state.category = cat;
    renderCategories();
    renderProducts();
}

export function setMaxPrice(val) {
    state.maxPrice = Number(val);
    const label = document.getElementById("price-range-label");
    if (label) label.textContent = formatINR(state.maxPrice);
    renderProducts();
}

export function setSort(val) {
    state.sort = val;
    renderProducts();
}

export function resetFilters() {
    state.category = "All";
    state.maxPrice = 6000;
    state.sort = "featured";
    const rangeEl = document.getElementById("price-range");
    const labelEl = document.getElementById("price-range-label");
    const sortEl = document.getElementById("sort-select");
    if (rangeEl) rangeEl.value = 6000;
    if (labelEl) labelEl.textContent = "₹6,000";
    if (sortEl) sortEl.value = "featured";
    clearSearch();
    renderCategories();
    renderProducts();
}

export function renderCategories() {
    const categories = ["All", ...new Set(state.products.map((p) => p.category))];
    const container = document.getElementById("category-pills");
    if (!container) return;
    container.innerHTML = categories.map((cat) => {
        const active = state.category === cat;
        return `<button onclick="setCategory('${escapeHTML(cat)}')" class="px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition cursor-pointer ${
            active
                ? "bg-indigo-600 text-white shadow-xs"
                : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
        }">${escapeHTML(cat)}</button>`;
    }).join("");
}

export function renderProducts() {
    let list = state.products.filter((p) => {
        const matchCat = state.category === "All" || p.category === state.category;
        const matchPrice = p.price <= state.maxPrice;
        const matchSearch = !state.searchQuery ||
            p.name.toLowerCase().includes(state.searchQuery) ||
            p.category.toLowerCase().includes(state.searchQuery) ||
            p.description.toLowerCase().includes(state.searchQuery);
        return matchCat && matchPrice && matchSearch;
    });

    if (state.sort === "price-asc") list.sort((a, b) => a.price - b.price);
    else if (state.sort === "price-desc") list.sort((a, b) => b.price - a.price);
    else if (state.sort === "rating") list.sort((a, b) => b.rating - a.rating);

    const grid = document.getElementById("product-grid");
    const empty = document.getElementById("empty-products");
    const countLabel = document.getElementById("results-count");
    if (countLabel) countLabel.textContent = `Showing ${list.length} of ${state.products.length} products`;
    if (!grid || !empty) return;

    if (list.length === 0) {
        grid.innerHTML = "";
        empty.classList.remove("hidden");
        return;
    }

    empty.classList.add("hidden");
    grid.innerHTML = list.map((p) => {
        const discountPct = Math.round(((p.mrp - p.price) / p.mrp) * 100);
        const isWished = state.wishlist.includes(p.id);
        return `
            <article class="group bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xs hover:shadow-xl hover:-translate-y-1 transition-all duration-200 flex flex-col">
                <div class="relative overflow-hidden bg-slate-100 dark:bg-slate-800">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" onclick="openProductModal(${p.id})" class="w-full h-52 object-cover cursor-pointer group-hover:scale-105 transition-transform duration-300">
                    ${discountPct > 0 ? `<span class="absolute top-3 left-3 bg-emerald-600 text-white text-[11px] font-bold px-2.5 py-1 rounded-full shadow-xs">${discountPct}% OFF</span>` : ""}
                    ${p.isCustom ? `<span class="absolute bottom-3 left-3 bg-indigo-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full">NEW</span>` : ""}
                    <button onclick="toggleWishlist(${p.id})" title="Save to Wishlist" class="absolute top-3 right-3 w-9 h-9 rounded-full bg-white/90 dark:bg-slate-900/90 backdrop-blur-xs flex items-center justify-center text-base shadow-sm hover:scale-110 transition cursor-pointer">
                        ${isWished ? "❤️" : "🤍"}
                    </button>
                </div>
                <div class="p-4 flex flex-col flex-grow justify-between gap-3">
                    <div>
                        <div class="flex items-center justify-between text-xs text-slate-500 dark:text-slate-400 mb-1">
                            <span class="font-semibold text-indigo-600 dark:text-indigo-400 uppercase tracking-wider">${escapeHTML(p.category)}</span>
                            <span class="font-semibold text-amber-500">★ ${p.rating} <span class="text-slate-400 font-normal">(${p.reviews})</span></span>
                        </div>
                        <h3 onclick="openProductModal(${p.id})" class="font-bold text-slate-900 dark:text-white text-base leading-snug cursor-pointer hover:text-indigo-600 dark:hover:text-indigo-400 transition line-clamp-1">${escapeHTML(p.name)}</h3>
                        <p class="text-slate-500 dark:text-slate-400 text-xs mt-1 line-clamp-2">${escapeHTML(p.description)}</p>
                    </div>
                    <div>
                        <div class="flex items-baseline gap-2 mb-3">
                            <span class="text-lg font-extrabold text-slate-900 dark:text-white">${formatINR(p.price)}</span>
                            ${p.mrp > p.price ? `<span class="text-xs text-slate-400 line-through">${formatINR(p.mrp)}</span>` : ""}
                        </div>
                        <div class="flex gap-2">
                            <button onclick="addToCart(${p.id})" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold py-2.5 rounded-xl transition cursor-pointer">Add to Cart</button>
                            <button onclick="openProductModal(${p.id})" class="px-3.5 py-2.5 rounded-xl border border-slate-200 dark:border-slate-700 hover:bg-slate-100 dark:hover:bg-slate-800 text-xs font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer">View</button>
                        </div>
                    </div>
                </div>
            </article>`;
    }).join("");
}

export function selectVariant(variant) {
    state.selectedVariant = variant;
    document.querySelectorAll(".variant-pill").forEach((btn) => {
        const active = btn.dataset.variant === variant;
        btn.classList.toggle("border-indigo-600", active);
        btn.classList.toggle("bg-indigo-50", active);
        btn.classList.toggle("dark:bg-indigo-950/60", active);
        btn.classList.toggle("text-indigo-700", active);
        btn.classList.toggle("dark:text-indigo-300", active);
    });
}

export function openProductModal(id, preselectedVariant = null) {
    const p = getProduct(id);
    if (!p) return;
    const variants = p.variants?.length ? p.variants : ["Standard"];
    state.selectedVariant = preselectedVariant || variants[0];
    const discountPct = Math.round(((p.mrp - p.price) / p.mrp) * 100);
    const isWished = state.wishlist.includes(p.id);
    const reviews = p.reviewsList || [];

    const modalBody = document.getElementById("product-modal-body");
    if (!modalBody) return;

    modalBody.innerHTML = `
        <div class="relative bg-slate-100 dark:bg-slate-800 flex items-center justify-center">
            <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" class="w-full h-72 md:h-full max-h-[520px] object-cover">
            ${discountPct > 0 ? `<span class="absolute top-4 left-4 bg-emerald-600 text-white text-xs font-bold px-3 py-1 rounded-full">${discountPct}% OFF</span>` : ""}
        </div>
        <div class="p-6 sm:p-7 flex flex-col justify-between gap-4">
            <div>
                <div class="flex items-center justify-between pr-8">
                    <span class="text-xs font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">${escapeHTML(p.category)}</span>
                    <span class="text-xs font-semibold text-amber-500">★ ${p.rating} (${p.reviews + reviews.length} reviews)</span>
                </div>
                <h2 class="text-2xl font-extrabold text-slate-900 dark:text-white mt-1">${escapeHTML(p.name)}</h2>
                <div class="flex items-baseline gap-2.5 mt-2">
                    <span class="text-2xl font-extrabold text-indigo-600 dark:text-indigo-400">${formatINR(p.price)}</span>
                    ${p.mrp > p.price ? `<span class="text-sm text-slate-400 line-through">${formatINR(p.mrp)}</span>` : ""}
                </div>
                <p class="text-slate-600 dark:text-slate-300 text-sm mt-3 leading-relaxed">${escapeHTML(p.description)}</p>

                <div class="mt-4">
                    <div class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-2">Select Option / Size</div>
                    <div class="flex flex-wrap gap-2">
                        ${variants.map((v) => `
                            <button type="button" data-variant="${escapeHTML(v)}" onclick="selectVariant('${escapeHTML(v)}')" class="variant-pill px-3 py-1.5 rounded-lg border border-slate-300 dark:border-slate-700 text-xs font-semibold transition cursor-pointer ${v === state.selectedVariant ? "border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300" : "text-slate-700 dark:text-slate-300"}">
                                ${escapeHTML(v)}
                            </button>`).join("")}
                    </div>
                </div>

                <ul class="mt-4 grid grid-cols-2 gap-1.5 text-xs text-slate-600 dark:text-slate-300">
                    ${p.specs.map((s) => `<li class="flex items-center gap-1.5"><span class="text-emerald-500">✔</span> ${escapeHTML(s)}</li>`).join("")}
                </ul>

                <div class="mt-5 pt-4 border-t border-slate-200 dark:border-slate-800">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-400 mb-2">Customer Reviews</h4>
                    <div id="modal-reviews-list" class="space-y-2 max-h-28 overflow-y-auto custom-scroll mb-3">
                        ${reviews.length ? reviews.map((r) => `
                            <div class="bg-slate-50 dark:bg-slate-800/70 p-2.5 rounded-xl text-xs">
                                <div class="flex justify-between font-bold text-slate-800 dark:text-slate-200">
                                    <span>${escapeHTML(r.author)}</span>
                                    <span class="text-amber-500">${"★".repeat(r.rating)}</span>
                                </div>
                                <p class="text-slate-600 dark:text-slate-400 mt-0.5">${escapeHTML(r.text)}</p>
                            </div>`).join("") : `<p class="text-xs text-slate-400">No reviews yet. Be the first to review!</p>`}
                    </div>
                    <form onsubmit="handleAddReview(event, ${p.id})" class="flex gap-2">
                        <select id="rev-rating" class="px-2 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs font-bold outline-none">
                            <option value="5">5★</option>
                            <option value="4">4★</option>
                            <option value="3">3★</option>
                        </select>
                        <input id="rev-text" required placeholder="Write a quick review..." class="flex-1 px-3 py-1.5 rounded-lg bg-slate-100 dark:bg-slate-800 text-xs outline-none">
                        <button type="submit" class="px-3 py-1.5 rounded-lg bg-slate-900 dark:bg-indigo-600 text-white text-xs font-semibold cursor-pointer">Post</button>
                    </form>
                </div>
            </div>

            <div class="flex gap-2.5 pt-2">
                <button onclick="addToCart(${p.id}, state.selectedVariant); closeProductModal();" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 rounded-xl text-sm transition cursor-pointer">Add to Cart</button>
                <button onclick="toggleWishlist(${p.id}); openProductModal(${p.id}, state.selectedVariant);" class="px-4 py-3 rounded-xl border border-slate-300 dark:border-slate-700 text-sm font-semibold cursor-pointer">${isWished ? "❤️" : "🤍"}</button>
            </div>
        </div>`;

    document.getElementById("product-modal")?.classList.remove("hidden");
}

export function closeProductModal() {
    document.getElementById("product-modal")?.classList.add("hidden");
}

export async function handleAddReview(e, productId) {
    e.preventDefault();
    const rating = Number(document.getElementById("rev-rating").value);
    const text = document.getElementById("rev-text").value.trim();
    if (!text) return;

    try {
        const newReview = await api(`/api/products/${productId}/reviews`, {
            method: "POST",
            body: JSON.stringify({ rating, text })
        });
        const p = getProduct(productId);
        if (p) {
            p.reviewsList = p.reviewsList || [];
            p.reviewsList.unshift(newReview);
        }
        openProductModal(productId, state.selectedVariant);
        showToast("Review saved to database!");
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
            <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center">
                <div class="text-5xl mb-3">🤍</div>
                <h2 class="text-lg font-bold text-slate-900 dark:text-white">Your wishlist is empty</h2>
                <button onclick="navigate('home')" class="mt-4 bg-indigo-600 text-white font-semibold px-6 py-2.5 rounded-xl cursor-pointer">Browse Products</button>
            </div>`;
        return;
    }

    el.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">` +
        state.wishlist.map((id) => {
            const p = getProduct(id);
            if (!p) return "";
            return `
                <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden flex flex-col">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-48 object-cover cursor-pointer" onclick="openProductModal(${p.id})">
                    <div class="p-4 flex flex-col flex-grow justify-between gap-3">
                        <div>
                            <h3 class="font-bold text-slate-900 dark:text-white">${escapeHTML(p.name)}</h3>
                            <div class="font-extrabold text-indigo-600 dark:text-indigo-400 mt-1">${formatINR(p.price)}</div>
                        </div>
                        <div class="flex gap-2">
                            <button onclick="addToCart(${p.id}); toggleWishlist(${p.id});" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white text-xs font-semibold py-2 rounded-lg cursor-pointer">Move to Cart</button>
                            <button onclick="toggleWishlist(${p.id})" class="px-3 py-2 border border-slate-300 dark:border-slate-700 rounded-lg text-xs font-semibold text-rose-600 cursor-pointer">Remove</button>
                        </div>
                    </div>
                </div>`;
        }).join("") + `</div>`;
}
