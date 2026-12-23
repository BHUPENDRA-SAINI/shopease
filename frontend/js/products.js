import { api } from "./api.js";
import { addToCart } from "./cart.js";
import { config, getProduct, saveLocalState, state } from "./state.js";
import { escapeHTML, formatINR, showToast, syncFlashTimer } from "./ui.js";
import { buildSearchUrl, syncSearchUrl, syncUrl } from "./router.js";

let stageChartInstance = null;
let topProductsChartInstance = null;

function syncPriceRangeBounds() {
    const maxCatalog = state.products.length
        ? Math.max(6000, ...state.products.map((p) => Number(p.price) || 0))
        : 25000;
    const roundedMax = Math.ceil(maxCatalog / 1000) * 1000;
    const prevMax = state.catalogMaxPrice;
    state.catalogMaxPrice = roundedMax;
    if (state.maxPrice >= prevMax || state.maxPrice < 0) {
        state.maxPrice = roundedMax;
    }
    const rangeEl = document.getElementById("price-range");
    const labelEl = document.getElementById("price-range-label");
    if (rangeEl) {
        rangeEl.max = String(roundedMax);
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
    const wakeTimer = setTimeout(() => {
        renderSkeletons(true);
    }, 3000);

    try {
        state.products = await api("/api/products");
        clearTimeout(wakeTimer);
        syncPriceRangeBounds();
        loadFacets();
        renderCategories();
        renderBrandFilters();
        renderHeroFeatured();
        renderProducts();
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
    if (!el || state.products.length === 0) return;
    const p = [...state.products].sort((a, b) => b.rating - a.rating)[0];
    const discountPct = p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
    const specLine = (p.specs && p.specs.length) ? p.specs.slice(0, 2).join(" • ") : p.category;
    el.innerHTML = `
        <div class="flex items-center justify-between mb-2">
            <span class="text-[11px] font-bold uppercase tracking-wider text-[#D9B06C]">✦ ShopEase Pick</span>
            <span class="text-[11px] font-bold text-[#2ECC8B]">★ ${p.rating} (${p.reviews})</span>
        </div>
        <div class="flex items-center gap-3 my-auto">
            <div onclick="openProductModal(${p.id})" class="w-24 h-24 rounded-xl bg-[#E4E4EC] p-1.5 shrink-0 cursor-pointer overflow-hidden">
                <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-cover rounded-lg">
            </div>
            <div class="min-w-0 flex-1">
                <div class="text-[11px] text-[#9E9EB3] font-semibold">${escapeHTML(p.brand || "ShopEase")}</div>
                <h3 onclick="openProductModal(${p.id})" class="text-sm font-bold text-[#0C0C14] dark:text-white truncate cursor-pointer hover:text-[#642444]">${escapeHTML(p.name)}</h3>
                <p class="text-[11px] text-[#9E9EB3] truncate mt-0.5">${escapeHTML(specLine)}</p>
                <div class="flex items-baseline gap-2 mt-1 tabular-nums">
                    <span class="text-base font-extrabold text-[#0C0C14] dark:text-white">${formatINR(p.price)}</span>
                    ${discountPct > 0 ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded bg-[#642444] text-white">${discountPct}% OFF</span>` : ""}
                </div>
                <div class="text-[11px] text-[#2ECC8B] font-semibold mt-0.5">${p.price >= 499 ? "FREE Delivery" : "Fast Dispatch"}</div>
            </div>
        </div>
        <button onclick="addToCart(${p.id})" class="mt-3 w-full btn-wine text-xs font-bold py-2 rounded-full cursor-pointer">Quick Add to Cart</button>`;
}

export function renderRecentlyViewed() {
    const el = document.getElementById("recently-viewed-section");
    if (!el) return;
    const recentIds = JSON.parse(localStorage.getItem("shopease_recent") || "[]");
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
                    <div class="bg-[#E4E4EC] rounded-lg h-28 overflow-hidden mb-2">
                        <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-cover">
                    </div>
                    <div class="text-xs font-bold text-[#0C0C14] dark:text-white truncate">${escapeHTML(p.name)}</div>
                    <div class="text-xs font-extrabold text-[#642444] dark:text-[#D9B06C] mt-0.5 tabular-nums">${formatINR(p.price)}</div>
                </div>`).join("")}
        </div>`;
}

function getStockBadge(stock) {
    const qty = Number(stock ?? 15);
    if (qty <= 0) {
        return `<span class="inline-block px-2 py-0.5 rounded-full bg-[#E05263]/15 text-[#E05263] text-[10px] font-bold">Out of Stock</span>`;
    }
    if (qty <= 5) {
        return `<span class="inline-block px-2 py-0.5 rounded-full bg-[#E5A93B]/20 text-[#D9B06C] text-[10px] font-bold">Only ${qty} left</span>`;
    }
    return "";
}

function canManageCatalog() {
    return state.user?.role === "admin" || state.user?.role === "seller";
}

export function openAdminModal() {
    if (!canManageCatalog()) {
        showToast("Seller or admin access required");
        return;
    }
    const form = document.getElementById("admin-form");
    if (form) form.reset();
    const idEl = document.getElementById("adm-product-id");
    const stockEl = document.getElementById("adm-stock");
    const deliveryEl = document.getElementById("adm-delivery");
    const titleEl = document.getElementById("adm-modal-title");
    const subEl = document.getElementById("adm-modal-subtitle");
    const submitEl = document.getElementById("adm-submit-btn");
    if (idEl) idEl.value = "";
    if (stockEl) stockEl.value = "15";
    if (deliveryEl) deliveryEl.value = "3";
    if (titleEl) titleEl.textContent = "Add New Product";
    if (subEl) subEl.textContent = "List a custom item directly into the ShopEase catalog.";
    if (submitEl) submitEl.textContent = "Publish Product to Store";
    const previewEl = document.getElementById("adm-image-preview");
    const statusEl = document.getElementById("adm-upload-status");
    if (previewEl) previewEl.src = "https://placehold.co/120x120/e4e4ec/44142c?text=Preview";
    if (statusEl) statusEl.textContent = "Max 5MB (JPG, PNG, WebP, GIF)";
    document.getElementById("admin-modal")?.classList.remove("hidden");
}

export async function handleImageFileUpload(input) {
    const file = input?.files?.[0];
    if (!file) return;

    const previewEl = document.getElementById("adm-image-preview");
    const statusEl = document.getElementById("adm-upload-status");
    const urlInput = document.getElementById("adm-image");

    if (previewEl) {
        const reader = new FileReader();
        reader.onload = (ev) => {
            if (ev.target?.result) previewEl.src = ev.target.result;
        };
        reader.readAsDataURL(file);
    }

    if (statusEl) statusEl.textContent = "Uploading...";
    const formData = new FormData();
    formData.append("image", file);

    try {
        const res = await fetch("/api/products/upload-image", {
            method: "POST",
            credentials: "same-origin",
            body: formData
        });
        const data = await res.json().catch(() => ({}));
        if (!res.ok) throw new Error(data.error || `Upload failed (${res.status})`);

        if (urlInput) urlInput.value = data.url;
        if (previewEl) previewEl.src = data.url;
        if (statusEl) {
            statusEl.textContent = data.provider === "cloudinary" ? "Uploaded to Cloudinary" : "Saved locally";
        }
        showToast(data.provider === "cloudinary" ? "Image uploaded to Cloudinary!" : "Image uploaded!");
    } catch (err) {
        if (statusEl) statusEl.textContent = err.message;
        showToast(err.message);
    }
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
    document.getElementById("adm-product-id").value = String(p.id);
    document.getElementById("adm-name").value = p.name || "";
    document.getElementById("adm-brand").value = p.brand || "";
    document.getElementById("adm-category").value = p.category || "Electronics";
    document.getElementById("adm-price").value = p.price ?? "";
    document.getElementById("adm-mrp").value = p.mrp ?? p.price ?? "";
    document.getElementById("adm-stock").value = p.stock ?? 15;
    document.getElementById("adm-delivery").value = p.deliveryDays ?? 3;
    document.getElementById("adm-tags").value = Array.isArray(p.tags) ? p.tags.join(", ") : (p.tags || "");
    const variantsEl = document.getElementById("adm-variants");
    if (variantsEl) {
        variantsEl.value = Array.isArray(p.variants) ? p.variants.join(", ") : "";
    }
    document.getElementById("adm-image").value = p.image || "";
    const previewEl = document.getElementById("adm-image-preview");
    const statusEl = document.getElementById("adm-upload-status");
    if (previewEl) previewEl.src = p.image || p.fallback || "https://placehold.co/120x120/e4e4ec/44142c?text=Preview";
    if (statusEl) statusEl.textContent = "Upload to replace or edit URL below";
    document.getElementById("adm-desc").value = p.description || "";
    const titleEl = document.getElementById("adm-modal-title");
    const subEl = document.getElementById("adm-modal-subtitle");
    const submitEl = document.getElementById("adm-submit-btn");
    if (titleEl) titleEl.textContent = "Edit Product";
    if (subEl) subEl.textContent = `Update pricing, details, or live stock for "${p.name}".`;
    if (submitEl) submitEl.textContent = "Save Changes";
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
        renderProducts();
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

export async function renderAdminDashboard() {
    const el = document.getElementById("admin-dashboard-content");
    if (!el) return;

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
    el.innerHTML = `<div class="text-sm text-[#9E9EB3] py-6">Loading store analytics...</div>`;

    try {
        const returnsUrl = adminReturnsFilter ? `/api/returns?status=${encodeURIComponent(adminReturnsFilter)}` : "/api/returns";
        const requests = [
            api("/api/admin/analytics"),
            api("/api/seller/earnings"),
            api(returnsUrl)
        ];
        if (isAdminUser) requests.push(api("/api/admin/seller-applications"));
        const [analytics, earnings, returnItems = [], applications = []] = await Promise.all(requests);

        const visibleProducts = isAdminUser
            ? state.products
            : state.products.filter((p) => p.seller_id === state.user.id);

        const rowsHtml = visibleProducts.map((p) => {
            const stock = p.stock ?? 15;
            const stockBadge = stock <= 0
                ? `<span class="px-2.5 py-0.5 rounded-full bg-[#E05263]/15 text-[#E05263] text-[11px] font-bold">Out of Stock</span>`
                : stock <= 5
                    ? `<span class="px-2.5 py-0.5 rounded-full bg-[#E5A93B]/20 text-[#D9B06C] text-[11px] font-bold">${stock} left</span>`
                    : `<span class="px-2.5 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#2ECC8B] text-[11px] font-bold">${stock} in stock</span>`;
            return `
                <tr class="border-t border-[#D6D6E2] dark:border-white/10 hover:bg-[#E4E4EC]/30 dark:hover:bg-[#1E1E2E]/60 transition">
                    <td class="px-4 py-3">
                        <div class="flex items-center gap-3">
                            <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-10 h-10 rounded-lg object-cover bg-[#E4E4EC] shrink-0">
                            <div class="min-w-0">
                                <div class="font-bold text-[#0C0C14] dark:text-white truncate max-w-[220px]">${escapeHTML(p.name)}</div>
                                <div class="text-[11px] text-slate-500 dark:text-[#9E9EB3]">${escapeHTML(p.brand || "ShopEase")}</div>
                            </div>
                        </div>
                    </td>
                    <td class="px-4 py-3 text-xs text-slate-600 dark:text-[#E4E4EC] whitespace-nowrap">${escapeHTML(p.category)}</td>
                    <td class="px-4 py-3 font-bold text-[#0C0C14] dark:text-white tabular-nums whitespace-nowrap">${formatINR(p.price)}</td>
                    <td class="px-4 py-3 whitespace-nowrap">${stockBadge}</td>
                    <td class="px-4 py-3 text-right whitespace-nowrap">
                        <div class="inline-flex items-center gap-2">
                            <button onclick="openEditProductModal(${p.id})" class="px-3 py-1 rounded-lg border border-[#D6D6E2] dark:border-white/15 hover:border-[#642444] text-xs font-semibold text-[#0C0C14] dark:text-[#E4E4EC] cursor-pointer">Edit</button>
                            <button onclick="deleteProduct(${p.id})" class="px-3 py-1 rounded-lg border border-[#E05263]/40 text-xs font-semibold text-[#E05263] hover:bg-[#E05263]/10 cursor-pointer">Delete</button>
                        </div>
                    </td>
                </tr>`;
        }).join("");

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
                    <select id="admin-flash-duration" aria-label="Flash sale duration" class="px-2.5 py-2 rounded-lg bg-[#E4E4EC] dark:bg-[#1E1E2E] border border-[#D6D6E2] dark:border-white/15 text-xs font-semibold outline-none">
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
                                ? `<tr><td colspan="4" class="px-4 py-6 text-center text-xs text-[#9E9EB3]">No seller applications yet.</td></tr>`
                                : applications.map((a) => {
                                    const badge = a.status === "approved"
                                        ? `<span class="px-2.5 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#2ECC8B] text-[11px] font-bold">Approved</span>`
                                        : a.status === "pending"
                                            ? `<span class="px-2.5 py-0.5 rounded-full bg-[#E5A93B]/20 text-[#D9B06C] text-[11px] font-bold">Pending</span>`
                                            : `<span class="px-2.5 py-0.5 rounded-full bg-[#E05263]/15 text-[#E05263] text-[11px] font-bold">${escapeHTML(a.status)}</span>`;
                                    return `
                                    <tr class="border-t border-[#D6D6E2] dark:border-white/10">
                                        <td class="px-4 py-3"><div class="font-bold text-[#0C0C14] dark:text-white">${escapeHTML(a.store_name)}</div><div class="text-[11px] text-[#9E9EB3]">${escapeHTML(a.phone)} • ${escapeHTML(a.pickup_address)}</div></td>
                                        <td class="px-4 py-3 text-xs"><div class="font-semibold">${escapeHTML(a.user_name || "")}</div><div class="text-[#9E9EB3]">${escapeHTML(a.user_email || "")}</div></td>
                                        <td class="px-4 py-3 whitespace-nowrap">${badge}</td>
                                        <td class="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                                            ${a.status !== "approved" ? `<button onclick="approveSellerApp(${a.id})" class="px-2.5 py-1 rounded-lg bg-[#2ECC8B]/20 text-[#2ECC8B] text-xs font-bold cursor-pointer">Approve</button>` : ""}
                                            ${a.status === "pending" ? `<button onclick="rejectSellerApp(${a.id})" class="px-2.5 py-1 rounded-lg border border-[#E05263]/40 text-[#E05263] text-xs font-bold cursor-pointer">Reject</button>` : ""}
                                            ${a.status === "approved" && a.user_role !== "admin" ? `<button onclick="suspendSellerAccount(${a.id})" class="px-2.5 py-1 rounded-lg border border-[#E05263]/40 text-[#E05263] text-xs font-bold cursor-pointer">Suspend</button>` : ""}
                                        </td>
                                    </tr>`;
                                }).join("")}
                        </tbody>
                    </table>
                </div>
            </div>` : "";

        el.innerHTML = `
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-5 shadow-sm">
                    <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Total Revenue</div>
                    <div class="text-2xl font-extrabold text-[#2ECC8B] mt-1 tabular-nums">${formatINR(analytics.totalRevenue)}</div>
                </div>
                <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-5 shadow-sm">
                    <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Total Orders</div>
                    <div class="text-2xl font-extrabold text-[#0C0C14] dark:text-white mt-1 tabular-nums">${analytics.totalOrders}</div>
                </div>
                <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-5 shadow-sm">
                    <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Avg Order Value</div>
                    <div class="text-2xl font-extrabold text-[#D9B06C] mt-1 tabular-nums">${formatINR(analytics.averageOrderValue)}</div>
                </div>
                <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-5 shadow-sm">
                    <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Low Stock Alerts</div>
                    <div class="text-2xl font-extrabold ${analytics.lowStockCount > 0 ? "text-[#E5A93B]" : "text-[#2ECC8B]"} mt-1 tabular-nums">${analytics.lowStockCount}</div>
                </div>
            </div>

            <div class="grid grid-cols-2 sm:grid-cols-3 gap-3 sm:gap-4 mb-6">
                <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-4 sm:p-5 shadow-sm">
                    <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Gross Sales</div>
                    <div class="text-lg sm:text-xl font-extrabold text-[#0C0C14] dark:text-white mt-1 tabular-nums">${formatINR(earnings.gross_sales)}</div>
                </div>
                <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-4 sm:p-5 shadow-sm">
                    <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">${isAdminUser ? "Platform Fee" : `Fee (${earnings.commission_rate}%)`}</div>
                    <div class="text-lg sm:text-xl font-extrabold text-[#E5A93B] mt-1 tabular-nums">${formatINR(earnings.platform_fee)}</div>
                </div>
                <div class="col-span-2 sm:col-span-1 bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-4 sm:p-5 shadow-sm">
                    <div class="text-[11px] sm:text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">Net Payout</div>
                    <div class="text-lg sm:text-xl font-extrabold text-[#2ECC8B] mt-1 tabular-nums">${formatINR(earnings.net_payout)}</div>
                </div>
            </div>

            ${flashCardHtml}
            ${appsSectionHtml}

            <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl overflow-hidden shadow-sm mb-6">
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
                                ? `<tr><td colspan="6" class="px-4 py-6 text-center text-xs text-[#9E9EB3]">No return requests found.</td></tr>`
                                : returnItems.map((rr) => {
                                    const badge = rr.status === "refunded"
                                        ? `<span class="px-2 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#2ECC8B] text-[11px] font-bold">Refunded</span>`
                                        : rr.status === "approved"
                                            ? `<span class="px-2 py-0.5 rounded-full bg-[#642444]/20 text-[#642444] dark:text-[#D9B06C] text-[11px] font-bold">Approved</span>`
                                            : rr.status === "rejected"
                                                ? `<span class="px-2 py-0.5 rounded-full bg-[#E05263]/15 text-[#E05263] text-[11px] font-bold">Rejected</span>`
                                                : `<span class="px-2 py-0.5 rounded-full bg-[#E5A93B]/20 text-[#D9B06C] text-[11px] font-bold">Requested</span>`;
                                    return `
                                    <tr class="border-t border-[#D6D6E2] dark:border-white/10">
                                        <td class="px-4 py-3 font-bold whitespace-nowrap">${escapeHTML(rr.order_id)}</td>
                                        <td class="px-4 py-3 text-xs"><div class="font-semibold">${escapeHTML(rr.customer_name || "")}</div><div class="text-[#9E9EB3]">${escapeHTML(rr.customer_email || "")}</div></td>
                                        <td class="px-4 py-3 text-xs"><div class="font-semibold">${escapeHTML(rr.reason)}</div>${rr.details ? `<div class="text-[#9E9EB3] max-w-[200px] truncate">${escapeHTML(rr.details)}</div>` : ""}</td>
                                        <td class="px-4 py-3 font-bold tabular-nums whitespace-nowrap">${formatINR(rr.refund_amount)}</td>
                                        <td class="px-4 py-3 whitespace-nowrap">${badge}${rr.razorpay_refund_id ? `<div class="font-mono text-[10px] text-[#9E9EB3] mt-0.5">${escapeHTML(rr.razorpay_refund_id)}</div>` : ""}</td>
                                        <td class="px-4 py-3 text-right whitespace-nowrap space-x-1.5">
                                            ${rr.status === "requested" ? `<button onclick="approveReturnRequest(${rr.id})" class="px-2.5 py-1 rounded-lg bg-[#2ECC8B]/20 text-[#2ECC8B] text-xs font-bold cursor-pointer">Approve</button><button onclick="rejectReturnRequest(${rr.id})" class="px-2.5 py-1 rounded-lg border border-[#E05263]/40 text-[#E05263] text-xs font-bold cursor-pointer">Reject</button>` : ""}
                                            ${rr.status === "approved" && isAdminUser ? `<button onclick="issueRefundRequest(${rr.id})" class="px-2.5 py-1 rounded-lg btn-wine text-xs font-bold cursor-pointer">Issue Refund</button>` : ""}
                                        </td>
                                    </tr>`;
                                }).join("")}
                        </tbody>
                    </table>
                </div>
            </div>

            <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
                <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-5 shadow-sm">
                    <h3 class="text-sm font-extrabold text-[#0C0C14] dark:text-white mb-3">Orders by Stage</h3>
                    <div class="h-56 relative"><canvas id="chart-orders-stage"></canvas></div>
                </div>
                <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-5 shadow-sm">
                    <h3 class="text-sm font-extrabold text-[#0C0C14] dark:text-white mb-3">Top Selling Products</h3>
                    <div class="h-56 relative"><canvas id="chart-top-products"></canvas></div>
                </div>
            </div>

            <div class="bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl overflow-hidden shadow-sm">
                <div class="px-5 py-4 border-b border-[#D6D6E2] dark:border-white/10 flex flex-wrap items-center justify-between gap-2">
                    <h2 class="text-base font-extrabold text-[#0C0C14] dark:text-white">Inventory Management (${visibleProducts.length})</h2>
                    <button onclick="navigate('orders')" class="text-xs font-semibold text-[#642444] dark:text-[#D9B06C] hover:underline cursor-pointer">Manage Customer Orders →</button>
                </div>
                <div class="table-scroll-wrap">
                    <table class="w-full min-w-[560px] text-sm text-left">
                        <thead class="bg-[#E4E4EC]/60 dark:bg-[#1E1E2E] text-[11px] uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]">
                            <tr>
                                <th class="px-4 py-3">Product</th>
                                <th class="px-4 py-3">Category</th>
                                <th class="px-4 py-3">Price</th>
                                <th class="px-4 py-3">Stock</th>
                                <th class="px-4 py-3 text-right">Actions</th>
                            </tr>
                        </thead>
                        <tbody>${rowsHtml}</tbody>
                    </table>
                </div>
            </div>`;

        if (stageChartInstance) { stageChartInstance.destroy(); stageChartInstance = null; }
        if (topProductsChartInstance) { topProductsChartInstance.destroy(); topProductsChartInstance = null; }

        if (typeof Chart !== "undefined") {
            const isDark = document.documentElement.classList.contains("dark");
            const textColor = isDark ? "#E4E4EC" : "#0C0C14";
            const gridColor = isDark ? "rgba(228,228,236,0.08)" : "rgba(12,12,20,0.08)";

            const stageCtx = document.getElementById("chart-orders-stage")?.getContext("2d");
            if (stageCtx) {
                const stageLabels = Object.keys(analytics.ordersByStage || {});
                const stageValues = Object.values(analytics.ordersByStage || {});
                stageChartInstance = new Chart(stageCtx, {
                    type: "doughnut",
                    data: {
                        labels: stageLabels,
                        datasets: [{
                            data: stageValues,
                            backgroundColor: ["#642444", "#D9B06C", "#44142C", "#2ECC8B"],
                            borderWidth: 0
                        }]
                    },
                    options: {
                        responsive: true,
                        maintainAspectRatio: false,
                        plugins: { legend: { position: "bottom", labels: { color: textColor, font: { size: 11 } } } }
                    }
                });
            }

            const topCtx = document.getElementById("chart-top-products")?.getContext("2d");
            if (topCtx) {
                const top = analytics.topProducts || [];
                topProductsChartInstance = new Chart(topCtx, {
                    type: "bar",
                    data: {
                        labels: top.length ? top.map((p) => p.name.slice(0, 22)) : ["No sales yet"],
                        datasets: [{
                            label: "Units Sold",
                            data: top.length ? top.map((p) => p.unitsSold) : [0],
                            backgroundColor: "#642444",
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
                        plugins: { legend: { display: false } }
                    }
                });
            }
        }
    } catch (err) {
        el.innerHTML = `<div class="bg-white dark:bg-[#151522] rounded-2xl border border-[#E05263]/40 p-6 text-sm text-[#E05263]">${escapeHTML(err.message)}</div>`;
    }
}

export async function handleAddProduct(e) {
    e.preventDefault();
    const editId = (document.getElementById("adm-product-id")?.value || "").trim();
    const price = Number(document.getElementById("adm-price").value);
    const rawStock = document.getElementById("adm-stock")?.value;
    const payload = {
        name: document.getElementById("adm-name").value.trim(),
        brand: (document.getElementById("adm-brand")?.value || "").trim() || "Independent",
        category: document.getElementById("adm-category").value,
        price,
        mrp: Number(document.getElementById("adm-mrp")?.value) || price,
        stock: rawStock === "" || rawStock == null ? 15 : Math.max(0, Number(rawStock)),
        delivery_days: Number(document.getElementById("adm-delivery")?.value) || 3,
        tags: (document.getElementById("adm-tags")?.value || "").trim(),
        variants: (document.getElementById("adm-variants")?.value || "").trim(),
        image: document.getElementById("adm-image").value.trim(),
        description: document.getElementById("adm-desc").value.trim()
    };

    try {
        if (editId) {
            const updated = await api(`/api/products/${editId}`, { method: "PUT", body: JSON.stringify(payload) });
            state.products = state.products.map((p) => (p.id === updated.id ? updated : p));
            e.target.reset();
            closeAdminModal();
            renderCategories();
            renderBrandFilters();
            renderProducts();
            if (state.currentView === "admin") renderAdminDashboard();
            showToast(`"${updated.name}" updated!`);
        } else {
            const created = await api("/api/products", { method: "POST", body: JSON.stringify(payload) });
            state.products.unshift(created);
            e.target.reset();
            closeAdminModal();
            renderCategories();
            renderBrandFilters();
            renderProducts();
            if (state.currentView === "admin") renderAdminDashboard();
            showToast(`"${created.name}" published to catalog!`);
        }
    } catch (err) {
        showToast(err.message);
    }
}

let searchDebounceTimer = null;
let lastSuggestionQuery = "";

export async function loadFacets() {
    try {
        const facets = await api("/api/products/facets");
        state.facets = facets;
        const sel = document.getElementById("header-cat-select");
        if (sel && Array.isArray(facets.categories) && facets.categories.length) {
            const current = state.category || "All";
            sel.innerHTML = `<option value="All">All</option>` + facets.categories
                .map((c) => `<option value="${escapeHTML(c.name)}">${escapeHTML(c.name)} (${c.count})</option>`)
                .join("");
            sel.value = current;
        }
    } catch {
        // Non-fatal; catalog still renders from loaded products
    }
}

export function handleSearch(val) {
    state.searchQuery = val.trim().toLowerCase();
    const desktopInput = document.getElementById("search-input");
    if (desktopInput && desktopInput.value !== val) desktopInput.value = val;

    document.getElementById("clear-search-btn")?.classList.toggle("hidden", !val);
    clearTimeout(searchDebounceTimer);
    if (state.searchQuery.length < 2) {
        renderSearchDropdown([]);
    } else {
        searchDebounceTimer = setTimeout(() => {
            fetchAndRenderSuggestions(state.searchQuery);
        }, 250);
    }
    renderProducts();
    syncSearchUrl(true);
}

async function fetchAndRenderSuggestions(query) {
    lastSuggestionQuery = query;
    try {
        const matches = await api(`/api/products/suggestions?q=${encodeURIComponent(query)}`);
        if (lastSuggestionQuery === query && state.searchQuery === query) {
            renderSearchDropdown(matches);
        }
    } catch {
        renderSearchDropdown();
    }
}

export function clearSearch() {
    clearTimeout(searchDebounceTimer);
    lastSuggestionQuery = "";
    handleSearch("");
    hideSearchDropdown();
}

export function renderSearchDropdown(apiMatches = null) {
    const dropdown = document.getElementById("search-dropdown");
    if (!dropdown) return;
    const q = state.searchQuery;
    if (!q || q.length < 2) {
        dropdown.classList.add("hidden");
        return;
    }

    const matches = Array.isArray(apiMatches)
        ? apiMatches
        : state.products
            .filter((p) =>
                p.name.toLowerCase().includes(q) ||
                p.category.toLowerCase().includes(q) ||
                (p.seller_store_name || "").toLowerCase().includes(q)
            )
            .slice(0, 6);

    if (matches.length === 0) {
        dropdown.innerHTML = `<div class="p-4 text-sm text-slate-500 dark:text-[#9E9EB3] text-center">No matching products for "${escapeHTML(q)}"</div>`;
    } else {
        dropdown.innerHTML = matches.map((p) => {
            const title = p.title || p.name || "";
            return `
            <button onclick="openProductModal(${p.id}); hideSearchDropdown();" class="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-[#E4E4EC]/50 dark:hover:bg-[#1E1E2E] text-left transition cursor-pointer border-b border-[#D6D6E2] dark:border-white/10">
                <img src="${escapeHTML(p.image)}" onerror="this.src='${escapeHTML(p.fallback || "")}'" class="w-10 h-10 rounded-lg object-cover shrink-0 bg-[#E4E4EC]">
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
    state.category = cat;
    const sel = document.getElementById("header-cat-select");
    if (sel) sel.value = cat;
    renderCategories();
    renderProducts();
    syncSearchUrl();
}

export function setMaxPrice(val) {
    state.minPrice = 0;
    state.maxPrice = Number(val);
    const label = document.getElementById("price-range-label");
    if (label) label.textContent = formatINR(state.maxPrice);
    renderProducts();
}

export function setPriceBracket(min, max) {
    state.minPrice = min;
    state.maxPrice = max;
    const rangeEl = document.getElementById("price-range");
    const label = document.getElementById("price-range-label");
    if (rangeEl) rangeEl.value = max;
    if (label) label.textContent = formatINR(max);
    renderProducts();
}

export function setSort(val) {
    state.sort = val;
    const sortEl = document.getElementById("sort-select");
    if (sortEl) sortEl.value = val;
    renderProducts();
}

export function setViewMode(mode) {
    state.viewMode = mode;
    const listBtn = document.getElementById("view-btn-list");
    const gridBtn = document.getElementById("view-btn-grid");
    if (listBtn && gridBtn) {
        const isList = mode === "list";
        listBtn.className = `px-2.5 py-1 cursor-pointer ${isList ? "bg-[#642444] text-white" : "bg-white dark:bg-[#141420] text-[#0C0C14] dark:text-[#E4E4EC]"}`;
        gridBtn.className = `px-2.5 py-1 cursor-pointer ${!isList ? "bg-[#642444] text-white" : "bg-white dark:bg-[#141420] text-[#0C0C14] dark:text-[#E4E4EC]"}`;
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
    renderProducts();
}

export function toggleFreeShipping(checked) {
    state.freeShippingOnly = checked;
    renderProducts();
    syncSearchUrl(true);
}

export function toggleInStock(checked) {
    state.inStockOnly = Boolean(checked);
    renderProducts();
    syncSearchUrl(true);
}

export function filterBySeller(sellerId, storeName = "") {
    state.sellerId = sellerId ? Number(sellerId) : null;
    state.sellerStoreName = storeName || "";
    renderProducts();
    syncSearchUrl(true);
    document.getElementById("products-section")?.scrollIntoView({ behavior: "smooth" });
}

export function setMinRating(rating) {
    state.minRating = rating;
    renderProducts();
}

export function setMinDiscount(pct) {
    state.minDiscount = state.minDiscount === pct ? 0 : pct;
    document.querySelectorAll(".discount-filter-btn").forEach((btn) => {
        const active = Number(btn.dataset.discount) === state.minDiscount;
        btn.classList.toggle("bg-[#642444]", active);
        btn.classList.toggle("text-white", active);
        btn.classList.toggle("font-bold", active);
    });
    renderProducts();
}

export function toggleShowAllBrands() {
    state.showAllBrands = !state.showAllBrands;
    renderBrandFilters();
}

export function applyMinMaxInputs() {
    const cap = state.catalogMaxPrice || 25000;
    const minVal = Number(document.getElementById("min-price-input")?.value || 0);
    const maxVal = Number(document.getElementById("max-price-input")?.value || cap);
    state.minPrice = Math.max(0, minVal);
    state.maxPrice = Math.max(state.minPrice, maxVal || cap);
    const rangeEl = document.getElementById("price-range");
    const labelEl = document.getElementById("price-range-label");
    if (rangeEl) rangeEl.value = Math.min(cap, state.maxPrice);
    if (labelEl) labelEl.textContent = formatINR(state.maxPrice);
    renderProducts();
}

export function toggleNarrowTag(tag) {
    state.narrowTag = state.narrowTag === tag ? null : tag;
    renderProducts();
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
    renderProducts();
}

export function renderBrandFilters() {
    const container = document.getElementById("brand-filters");
    if (!container) return;
    const brands = [...new Set(state.products.map((p) => p.brand || "ShopEase"))].sort();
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
    const cap = state.catalogMaxPrice || 25000;
    state.category = "All";
    state.minPrice = 0;
    state.maxPrice = cap;
    state.minRating = 0;
    state.minDiscount = 0;
    state.selectedBrands = [];
    state.narrowTag = null;
    state.maxDeliveryDays = null;
    state.freeShippingOnly = false;
    state.inStockOnly = false;
    state.sellerId = null;
    state.sellerStoreName = "";
    state.sort = "featured";
    const sel = document.getElementById("header-cat-select");
    const rangeEl = document.getElementById("price-range");
    const labelEl = document.getElementById("price-range-label");
    const sortEl = document.getElementById("sort-select");
    const free = document.getElementById("filter-freeship");
    const inStockEl = document.getElementById("filter-instock");
    const minIn = document.getElementById("min-price-input");
    const maxIn = document.getElementById("max-price-input");
    if (sel) sel.value = "All";
    if (rangeEl) {
        rangeEl.max = String(cap);
        rangeEl.value = String(cap);
    }
    if (labelEl) labelEl.textContent = formatINR(cap);
    if (sortEl) sortEl.value = "featured";
    if (free) free.checked = false;
    if (inStockEl) inStockEl.checked = false;
    if (minIn) minIn.value = "";
    if (maxIn) maxIn.value = "";
    document.querySelectorAll(".discount-filter-btn").forEach((b) => b.classList.remove("bg-[#642444]", "text-white", "font-bold"));
    clearSearch();
    renderCategories();
    renderBrandFilters();
    renderProducts();
}

export function renderCategories() {
    const categories = ["All", ...new Set(state.products.map((p) => p.category))];
    const container = document.getElementById("category-pills");
    if (!container) return;
    container.innerHTML = categories.map((cat) => {
        const active = state.category === cat;
        return `<button data-category="${escapeHTML(cat)}" class="category-pill-btn px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition cursor-pointer ${
            active
                ? "bg-[#642444] text-white shadow-xs"
                : "bg-[#E4E4EC] dark:bg-[#1E1E2E] text-[#0C0C14] dark:text-[#E4E4EC] hover:bg-[#44142C]/20"
        }">${escapeHTML(cat)}</button>`;
    }).join("");
}

function getDeliveryLabel(p) {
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
    if (!el) return;
    const chips = [];
    if (state.category !== "All") chips.push({ label: state.category, action: "clear-category" });
    if (state.minRating > 0) chips.push({ label: `${state.minRating}★ & Up`, action: "clear-rating" });
    if (state.minDiscount > 0) chips.push({ label: `${state.minDiscount}%+ Off`, action: "clear-discount", val: String(state.minDiscount) });
    if (state.freeShippingOnly) chips.push({ label: "Free Shipping", action: "clear-freeship" });
    if (state.inStockOnly) chips.push({ label: "In Stock Only", action: "clear-instock" });
    if (state.minPrice > 0 || (state.catalogMaxPrice && state.maxPrice < state.catalogMaxPrice)) {
        chips.push({ label: `${formatINR(state.minPrice)}–${formatINR(state.maxPrice)}`, action: "clear-price" });
    }
    if (state.sellerId) {
        const label = state.sellerStoreName || (state.products.find((p) => p.seller_id === state.sellerId)?.seller_store_name) || `Seller #${state.sellerId}`;
        chips.push({ label: `Store: ${label}`, action: "clear-seller" });
    }
    if (state.narrowTag) chips.push({ label: state.narrowTag, action: "clear-narrow", val: state.narrowTag });
    state.selectedBrands.forEach((b) => chips.push({ label: b, action: "clear-brand", val: b }));

    el.innerHTML = chips.map((c) => `
        <button data-chip-action="${c.action}" data-chip-val="${escapeHTML(c.val || "")}" class="filter-chip-btn inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-[#44142C] text-white text-[11px] font-semibold cursor-pointer">
            <span>${escapeHTML(c.label)}</span><span>×</span>
        </button>`).join("");

    const mobCount = document.getElementById("mobile-filters-count");
    if (mobCount) {
        mobCount.textContent = String(chips.length);
        mobCount.classList.toggle("hidden", chips.length === 0);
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
                        <div class="w-20 h-20 rounded-lg bg-[#E4E4EC] shrink-0 overflow-hidden">
                            <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-cover">
                        </div>
                        <div class="min-w-0 flex-1">
                            <div class="text-xs font-bold text-[#0C0C14] dark:text-white line-clamp-2">${escapeHTML(p.name)}</div>
                            <div class="text-[11px] text-amber-400 font-bold mt-0.5">★ ${p.rating} <span class="text-slate-400 font-normal">(${p.reviews})</span></div>
                            <div class="flex items-baseline gap-1.5 mt-1 tabular-nums">
                                <span class="text-sm font-extrabold text-[#0C0C14] dark:text-white">${formatINR(p.price)}</span>
                                ${p.mrp > p.price ? `<span class="text-[11px] text-slate-400 line-through">${formatINR(p.mrp)}</span>` : ""}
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
                        <img src="${pill.image}" onerror="this.src='${pill.fallback}'" class="w-6 h-6 rounded-full object-cover bg-[#E4E4EC]">
                        <span class="whitespace-nowrap">${escapeHTML(pill.label)}</span>
                    </button>`;
            }).join("")}
        </div>`;
}

export function renderProducts() {
    const qTokens = state.searchQuery ? state.searchQuery.split(/\s+/).filter(Boolean) : [];
    const scoreMap = new Map();
    let list = state.products.filter((p) => {
        const discountPct = p.mrp ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
        const matchCat = state.category === "All" || p.category === state.category;
        const matchPrice = p.price >= state.minPrice && p.price <= state.maxPrice;
        const liveRating = Number(p.review_count || 0) > 0 ? Number(p.avg_rating || 0) : Number(p.rating || 0);
        const matchRating = state.minRating <= 0 || (Number(p.review_count || 0) > 0 ? Number(p.avg_rating || 0) >= state.minRating : liveRating >= state.minRating);
        const matchDiscount = discountPct >= state.minDiscount;
        const matchBrand = state.selectedBrands.length === 0 || state.selectedBrands.includes(p.brand || "ShopEase");
        const matchDelivery = !state.maxDeliveryDays || (p.deliveryDays ?? 2) <= state.maxDeliveryDays;
        const matchFreeShip = !state.freeShippingOnly || p.price >= 499;
        const matchInStock = !state.inStockOnly || Number(p.stock ?? 15) > 0;
        const matchSeller = !state.sellerId || p.seller_id === state.sellerId;
        const matchNarrow = !state.narrowTag || (p.tags || "").toLowerCase().includes(state.narrowTag.toLowerCase()) || p.category.toLowerCase() === state.narrowTag.toLowerCase();
        let matchSearch = true;
        if (qTokens.length > 0) {
            const nameL = p.name.toLowerCase();
            const catL = p.category.toLowerCase();
            const descL = p.description.toLowerCase();
            const brandL = (p.brand || "").toLowerCase();
            const storeL = (p.seller_store_name || "").toLowerCase();
            const tagsL = (p.tags || "").toLowerCase();
            const hay = `${nameL} ${catL} ${descL} ${brandL} ${storeL} ${tagsL}`;
            matchSearch = qTokens.every((t) => hay.includes(t));
            if (matchSearch) {
                let s = nameL.startsWith(state.searchQuery) ? 20 : 0;
                if (nameL.includes(state.searchQuery)) s += 10;
                for (const t of qTokens) {
                    if (nameL.includes(t)) s += 5;
                    if (catL.includes(t)) s += 2;
                    if (brandL.includes(t) || storeL.includes(t)) s += 2;
                    if (descL.includes(t)) s += 1;
                }
                scoreMap.set(p.id, s);
            }
        }
        return matchCat && matchPrice && matchRating && matchDiscount && matchBrand && matchDelivery && matchFreeShip && matchInStock && matchSeller && matchNarrow && matchSearch;
    });

    const effectiveSort = state.sort === "featured" && qTokens.length > 0 ? "relevance" : state.sort;
    if (effectiveSort === "relevance" && qTokens.length > 0) {
        list.sort((a, b) => (scoreMap.get(b.id) || 0) - (scoreMap.get(a.id) || 0));
    } else if (effectiveSort === "newest") {
        list.sort((a, b) => b.id - a.id);
    } else if (effectiveSort === "price_asc" || effectiveSort === "price-asc") {
        list.sort((a, b) => a.price - b.price);
    } else if (effectiveSort === "price_desc" || effectiveSort === "price-desc") {
        list.sort((a, b) => b.price - a.price);
    } else if (effectiveSort === "rating_desc" || effectiveSort === "rating") {
        list.sort((a, b) => (Number(b.avg_rating || 0) - Number(a.avg_rating || 0)) || (Number(b.review_count || 0) - Number(a.review_count || 0)) || (b.rating - a.rating));
    } else if (effectiveSort === "discount") {
        list.sort((a, b) => ((b.mrp - b.price) / (b.mrp || 1)) - ((a.mrp - a.price) / (a.mrp || 1)));
    }

    const hasActiveFilters = state.category !== "All" || state.minPrice > 0 || state.maxPrice < (state.catalogMaxPrice || 25000) ||
        state.minRating > 0 || state.minDiscount > 0 || state.selectedBrands.length > 0 ||
        state.narrowTag !== null || state.maxDeliveryDays !== null ||
        state.freeShippingOnly || state.inStockOnly || Boolean(state.sellerId) || Boolean(state.searchQuery);

    document.getElementById("clear-filters-wrap")?.classList.toggle("hidden", !hasActiveFilters);
    document.getElementById("hero-banner")?.classList.toggle("hidden", hasActiveFilters);

    const grid = document.getElementById("product-grid");
    const empty = document.getElementById("empty-products");
    const countLabel = document.getElementById("results-count");
    const headingCount = document.getElementById("results-heading-count");
    if (headingCount) headingCount.textContent = `(${list.length})`;
    if (countLabel) {
        const rangeText = list.length ? `Showing 1–${list.length} of ${state.products.length} results` : `Showing 0 of ${state.products.length} results`;
        countLabel.innerHTML = state.searchQuery
            ? `${rangeText} for <span class="font-bold px-1.5 py-0.5 rounded bg-[#44142C] text-white">"${escapeHTML(state.searchQuery)}"</span>`
            : rangeText;
    }

    renderPopularIdeas(state.products);
    renderActiveFilterChips();
    renderSpotlight(list);
    renderNarrowSearchStrip(list);
    if (!grid || !empty) return;

    if (list.length === 0) {
        grid.innerHTML = "";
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

        if (isList) {
            return `
                <article class="product-card product-list-card bg-white dark:bg-[#141420] rounded-2xl border border-[#D5D5E0] dark:border-white/10 overflow-hidden shadow-sm hover:border-[#642444] flex flex-col sm:flex-row">
                    <div class="product-list-media relative w-full sm:w-[230px] shrink-0 bg-[#E4E4EC] sm:p-3 flex items-center justify-center">
                        <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" onclick="openProductModal(${p.id})" class="w-full h-48 sm:h-48 object-cover object-center sm:rounded-xl cursor-pointer hover:scale-105 transition-transform duration-300 block">
                        ${badgeText ? `<span class="product-card-badge absolute top-2 left-2 sm:top-3 sm:left-3 bg-[#44142C] text-white text-[10px] font-bold px-2 py-0.5 sm:px-2.5 rounded-full shadow truncate">${escapeHTML(badgeText)}</span>` : ""}
                        <button onclick="toggleWishlist(${p.id})" title="Save to Wishlist" aria-label="Save to Wishlist" class="product-wish-btn press-scale absolute top-2 right-2 sm:top-3 sm:right-3 w-8 h-8 rounded-full bg-white/95 shadow-sm border border-[#0C0C14]/10 flex items-center justify-center cursor-pointer">
                            <svg class="w-4 h-4 ${isWished ? "text-[#642444] fill-[#642444]" : "text-[#44142C]"}" fill="${isWished ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"/></svg>
                        </button>
                    </div>
                    <div class="product-list-body sm:p-5 flex-1 min-w-0 flex flex-col justify-between gap-2 sm:gap-3">
                        <div class="min-w-0">
                            <div class="text-[10px] sm:text-[11px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#A1A1B5] truncate">${escapeHTML(p.brand || "ShopEase")} · ${escapeHTML(p.category)}</div>
                            <h3 onclick="openProductModal(${p.id})" class="text-sm sm:text-lg font-bold text-[#0C0C14] dark:text-white hover:text-[#642444] dark:hover:text-[#E4E4EC] cursor-pointer leading-snug mt-0.5 line-clamp-2">${escapeHTML(p.name)}</h3>
                            <div class="text-[11px] text-slate-500 dark:text-[#9E9EB3] mt-0.5 truncate">Sold by <button type="button" onclick="filterBySeller(${p.seller_id || "null"})" class="font-semibold text-[#642444] dark:text-[#D9B06C] hover:underline cursor-pointer">${escapeHTML(p.seller_store_name || "ShopEase Official")}</button></div>
                            <div class="flex items-center gap-1.5 sm:gap-2 text-[11px] sm:text-xs mt-1 flex-wrap">
                                ${renderCardRating(p, true)}
                                ${p.boughtLabel ? `<span class="hidden sm:inline text-slate-500 dark:text-[#A1A1B5]">• ${escapeHTML(p.boughtLabel)}</span>` : ""}
                                ${getStockBadge(p.stock)}
                            </div>
                            ${discountPct >= 20 ? `<span class="inline-block mt-1.5 sm:mt-2 bg-[#642444] text-white text-[10px] font-bold px-2 py-0.5 rounded">Limited time deal</span>` : ""}
                        </div>
                        <div class="product-list-price-row flex flex-col sm:flex-row sm:items-end justify-between gap-2 sm:gap-3 pt-0.5 sm:pt-1">
                            <div class="min-w-0">
                                <div class="flex items-baseline gap-1.5 sm:gap-2 flex-wrap tabular-nums">
                                    <span class="text-lg sm:text-xl font-extrabold text-[#0C0C14] dark:text-white">${formatINR(p.price)}</span>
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
                                        return `<div class="inline-flex items-center justify-center rounded-full border border-[#642444] bg-[#44142C]/20 dark:bg-[#44142C] text-xs font-bold">
                                            <button data-cart-action="dec" data-cart-key="${escapeHTML(cartItem.key)}" class="cart-action-btn px-3.5 py-2 hover:text-[#D9B06C] cursor-pointer">−</button>
                                            <span class="px-2 tabular-nums">${cartItem.qty}</span>
                                            <button data-cart-action="inc" data-cart-key="${escapeHTML(cartItem.key)}" class="cart-action-btn px-3.5 py-2 hover:text-[#D9B06C] cursor-pointer">+</button>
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
                                return `<div class="inline-flex items-center justify-center rounded-full border border-[#642444] bg-[#44142C]/20 dark:bg-[#44142C] text-xs font-bold min-h-[40px]">
                                    <button data-cart-action="dec" data-cart-key="${escapeHTML(cartItem.key)}" class="cart-action-btn px-3.5 py-1.5 hover:text-[#D9B06C] cursor-pointer">−</button>
                                    <span class="px-2 tabular-nums">${cartItem.qty}</span>
                                    <button data-cart-action="inc" data-cart-key="${escapeHTML(cartItem.key)}" class="cart-action-btn px-3.5 py-1.5 hover:text-[#D9B06C] cursor-pointer">+</button>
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
                <div class="product-grid-media relative overflow-hidden bg-[#E4E4EC] p-2 sm:p-3">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" onclick="openProductModal(${p.id})" class="w-full h-full sm:h-44 object-cover object-center rounded-xl cursor-pointer group-hover:scale-105 transition-transform duration-300 block">
                    ${badgeText ? `<span class="product-card-badge absolute top-2.5 left-2.5 sm:top-3 sm:left-3 bg-[#44142C] text-white text-[9px] sm:text-[10px] font-bold px-2 py-0.5 rounded-full truncate">${escapeHTML(badgeText)}</span>` : ""}
                    <button onclick="toggleWishlist(${p.id})" title="Save to Wishlist" aria-label="Save to Wishlist" class="press-scale absolute top-2.5 right-2.5 sm:top-3 sm:right-3 w-7 h-7 sm:w-8 sm:h-8 rounded-full bg-white/95 shadow-sm border border-[#0C0C14]/10 flex items-center justify-center cursor-pointer">
                        <svg class="w-3.5 h-3.5 sm:w-4 sm:h-4 ${isWished ? "text-[#642444] fill-[#642444]" : "text-[#44142C]"}" fill="${isWished ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"/></svg>
                    </button>
                </div>
                <div class="p-2.5 sm:p-4 flex flex-col flex-grow justify-between gap-2 min-w-0">
                    <div class="min-w-0">
                        <div class="text-[10px] sm:text-[11px] font-bold text-slate-500 dark:text-[#A1A1B5] truncate">${escapeHTML(p.brand || "ShopEase")}</div>
                        <h3 onclick="openProductModal(${p.id})" class="font-bold text-[#0C0C14] dark:text-white text-xs sm:text-sm leading-snug cursor-pointer hover:text-[#642444] line-clamp-2 mt-0.5 min-h-[2rem] sm:min-h-0">${escapeHTML(p.name)}</h3>
                        <div class="hidden sm:block text-[11px] text-slate-500 dark:text-[#9E9EB3] truncate mt-0.5">Sold by <button type="button" onclick="filterBySeller(${p.seller_id || "null"})" class="font-semibold text-[#642444] dark:text-[#D9B06C] hover:underline cursor-pointer">${escapeHTML(p.seller_store_name || "ShopEase Official")}</button></div>
                        <div class="flex items-center gap-1 text-[10px] sm:text-xs font-bold mt-1 flex-wrap">
                            ${renderCardRating(p, false)}
                            ${getStockBadge(p.stock)}
                        </div>
                    </div>
                    <div class="min-w-0">
                        <div class="flex items-baseline gap-1 sm:gap-1.5 mb-0.5 sm:mb-1 tabular-nums flex-wrap">
                            <span class="text-sm sm:text-lg font-extrabold text-[#0C0C14] dark:text-white">${formatINR(p.price)}</span>
                            ${p.mrp > p.price ? `<span class="text-[10px] sm:text-xs text-slate-400 line-through">${formatINR(p.mrp)}</span>` : ""}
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

export function openProductModal(id, preselectedVariant = null, options = {}) {
    const p = getProduct(id);
    if (!p) return;
    if (!options.skipHistory) {
        syncUrl(`/product/${id}`);
    }
    const recent = JSON.parse(localStorage.getItem("shopease_recent") || "[]").filter((rid) => rid !== id);
    recent.unshift(id);
    localStorage.setItem("shopease_recent", JSON.stringify(recent.slice(0, 6)));
    renderRecentlyViewed();
    const variants = p.variants?.length ? p.variants : ["Standard"];
    state.selectedVariant = preselectedVariant || variants[0];
    const discountPct = Math.round(((p.mrp - p.price) / p.mrp) * 100);
    const isWished = state.wishlist.includes(p.id);
    const reviews = p.reviewsList || [];

    const modalBody = document.getElementById("product-modal-body");
    if (!modalBody) return;

    modalBody.innerHTML = `
        <button type="button" onclick="closeProductModal()" aria-label="Close product view" class="press-scale sticky md:absolute top-3 right-3 float-right md:float-none z-20 mr-3 mt-3 md:mr-0 md:mt-0 w-9 h-9 rounded-full bg-white/95 dark:bg-[#1E1E2E]/95 border border-[#D6D6E2] dark:border-white/15 text-[#0C0C14] dark:text-white shadow flex items-center justify-center font-bold text-sm cursor-pointer">✕</button>
        <div class="md:grid md:grid-cols-2 -mt-12 md:mt-0">
        <div class="relative bg-[#E4E4EC] dark:bg-[#1E1E2E] flex items-center justify-center">
            <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" class="w-full h-64 sm:h-72 md:h-full max-h-[520px] object-cover">
            ${discountPct > 0 ? `<span class="absolute top-4 left-4 bg-[#642444] text-white text-xs font-bold px-3 py-1 rounded-full shadow">${discountPct}% OFF</span>` : ""}
        </div>
        <div class="p-5 sm:p-7 flex flex-col justify-between gap-4">
            <div>
                <div class="flex items-center justify-between pr-8">
                    <span class="text-xs font-bold uppercase tracking-wider text-[#642444] dark:text-[#D9B06C]">${escapeHTML(p.category)}</span>
                    <span id="modal-header-rating" class="text-xs">${Number(p.review_count || 0) > 0 ? `<span class="text-amber-400 font-semibold">★ ${Number(p.avg_rating || 0).toFixed(1)} (${p.review_count} ${p.review_count === 1 ? "review" : "reviews"})</span>` : `<span class="text-[#9E9EB3]">No reviews yet</span>`}</span>
                </div>
                <h2 class="text-2xl font-extrabold text-[#0C0C14] dark:text-white mt-1">${escapeHTML(p.name)}</h2>
                <div class="text-xs text-slate-500 dark:text-[#9E9EB3] mt-0.5">Sold by <button type="button" onclick="closeProductModal(); filterBySeller(${p.seller_id || "null"});" class="font-semibold text-[#642444] dark:text-[#D9B06C] hover:underline cursor-pointer">${escapeHTML(p.seller_store_name || "ShopEase Official")}</button></div>
                <div class="flex items-baseline gap-2.5 mt-2 tabular-nums">
                    <span class="text-2xl font-extrabold text-[#642444] dark:text-[#D9B06C]">${formatINR(p.price)}</span>
                    ${p.mrp > p.price ? `<span class="text-sm text-slate-400 line-through">${formatINR(p.mrp)}</span>` : ""}
                </div>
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

                <ul class="mt-4 grid grid-cols-2 gap-1.5 text-xs text-slate-600 dark:text-[#E4E4EC]/85">
                    ${p.specs.map((s) => `<li class="flex items-center gap-1.5"><span class="text-[#2ECC8B]">✔</span> ${escapeHTML(s)}</li>`).join("")}
                </ul>

                <div class="mt-5 pt-4 border-t border-[#D6D6E2] dark:border-white/10">
                    <h4 class="text-xs font-bold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3] mb-2">Customer Reviews</h4>
                    <div id="modal-reviews-section">
                        <p class="text-xs text-[#9E9EB3]">Loading reviews...</p>
                    </div>
                </div>
            </div>

            <div class="flex items-center justify-between gap-2 pt-1">
                ${getStockBadge(p.stock) || `<span class="inline-block px-2 py-0.5 rounded-full bg-[#2ECC8B]/15 text-[#2ECC8B] text-[10px] font-bold">In Stock (${p.stock ?? 15})</span>`}
            </div>
            <div class="flex gap-2.5 pt-2">
                ${(p.stock ?? 15) <= 0
                    ? `<button disabled class="flex-1 bg-slate-200 dark:bg-white/10 text-slate-500 dark:text-[#9E9EB3] font-semibold py-3 rounded-xl text-sm cursor-not-allowed">Out of Stock</button>`
                    : `<button onclick="addModalProductToCart(${p.id})" class="flex-1 btn-wine font-semibold py-3 rounded-xl text-sm transition cursor-pointer">Add to Cart</button>`}
                <button onclick="toggleModalWishlist(${p.id})" class="px-4 py-3 rounded-xl border border-[#D6D6E2] dark:border-white/20 text-sm font-semibold cursor-pointer">${isWished ? "❤️" : "🤍"}</button>
            </div>
        </div>
        </div>`;

    document.getElementById("product-modal")?.classList.remove("hidden");
    loadProductReviews(id);
}

export function closeProductModal(skipHistory = false) {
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
            : `<span class="text-amber-400 font-bold">★ ${avg} <span class="text-slate-400 font-normal">(${count})</span></span>`;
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
            : `<span class="text-[#9E9EB3] font-normal">No reviews yet</span>`;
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
        : `<p class="text-xs text-[#9E9EB3]">No reviews yet.</p>`;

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

    el.innerHTML = `<div class="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">` +
        state.wishlist.map((id) => {
            const p = getProduct(id);
            if (!p) return "";
            return `
                <div class="bg-white dark:bg-[#151522] rounded-2xl border border-[#D6D6E2] dark:border-white/10 overflow-hidden flex flex-col">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-48 object-cover cursor-pointer bg-[#E4E4EC]" onclick="openProductModal(${p.id})">
                    <div class="p-4 flex flex-col flex-grow justify-between gap-3">
                        <div>
                            <h3 class="font-bold text-[#0C0C14] dark:text-white">${escapeHTML(p.name)}</h3>
                            <div class="font-extrabold text-[#642444] dark:text-[#D9B06C] mt-1 tabular-nums">${formatINR(p.price)}</div>
                        </div>
                        <div class="flex gap-2">
                            <button onclick="addToCart(${p.id}); toggleWishlist(${p.id});" class="flex-1 btn-wine text-xs font-semibold py-2 rounded-full cursor-pointer">Move to Cart</button>
                            <button onclick="toggleWishlist(${p.id})" class="px-3 py-2 border border-[#E05263]/40 rounded-full text-xs font-semibold text-[#E05263] hover:bg-[#E05263]/10 cursor-pointer">Remove</button>
                        </div>
                    </div>
                </div>`;
        }).join("") + `</div>`;
}
