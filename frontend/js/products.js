import { api } from "./api.js";
import { addToCart } from "./cart.js";
import { config, getProduct, saveLocalState, state } from "./state.js";
import { escapeHTML, formatINR, showToast } from "./ui.js";
import { buildSearchUrl, syncSearchUrl, syncUrl } from "./router.js";

let stageChartInstance = null;
let topProductsChartInstance = null;

export async function loadProducts() {
    renderSkeletons(false);
    const wakeTimer = setTimeout(() => {
        renderSkeletons(true);
    }, 3000);

    try {
        state.products = await api("/api/products");
        clearTimeout(wakeTimer);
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
                <div class="bg-white dark:bg-[#111827] rounded-2xl border border-[#EF4444]/40 p-10 text-center">
                    <div class="text-3xl mb-2">⚠️</div>
                    <h3 class="text-base font-bold text-slate-900 dark:text-white">Unable to load products</h3>
                    <p class="text-xs text-slate-500 dark:text-slate-400 mt-1 mb-4">${escapeHTML(err.message || "The server may still be waking up. Please try again.")}</p>
                    <button onclick="loadProducts()" class="btn-primary text-xs font-bold px-5 py-2.5 rounded-full cursor-pointer">Retry</button>
                </div>`;
        }
        throw err;
    }
}

function renderSkeletons(showWakeMessage = false) {
    const grid = document.getElementById("product-grid");
    if (!grid) return;
    const isList = state.viewMode === "list";
    const notice = showWakeMessage
        ? `<div class="col-span-full bg-indigo-50 dark:bg-indigo-950/40 border border-indigo-200 dark:border-indigo-800/70 text-indigo-700 dark:text-indigo-300 rounded-xl px-4 py-2.5 text-xs font-semibold flex items-center gap-2 mb-3">
                <span class="inline-block w-2 h-2 rounded-full bg-indigo-500 animate-pulse"></span>
                <span>Waking up server... First load on free hosting can take up to 50 seconds.</span>
           </div>`
        : "";
    if (isList) {
        grid.className = "space-y-4";
        grid.innerHTML = notice + [1, 2, 3].map(() => `
            <div class="card-surface p-4 flex flex-col sm:flex-row gap-4">
                <div class="w-full sm:w-[210px] aspect-[4/5] sm:aspect-square rounded-xl skeleton-shimmer shrink-0"></div>
                <div class="flex-1 space-y-3 py-1">
                    <div class="h-3 w-24 rounded skeleton-shimmer"></div>
                    <div class="h-5 w-3/4 rounded skeleton-shimmer"></div>
                    <div class="h-3 w-1/3 rounded skeleton-shimmer"></div>
                    <div class="h-9 w-36 rounded-[10px] skeleton-shimmer mt-6"></div>
                </div>
            </div>`).join("");
    } else {
        grid.className = "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5";
        grid.innerHTML = notice + [1, 2, 3, 4, 5, 6].map(() => `
            <div class="card-surface overflow-hidden">
                <div class="aspect-[4/5] w-full skeleton-shimmer"></div>
                <div class="p-4 space-y-2.5">
                    <div class="h-3 w-20 rounded skeleton-shimmer"></div>
                    <div class="h-4 w-5/6 rounded skeleton-shimmer"></div>
                    <div class="h-5 w-24 rounded skeleton-shimmer mt-1"></div>
                    <div class="h-9 w-full rounded-[10px] skeleton-shimmer mt-2"></div>
                </div>
            </div>`).join("");
    }
}

function renderHeroFeatured() {
    const el = document.getElementById("hero-featured-card");
    if (!el || state.products.length === 0) return;
    const p = [...state.products].sort((a, b) => b.rating - a.rating)[0];
    const discountPct = p.mrp > p.price ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
    const specLine = (p.specs && p.specs.length) ? p.specs.slice(0, 2).join(" • ") : p.category;
    el.innerHTML = `
            <div class="flex items-center justify-between mb-2">
                <span class="text-[11px] font-bold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">✦ Featured Pick</span>
                <span class="text-[11px] font-semibold text-emerald-600 dark:text-emerald-400">★ ${p.rating} (${p.reviews})</span>
            </div>
            <div class="flex items-center gap-3 my-auto">
                <div onclick="openProductModal(${p.id})" class="w-24 h-24 rounded-xl product-img-frame shrink-0 cursor-pointer">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-cover">
                </div>
                <div class="min-w-0 flex-1">
                    <div class="text-[11px] text-slate-500 dark:text-slate-400 font-semibold">${escapeHTML(p.brand || "ShopEase")}</div>
                    <h3 onclick="openProductModal(${p.id})" class="font-display text-sm font-bold text-slate-900 dark:text-white truncate cursor-pointer hover:text-indigo-600 dark:hover:text-indigo-400">${escapeHTML(p.name)}</h3>
                    <p class="text-[11px] text-slate-500 dark:text-slate-400 truncate mt-0.5">${escapeHTML(specLine)}</p>
                    <div class="flex items-baseline gap-2 mt-1 tabular-nums">
                        <span class="font-display text-base font-extrabold text-slate-900 dark:text-white">${formatINR(p.price)}</span>
                        ${discountPct > 0 ? `<span class="text-[10px] font-bold px-1.5 py-0.5 rounded-full bg-indigo-600 text-white">${discountPct}% OFF</span>` : ""}
                    </div>
                    <div class="text-[11px] text-emerald-600 dark:text-emerald-400 font-semibold mt-0.5">${p.price >= 499 ? "FREE Delivery" : "Fast Dispatch"}</div>
                </div>
            </div>
        <button onclick="addToCart(${p.id})" class="mt-3 w-full btn-primary text-xs font-bold py-2 rounded-full cursor-pointer">Quick Add to Cart</button>`;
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
        <h2 class="text-base font-extrabold text-slate-900 dark:text-white mb-3">Recently Viewed</h2>
        <div class="flex gap-3 overflow-x-auto no-scrollbar pb-2">
            ${items.map((p) => `
                <div onclick="openProductModal(${p.id})" class="min-w-[180px] max-w-[180px] bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-xl p-2.5 cursor-pointer hover:border-indigo-500 transition shrink-0">
                    <div class="bg-[#F1F5F9] rounded-lg h-28 overflow-hidden mb-2">
                        <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-cover">
                    </div>
                    <div class="text-xs font-bold text-slate-900 dark:text-white truncate">${escapeHTML(p.name)}</div>
                    <div class="text-xs font-extrabold text-indigo-600 dark:text-indigo-400 mt-0.5 tabular-nums">${formatINR(p.price)}</div>
                </div>`).join("")}
        </div>`;
}

function getStockBadge(stock) {
    const qty = Number(stock ?? 15);
    if (qty <= 0) {
        return `<span class="inline-block px-2 py-0.5 rounded-full bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300 border border-red-200 dark:border-red-900/60 text-[10px] font-bold">Out of Stock</span>`;
    }
    if (qty <= 5) {
        return `<span class="inline-block px-2 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 text-[10px] font-bold">Only ${qty} left</span>`;
    }
    return "";
}

export function openAdminModal() {
    if (state.user?.role !== "admin") {
        showToast("Admin access required");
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
    if (state.user?.role !== "admin") {
        showToast("Admin access required");
        return;
    }
    const p = getProduct(id);
    if (!p) return;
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
    if (state.user?.role !== "admin") {
        showToast("Admin access required");
        return;
    }
    const p = getProduct(id);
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

export async function renderAdminDashboard() {
    const el = document.getElementById("admin-dashboard-content");
    if (!el) return;

    if (state.user?.role !== "admin") {
        el.innerHTML = `
            <div class="bg-white dark:bg-[#111827] rounded-2xl border border-slate-200 dark:border-slate-800 p-10 text-center max-w-lg mx-auto">
                <div class="text-4xl mb-3">🛡️</div>
                <h2 class="text-lg font-extrabold text-slate-900 dark:text-white">Admin access required</h2>
                <p class="text-sm text-slate-500 dark:text-slate-400 mt-1 mb-5">Sign in with an administrator account to manage inventory, stock levels, and store metrics.</p>
                ${config.demoAdminEnabled ? `
                <button onclick="loginDemoAdmin().then(() => renderAdminDashboard())" class="btn-primary font-bold px-6 py-2.5 rounded-full text-sm cursor-pointer">
                    🛡️ 1-Click Demo Admin Login
                </button>` : `
                <button onclick="switchAuthTab('login'); openAuthModal();" class="btn-primary font-bold px-6 py-2.5 rounded-full text-sm cursor-pointer">
                    Sign In as Admin
                </button>`}
            </div>`;
        return;
    }

    el.innerHTML = `<div class="text-sm text-slate-500 py-6">Loading store analytics...</div>`;

    try {
        const analytics = await api("/api/admin/analytics");
        const rowsHtml = state.products.map((p) => {
            const stock = p.stock ?? 15;
            const stockBadge = stock <= 0
                ? `<span class="px-2.5 py-0.5 rounded-full bg-red-50 dark:bg-red-950/60 text-red-600 dark:text-red-400 text-[11px] font-bold">Out of Stock</span>`
                : stock <= 5
                    ? `<span class="px-2.5 py-0.5 rounded-full bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 border border-amber-200 dark:border-amber-900/60 text-[11px] font-bold">${stock} left</span>`
                    : `<span class="px-2.5 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 text-[11px] font-bold">${stock} in stock</span>`;
            return `
                <tr class="border-t border-slate-200 dark:border-slate-800 hover:bg-[#F1F5F9]/30 dark:hover:bg-[#1E293B]/60 transition">
                    <td class="px-4 py-3">
                        <div class="flex items-center gap-3">
                            <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-10 h-10 rounded-lg object-cover bg-[#F1F5F9] shrink-0">
                            <div class="min-w-0">
                                <div class="font-bold text-slate-900 dark:text-white truncate max-w-[220px]">${escapeHTML(p.name)}</div>
                                <div class="text-[11px] text-slate-500 dark:text-slate-400">${escapeHTML(p.brand || "ShopEase")}</div>
                            </div>
                        </div>
                    </td>
                    <td class="px-4 py-3 text-xs text-slate-600 dark:text-[#F1F5F9] whitespace-nowrap">${escapeHTML(p.category)}</td>
                    <td class="px-4 py-3 font-bold text-slate-900 dark:text-white tabular-nums whitespace-nowrap">${formatINR(p.price)}</td>
                    <td class="px-4 py-3 whitespace-nowrap">${stockBadge}</td>
                    <td class="px-4 py-3 text-right whitespace-nowrap">
                        <div class="inline-flex items-center gap-2">
                            <button onclick="openEditProductModal(${p.id})" class="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs font-semibold text-slate-800 dark:text-slate-100 cursor-pointer">Edit</button>
                            <button onclick="deleteProduct(${p.id})" class="px-3 py-1 rounded-lg border border-[#EF4444]/40 text-xs font-semibold text-red-600 dark:text-red-400 hover:bg-[#EF4444]/10 cursor-pointer">Delete</button>
                        </div>
                    </td>
                </tr>`;
        }).join("");

        el.innerHTML = `
            <div class="grid grid-cols-2 lg:grid-cols-4 gap-4 mb-6">
                <div class="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
                    <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Total Revenue</div>
                    <div class="text-2xl font-extrabold text-emerald-600 dark:text-emerald-400 mt-1 tabular-nums">${formatINR(analytics.totalRevenue)}</div>
                </div>
                <div class="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
                    <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Total Orders</div>
                    <div class="text-2xl font-extrabold text-slate-900 dark:text-white mt-1 tabular-nums">${analytics.totalOrders}</div>
                </div>
                <div class="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
                    <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Avg Order Value</div>
                    <div class="text-2xl font-extrabold text-[#6366F1] mt-1 tabular-nums">${formatINR(analytics.averageOrderValue)}</div>
                </div>
                <div class="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
                    <div class="text-xs font-semibold uppercase tracking-wider text-slate-500 dark:text-slate-400">Low Stock Alerts</div>
                    <div class="text-2xl font-extrabold ${analytics.lowStockCount > 0 ? "text-[#F59E0B]" : "text-emerald-600 dark:text-emerald-400"} mt-1 tabular-nums">${analytics.lowStockCount}</div>
                </div>
            </div>

            <div class="grid grid-cols-1 lg:grid-cols-2 gap-4 mb-6">
                <div class="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
                    <h3 class="text-sm font-extrabold text-slate-900 dark:text-white mb-3">Orders by Stage</h3>
                    <div class="h-56 relative"><canvas id="chart-orders-stage"></canvas></div>
                </div>
                <div class="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-5 shadow-sm">
                    <h3 class="text-sm font-extrabold text-slate-900 dark:text-white mb-3">Top Selling Products</h3>
                    <div class="h-56 relative"><canvas id="chart-top-products"></canvas></div>
                </div>
            </div>

            <div class="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl overflow-hidden shadow-sm">
                <div class="px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-2">
                    <h2 class="text-base font-extrabold text-slate-900 dark:text-white">Inventory Management (${state.products.length})</h2>
                    <button onclick="navigate('orders')" class="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer">Manage Customer Orders →</button>
                </div>
                <div class="overflow-x-auto">
                    <table class="w-full text-sm text-left">
                        <thead class="bg-slate-50 dark:bg-slate-800/70 text-[11px] uppercase tracking-wider text-slate-500 dark:text-slate-400">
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
            const textColor = isDark ? "#F1F5F9" : "#0F172A";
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
                            backgroundColor: ["#4F46E5", "#F59E0B", "#0EA5E9", "#10B981"],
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
                            backgroundColor: isDark ? "#6366F1" : "#4F46E5",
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
        el.innerHTML = `<div class="bg-white dark:bg-[#111827] rounded-2xl border border-[#EF4444]/40 p-6 text-sm text-red-600 dark:text-red-400">${escapeHTML(err.message)}</div>`;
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

export function handleSearch(val) {
    state.searchQuery = val.trim().toLowerCase();
    const desktopInput = document.getElementById("search-input");
    const mobileInput = document.getElementById("mobile-search-input");
    if (desktopInput && desktopInput.value !== val) desktopInput.value = val;
    if (mobileInput && mobileInput.value !== val) mobileInput.value = val;

    document.getElementById("clear-search-btn")?.classList.toggle("hidden", !val);
    renderSearchDropdown();
    renderProducts();
    syncSearchUrl(true);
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
            <button onclick="openProductModal(${p.id}); hideSearchDropdown();" class="w-full px-4 py-2.5 flex items-center gap-3 hover:bg-slate-50 dark:hover:bg-slate-800 text-left transition cursor-pointer border-b border-slate-100 dark:border-slate-800">
                <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-10 h-10 rounded-lg object-cover shrink-0">
                <div class="flex-1 min-w-0">
                    <div class="text-sm font-semibold text-slate-900 dark:text-white truncate">${escapeHTML(p.name)}</div>
                    <div class="text-xs text-slate-500">${escapeHTML(p.category)}</div>
                </div>
                <div class="text-sm font-bold text-indigo-600 dark:text-indigo-400">${formatINR(p.price)}</div>
            </button>`).join("") + `
            <button onclick="hideSearchDropdown(); scrollToProducts();" class="w-full px-4 py-2.5 text-xs font-bold text-indigo-600 dark:text-indigo-400 hover:bg-indigo-50 dark:hover:bg-indigo-950/60 text-center transition cursor-pointer">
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
        listBtn.className = `px-2.5 py-1.5 cursor-pointer transition ${isList ? "bg-indigo-600 text-white" : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"}`;
        gridBtn.className = `px-2.5 py-1.5 cursor-pointer transition ${!isList ? "bg-indigo-600 text-white" : "bg-white dark:bg-slate-900 text-slate-700 dark:text-slate-200"}`;
    }
    renderProducts();
}

export function toggleMobileFilters() {
    document.getElementById("filter-sidebar")?.classList.toggle("hidden");
}

export function toggleDeliveryFilter(days, checked) {
    if (checked) {
        state.maxDeliveryDays = state.maxDeliveryDays ? Math.min(state.maxDeliveryDays, days) : days;
    } else {
        const tom = document.getElementById("filter-tomorrow")?.checked;
        const two = document.getElementById("filter-twodays")?.checked;
        state.maxDeliveryDays = tom ? 1 : (two ? 2 : null);
    }
    renderProducts();
}

export function toggleFreeShipping(checked) {
    state.freeShippingOnly = checked;
    renderProducts();
}

export function setMinRating(rating) {
    state.minRating = rating;
    renderProducts();
}

export function setMinDiscount(pct) {
    state.minDiscount = state.minDiscount === pct ? 0 : pct;
    document.querySelectorAll(".discount-filter-btn").forEach((btn) => {
        const active = Number(btn.dataset.discount) === state.minDiscount;
        btn.classList.toggle("bg-[#4F46E5]", active);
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
    const minVal = Number(document.getElementById("min-price-input")?.value || 0);
    const maxVal = Number(document.getElementById("max-price-input")?.value || 6000);
    state.minPrice = Math.max(0, minVal);
    state.maxPrice = Math.max(state.minPrice, maxVal || 6000);
    const rangeEl = document.getElementById("price-range");
    const labelEl = document.getElementById("price-range-label");
    if (rangeEl) rangeEl.value = Math.min(6000, state.maxPrice);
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
        <label class="flex items-center gap-2 text-slate-800 dark:text-slate-100 cursor-pointer">
            <input type="checkbox" ${state.selectedBrands.includes(b) ? "checked" : ""} onchange="toggleBrand('${escapeHTML(b)}', this.checked)" class="accent-[#4F46E5] rounded">
            <span>${escapeHTML(b)}</span>
        </label>
    `).join("") + (brands.length > 6 ? `
        <button onclick="toggleShowAllBrands()" class="text-[11px] font-bold text-indigo-600 dark:text-indigo-400 hover:underline mt-1 cursor-pointer">
            ${state.showAllBrands ? "See less" : `See more (${brands.length - 6})`}
        </button>` : "");
}

export function resetFilters() {
    state.category = "All";
    state.minPrice = 0;
    state.maxPrice = 6000;
    state.minRating = 0;
    state.minDiscount = 0;
    state.selectedBrands = [];
    state.narrowTag = null;
    state.maxDeliveryDays = null;
    state.freeShippingOnly = false;
    state.sort = "featured";
    const sel = document.getElementById("header-cat-select");
    const rangeEl = document.getElementById("price-range");
    const labelEl = document.getElementById("price-range-label");
    const sortEl = document.getElementById("sort-select");
    const free = document.getElementById("filter-freeship");
    const minIn = document.getElementById("min-price-input");
    const maxIn = document.getElementById("max-price-input");
    if (sel) sel.value = "All";
    if (rangeEl) rangeEl.value = 6000;
    if (labelEl) labelEl.textContent = "₹6,000";
    if (sortEl) sortEl.value = "featured";
    if (free) free.checked = false;
    if (minIn) minIn.value = "";
    if (maxIn) maxIn.value = "";
    document.querySelectorAll(".discount-filter-btn").forEach((b) => b.classList.remove("bg-[#4F46E5]", "text-white", "font-bold"));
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
        return `<button onclick="setCategory('${escapeHTML(cat)}')" class="px-4 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition cursor-pointer ${
            active
                ? "bg-indigo-600 text-white shadow-xs"
                : "bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-300 hover:bg-slate-200 dark:hover:bg-slate-700"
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
        <button onclick="handleSearch('${escapeHTML(t)}')" class="px-2.5 py-1 rounded-full border border-slate-200 dark:border-slate-700 bg-[#F1F5F9]/60 dark:bg-[#0F172A] hover:bg-[#312E81] hover:text-white text-xs font-medium transition cursor-pointer">
            ${escapeHTML(t)}
        </button>`).join("");
}

function renderActiveFilterChips() {
    const el = document.getElementById("active-filter-chips");
    if (!el) return;
    const chips = [];
    if (state.category !== "All") chips.push({ label: state.category, clear: "setCategory('All')" });
    if (state.minRating > 0) chips.push({ label: `${state.minRating}★ & Up`, clear: "setMinRating(0)" });
    if (state.minDiscount > 0) chips.push({ label: `${state.minDiscount}%+ Off`, clear: `setMinDiscount(${state.minDiscount})` });
    if (state.freeShippingOnly) chips.push({ label: "Free Shipping", clear: "toggleFreeShipping(false)" });
    if (state.narrowTag) chips.push({ label: state.narrowTag, clear: `toggleNarrowTag('${escapeHTML(state.narrowTag)}')` });
    state.selectedBrands.forEach((b) => chips.push({ label: b, clear: `toggleBrand('${escapeHTML(b)}', false)` }));

    el.innerHTML = chips.map((c) => `
        <button onclick="${c.clear}" class="inline-flex items-center gap-1 px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[11px] font-semibold cursor-pointer">
            <span>${escapeHTML(c.label)}</span><span>×</span>
        </button>`).join("");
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
        <div class="bg-white dark:bg-[#111827] border border-slate-200 dark:border-slate-800 rounded-2xl p-4 shadow-sm">
            <div class="flex items-center justify-between gap-3 mb-3">
                <div class="flex items-center gap-2.5">
                    <div class="w-8 h-8 rounded-lg bg-signature text-white font-black text-sm flex items-center justify-center border border-[#4F46E5]">${escapeHTML(initial)}</div>
                    <div>
                        <div class="text-sm font-extrabold text-slate-900 dark:text-white">${escapeHTML(leadBrand)} Top Picks</div>
                        <button onclick="toggleBrand('${escapeHTML(leadBrand)}', true)" class="text-[11px] font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer">
                            Featured Collection · Shop ${escapeHTML(leadBrand)} ›
                        </button>
                    </div>
                </div>
                <div class="flex items-center gap-1.5">
                    <button onclick="scrollSpotlight(-1)" aria-label="Previous" class="w-7 h-7 rounded-full border border-slate-200 dark:border-slate-700 flex items-center justify-center text-sm hover:bg-[#312E81] hover:text-white cursor-pointer">‹</button>
                    <button onclick="scrollSpotlight(1)" aria-label="Next" class="w-7 h-7 rounded-full border border-slate-200 dark:border-slate-700 flex items-center justify-center text-sm hover:bg-[#312E81] hover:text-white cursor-pointer">›</button>
                </div>
            </div>
            <div id="spotlight-track" class="flex gap-3 overflow-x-auto no-scrollbar scroll-smooth snap-x snap-mandatory">
                ${top.map((p) => `
                    <div onclick="openProductModal(${p.id})" class="w-full md:w-[calc(50%-0.375rem)] shrink-0 snap-start flex items-center gap-3 p-2.5 rounded-xl bg-[#F1F5F9]/50 dark:bg-[#0F172A] border border-slate-200 dark:border-slate-800 hover:border-indigo-500 cursor-pointer transition">
                        <div class="w-20 h-20 rounded-lg bg-[#F1F5F9] shrink-0 overflow-hidden">
                            <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-cover">
                        </div>
                        <div class="min-w-0 flex-1">
                            <div class="text-xs font-bold text-slate-900 dark:text-white line-clamp-2">${escapeHTML(p.name)}</div>
                            <div class="text-[11px] text-amber-400 font-bold mt-0.5">★ ${p.rating} <span class="text-slate-400 font-normal">(${p.reviews})</span></div>
                            <div class="flex items-baseline gap-1.5 mt-1 tabular-nums">
                                <span class="text-sm font-extrabold text-slate-900 dark:text-white">${formatINR(p.price)}</span>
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
            <h3 class="text-sm font-extrabold text-slate-900 dark:text-white">Narrow your search</h3>
            <button onclick="scrollNarrowStrip(1)" aria-label="Scroll right" class="w-6 h-6 rounded-full border border-slate-200 dark:border-slate-700 flex items-center justify-center text-xs hover:bg-[#312E81] hover:text-white cursor-pointer">›</button>
        </div>
        <div id="narrow-track" class="flex gap-2.5 overflow-x-auto no-scrollbar scroll-smooth pb-1">
            ${pills.map((pill) => {
                const active = state.narrowTag === pill.label;
                return `
                    <button onclick="toggleNarrowTag('${escapeHTML(pill.label)}')" class="shrink-0 flex items-center gap-2 pr-3 pl-1.5 py-1 rounded-full border text-xs font-semibold transition cursor-pointer ${
                        active
                            ? "bg-[#4F46E5] border-[#4F46E5] text-white"
                            : "bg-white dark:bg-[#111827] border-slate-200 dark:border-slate-700 text-slate-800 dark:text-slate-100 hover:border-indigo-500"
                    }">
                        <img src="${pill.image}" onerror="this.src='${pill.fallback}'" class="w-6 h-6 rounded-full object-cover bg-[#F1F5F9]">
                        <span class="whitespace-nowrap">${escapeHTML(pill.label)}</span>
                    </button>`;
            }).join("")}
        </div>`;
}

export function renderProducts() {
    let list = state.products.filter((p) => {
        const discountPct = p.mrp ? Math.round(((p.mrp - p.price) / p.mrp) * 100) : 0;
        const matchCat = state.category === "All" || p.category === state.category;
        const matchPrice = p.price >= state.minPrice && p.price <= state.maxPrice;
        const matchRating = p.rating >= state.minRating;
        const matchDiscount = discountPct >= state.minDiscount;
        const matchBrand = state.selectedBrands.length === 0 || state.selectedBrands.includes(p.brand || "ShopEase");
        const matchDelivery = !state.maxDeliveryDays || (p.deliveryDays ?? 2) <= state.maxDeliveryDays;
        const matchFreeShip = !state.freeShippingOnly || p.price >= 499;
        const matchNarrow = !state.narrowTag || (p.tags || "").toLowerCase().includes(state.narrowTag.toLowerCase()) || p.category.toLowerCase() === state.narrowTag.toLowerCase();
        const matchSearch = !state.searchQuery ||
            p.name.toLowerCase().includes(state.searchQuery) ||
            p.category.toLowerCase().includes(state.searchQuery) ||
            p.description.toLowerCase().includes(state.searchQuery) ||
            (p.brand || "").toLowerCase().includes(state.searchQuery) ||
            (p.tags || "").toLowerCase().includes(state.searchQuery);
        return matchCat && matchPrice && matchRating && matchDiscount && matchBrand && matchDelivery && matchFreeShip && matchNarrow && matchSearch;
    });

    if (state.sort === "price-asc") list.sort((a, b) => a.price - b.price);
    else if (state.sort === "price-desc") list.sort((a, b) => b.price - a.price);
    else if (state.sort === "rating") list.sort((a, b) => b.rating - a.rating);
    else if (state.sort === "discount") {
        list.sort((a, b) => ((b.mrp - b.price) / (b.mrp || 1)) - ((a.mrp - a.price) / (a.mrp || 1)));
    }

    const hasActiveFilters = state.category !== "All" || state.minPrice > 0 || state.maxPrice < 6000 ||
        state.minRating > 0 || state.minDiscount > 0 || state.selectedBrands.length > 0 ||
        state.narrowTag !== null || state.maxDeliveryDays !== null ||
        state.freeShippingOnly || Boolean(state.searchQuery);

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
            ? `${rangeText} for <span class="font-bold px-1.5 py-0.5 rounded bg-indigo-600 text-white">"${escapeHTML(state.searchQuery)}"</span>`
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
    grid.className = isList ? "space-y-4" : "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-5";

    grid.innerHTML = list.map((p) => {
        const discountPct = Math.round(((p.mrp - p.price) / p.mrp) * 100);
        const isWished = state.wishlist.includes(p.id);
        const badgeText = p.badge || (discountPct >= 35 ? "Limited time deal" : "");

        if (isList) {
            const outOfStock = (p.stock ?? 15) <= 0;
            return `
                <article class="group card-surface overflow-hidden flex flex-col sm:flex-row">
                    <div class="relative w-full sm:w-[220px] aspect-[4/3] sm:aspect-square shrink-0 product-img-frame cursor-pointer" onclick="openProductModal(${p.id})">
                        <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" class="w-full h-full object-cover ${outOfStock ? "opacity-60 grayscale-[35%]" : ""}">
                        ${outOfStock ? `<div class="absolute inset-0 bg-slate-900/45 flex items-center justify-center"><span class="px-3 py-1 rounded-full bg-white text-slate-900 text-[11px] font-bold shadow">Out of Stock</span></div>` : ""}
                        ${badgeText && !outOfStock ? `<span class="absolute top-3 left-3 bg-slate-900/85 text-white text-[10px] font-bold px-2.5 py-0.5 rounded-full backdrop-blur-xs">${escapeHTML(badgeText)}</span>` : ""}
                        <button onclick="event.stopPropagation(); toggleWishlist(${p.id})" title="Save to Wishlist" class="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/95 dark:bg-slate-900/90 shadow-sm border border-slate-200/80 dark:border-slate-700 flex items-center justify-center cursor-pointer transition hover:scale-105">
                            <svg class="w-4 h-4 ${isWished ? "text-rose-500 fill-rose-500" : "text-slate-600 dark:text-slate-300"}" fill="${isWished ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"/></svg>
                        </button>
                    </div>
                    <div class="p-5 flex-1 flex flex-col justify-between gap-3">
                        <div>
                            <div class="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">${escapeHTML(p.brand || "ShopEase")} · <span class="text-slate-500 dark:text-slate-400">${escapeHTML(p.category)}</span></div>
                            <h3 onclick="openProductModal(${p.id})" class="font-display text-base sm:text-lg font-bold text-slate-900 dark:text-white hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer leading-snug mt-0.5 line-clamp-2">${escapeHTML(p.name)}</h3>
                            <div class="flex items-center gap-2 text-xs mt-1.5 flex-wrap">
                                <span class="font-semibold text-amber-500">★ ${p.rating}</span>
                                <span class="text-slate-500 dark:text-slate-400">(${p.reviews})</span>
                                ${p.boughtLabel ? `<span class="text-slate-500 dark:text-slate-400">• ${escapeHTML(p.boughtLabel)}</span>` : ""}
                                ${getStockBadge(p.stock)}
                            </div>
                            ${discountPct >= 20 ? `<span class="inline-block mt-2 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 border border-indigo-200 dark:border-indigo-800/60 text-[10px] font-bold px-2 py-0.5 rounded-full">Save ${discountPct}%</span>` : ""}
                        </div>
                        <div class="flex flex-wrap items-end justify-between gap-3 pt-2 border-t border-slate-100 dark:border-slate-800">
                            <div>
                                <div class="flex items-baseline gap-2 tabular-nums">
                                    <span class="font-display text-xl font-extrabold text-slate-900 dark:text-white">${formatINR(p.price)}</span>
                                    ${p.mrp > p.price ? `<span class="text-xs text-slate-400 line-through">${formatINR(p.mrp)}</span> <span class="text-xs font-semibold text-emerald-600 dark:text-emerald-400">(${discountPct}% off)</span>` : ""}
                                </div>
                                <div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${getDeliveryLabel(p)}</div>
                            </div>
                            <div class="flex items-center gap-2">
                                ${(() => {
                                    if (outOfStock) {
                                        return `<button disabled class="px-5 py-2.5 rounded-[10px] bg-slate-100 dark:bg-slate-800 text-slate-400 text-xs font-semibold cursor-not-allowed">Out of Stock</button>`;
                                    }
                                    const cartItem = state.cart.find((c) => c.id === p.id);
                                    if (cartItem) {
                                        return `<div class="inline-flex items-center rounded-[10px] border border-indigo-600 bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300 text-xs font-bold">
                                            <button onclick="updateQty('${escapeHTML(cartItem.key)}', -1)" class="px-3 py-2 cursor-pointer">−</button>
                                            <span class="px-2 tabular-nums">${cartItem.qty}</span>
                                            <button onclick="updateQty('${escapeHTML(cartItem.key)}', 1)" class="px-3 py-2 cursor-pointer">+</button>
                                        </div>`;
                                    }
                                    return `<button onclick="addToCart(${p.id})" class="btn-primary text-xs font-semibold px-5 py-2.5 cursor-pointer">Add to Cart</button>`;
                                })()}
                                <button onclick="openProductModal(${p.id})" class="px-4 py-2.5 rounded-[10px] border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-indigo-500 cursor-pointer">Quick View</button>
                            </div>
                        </div>
                    </div>
                </article>`;
        }

        const outOfStock = (p.stock ?? 15) <= 0;
        return `
            <article class="group card-surface overflow-hidden flex flex-col">
                <div class="relative aspect-[4/5] w-full product-img-frame cursor-pointer" onclick="openProductModal(${p.id})">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" class="w-full h-full object-cover ${outOfStock ? "opacity-60 grayscale-[35%]" : ""}">
                    ${outOfStock ? `<div class="absolute inset-0 bg-slate-900/45 flex items-center justify-center"><span class="px-3 py-1 rounded-full bg-white text-slate-900 text-[11px] font-bold shadow">Out of Stock</span></div>` : ""}
                    ${badgeText && !outOfStock ? `<span class="absolute top-3 left-3 bg-slate-900/85 text-white text-[10px] font-bold px-2.5 py-0.5 rounded-full backdrop-blur-xs">${escapeHTML(badgeText)}</span>` : ""}
                    ${!outOfStock && discountPct > 0 ? `<span class="absolute bottom-3 left-3 bg-emerald-600 text-white text-[10px] font-bold px-2 py-0.5 rounded-full shadow-xs">${discountPct}% OFF</span>` : ""}
                    <button onclick="event.stopPropagation(); toggleWishlist(${p.id})" title="Save to Wishlist" class="absolute top-3 right-3 w-8 h-8 rounded-full bg-white/95 dark:bg-slate-900/90 shadow-sm border border-slate-200/80 dark:border-slate-700 flex items-center justify-center cursor-pointer transition hover:scale-105">
                        <svg class="w-4 h-4 ${isWished ? "text-rose-500 fill-rose-500" : "text-slate-600 dark:text-slate-300"}" fill="${isWished ? "currentColor" : "none"}" stroke="currentColor" stroke-width="2" viewBox="0 0 24 24"><path stroke-linecap="round" stroke-linejoin="round" d="M21 8.25c0-2.485-2.099-4.5-4.688-4.5-1.935 0-3.597 1.126-4.312 2.733-.715-1.607-2.377-2.733-4.313-2.733C5.1 3.75 3 5.765 3 8.25c0 7.22 9 12 9 12s9-4.78 9-12Z"/></svg>
                    </button>
                </div>
                <div class="p-4 flex flex-col flex-grow justify-between gap-2.5">
                    <div>
                        <div class="flex items-center justify-between text-[11px]">
                            <span class="font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">${escapeHTML(p.category)}</span>
                            <span class="font-semibold text-amber-500">★ ${p.rating} <span class="text-slate-400 font-normal">(${p.reviews})</span></span>
                        </div>
                        <h3 onclick="openProductModal(${p.id})" class="font-display font-bold text-slate-900 dark:text-white text-sm leading-snug cursor-pointer hover:text-indigo-600 dark:hover:text-indigo-400 line-clamp-2 mt-1">${escapeHTML(p.name)}</h3>
                        <div class="mt-1">${getStockBadge(p.stock)}</div>
                    </div>
                    <div>
                        <div class="flex items-baseline gap-2 mb-1 tabular-nums">
                            <span class="font-display text-lg font-extrabold text-slate-900 dark:text-white">${formatINR(p.price)}</span>
                            ${p.mrp > p.price ? `<span class="text-xs text-slate-400 line-through">${formatINR(p.mrp)}</span>` : ""}
                        </div>
                        <div class="text-[11px] text-slate-500 dark:text-slate-400 mb-3">${getDeliveryLabel(p)}</div>
                        ${outOfStock
                            ? `<button disabled class="w-full bg-slate-100 dark:bg-slate-800 text-slate-400 text-xs font-semibold py-2.5 rounded-[10px] cursor-not-allowed">Out of Stock</button>`
                            : `<button onclick="addToCart(${p.id})" class="w-full btn-primary text-xs font-semibold py-2.5 cursor-pointer">Add to Cart</button>`}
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
        btn.classList.toggle("ring-2", active);
        btn.classList.toggle("ring-indigo-500/30", active);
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

            <div class="flex items-center justify-between gap-2 pt-1">
                ${getStockBadge(p.stock) || `<span class="inline-block px-2 py-0.5 rounded-full bg-emerald-50 dark:bg-emerald-950/60 text-emerald-600 dark:text-emerald-400 text-[10px] font-bold">In Stock (${p.stock ?? 15})</span>`}
            </div>
            <div class="flex gap-2.5 pt-2">
                ${(p.stock ?? 15) <= 0
                    ? `<button disabled class="flex-1 bg-slate-200 dark:bg-white/10 text-slate-500 dark:text-slate-400 font-semibold py-3 rounded-xl text-sm cursor-not-allowed">Out of Stock</button>`
                    : `<button onclick="addModalProductToCart(${p.id})" class="flex-1 btn-primary font-semibold py-3 rounded-xl text-sm transition cursor-pointer">Add to Cart</button>`}
                <button onclick="toggleModalWishlist(${p.id})" class="px-4 py-3 rounded-xl border border-[#E2E8F0] dark:border-white/20 text-sm font-semibold cursor-pointer">${isWished ? "❤️" : "🤍"}</button>
            </div>
        </div>`;

    document.getElementById("product-modal")?.classList.remove("hidden");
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
