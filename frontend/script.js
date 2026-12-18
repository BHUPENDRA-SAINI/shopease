/* =========================================================
   1. CONFIG & API HELPER
========================================================= */
const COUPONS = {
    SAVE10: { type: "percent", value: 10, minOrder: 0, label: "10% OFF" },
    WELCOME200: { type: "flat", value: 200, minOrder: 999, label: "₹200 OFF on ₹999+" },
    FLASH15: { type: "percent", value: 15, minOrder: 1499, label: "15% OFF on ₹1,499+" }
};

const ORDER_STAGES = ["Confirmed", "Packed", "Shipped", "Delivered"];

async function api(url, options = {}) {
    const res = await fetch(url, {
        credentials: "same-origin",
        headers: { "Content-Type": "application/json", ...(options.headers || {}) },
        ...options
    });
    const data = await res.json().catch(() => ({}));
    if (!res.ok) {
        throw new Error(data.error || `Request failed (${res.status})`);
    }
    return data;
}

/* =========================================================
   2. APP STATE
========================================================= */
let state = {
    products: [],
    orders: [],
    user: null,
    cart: JSON.parse(localStorage.getItem("shopease_cart") || "[]"),
    wishlist: JSON.parse(localStorage.getItem("shopease_wishlist") || "[]"),
    authTab: "login",
    coupon: null,
    searchQuery: "",
    category: "All",
    maxPrice: 6000,
    sort: "featured",
    currentView: "home",
    selectedVariant: null
};

state.cart = state.cart.map((item) => {
    if (!item.key) {
        const variant = item.variant || "Standard";
        return { ...item, variant, key: `${item.id}__${variant}` };
    }
    return item;
});

/* =========================================================
   3. HELPERS
========================================================= */
const getProduct = (id) => state.products.find((p) => p.id === id);
const formatINR = (n) => "₹" + Number(n).toLocaleString("en-IN");
const escapeHTML = (str) => String(str || "").replace(/[&<>"']/g, (m) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;"
}[m]));

function saveLocalState() {
    localStorage.setItem("shopease_cart", JSON.stringify(state.cart));
    localStorage.setItem("shopease_wishlist", JSON.stringify(state.wishlist));
    updateBadges();
}

let toastTimer;
function showToast(message) {
    const el = document.getElementById("toast");
    el.textContent = message;
    el.classList.remove("opacity-0", "translate-y-2");
    el.classList.add("opacity-100", "translate-y-0");
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
        el.classList.add("opacity-0", "translate-y-2");
        el.classList.remove("opacity-100", "translate-y-0");
    }, 2600);
}

function copyCoupon(code) {
    navigator.clipboard?.writeText(code).catch(() => {});
    showToast(`Copied coupon code: ${code}`);
}

/* =========================================================
   4. FLASH SALE TIMER & DARK MODE
========================================================= */
function startFlashTimer() {
    let seconds = 4 * 3600 + 59 * 60 + 59;
    const el = document.getElementById("flash-timer");
    setInterval(() => {
        if (seconds <= 0) seconds = 5 * 3600;
        seconds--;
        const h = String(Math.floor(seconds / 3600)).padStart(2, "0");
        const m = String(Math.floor((seconds % 3600) / 60)).padStart(2, "0");
        const s = String(seconds % 60).padStart(2, "0");
        if (el) el.textContent = `${h}:${m}:${s}`;
    }, 1000);
}

function syncThemeIcons() {
    const isDark = document.documentElement.classList.contains("dark");
    const icon = isDark ? "☀️" : "🌙";
    document.getElementById("theme-icon-desktop").textContent = icon;
    document.getElementById("theme-icon-mobile").textContent = icon;
}

function toggleTheme() {
    const isDark = document.documentElement.classList.toggle("dark");
    localStorage.setItem("shopease_theme", isDark ? "dark" : "light");
    syncThemeIcons();
    showToast(isDark ? "Dark mode enabled" : "Light mode enabled");
}

/* =========================================================
   5. BACKEND DATA LOADERS
========================================================= */
async function loadProducts() {
    state.products = await api("/api/products");
    renderCategories();
    renderProducts();
}

async function loadOrders() {
    state.orders = await api("/api/orders");
    updateBadges();
    if (state.currentView === "orders") renderOrders();
}

async function loadSessionUser() {
    const data = await api("/api/auth/me");
    state.user = data.user;
    updateAuthUI();
}

/* =========================================================
   6. USER AUTH & PROFILE MODAL (FLASK SESSIONS + SQLITE)
========================================================= */
function updateAuthUI() {
    const desktopBtn = document.getElementById("auth-btn-desktop");
    const mobileBtn = document.getElementById("auth-btn-mobile");
    const checkoutHint = document.getElementById("checkout-login-hint");

    if (state.user) {
        const firstName = state.user.name.split(" ")[0];
        const initial = firstName.charAt(0).toUpperCase();
        desktopBtn.innerHTML = `<span class="w-6 h-6 rounded-full bg-indigo-600 text-white text-xs font-bold flex items-center justify-center">${escapeHTML(initial)}</span><span>${escapeHTML(firstName)}</span>`;
        mobileBtn.textContent = firstName;
        if (checkoutHint) checkoutHint.textContent = `Signed in as ${firstName}`;
    } else {
        desktopBtn.innerHTML = `<span>👤</span><span>Login</span>`;
        mobileBtn.textContent = "Login";
        if (checkoutHint) checkoutHint.textContent = "Login to auto-fill";
    }
}

function openAuthModal() {
    renderAuthModal();
    document.getElementById("auth-modal").classList.remove("hidden");
}

function closeAuthModal() {
    document.getElementById("auth-modal").classList.add("hidden");
}

function switchAuthTab(tab) {
    state.authTab = tab;
    renderAuthModal();
}

async function loginDemoUser() {
    try {
        const data = await api("/api/auth/demo", { method: "POST" });
        state.user = data.user;
        updateAuthUI();
        await loadOrders();
        closeAuthModal();
        prefillCheckoutAddress(true);
        showToast(`Logged in as ${state.user.name}`);
    } catch (err) {
        showToast(err.message);
    }
}

async function handleAuthSubmit(e) {
    e.preventDefault();
    const isSignup = state.authTab === "signup";
    const payload = {
        email: document.getElementById("auth-email").value.trim(),
        password: document.getElementById("auth-password").value
    };
    if (isSignup) {
        payload.name = document.getElementById("auth-name").value.trim();
        payload.phone = document.getElementById("auth-phone").value.trim();
    }

    try {
        const endpoint = isSignup ? "/api/auth/signup" : "/api/auth/login";
        const data = await api(endpoint, { method: "POST", body: JSON.stringify(payload) });
        state.user = data.user;
        updateAuthUI();
        await loadOrders();
        closeAuthModal();
        prefillCheckoutAddress(true);
        showToast(`Welcome, ${state.user.name}!`);
    } catch (err) {
        showToast(err.message);
    }
}

async function handleSaveProfile(e) {
    e.preventDefault();
    const payload = {
        name: document.getElementById("prof-name").value.trim(),
        email: document.getElementById("prof-email").value.trim(),
        phone: document.getElementById("prof-phone").value.trim(),
        street: document.getElementById("prof-street").value.trim(),
        city: document.getElementById("prof-city").value.trim(),
        pin: document.getElementById("prof-pin").value.trim()
    };

    try {
        const data = await api("/api/auth/profile", { method: "PUT", body: JSON.stringify(payload) });
        state.user = data.user;
        updateAuthUI();
        prefillCheckoutAddress(true);
        closeAuthModal();
        showToast("Profile saved to database!");
    } catch (err) {
        showToast(err.message);
    }
}

async function logoutUser() {
    try {
        await api("/api/auth/logout", { method: "POST" });
        state.user = null;
        updateAuthUI();
        await loadOrders();
        closeAuthModal();
        showToast("Logged out successfully");
    } catch (err) {
        showToast(err.message);
    }
}

