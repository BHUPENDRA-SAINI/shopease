import { api } from "./api.js";
import { config, state, updateBadges } from "./state.js";
import {
    copyCoupon,
    createNavigator,
    renderPolicyPage,
    scrollToProducts as scrollToProductsHelper,
    showToast,
    startFlashTimer,
    syncThemeIcons,
    toggleTheme
} from "./ui.js";
import {
    closeAuthModal,
    handleAuthSubmit,
    handleForgotPassword,
    handleResetPasswordSubmit,
    handleSaveProfile,
    loadSessionUser,
    loginDemoAdmin,
    loginDemoUser,
    logoutUser,
    openAuthModal,
    renderResetPasswordView,
    switchAuthTab,
    updateAuthUI
} from "./auth.js";
import {
    clearSearch,
    closeAdminModal,
    closeProductModal,
    deleteProduct,
    handleAddProduct,
    handleAddReview,
    handleImageFileUpload,
    handleSearch,
    hideSearchDropdown,
    loadProducts,
    openAdminModal,
    openEditProductModal,
    openProductModal,
    addModalProductToCart,
    toggleModalWishlist,
    renderAdminDashboard,
    renderCategories,
    renderProducts,
    renderSearchDropdown,
    renderWishlist,
    resetFilters,
    selectVariant,
    applyMinMaxInputs,
    scrollNarrowStrip,
    scrollSpotlight,
    setCategory,
    setMaxPrice,
    setMinDiscount,
    setMinRating,
    setPriceBracket,
    setSort,
    setViewMode,
    toggleBrand,
    toggleDeliveryFilter,
    toggleFreeShipping,
    toggleMobileFilters,
    toggleNarrowTag,
    toggleShowAllBrands,
    toggleWishlist
} from "./products.js";
import {
    addToCart,
    applyCoupon,
    applyCouponCode,
    closeCartDrawer,
    fillUpiSuffix,
    formatCardNumber,
    formatExpiry,
    handleCheckoutSubmit,
    openCartDrawer,
    prefillCheckoutAddress,
    removeCoupon,
    removeFromCart,
    renderCartPage,
    renderCheckoutSummary,
    togglePaymentFields,
    updateQty,
    updateRazorpayBanner
} from "./cart.js";
import { advanceOrderStage, cancelOrder, downloadOrderInvoice, loadOrders, renderOrders } from "./orders.js";
import { buildSearchUrl, createRouter, syncUrl } from "./router.js";

const VIEW_PATHS = {
    home: () => buildSearchUrl(),
    cart: () => "/cart",
    orders: () => "/orders",
    admin: () => "/admin",
    "reset-password": () => window.location.pathname + window.location.search,
    policy: () => `/${state.policyKey || "privacy"}`,
    wishlist: () => "/wishlist",
    checkout: () => "/checkout"
};

const navigate = createNavigator(
    {
        cart: renderCartPage,
        checkout: () => {
            prefillCheckoutAddress(false);
            renderCheckoutSummary();
            updateRazorpayBanner();
        },
        wishlist: renderWishlist,
        orders: renderOrders,
        admin: renderAdminDashboard,
        "reset-password": renderResetPasswordView,
        policy: () => renderPolicyPage(state.policyKey)
    },
    (view) => {
        const path = VIEW_PATHS[view] ? VIEW_PATHS[view]() : "/";
        syncUrl(path);
    }
);

const { handleRoute } = createRouter({
    navigate,
    openProductModal,
    closeProductModal,
    closeAuthModal,
    closeAdminModal,
    closeCartDrawer,
    renderProducts,
    renderCategories
});

const scrollToProducts = () => scrollToProductsHelper(navigate);

async function loadConfig() {
    const data = await api("/api/config");
    config.coupons = data.coupons || {};
    config.orderStages = data.orderStages || config.orderStages;
    config.freeShippingThreshold = data.freeShippingThreshold ?? 499;
    config.deliveryFee = data.deliveryFee ?? 49;
    config.razorpayEnabled = Boolean(data.razorpayEnabled);
    config.razorpayKeyId = data.razorpayKeyId || "";
    config.razorpayLiveMode = Boolean(data.razorpayLiveMode);
    config.cloudinaryEnabled = Boolean(data.cloudinaryEnabled);
    config.demoAdminEnabled = data.demoAdminEnabled !== false;
    updateRazorpayBanner();
}

async function initApp() {
    syncThemeIcons();
    updateBadges();
    startFlashTimer();
    try {
        await Promise.all([loadConfig(), loadProducts(), loadSessionUser(), loadOrders()]);
        syncUrl(window.location.pathname + window.location.search, true);
        handleRoute(window.location.pathname, window.location.search);
    } catch {
        showToast("Backend unreachable — make sure python app.py is running");
    }
}

Object.assign(window, {
    state,
    navigate,
    scrollToProducts,
    toggleTheme,
    copyCoupon,
    openAuthModal,
    closeAuthModal,
    switchAuthTab,
    loginDemoAdmin,
    loginDemoUser,
    handleAuthSubmit,
    handleForgotPassword,
    handleResetPasswordSubmit: (e) => handleResetPasswordSubmit(e, navigate),
    handleSaveProfile,
    logoutUser,
    openAdminModal,
    openEditProductModal,
    closeAdminModal,
    deleteProduct,
    renderAdminDashboard,
    openPolicy: (key) => {
        state.policyKey = key;
        navigate("policy");
    },
    handleAddProduct,
    handleImageFileUpload,
    handleSearch,
    clearSearch,
    renderSearchDropdown,
    hideSearchDropdown,
    applyMinMaxInputs,
    scrollNarrowStrip,
    scrollSpotlight,
    setCategory,
    setMaxPrice,
    setMinDiscount,
    setMinRating,
    setPriceBracket,
    setSort,
    setViewMode,
    toggleBrand,
    toggleDeliveryFilter,
    toggleFreeShipping,
    toggleMobileFilters,
    toggleNarrowTag,
    toggleShowAllBrands,
    resetFilters,
    openProductModal,
    addModalProductToCart,
    toggleModalWishlist,
    closeProductModal,
    selectVariant,
    handleAddReview,
    toggleWishlist,
    addToCart,
    updateQty,
    removeFromCart,
    openCartDrawer,
    closeCartDrawer,
    applyCoupon,
    applyCouponCode,
    removeCoupon,
    fillUpiSuffix,
    formatCardNumber,
    formatExpiry,
    togglePaymentFields,
    updateRazorpayBanner,
    handleCheckoutSubmit: (e) => handleCheckoutSubmit(e, navigate, updateAuthUI),
    handlePlaceOrder: (e) => handleCheckoutSubmit(e, navigate, updateAuthUI),
    advanceOrderStage,
    cancelOrder,
    downloadOrderInvoice
});

document.addEventListener("keydown", (e) => {
    if ((e.metaKey || e.ctrlKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        document.getElementById("search-input")?.focus();
    } else if (e.key === "/" && !["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName)) {
        e.preventDefault();
        document.getElementById("search-input")?.focus();
    } else if (e.key === "Escape") {
        hideSearchDropdown();
        closeAuthModal();
        closeProductModal();
        closeAdminModal();
        closeCartDrawer();
    }
});

initApp();
