export const config = {
    coupons: {},
    publicCoupons: [],
    orderStages: ["Confirmed", "Packed", "Shipped", "Delivered"],
    freeShippingThreshold: 499,
    deliveryFee: 49,
    razorpayEnabled: false,
    razorpayKeyId: "",
    razorpayLiveMode: false,
    cloudinaryEnabled: false,
    googleClientId: "",
    demoAdminEnabled: true,
    flashSaleEnabled: false,
    flashSaleEndsAt: ""
};

export const MALL_CATEGORIES = [
    "Electronics",
    "Wearables",
    "Footwear",
    "Accessories",
    "Home"
];

export const MINUTES_CATEGORIES = [
    "Fruits & Vegetables",
    "Dairy & Eggs",
    "Staples & Grains",
    "Snacks & Beverages",
    "Household"
];

function safeReadJsonStorage(key, fallback) {
    try {
        const raw = localStorage.getItem(key);
        if (!raw) return fallback;
        const parsed = JSON.parse(raw);
        return Array.isArray(fallback) ? (Array.isArray(parsed) ? parsed : fallback) : (parsed ?? fallback);
    } catch {
        return fallback;
    }
}

function getInitialStoreSection() {
    try {
        const params = new URLSearchParams(window.location.search);
        const fromUrl = (params.get("store_section") || "").trim().toLowerCase();
        if (fromUrl === "mall" || fromUrl === "minutes") {
            try { localStorage.setItem("shopease_store_section", fromUrl); } catch { /* ignore */ }
            return fromUrl;
        }
        const saved = localStorage.getItem("shopease_store_section");
        if (saved === "mall" || saved === "minutes") return saved;
    } catch {
        // ignore storage errors
    }
    return "mall";
}

export const state = {
    products: [],
    sectionProducts: [],
    orders: [],
    user: null,
    cart: safeReadJsonStorage("shopease_cart", []),
    wishlist: safeReadJsonStorage("shopease_wishlist", []),
    authTab: "login",
    coupon: null,
    storeSection: getInitialStoreSection(),
    searchQuery: "",
    category: "All",
    categories: [],
    minPrice: 0,
    maxPrice: 25000,
    minPriceSet: false,
    maxPriceSet: false,
    catalogMinPrice: 0,
    catalogMaxPrice: 25000,
    minRating: 0,
    minDiscount: 0,
    selectedBrands: [],
    showAllBrands: false,
    narrowTag: null,
    maxDeliveryDays: null,
    freeShippingOnly: false,
    inStockOnly: false,
    sellerId: null,
    sellerStoreName: "",
    facets: null,
    searchItems: null,
    searchFacets: null,
    total: 0,
    page: 1,
    perPage: 12,
    totalPages: 0,
    searchLoading: false,
    viewMode: "grid",
    sort: "newest",
    currentView: "home",
    policyKey: "privacy",
    selectedVariant: null
};

state.cart = state.cart.map((item) => {
    if (!item.key) {
        const variant = item.variant || "Standard";
        return { ...item, variant, key: `${item.id}__${variant}` };
    }
    return item;
});

export const getProduct = (id) =>
    (Array.isArray(state.searchItems) ? state.searchItems.find((p) => p.id === id) : null) ||
    state.products.find((p) => p.id === id);

export function updateBadges() {
    const cartCount = state.cart.reduce((sum, item) => sum + item.qty, 0);
    const cartCountEl = document.getElementById("cart-count");
    if (cartCountEl) cartCountEl.textContent = cartCount;

    const mobCartCountHeader = document.getElementById("cart-count-mobile");
    if (mobCartCountHeader) mobCartCountHeader.textContent = cartCount;

    const cartLabelEl = document.getElementById("header-cart-label");
    const cartTotalEl = document.getElementById("header-cart-total");
    if (cartLabelEl && cartTotalEl) {
        if (cartCount === 0) {
            cartLabelEl.textContent = "My Cart";
            cartTotalEl.textContent = "0 items";
        } else {
            const { subtotal } = getTotals();
            cartLabelEl.textContent = cartCount === 1 ? "1 item" : `${cartCount} items`;
            cartTotalEl.textContent = "₹" + Number(subtotal || 0).toLocaleString("en-IN");
        }
    }

    const mobCartCount = document.getElementById("mob-cart-count");
    if (mobCartCount) mobCartCount.textContent = cartCount;

    const mobWishCount = document.getElementById("mob-wish-count");
    if (mobWishCount) mobWishCount.textContent = state.wishlist.length;

    const wishBadge = document.getElementById("wishlist-badge");
    if (wishBadge) {
        wishBadge.textContent = state.wishlist.length;
        wishBadge.classList.toggle("hidden", state.wishlist.length === 0);
    }

    const ordersBadge = document.getElementById("orders-badge");
    if (ordersBadge) {
        ordersBadge.textContent = state.orders.length;
        ordersBadge.classList.toggle("hidden", state.orders.length === 0);
    }

    const mobOrdersBadge = document.getElementById("mob-orders-badge");
    if (mobOrdersBadge) {
        mobOrdersBadge.textContent = state.orders.length;
        mobOrdersBadge.classList.toggle("hidden", state.orders.length === 0);
    }
}

export function hydrateServerCart(serverItems = []) {
    state.cart = (Array.isArray(serverItems) ? serverItems : []).map((item) => {
        const id = Number(item.product_id ?? item.id);
        const variant = item.variant || item.variant_key || "Standard";
        const variant_key = item.variant_key ?? variant;
        const qty = Number(item.quantity ?? item.qty ?? 1);
        return {
            key: item.key || `${id}__${variant}`,
            id,
            product_id: id,
            variant,
            variant_key,
            qty
        };
    });
    updateBadges();
}

export function saveLocalState() {
    if (!state.user) {
        localStorage.setItem("shopease_cart", JSON.stringify(state.cart));
    }
    localStorage.setItem("shopease_wishlist", JSON.stringify(state.wishlist));
    updateBadges();
}

export function getTotals() {
    const subtotal = state.cart.reduce((sum, item) => {
        const p = getProduct(item.id);
        return sum + (p ? p.price * item.qty : 0);
    }, 0);

    let discount = 0;
    if (state.coupon && config.coupons[state.coupon]) {
        const c = config.coupons[state.coupon];
        if (subtotal >= c.minOrder) {
            discount = c.type === "percent" ? Math.round(subtotal * (c.value / 100)) : Math.round(c.value);
            if (c.type === "percent" && c.maxDiscount != null && Number(c.maxDiscount) > 0) {
                discount = Math.min(discount, Number(c.maxDiscount));
            }
            discount = Math.max(0, Math.min(subtotal, discount));
        }
    }

    const shipping = subtotal === 0 ? 0 : (subtotal >= config.freeShippingThreshold ? 0 : config.deliveryFee);
    const total = Math.max(0, subtotal - discount + shipping);
    return { subtotal, discount, shipping, total };
}

export function isPriceFilterActive() {
    const minFloor = Number(state.catalogMinPrice || 0);
    const maxCeil = Number(state.catalogMaxPrice || 0);
    const minActive = Boolean(state.minPriceSet) && Number(state.minPrice) > minFloor;
    const maxActive = Boolean(state.maxPriceSet) && maxCeil > 0 && Number(state.maxPrice) < maxCeil;
    return { minActive, maxActive, anyActive: minActive || maxActive };
}