function renderAuthModal() {
    const body = document.getElementById("auth-modal-body");

    if (state.user) {
        const initial = state.user.name.charAt(0).toUpperCase();
        body.innerHTML = `
            <button onclick="closeAuthModal()" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 font-bold text-sm cursor-pointer">✕</button>
            <div class="flex items-center gap-3.5 mb-5">
                <div class="w-14 h-14 rounded-2xl bg-indigo-600 text-white text-2xl font-extrabold flex items-center justify-center">${escapeHTML(initial)}</div>
                <div>
                    <h2 class="text-xl font-extrabold text-slate-900 dark:text-white">${escapeHTML(state.user.name)}</h2>
                    <p class="text-xs text-slate-500 dark:text-slate-400">${escapeHTML(state.user.email)}</p>
                </div>
            </div>
            <div class="grid grid-cols-2 gap-3 mb-5">
                <button onclick="closeAuthModal(); navigate('orders');" class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-left hover:border-indigo-500 cursor-pointer">
                    <div class="text-xs text-slate-500 dark:text-slate-400">Orders</div>
                    <div class="text-lg font-extrabold text-slate-900 dark:text-white">${state.orders.length}</div>
                </button>
                <button onclick="closeAuthModal(); navigate('wishlist');" class="p-3 rounded-xl bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-left hover:border-indigo-500 cursor-pointer">
                    <div class="text-xs text-slate-500 dark:text-slate-400">Wishlist</div>
                    <div class="text-lg font-extrabold text-slate-900 dark:text-white">${state.wishlist.length}</div>
                </button>
            </div>
            <form onsubmit="handleSaveProfile(event)" class="space-y-3">
                <h3 class="text-xs font-bold uppercase tracking-wider text-slate-400">Saved Delivery Details</h3>
                <div class="grid grid-cols-2 gap-2.5">
                    <input id="prof-name" required value="${escapeHTML(state.user.name)}" placeholder="Full Name" class="px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                    <input id="prof-phone" value="${escapeHTML(state.user.phone)}" placeholder="10-digit Phone" class="px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                </div>
                <input id="prof-email" required type="email" value="${escapeHTML(state.user.email)}" placeholder="Email" class="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                <input id="prof-street" value="${escapeHTML(state.user.street)}" placeholder="Street Address" class="w-full px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                <div class="grid grid-cols-2 gap-2.5">
                    <input id="prof-city" value="${escapeHTML(state.user.city)}" placeholder="City" class="px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                    <input id="prof-pin" value="${escapeHTML(state.user.pin)}" placeholder="Pincode" class="px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                </div>
                <div class="flex gap-2.5 pt-2">
                    <button type="submit" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-2.5 rounded-xl text-sm cursor-pointer">Save Changes</button>
                    <button type="button" onclick="logoutUser()" class="px-4 py-2.5 rounded-xl border border-rose-300 dark:border-rose-800 text-rose-600 dark:text-rose-400 font-semibold text-sm cursor-pointer">Logout</button>
                </div>
            </form>`;
        return;
    }

    const isSignup = state.authTab === "signup";
    body.innerHTML = `
        <button onclick="closeAuthModal()" class="absolute top-4 right-4 w-8 h-8 rounded-full bg-slate-100 dark:bg-slate-800 font-bold text-sm cursor-pointer">✕</button>
        <div class="mb-5">
            <h2 class="text-2xl font-extrabold text-slate-900 dark:text-white">${isSignup ? "Create Account" : "Welcome Back"}</h2>
            <p class="text-slate-500 dark:text-slate-400 text-sm mt-1">Accounts are stored securely in SQLite.</p>
        </div>
        <div class="grid grid-cols-2 bg-slate-100 dark:bg-slate-800 p-1 rounded-xl mb-5 text-sm font-semibold">
            <button onclick="switchAuthTab('login')" class="py-2 rounded-lg transition cursor-pointer ${!isSignup ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs" : "text-slate-500"}">Login</button>
            <button onclick="switchAuthTab('signup')" class="py-2 rounded-lg transition cursor-pointer ${isSignup ? "bg-white dark:bg-slate-900 text-indigo-600 dark:text-indigo-400 shadow-2xs" : "text-slate-500"}">Sign Up</button>
        </div>
        <form onsubmit="handleAuthSubmit(event)" class="space-y-3.5">
            ${isSignup ? `
                <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Full Name</label>
                    <input id="auth-name" required type="text" placeholder="e.g. Priya Nair" class="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                </div>
                <div>
                    <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Mobile Number</label>
                    <input id="auth-phone" type="tel" pattern="[0-9]{10}" placeholder="10-digit mobile number" class="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
                </div>` : ""}
            <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Email Address</label>
                <input id="auth-email" required type="email" placeholder="you@example.com" class="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
            </div>
            <div>
                <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1">Password</label>
                <input id="auth-password" required type="password" minlength="4" placeholder="••••••••" class="w-full px-3.5 py-2.5 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm outline-none focus:border-indigo-500">
            </div>
            <button type="submit" class="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3 rounded-xl text-sm transition cursor-pointer">
                ${isSignup ? "Create Account" : "Sign In"}
            </button>
        </form>
        <div class="relative my-5 text-center">
            <div class="border-t border-slate-200 dark:border-slate-800"></div>
            <span class="bg-white dark:bg-slate-900 px-3 text-xs text-slate-400 relative -top-2.5">or test quickly</span>
        </div>
        <button onclick="loginDemoUser()" class="w-full py-2.5 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-semibold text-slate-700 dark:text-slate-200 transition cursor-pointer">
            ⚡ 1-Click Demo User Login
        </button>`;
}

function prefillCheckoutAddress(force = false) {
    if (!state.user) return;
    [
        ["addr-name", state.user.name],
        ["addr-phone", state.user.phone],
        ["addr-street", state.user.street],
        ["addr-city", state.user.city],
        ["addr-pin", state.user.pin]
    ].forEach(([id, val]) => {
        const input = document.getElementById(id);
        if (input && val && (force || !input.value)) input.value = val;
    });
}

/* =========================================================
   7. SELLER / ADD PRODUCT MODAL (SAVES TO SQLITE)
========================================================= */
function openAdminModal() {
    document.getElementById("admin-modal").classList.remove("hidden");
}

function closeAdminModal() {
    document.getElementById("admin-modal").classList.add("hidden");
}

async function handleAddProduct(e) {
    e.preventDefault();
    const payload = {
        name: document.getElementById("adm-name").value.trim(),
        category: document.getElementById("adm-category").value,
        price: Number(document.getElementById("adm-price").value),
        mrp: Number(document.getElementById("adm-mrp").value),
        image: document.getElementById("adm-image").value.trim(),
        description: document.getElementById("adm-desc").value.trim()
    };

    try {
        const created = await api("/api/products", { method: "POST", body: JSON.stringify(payload) });
        state.products.unshift(created);
        document.getElementById("admin-form").reset();
        closeAdminModal();
        renderCategories();
        navigate("home");
        showToast(`Listed "${created.name}" in SQLite database!`);
    } catch (err) {
        showToast(err.message);
    }
}

/* =========================================================
   8. TOTALS & BADGES
========================================================= */
function getTotals() {
    const subtotal = state.cart.reduce((sum, item) => {
        const p = getProduct(item.id);
        return sum + (p ? p.price * item.qty : 0);
    }, 0);
    const mrpTotal = state.cart.reduce((sum, item) => {
        const p = getProduct(item.id);
        return sum + (p ? p.mrp * item.qty : 0);
    }, 0);

    let couponDiscount = 0;
    if (state.coupon && COUPONS[state.coupon]) {
        const c = COUPONS[state.coupon];
        if (subtotal >= c.minOrder) {
            couponDiscount = c.type === "percent" ? Math.round(subtotal * (c.value / 100)) : c.value;
        } else {
            state.coupon = null;
        }
    }

    const shipping = subtotal === 0 || subtotal >= 499 ? 0 : 49;
    const total = Math.max(0, subtotal - couponDiscount + shipping);
    const totalSavings = (mrpTotal - subtotal) + couponDiscount;

    return { subtotal, mrpTotal, couponDiscount, shipping, total, totalSavings };
}

