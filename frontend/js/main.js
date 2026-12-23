import { api } from "./api.js";
import { config, state, updateBadges } from "./state.js";
import {
    copyCoupon,
    createNavigator,
    renderPolicyPage,
    scrollToProducts as scrollToProductsHelper,
    showToast,
    syncFlashTimer,
    syncThemeIcons,
    toggleTheme
} from "./ui.js";
import {
    closeAuthModal,
    closeSellerApplyModal,
    handleAuthSubmit,
    handleForgotPassword,
    handleResetPasswordSubmit,
    handleSaveProfile,
    handleSellerApplySubmit,
    loadSessionUser,
    loginDemoAdmin,
    loginDemoUser,
    logoutUser,
    openAuthModal,
    openSellerApplyModal,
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
    handleDeleteReview,
    handleImageFileUpload,
    handleSearch,
    hideSearchDropdown,
    loadProducts,
    openAdminModal,
    openEditProductModal,
    openProductModal,
    addModalProductToCart,
    approveSellerApp,
    approveReturnRequest,
    filterAdminReturns,
    issueRefundRequest,
    rejectReturnRequest,
    toggleModalWishlist,
    rejectSellerApp,
    renderAdminDashboard,
    suspendSellerAccount,
    renderCategories,
    renderProducts,
    renderSearchDropdown,
    renderWishlist,
    resetFilters,
    selectVariant,
    setReviewRating,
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
    toggleFlashSaleSetting,
    toggleFreeShipping,
    toggleInStock,
    filterBySeller,
    closeMobileFilters,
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
import { advanceOrderStage, cancelOrder, closeReturnModal, downloadOrderInvoice, handleReturnSubmit, loadOrders, openReturnModal, renderOrders } from "./orders.js";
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
    config.flashSaleEnabled = Boolean(data.flash_sale_enabled);
    config.flashSaleEndsAt = data.flash_sale_ends_at || "";
    syncFlashTimer(config.flashSaleEnabled, config.flashSaleEndsAt);
    updateRazorpayBanner();
}

async function initApp() {
    syncThemeIcons();
    updateBadges();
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
    openSellerApplyModal,
    closeSellerApplyModal,
    handleSellerApplySubmit,
    approveSellerApp,
    rejectSellerApp,
    suspendSellerAccount,
    filterAdminReturns,
    approveReturnRequest,
    rejectReturnRequest,
    issueRefundRequest,
    switchAuthTab,
    loginDemoAdmin,
    loginDemoUser,
    handleAuthSubmit,
    handleForgotPassword,
    handleResetPasswordSubmit: (e) => handleResetPasswordSubmit(e, navigate),
    handleSaveProfile,
    logoutUser,
    loadProducts,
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
    toggleFlashSaleSetting,
    toggleFreeShipping,
    toggleInStock,
    filterBySeller,
    closeMobileFilters,
    toggleMobileFilters,
    toggleNarrowTag,
    toggleShowAllBrands,
    resetFilters,
    openProductModal,
    addModalProductToCart,
    toggleModalWishlist,
    closeProductModal,
    selectVariant,
    setReviewRating,
    handleAddReview,
    handleDeleteReview,
    toggleWishlist,
    addToCart,
    updateQty,
    removeFromCart,
    openCartDrawer,
    closeCartDrawer,
    applyCoupon,
    applyCouponCode,
    removeCoupon,
    togglePaymentFields,
    updateRazorpayBanner,
    handleCheckoutSubmit: (e) => handleCheckoutSubmit(e, navigate, updateAuthUI),
    handlePlaceOrder: (e) => handleCheckoutSubmit(e, navigate, updateAuthUI),
    advanceOrderStage,
    cancelOrder,
    openReturnModal,
    closeReturnModal,
    handleReturnSubmit,
    downloadOrderInvoice
});

document.addEventListener("change", (e) => {
    const brandCb = e.target.closest(".brand-filter-checkbox");
    if (brandCb) {
        toggleBrand(brandCb.dataset.brand, brandCb.checked);
    }
});

document.addEventListener("click", (e) => {
    const cartBtn = e.target.closest(".cart-action-btn");
    if (cartBtn) {
        const key = cartBtn.dataset.cartKey;
        const action = cartBtn.dataset.cartAction;
        if (action === "inc") updateQty(key, 1);
        else if (action === "dec") updateQty(key, -1);
        else if (action === "rem") removeFromCart(key);
        return;
    }

    const catBtn = e.target.closest(".category-pill-btn");
    if (catBtn) {
        setCategory(catBtn.dataset.category);
        return;
    }

    const ideaBtn = e.target.closest(".popular-idea-btn");
    if (ideaBtn) {
        handleSearch(ideaBtn.dataset.searchTag);
        return;
    }

    const chipBtn = e.target.closest(".filter-chip-btn");
    if (chipBtn) {
        const { chipAction, chipVal } = chipBtn.dataset;
        if (chipAction === "clear-category") setCategory("All");
        else if (chipAction === "clear-rating") setMinRating(0);
        else if (chipAction === "clear-discount") setMinDiscount(Number(chipVal));
        else if (chipAction === "clear-freeship") toggleFreeShipping(false);
        else if (chipAction === "clear-instock") {
            const el = document.getElementById("filter-instock");
            if (el) el.checked = false;
            toggleInStock(false);
        }
        else if (chipAction === "clear-price") {
            setPriceBracket(0, state.catalogMaxPrice || 25000);
        }
        else if (chipAction === "clear-seller") filterBySeller(null);
        else if (chipAction === "clear-narrow") toggleNarrowTag(chipVal);
        else if (chipAction === "clear-brand") toggleBrand(chipVal, false);
        return;
    }

    const spotBtn = e.target.closest(".spotlight-brand-btn");
    if (spotBtn) {
        toggleBrand(spotBtn.dataset.spotlightBrand, true);
        return;
    }

    const narrowBtn = e.target.closest(".narrow-tag-btn");
    if (narrowBtn) {
        toggleNarrowTag(narrowBtn.dataset.narrowTag);
        return;
    }

    const variantBtn = e.target.closest(".variant-pill");
    if (variantBtn) {
        selectVariant(variantBtn.dataset.variant);
        return;
    }

    const wrapper = document.getElementById("search-wrapper");
    if (wrapper && !wrapper.contains(e.target)) hideSearchDropdown();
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
        closeMobileFilters();
        closeAuthModal();
        closeProductModal();
        closeAdminModal();
        closeCartDrawer();
        if (typeof closeReturnModal === "function") closeReturnModal();
        if (typeof closeSellerApplyModal === "function") closeSellerApplyModal();
    }
});

window.addEventListener("resize", () => {
    if (window.innerWidth >= 1024) closeMobileFilters();
});

initApp();