function updateBadges() {
    const totalQty = state.cart.reduce((s, i) => s + i.qty, 0);
    document.getElementById("cart-count").textContent = totalQty;
    document.getElementById("mob-cart-count").textContent = totalQty;
    document.getElementById("mob-wish-count").textContent = state.wishlist.length;

    const wishBadge = document.getElementById("wishlist-badge");
    wishBadge.textContent = state.wishlist.length;
    wishBadge.classList.toggle("hidden", state.wishlist.length === 0);

    const ordBadge = document.getElementById("orders-badge");
    ordBadge.textContent = state.orders.length;
    ordBadge.classList.toggle("hidden", state.orders.length === 0);
}

/* =========================================================
   9. NAVIGATION
========================================================= */
function navigate(view) {
    closeCartDrawer();
    if (view === "checkout" && state.cart.length === 0) {
        showToast("Your cart is empty!");
        view = "cart";
    }
    state.currentView = view;
    document.querySelectorAll(".app-view").forEach((el) => el.classList.add("hidden"));
    document.getElementById(`view-${view}`).classList.remove("hidden");

    document.querySelectorAll(".nav-btn").forEach((btn) => {
        const active = btn.dataset.nav === view;
        btn.classList.toggle("bg-indigo-50", active);
        btn.classList.toggle("dark:bg-indigo-950/60", active);
        btn.classList.toggle("text-indigo-700", active);
        btn.classList.toggle("dark:text-indigo-400", active);
    });

    if (view === "home") renderProducts();
    if (view === "cart") renderCart();
    if (view === "checkout") {
        prefillCheckoutAddress();
        document.getElementById("rzp-key").value = localStorage.getItem("shopease_rzp_key") || "";
        renderCheckoutSummary();
    }
    if (view === "wishlist") renderWishlist();
    if (view === "orders") renderOrders();

    window.scrollTo({ top: 0, behavior: "smooth" });
}

function scrollToProducts() {
    if (state.currentView !== "home") navigate("home");
    setTimeout(() => {
        document.getElementById("products-section").scrollIntoView({ behavior: "smooth" });
    }, 60);
}

/* =========================================================
   10. SEARCH, FILTERS & PRODUCTS GRID
========================================================= */
function handleSearch(val) {
    state.searchQuery = val.trim();
    document.getElementById("search-input").value = val;
    document.getElementById("mobile-search-input").value = val;
    document.getElementById("clear-search-btn").classList.toggle("hidden", !state.searchQuery);

    renderSearchDropdown();
    if (state.currentView === "home") renderProducts();
}

function renderSearchDropdown() {
    const dropdown = document.getElementById("search-dropdown");
    const q = state.searchQuery.toLowerCase();
    if (!q) {
        dropdown.classList.add("hidden");
        return;
    }

    const matches = state.products.filter((p) =>
        p.name.toLowerCase().includes(q) ||
        p.category.toLowerCase().includes(q) ||
        p.description.toLowerCase().includes(q)
    ).slice(0, 5);

    if (matches.length === 0) {
        dropdown.innerHTML = `<div class="p-4 text-xs text-slate-500 text-center">No matching products for "${escapeHTML(state.searchQuery)}"</div>`;
    } else {
        dropdown.innerHTML = matches.map((p) => `
            <button onclick="hideSearchDropdown(); openProductModal(${p.id});" class="w-full flex items-center justify-between gap-3 px-4 py-2.5 hover:bg-slate-50 dark:hover:bg-slate-800 text-left transition cursor-pointer border-b last:border-b-0 border-slate-100 dark:border-slate-800">
                <div class="flex items-center gap-3 min-w-0">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-10 h-10 rounded-lg object-cover shrink-0">
                    <div class="min-w-0">
                        <div class="text-sm font-semibold text-slate-900 dark:text-white truncate">${escapeHTML(p.name)}</div>
                        <div class="text-xs text-slate-500">${escapeHTML(p.category)} • ★ ${p.rating}</div>
                    </div>
                </div>
                <span class="text-sm font-extrabold text-indigo-600 dark:text-indigo-400 shrink-0">${formatINR(p.price)}</span>
            </button>`).join("");
    }
    dropdown.classList.remove("hidden");
}

function hideSearchDropdown() {
    document.getElementById("search-dropdown").classList.add("hidden");
}

document.addEventListener("click", (e) => {
    const wrapper = document.getElementById("search-wrapper");
    if (wrapper && !wrapper.contains(e.target)) hideSearchDropdown();
});

function clearSearch() { handleSearch(""); hideSearchDropdown(); }
function setCategory(cat) { state.category = cat; renderCategories(); renderProducts(); }
function handleSort(val) { state.sort = val; renderProducts(); }

function handlePriceFilter(val) {
    state.maxPrice = Number(val);
    document.getElementById("price-range-val").textContent = formatINR(state.maxPrice);
    renderProducts();
}

function renderCategories() {
    const categories = ["All", ...new Set(state.products.map((p) => p.category))];
    document.getElementById("category-pills").innerHTML = categories.map((cat) => {
        const active = state.category === cat;
        return `<button onclick="setCategory('${cat}')" class="px-3.5 py-1.5 rounded-full text-xs sm:text-sm font-semibold transition cursor-pointer ${
            active
                ? "bg-indigo-600 text-white shadow-xs"
                : "bg-slate-100 dark:bg-slate-800 text-slate-600 dark:text-slate-300 hover:text-indigo-600 dark:hover:text-indigo-400"
        }">${cat}</button>`;
    }).join("");
}

function renderProducts() {
    const q = state.searchQuery.toLowerCase();
    let list = state.products.filter((p) => {
        const matchCat = state.category === "All" || p.category === state.category;
        const matchPrice = p.price <= state.maxPrice;
        const matchSearch = !q || p.name.toLowerCase().includes(q) || p.category.toLowerCase().includes(q) || p.description.toLowerCase().includes(q);
        return matchCat && matchPrice && matchSearch;
    });

    if (state.sort === "price-asc") list.sort((a, b) => a.price - b.price);
    if (state.sort === "price-desc") list.sort((a, b) => b.price - a.price);
    if (state.sort === "rating") list.sort((a, b) => b.rating - a.rating);
    if (state.sort === "discount") list.sort((a, b) => ((b.mrp - b.price) / b.mrp) - ((a.mrp - a.price) / a.mrp));

    const statusEl = document.getElementById("search-status");
    if (state.searchQuery) {
        statusEl.classList.remove("hidden");
        document.getElementById("search-status-text").textContent = `Showing ${list.length} result(s) for "${state.searchQuery}"`;
    } else {
        statusEl.classList.add("hidden");
    }

    const grid = document.getElementById("products-grid");
    if (list.length === 0) {
        grid.innerHTML = `
            <div class="col-span-full bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center">
                <div class="text-4xl mb-3">🔍</div>
                <h3 class="font-bold text-lg text-slate-900 dark:text-white">No products match your filters</h3>
                <button onclick="resetAllFilters()" class="mt-4 bg-indigo-600 text-white px-5 py-2 rounded-xl text-sm font-semibold cursor-pointer">Reset Filters</button>
            </div>`;
        return;
    }

    grid.innerHTML = list.map((p) => {
        const discount = Math.round(((p.mrp - p.price) / p.mrp) * 100);
        const wished = state.wishlist.includes(p.id);
        return `
            <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xs hover:shadow-xl hover:-translate-y-1 transition duration-300 flex flex-col group">
                <div class="relative overflow-hidden bg-slate-100 dark:bg-slate-800 cursor-pointer" onclick="openProductModal(${p.id})">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" class="w-full h-52 object-cover group-hover:scale-105 transition duration-500">
                    ${discount > 0 ? `<span class="absolute top-3 left-3 bg-emerald-600 text-white text-xs font-bold px-2.5 py-1 rounded-full shadow-xs">${discount}% OFF</span>` : ""}
                    ${p.isCustom ? `<span class="absolute bottom-3 left-3 bg-slate-900/80 text-white text-[10px] font-bold px-2 py-0.5 rounded-md">NEW SELLER</span>` : ""}
                    <button onclick="event.stopPropagation(); toggleWishlist(${p.id})" title="Wishlist" class="absolute top-3 right-3 w-9 h-9 rounded-full bg-white/90 dark:bg-slate-900/90 hover:scale-110 shadow-sm flex items-center justify-center cursor-pointer transition">
                        <span class="text-base">${wished ? "❤️" : "🤍"}</span>
                    </button>
                </div>
                <div class="p-4 flex flex-col flex-grow justify-between gap-3">
                    <div>
                        <div class="flex items-center justify-between">
                            <span class="text-xs font-semibold text-indigo-600 dark:text-indigo-400 uppercase">${escapeHTML(p.category)}</span>
                            <span class="text-xs font-semibold bg-amber-50 dark:bg-amber-950/60 text-amber-700 dark:text-amber-300 px-2 py-0.5 rounded-md">★ ${p.rating} (${p.reviews + (p.reviewsList?.length || 0)})</span>
                        </div>
                        <h3 onclick="openProductModal(${p.id})" class="font-bold text-base text-slate-900 dark:text-white mt-1.5 hover:text-indigo-600 dark:hover:text-indigo-400 cursor-pointer line-clamp-1">${escapeHTML(p.name)}</h3>
                        <p class="text-slate-500 dark:text-slate-400 text-xs mt-1 line-clamp-2">${escapeHTML(p.description)}</p>
                    </div>
                    <div class="pt-3 border-t border-slate-100 dark:border-slate-800 flex items-center justify-between gap-2">
                        <div>
                            <div class="text-lg font-extrabold text-slate-900 dark:text-white">${formatINR(p.price)}</div>
                            ${p.mrp > p.price ? `<div class="text-xs text-slate-400 line-through">${formatINR(p.mrp)}</div>` : ""}
                        </div>
                        <button onclick="addToCart(${p.id})" class="bg-indigo-600 hover:bg-indigo-700 text-white text-xs sm:text-sm font-semibold px-4 py-2.5 rounded-xl transition cursor-pointer">
                            Add to Cart
                        </button>
                    </div>
                </div>
            </div>`;
    }).join("");
}

function resetAllFilters() {
    state.searchQuery = "";
    state.category = "All";
    state.maxPrice = 6000;
    state.sort = "featured";
    document.getElementById("search-input").value = "";
    document.getElementById("mobile-search-input").value = "";
    document.getElementById("price-range").value = 6000;
    document.getElementById("price-range-val").textContent = "₹6,000";
    document.getElementById("sort-select").value = "featured";
    document.getElementById("clear-search-btn").classList.add("hidden");
    renderCategories();
    renderProducts();
}

/* =========================================================
   11. PRODUCT MODAL (VARIANTS + LIVE SQLITE REVIEWS)
========================================================= */
function openProductModal(id, preselectedVariant = null) {
    const p = getProduct(id);
    if (!p) return;
    const variants = p.variants || ["Standard"];
    state.selectedVariant = preselectedVariant || variants[0];
    const discount = Math.round(((p.mrp - p.price) / p.mrp) * 100);
    const wished = state.wishlist.includes(p.id);
    const userReviews = p.reviewsList || [];

    document.getElementById("product-modal-body").innerHTML = `
        <button onclick="closeProductModal()" class="absolute top-3 right-3 z-10 w-9 h-9 rounded-full bg-white/90 dark:bg-slate-800/90 text-slate-700 dark:text-slate-200 font-bold shadow-sm cursor-pointer">✕</button>
        <div class="grid grid-cols-1 md:grid-cols-2">
            <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" class="w-full h-72 md:h-full object-cover bg-slate-100 dark:bg-slate-800">
            <div class="p-6 flex flex-col justify-between gap-4">
                <div>
                    <div class="flex items-center gap-2">
                        <span class="text-xs font-bold uppercase text-indigo-600 dark:text-indigo-400 bg-indigo-50 dark:bg-indigo-950 px-2.5 py-1 rounded-full">${escapeHTML(p.category)}</span>
                        <span class="text-xs font-semibold text-amber-700 dark:text-amber-300 bg-amber-50 dark:bg-amber-950/60 px-2.5 py-1 rounded-full">★ ${p.rating} (${p.reviews + userReviews.length})</span>
                    </div>
                    <h2 class="text-2xl font-extrabold text-slate-900 dark:text-white mt-3">${escapeHTML(p.name)}</h2>
                    <div class="flex items-baseline gap-2.5 mt-2">
                        <span class="text-2xl font-extrabold text-slate-900 dark:text-white">${formatINR(p.price)}</span>
                        ${p.mrp > p.price ? `<span class="text-sm text-slate-400 line-through">${formatINR(p.mrp)}</span>` : ""}
                        ${discount > 0 ? `<span class="text-xs font-bold text-emerald-600 dark:text-emerald-400">${discount}% OFF</span>` : ""}
                    </div>
                    <p class="text-slate-600 dark:text-slate-300 text-sm mt-3 leading-relaxed">${escapeHTML(p.description)}</p>

                    <div class="mt-4">
                        <div class="text-xs font-bold text-slate-500 dark:text-slate-400 uppercase mb-2">Option: <span class="text-slate-900 dark:text-white">${escapeHTML(state.selectedVariant)}</span></div>
                        <div class="flex flex-wrap gap-2">
                            ${variants.map((v) => `
                                <button onclick="openProductModal(${p.id}, '${v}')" class="px-3 py-1.5 rounded-lg text-xs font-semibold border transition cursor-pointer ${
                                    state.selectedVariant === v
                                        ? "border-indigo-600 bg-indigo-50 dark:bg-indigo-950 text-indigo-700 dark:text-indigo-300"
                                        : "border-slate-300 dark:border-slate-700 text-slate-600 dark:text-slate-300 hover:border-indigo-400"
                                }">${escapeHTML(v)}</button>`).join("")}
                        </div>
                    </div>

                    <ul class="mt-4 space-y-1 text-xs text-slate-600 dark:text-slate-300">
                        ${(p.specs || []).map((s) => `<li class="flex items-center gap-2"><span class="text-emerald-600 font-bold">✓</span>${escapeHTML(s)}</li>`).join("")}
                    </ul>
                </div>

                <div class="flex flex-col gap-2 pt-3 border-t border-slate-100 dark:border-slate-800">
                    <div class="flex gap-2">
                        <button onclick="addToCart(${p.id}, '${state.selectedVariant}'); closeProductModal(); openCartDrawer();" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-2.5 rounded-xl text-sm cursor-pointer transition">
                            Add to Cart
                        </button>
                        <button onclick="buyNow(${p.id}, '${state.selectedVariant}')" class="flex-1 bg-slate-900 dark:bg-slate-700 hover:bg-slate-800 text-white font-semibold py-2.5 rounded-xl text-sm cursor-pointer transition">
                            Buy Now
                        </button>
                    </div>
                    <button onclick="toggleWishlist(${p.id}); openProductModal(${p.id}, '${state.selectedVariant}');" class="w-full py-2 rounded-xl border border-slate-300 dark:border-slate-700 hover:bg-slate-50 dark:hover:bg-slate-800 text-sm font-medium cursor-pointer">
                        ${wished ? "❤️ Saved in Wishlist" : "🤍 Add to Wishlist"}
                    </button>
                </div>
            </div>
        </div>

        <div class="p-6 border-t border-slate-200 dark:border-slate-800 bg-slate-50/70 dark:bg-slate-950/50">
            <h3 class="font-bold text-slate-900 dark:text-white mb-3">Customer Reviews (${userReviews.length})</h3>
            <form onsubmit="handleAddReview(event, ${p.id})" class="flex flex-col sm:flex-row gap-2 mb-4">
                <select id="rev-rating" class="px-3 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs font-semibold outline-none">
                    <option value="5">★★★★★ (5)</option>
                    <option value="4">★★★★☆ (4)</option>
                    <option value="3">★★★☆☆ (3)</option>
                    <option value="2">★★☆☆☆ (2)</option>
                    <option value="1">★☆☆☆☆ (1)</option>
                </select>
                <input id="rev-text" required type="text" placeholder="Write a quick review..." class="flex-1 px-3.5 py-2 bg-white dark:bg-slate-900 border border-slate-300 dark:border-slate-700 rounded-xl text-xs outline-none focus:border-indigo-500">
                <button type="submit" class="bg-indigo-600 hover:bg-indigo-700 text-white font-semibold px-4 py-2 rounded-xl text-xs cursor-pointer">Post</button>
            </form>
            <div class="space-y-2.5 max-h-40 overflow-y-auto custom-scroll">
                ${userReviews.length === 0
                    ? `<p class="text-xs text-slate-500">No user reviews yet. Be the first to review this product!</p>`
                    : userReviews.map((r) => `
                        <div class="bg-white dark:bg-slate-900 p-3 rounded-xl border border-slate-200 dark:border-slate-800 text-xs">
                            <div class="flex items-center justify-between mb-1">
                                <span class="font-bold text-slate-900 dark:text-white">${escapeHTML(r.author)}</span>
                                <span class="text-amber-500 font-bold">${"★".repeat(r.rating)}${"☆".repeat(5 - r.rating)}</span>
                            </div>
                            <p class="text-slate-600 dark:text-slate-300">${escapeHTML(r.text)}</p>
                        </div>`).join("")}
            </div>
        </div>`;

    document.getElementById("product-modal").classList.remove("hidden");
}

async function handleAddReview(e, productId) {
    e.preventDefault();
    const rating = Number(document.getElementById("rev-rating").value);
    const text = document.getElementById("rev-text").value.trim();
    if (!text) return;

    try {
        const newRev = await api(`/api/products/${productId}/reviews`, {
            method: "POST",
            body: JSON.stringify({ rating, text })
        });
        const prod = getProduct(productId);
        if (prod) {
            prod.reviewsList = [newRev, ...(prod.reviewsList || [])];
        }
        renderProducts();
        openProductModal(productId, state.selectedVariant);
        showToast("Review saved to database!");
    } catch (err) {
        showToast(err.message);
    }
}

function closeProductModal() { document.getElementById("product-modal").classList.add("hidden"); }
function buyNow(id, variant) { addToCart(id, variant, true); closeProductModal(); navigate("checkout"); }

/* =========================================================
   12. CART OPERATIONS, QUICK DRAWER & FULL CART PAGE
========================================================= */
function addToCart(id, variant = null, silent = false) {
    const p = getProduct(id);
    if (!p) return;
    const chosen = variant || (p.variants ? p.variants[0] : "Standard");
    const key = `${id}__${chosen}`;
    const existing = state.cart.find((i) => i.key === key);

    if (existing) existing.qty++;
    else state.cart.push({ key, id, variant: chosen, qty: 1 });

    saveLocalState();
    if (!silent) showToast(`Added "${p.name}" (${chosen}) to cart`);
}

function updateQty(key, delta) {
    const item = state.cart.find((i) => i.key === key);
    if (!item) return;
    item.qty += delta;
    if (item.qty <= 0) state.cart = state.cart.filter((i) => i.key !== key);
    saveLocalState();
    renderCartDrawer();
    if (state.currentView === "cart") renderCart();
}

function removeFromCart(key) {
    state.cart = state.cart.filter((i) => i.key !== key);
    saveLocalState();
    renderCartDrawer();
    if (state.currentView === "cart") renderCart();
    showToast("Item removed from cart");
}

function openCartDrawer() {
    renderCartDrawer();
    document.getElementById("cart-drawer-backdrop").classList.remove("hidden");
}

function closeCartDrawer() {
    document.getElementById("cart-drawer-backdrop").classList.add("hidden");
}

function renderCartDrawer() {
    const body = document.getElementById("cart-drawer-body");
    const footer = document.getElementById("cart-drawer-footer");

    if (state.cart.length === 0) {
        body.innerHTML = `
            <div class="text-center py-16">
                <div class="text-5xl mb-3">🛒</div>
                <p class="font-bold text-slate-900 dark:text-white">Your bag is empty</p>
                <p class="text-xs text-slate-500 mt-1">Add products to see them here instantly.</p>
            </div>`;
        footer.innerHTML = `<button onclick="closeCartDrawer()" class="w-full bg-indigo-600 text-white font-bold py-3 rounded-xl text-sm cursor-pointer">Continue Shopping</button>`;
        return;
    }

    const t = getTotals();
    body.innerHTML = state.cart.map((item) => {
        const p = getProduct(item.id);
        if (!p) return "";
        return `
            <div class="flex gap-3 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-800">
                <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-16 h-16 rounded-lg object-cover shrink-0">
                <div class="flex-1 min-w-0">
                    <div class="font-bold text-sm text-slate-900 dark:text-white truncate">${escapeHTML(p.name)}</div>
                    <div class="text-xs text-slate-500">${escapeHTML(item.variant)} • ${formatINR(p.price)}</div>
                    <div class="flex items-center justify-between mt-2">
                        <div class="inline-flex items-center border border-slate-300 dark:border-slate-700 rounded-lg overflow-hidden bg-white dark:bg-slate-900">
                            <button onclick="updateQty('${item.key}', -1)" class="px-2.5 py-0.5 text-xs font-bold cursor-pointer">−</button>
                            <span class="px-2.5 py-0.5 text-xs font-bold">${item.qty}</span>
                            <button onclick="updateQty('${item.key}', 1)" class="px-2.5 py-0.5 text-xs font-bold cursor-pointer">+</button>
                        </div>
                        <button onclick="removeFromCart('${item.key}')" class="text-xs text-rose-500 font-semibold cursor-pointer">Remove</button>
                    </div>
                </div>
            </div>`;
    }).join("");

    footer.innerHTML = `
        <div class="space-y-1.5 text-sm mb-4">
            <div class="flex justify-between text-slate-500 dark:text-slate-400"><span>Subtotal</span><span class="font-semibold text-slate-900 dark:text-white">${formatINR(t.subtotal)}</span></div>
            <div class="flex justify-between text-slate-500 dark:text-slate-400"><span>Shipping</span><span class="font-semibold ${t.shipping === 0 ? "text-emerald-600" : ""}">${t.shipping === 0 ? "FREE" : formatINR(t.shipping)}</span></div>
            <div class="flex justify-between text-base font-extrabold text-slate-900 dark:text-white pt-1.5 border-t border-slate-200 dark:border-slate-800"><span>Total</span><span>${formatINR(t.total)}</span></div>
        </div>
        <div class="grid grid-cols-2 gap-2.5">
            <button onclick="navigate('cart')" class="py-3 rounded-xl border border-slate-300 dark:border-slate-700 font-bold text-sm text-slate-700 dark:text-slate-200 hover:bg-slate-100 dark:hover:bg-slate-800 cursor-pointer">Full Cart</button>
            <button onclick="navigate('checkout')" class="py-3 rounded-xl bg-indigo-600 hover:bg-indigo-700 text-white font-bold text-sm cursor-pointer">Checkout →</button>
        </div>`;
}

function applyCoupon() {
    const code = document.getElementById("coupon-input").value.trim().toUpperCase();
    if (!COUPONS[code]) { showToast("Invalid code. Try SAVE10, WELCOME200, or FLASH15"); return; }
    const { subtotal } = getTotals();
    if (subtotal < COUPONS[code].minOrder) { showToast(`Minimum order of ${formatINR(COUPONS[code].minOrder)} required`); return; }
    state.coupon = code;
    renderCart();
    showToast(`Coupon ${code} applied!`);
}

function removeCoupon() { state.coupon = null; renderCart(); showToast("Coupon removed"); }

function renderCart() {
    const container = document.getElementById("cart-content");
    const totalQty = state.cart.reduce((s, i) => s + i.qty, 0);
    document.getElementById("cart-subtitle").textContent = `${totalQty} item(s) in your bag`;

    if (state.cart.length === 0) {
        container.innerHTML = `
            <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center">
                <div class="text-5xl mb-4">🛒</div>
                <h2 class="text-xl font-bold text-slate-900 dark:text-white">Your cart is empty</h2>
                <button onclick="navigate('home')" class="mt-5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold px-6 py-3 rounded-xl cursor-pointer">Start Shopping</button>
            </div>`;
        return;
    }

    const t = getTotals();
    const remaining = Math.max(0, 499 - t.subtotal);
    const progress = Math.min(100, Math.round((t.subtotal / 499) * 100));

    container.innerHTML = `
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-8">
            <div class="lg:col-span-2 space-y-4">
                <div class="bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 rounded-2xl p-4">
                    <div class="text-sm font-medium mb-2 ${remaining === 0 ? "text-emerald-600 dark:text-emerald-400" : "text-slate-700 dark:text-slate-300"}">
                        ${remaining > 0 ? `Add <strong>${formatINR(remaining)}</strong> more for <strong>FREE Delivery</strong>` : "🎉 Unlocked <strong>FREE Delivery</strong> on this order!"}
                    </div>
                    <div class="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div class="h-full bg-gradient-to-r from-indigo-600 to-emerald-500 transition-all duration-500" style="width:${progress}%"></div>
                    </div>
                </div>

                ${state.cart.map((item) => {
                    const p = getProduct(item.id);
                    if (!p) return "";
                    return `
                        <div class="bg-white dark:bg-slate-900 p-4 sm:p-5 rounded-2xl border border-slate-200 dark:border-slate-800 flex flex-col sm:flex-row gap-4 items-start sm:items-center">
                            <img src="${p.image}" onerror="this.src='${p.fallback}'" alt="${escapeHTML(p.name)}" class="w-full sm:w-24 h-40 sm:h-24 object-cover rounded-xl bg-slate-100 dark:bg-slate-800 shrink-0 cursor-pointer" onclick="openProductModal(${p.id})">
                            <div class="flex-1 min-w-0">
                                <div class="flex items-center gap-2">
                                    <span class="text-xs font-semibold text-indigo-600 dark:text-indigo-400 uppercase">${escapeHTML(p.category)}</span>
                                    <span class="text-xs bg-slate-100 dark:bg-slate-800 px-2 py-0.5 rounded-md text-slate-600 dark:text-slate-300">${escapeHTML(item.variant)}</span>
                                </div>
                                <h3 class="font-bold text-slate-900 dark:text-white text-base truncate mt-1">${escapeHTML(p.name)}</h3>
                                <div class="flex items-baseline gap-2 mt-1">
                                    <span class="font-extrabold text-slate-900 dark:text-white">${formatINR(p.price)}</span>
                                    ${p.mrp > p.price ? `<span class="text-xs text-slate-400 line-through">${formatINR(p.mrp)}</span>` : ""}
                                </div>
                                <div class="flex flex-wrap items-center gap-4 mt-3">
                                    <div class="inline-flex items-center border border-slate-300 dark:border-slate-700 rounded-lg overflow-hidden">
                                        <button onclick="updateQty('${item.key}', -1)" class="px-3 py-1 bg-slate-50 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 font-bold cursor-pointer">−</button>
                                        <span class="px-3.5 py-1 text-sm font-bold">${item.qty}</span>
                                        <button onclick="updateQty('${item.key}', 1)" class="px-3 py-1 bg-slate-50 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 font-bold cursor-pointer">+</button>
                                    </div>
                                    <button onclick="removeFromCart('${item.key}')" class="text-xs font-semibold text-rose-600 dark:text-rose-400 hover:underline cursor-pointer">Remove</button>
                                    <button onclick="toggleWishlist(${p.id}, true); removeFromCart('${item.key}');" class="text-xs font-semibold text-slate-500 hover:text-indigo-600 cursor-pointer">Move to Wishlist</button>
                                </div>
                            </div>
                            <div class="text-right font-extrabold text-lg text-slate-900 dark:text-white shrink-0">
                                ${formatINR(p.price * item.qty)}
                            </div>
                        </div>`;
                }).join("")}
            </div>

            <div class="lg:col-span-1">
                <div class="bg-white dark:bg-slate-900 p-6 rounded-2xl border border-slate-200 dark:border-slate-800 shadow-2xs sticky top-24 space-y-5">
                    <h2 class="text-lg font-bold text-slate-900 dark:text-white">Price Details</h2>
                    <div>
                        <label class="block text-xs font-semibold text-slate-600 dark:text-slate-400 mb-1.5">Promo Code</label>
                        ${state.coupon
                            ? `<div class="flex items-center justify-between bg-emerald-50 dark:bg-emerald-950/60 border border-emerald-200 dark:border-emerald-900 px-3 py-2 rounded-xl text-sm">
                                    <span class="font-bold text-emerald-700 dark:text-emerald-300">${state.coupon} (${COUPONS[state.coupon].label})</span>
                                    <button onclick="removeCoupon()" class="text-xs text-rose-600 font-bold cursor-pointer">Remove</button>
                               </div>`
                            : `<div class="flex gap-2">
                                    <input id="coupon-input" type="text" placeholder="SAVE10 / FLASH15" class="flex-1 px-3 py-2 bg-white dark:bg-slate-800 border border-slate-300 dark:border-slate-700 rounded-xl text-sm uppercase outline-none focus:border-indigo-500">
                                    <button onclick="applyCoupon()" class="bg-slate-900 dark:bg-indigo-600 hover:bg-slate-800 text-white text-sm font-semibold px-4 rounded-xl cursor-pointer">Apply</button>
                               </div>`
                        }
                    </div>
                    <div class="space-y-2.5 text-sm border-t border-slate-100 dark:border-slate-800 pt-4">
                        <div class="flex justify-between text-slate-600 dark:text-slate-400">
                            <span>Subtotal (${totalQty} items)</span>
                            <span class="font-semibold text-slate-900 dark:text-white">${formatINR(t.subtotal)}</span>
                        </div>
                        ${t.couponDiscount > 0 ? `<div class="flex justify-between text-emerald-600 dark:text-emerald-400"><span>Coupon Discount</span><span class="font-semibold">−${formatINR(t.couponDiscount)}</span></div>` : ""}
                        <div class="flex justify-between text-slate-600 dark:text-slate-400">
                            <span>Delivery Charges</span>
                            <span class="font-semibold ${t.shipping === 0 ? "text-emerald-600 dark:text-emerald-400" : ""}">${t.shipping === 0 ? "FREE" : formatINR(t.shipping)}</span>
                        </div>
                        <div class="flex justify-between text-base font-extrabold text-slate-900 dark:text-white border-t border-slate-200 dark:border-slate-800 pt-3">
                            <span>Total Payable</span>
                            <span>${formatINR(t.total)}</span>
                        </div>
                    </div>
                    ${t.totalSavings > 0 ? `<div class="bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300 text-xs font-semibold px-3 py-2 rounded-lg text-center">You save ${formatINR(t.totalSavings)} on this order!</div>` : ""}
                    <button onclick="navigate('checkout')" class="w-full bg-indigo-600 hover:bg-indigo-700 text-white font-bold py-3.5 rounded-xl shadow-md transition cursor-pointer">
                        Proceed to Checkout →
                    </button>
                </div>
            </div>
        </div>`;
}

/* =========================================================
   13. CHECKOUT & RAZORPAY PAYMENT (SAVES ORDERS TO SQLITE)
========================================================= */
function togglePaymentFields(method) {
    ["Razorpay", "UPI", "Card", "COD"].forEach((m) => {
        document.getElementById(`pay-fields-${m}`).classList.toggle("hidden", m !== method);
    });
    document.querySelectorAll(".payment-option").forEach((el) => {
        const checked = el.querySelector("input").value === method;
        el.classList.toggle("border-indigo-600", checked);
        el.classList.toggle("bg-indigo-50/50", checked);
        el.classList.toggle("dark:bg-indigo-950/40", checked);
        el.classList.toggle("border-slate-200", !checked);
        el.classList.toggle("dark:border-slate-700", !checked);
    });
    updatePayButtonLabel();
}

function fillUpiSuffix(suffix) {
    const input = document.getElementById("upi-id");
    input.value = (input.value.split("@")[0] || "user") + suffix;
}

function formatCardNumber(input) {
    const digits = input.value.replace(/\D/g, "").slice(0, 16);
    input.value = digits.replace(/(\d{4})(?=\d)/g, "$1 ");
}

function formatExpiry(input) {
    const digits = input.value.replace(/\D/g, "").slice(0, 4);
    input.value = digits.length > 2 ? digits.slice(0, 2) + "/" + digits.slice(2) : digits;
}

function updatePayButtonLabel() {
    const t = getTotals();
    const method = document.querySelector('input[name="paymentMethod"]:checked')?.value || "Razorpay";
    const btn = document.getElementById("place-order-btn");
    if (method === "COD") btn.textContent = `Place Order (${formatINR(t.total)} COD)`;
    else if (method === "Razorpay") btn.textContent = `Pay ${formatINR(t.total)} via Razorpay`;
    else btn.textContent = `Pay ${formatINR(t.total)} Securely`;
}

function renderCheckoutSummary() {
    const t = getTotals();
    document.getElementById("checkout-summary").innerHTML = `
        <h2 class="text-lg font-bold text-slate-900 dark:text-white mb-4">Order Summary</h2>
        <div class="space-y-3 max-h-60 overflow-y-auto pr-1 custom-scroll">
            ${state.cart.map((item) => {
                const p = getProduct(item.id);
                if (!p) return "";
                return `
                    <div class="flex items-center justify-between gap-3 text-sm">
                        <div class="flex items-center gap-2.5 min-w-0">
                            <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-11 h-11 rounded-lg object-cover shrink-0">
                            <div class="truncate">
                                <div class="font-semibold text-slate-800 dark:text-slate-100 truncate">${escapeHTML(p.name)}</div>
                                <div class="text-xs text-slate-500">${escapeHTML(item.variant)} • Qty: ${item.qty}</div>
                            </div>
                        </div>
                        <span class="font-bold text-slate-900 dark:text-white shrink-0">${formatINR(p.price * item.qty)}</span>
                    </div>`;
            }).join("")}
        </div>
        <div class="space-y-2 text-sm border-t border-slate-200 dark:border-slate-800 mt-4 pt-4">
            <div class="flex justify-between text-slate-600 dark:text-slate-400"><span>Subtotal</span><span>${formatINR(t.subtotal)}</span></div>
            ${t.couponDiscount > 0 ? `<div class="flex justify-between text-emerald-600 dark:text-emerald-400"><span>Coupon (${state.coupon})</span><span>−${formatINR(t.couponDiscount)}</span></div>` : ""}
            <div class="flex justify-between text-slate-600 dark:text-slate-400"><span>Delivery</span><span>${t.shipping === 0 ? "FREE" : formatINR(t.shipping)}</span></div>
            <div class="flex justify-between text-base font-extrabold text-slate-900 dark:text-white border-t border-slate-200 dark:border-slate-800 pt-2.5">
                <span>Total</span><span>${formatINR(t.total)}</span>
            </div>
        </div>`;
    updatePayButtonLabel();
}

function getAddressFromForm() {
    return {
        name: document.getElementById("addr-name").value.trim(),
        phone: document.getElementById("addr-phone").value.trim(),
        street: document.getElementById("addr-street").value.trim(),
        city: document.getElementById("addr-city").value.trim(),
        pin: document.getElementById("addr-pin").value.trim()
    };
}

async function finalizeOrder(paymentMethodLabel, paymentId = null) {
    const btn = document.getElementById("place-order-btn");
    const address = getAddressFromForm();

    try {
        const order = await api("/api/orders", {
            method: "POST",
            body: JSON.stringify({
                items: state.cart.map((i) => ({ id: i.id, variant: i.variant, qty: i.qty })),
                coupon: state.coupon,
                paymentMethod: paymentMethodLabel,
                paymentId,
                address
            })
        });

        state.orders.unshift(order);
        if (state.user) state.user = { ...state.user, ...address };
        state.cart = [];
        state.coupon = null;
        saveLocalState();

        btn.disabled = false;
        document.getElementById("checkout-form").reset();
        togglePaymentFields("Razorpay");

        document.getElementById("success-card").innerHTML = `
            <div class="w-16 h-16 mx-auto rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-600 dark:text-emerald-400 text-3xl flex items-center justify-center mb-4">✓</div>
            <h1 class="text-2xl font-extrabold text-slate-900 dark:text-white">Order Confirmed!</h1>
            <p class="text-slate-500 dark:text-slate-400 text-sm mt-2">Saved to database for <strong>${escapeHTML(order.address.name)}</strong>.</p>
            <div class="bg-slate-50 dark:bg-slate-800/70 rounded-xl p-4 my-6 text-left text-sm space-y-1.5 border border-slate-200 dark:border-slate-700">
                <div class="flex justify-between"><span class="text-slate-500">Order ID</span><span class="font-bold">${order.orderId}</span></div>
                ${order.paymentId ? `<div class="flex justify-between"><span class="text-slate-500">Payment ID</span><span class="font-mono text-xs font-semibold text-emerald-600 dark:text-emerald-400">${escapeHTML(order.paymentId)}</span></div>` : ""}
                <div class="flex justify-between"><span class="text-slate-500">Payment</span><span class="font-semibold">${escapeHTML(order.paymentMethod)}</span></div>
                <div class="flex justify-between"><span class="text-slate-500">Total Paid</span><span class="font-bold text-indigo-600 dark:text-indigo-400">${formatINR(order.total)}</span></div>
                <div class="flex justify-between"><span class="text-slate-500">Deliver To</span><span class="font-medium text-right">${escapeHTML(order.address.city)} - ${escapeHTML(order.address.pin)}</span></div>
            </div>
            <div class="flex flex-col sm:flex-row gap-3">
                <button onclick="navigate('orders')" class="flex-1 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold py-3 rounded-xl cursor-pointer">Track My Order</button>
                <button onclick="navigate('home')" class="flex-1 bg-slate-100 dark:bg-slate-800 hover:bg-slate-200 dark:hover:bg-slate-700 text-slate-800 dark:text-slate-100 font-semibold py-3 rounded-xl cursor-pointer">Continue Shopping</button>
            </div>`;

        navigate("success");
    } catch (err) {
        btn.disabled = false;
        updatePayButtonLabel();
        showToast(err.message);
    }
}

function handlePlaceOrder(e) {
    e.preventDefault();
    const method = document.querySelector('input[name="paymentMethod"]:checked').value;
    const btn = document.getElementById("place-order-btn");

    if (method === "UPI") {
        const upi = document.getElementById("upi-id").value.trim();
        if (!upi.includes("@") || upi.length < 5) { showToast("Enter a valid UPI ID (e.g. name@ybl)"); return; }
    } else if (method === "Card") {
        const num = document.getElementById("card-number").value.replace(/\s/g, "");
        const exp = document.getElementById("card-expiry").value;
        const cvv = document.getElementById("card-cvv").value;
        if (num.length < 16 || exp.length < 5 || cvv.length < 3) { showToast("Enter valid 16-digit card, expiry & CVV"); return; }
    } else if (method === "Razorpay") {
        const rzpKey = document.getElementById("rzp-key").value.trim();
        const t = getTotals();
        const addr = getAddressFromForm();

        if (rzpKey.startsWith("rzp_test_") && typeof Razorpay !== "undefined") {
            btn.disabled = true;
            btn.textContent = "Opening Razorpay...";
            try {
                const rzp = new Razorpay({
                    key: rzpKey,
                    amount: t.total * 100,
                    currency: "INR",
                    name: "ShopEase",
                    description: "ShopEase Order Checkout",
                    prefill: { name: addr.name, email: state.user?.email || "customer@shopease.com", contact: addr.phone },
                    theme: { color: "#4f46e5" },
                    handler: (resp) => finalizeOrder("Razorpay (Test)", resp.razorpay_payment_id),
                    modal: {
                        ondismiss: () => {
                            btn.disabled = false;
                            updatePayButtonLabel();
                            showToast("Payment cancelled");
                        }
                    }
                });
                rzp.on("payment.failed", (resp) => {
                    btn.disabled = false;
                    updatePayButtonLabel();
                    showToast("Payment failed: " + (resp.error?.description || "Try again"));
                });
                rzp.open();
            } catch {
                btn.disabled = false;
                updatePayButtonLabel();
                showToast("Invalid Razorpay key");
            }
            return;
        }

        btn.disabled = true;
        btn.textContent = "Processing Razorpay Test Payment...";
        setTimeout(() => finalizeOrder("Razorpay (Simulated)", "pay_test_" + Math.random().toString(36).slice(2, 12)), 800);
        return;
    }

    btn.disabled = true;
    btn.textContent = "Placing Order...";
    finalizeOrder(method);
}

/* =========================================================
   14. WISHLIST & ORDERS TRACKING
========================================================= */
function toggleWishlist(id, forceAdd = false) {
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

function renderWishlist() {
    const el = document.getElementById("wishlist-content");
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

async function advanceOrderStage(orderId) {
    try {
        const updated = await api(`/api/orders/${orderId}/advance`, { method: "PATCH" });
        state.orders = state.orders.map((o) => (o.orderId === orderId ? updated : o));
        renderOrders();
        showToast(`Order ${orderId} updated to: ${updated.status}`);
    } catch (err) {
        showToast(err.message);
    }
}

async function cancelOrder(orderId) {
    try {
        const updated = await api(`/api/orders/${orderId}/cancel`, { method: "PATCH" });
        state.orders = state.orders.map((o) => (o.orderId === orderId ? updated : o));
        renderOrders();
        showToast(`Order ${orderId} cancelled`);
    } catch (err) {
        showToast(err.message);
    }
}

function renderOrders() {
    const el = document.getElementById("orders-content");
    if (state.orders.length === 0) {
        el.innerHTML = `
            <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center">
                <div class="text-5xl mb-3">📦</div>
                <h2 class="text-lg font-bold text-slate-900 dark:text-white">No orders yet</h2>
                <p class="text-slate-500 text-sm mt-1">Place an order or login to see your order history.</p>
                <button onclick="navigate('home')" class="mt-4 bg-indigo-600 text-white font-semibold px-6 py-2.5 rounded-xl cursor-pointer">Shop Now</button>
            </div>`;
        return;
    }

    el.innerHTML = `<div class="space-y-6">` + state.orders.map((o) => {
        const cancelled = o.status === "Cancelled";
        const idx = o.stageIndex ?? 0;
        return `
            <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 overflow-hidden shadow-2xs">
                <div class="bg-slate-50 dark:bg-slate-800/70 px-5 py-3.5 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-sm">
                    <div class="flex flex-wrap gap-6">
                        <div><span class="text-xs text-slate-500 block">Order ID</span><span class="font-bold text-slate-900 dark:text-white">${o.orderId}</span></div>
                        <div><span class="text-xs text-slate-500 block">Date</span><span class="font-semibold">${o.date}</span></div>
                        <div><span class="text-xs text-slate-500 block">Total</span><span class="font-bold text-indigo-600 dark:text-indigo-400">${formatINR(o.total)} (${escapeHTML(o.paymentMethod)})</span></div>
                        ${o.paymentId ? `<div><span class="text-xs text-slate-500 block">Payment ID</span><span class="font-mono text-xs font-semibold">${escapeHTML(o.paymentId)}</span></div>` : ""}
                    </div>
                    <div class="flex items-center gap-2.5">
                        <span class="px-3 py-1 rounded-full text-xs font-bold ${cancelled ? "bg-rose-100 dark:bg-rose-950 text-rose-700 dark:text-rose-300" : "bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300"}">${o.status}</span>
                        <button onclick="window.print()" class="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline cursor-pointer">Print</button>
                        ${!cancelled && idx < 3 ? `<button onclick="advanceOrderStage('${o.orderId}')" class="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer">Simulate Next Step →</button>` : ""}
                        ${!cancelled && idx < 2 ? `<button onclick="cancelOrder('${o.orderId}')" class="text-xs font-semibold text-rose-600 hover:underline cursor-pointer">Cancel</button>` : ""}
                    </div>
                </div>

                ${!cancelled ? `
                <div class="px-5 pt-5">
                    <div class="grid grid-cols-4 gap-2 text-center text-[11px] font-semibold">
                        ${ORDER_STAGES.map((stage, i) => `
                            <div>
                                <div class="h-1.5 rounded-full mb-1.5 ${i <= idx ? "bg-emerald-500" : "bg-slate-200 dark:bg-slate-700"}"></div>
                                <span class="${i <= idx ? "text-emerald-600 dark:text-emerald-400" : "text-slate-400"}">${stage}</span>
                            </div>`).join("")}
                    </div>
                </div>` : ""}

                <div class="p-5 space-y-3">
                    ${o.items.map((item) => `
                        <div class="flex items-center justify-between gap-3 text-sm">
                            <div class="flex items-center gap-3">
                                <img src="${item.image}" onerror="this.src='${item.fallback}'" class="w-12 h-12 rounded-lg object-cover bg-slate-100 dark:bg-slate-800">
                                <div>
                                    <div class="font-semibold text-slate-900 dark:text-white">${escapeHTML(item.name)}</div>
                                    <div class="text-xs text-slate-500">${escapeHTML(item.variant || "Standard")} • Qty: ${item.qty} × ${formatINR(item.price)}</div>
                                </div>
                            </div>
                            <span class="font-bold text-slate-900 dark:text-white">${formatINR(item.price * item.qty)}</span>
                        </div>`).join("")}
                    <div class="pt-3 border-t border-slate-100 dark:border-slate-800 text-xs text-slate-500">
                        <strong>Ship to:</strong> ${escapeHTML(o.address.name)}, ${escapeHTML(o.address.street)}, ${escapeHTML(o.address.city)} - ${escapeHTML(o.address.pin)} (${escapeHTML(o.address.phone)})
                    </div>
                </div>
            </div>`;
    }).join("") + `</div>`;
}

/* =========================================================
   15. INITIALIZE FULL-STACK APP
========================================================= */
async function initApp() {
    syncThemeIcons();
    updateBadges();
    startFlashTimer();
    try {
        await Promise.all([loadProducts(), loadSessionUser(), loadOrders()]);
    } catch {
        showToast("Backend unreachable — make sure python app.py is running");
    }
}

initApp();
