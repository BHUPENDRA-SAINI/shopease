import { api } from "./api.js";
import { draftProductWithAI, switchAdminTab, triageSellerWithAI } from "./agent.js";
import { MALL_CATEGORIES, MINUTES_CATEGORIES, config, state, updateBadges } from "./state.js";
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
    handleResendResetOtp,
    handleResetPasswordSubmit,
    handleSaveProfile,
    handleSellerApplySubmit,
    handleVerifyResetOtp,
    loadSessionUser,
    loginDemoAdmin,
    loginDemoUser,
    logoutUser,
    openAuthModal,
    openSellerApplyModal,
    renderResetPasswordView,
    resetForgotOtpFlow,
    setupGoogleAuthCallbacks,
    switchAuthTab,
    togglePasswordVisibility,
    updateAuthUI
} from "./auth.js";
import { maybePromptGoogleOneTap } from "./googleAuth.js";
import {
    addAdminImageUrl,
    advanceSellerOrder,
    cancelQuickEditProduct,
    clearAdmFieldError,
    clearSearch,
    closeAdminModal,
    closeProductModal,
    deleteAdminCoupon,
    deleteProduct,
    dismissAdminUploadError,
    editAdminCoupon,
    fetchSearchResults,
    goToCarouselSlide,
    handleAddProduct,
    handleAddReview,
    handleAdmDragLeave,
    handleAdmDragOver,
    handleAdmDrop,
    handleDeleteReview,
    handleImageFileUpload,
    handleSearch,
    hideSearchDropdown,
    jumpToAdminInventory,
    jumpToAdminOrders,
    loadProducts,
    moveAdminImage,
    openAdminModal,
    openEditProductModal,
    openProductModal,
    openQuickEditProduct,
    renderBrandFilters,
    renderHeroFeatured,
    renderStoreSwitcherUI,
    syncPriceRangeBounds,
    loadFacets,
    removeAdminImage,
    retryAdminImageUpload,
    addModalProductToCart,
    approveSellerApp,
    approveReturnRequest,
    filterAdminReturns,
    issueRefundRequest,
    rejectReturnRequest,
    toggleModalWishlist,
    rejectSellerApp,
    renderAdminDashboard,
    resetAdminCouponForm,
    saveQuickEditProduct,
    submitAdminCouponForm,
    suspendSellerAccount,
    toggleAdminCouponField,
    toggleAdminCouponForm,
    renderCategories,
    renderProducts,
    renderSearchDropdown,
    renderWishlist,
    resetFilters,
    resetPriceRange,
    selectVariant,
    setAdminCoverImage,
    setReviewRating,
    stepCarousel,
    applyMinMaxInputs,
    schedulePriceInputApply,
    setPage,
    toggleCategoryFacet,
    scrollNarrowStrip,
    scrollSpotlight,
    setCategory,
    setMaxPrice,
    setMaxPriceSlider,
    setMinDiscount,
    setMinPriceSlider,
    setMinRating,
    setPriceBracket,
    setSort,
    setStoreSection,
    setViewMode,
    syncAdmGroceryFieldsVisibility,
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
    applyCouponFromModal,
    clearCheckoutFieldError,
    closeCartDrawer,
    closeCouponsModal,
    handleCheckoutSubmit,
    openCartDrawer,
    openCouponsModal,
    prefillCheckoutAddress,
    removeCoupon,
    removeFromCart,
    renderCartPage,
    renderCheckoutSummary,
    syncPublicCoupons,
    togglePaymentFields,
    updateQty,
    updateRazorpayBanner
} from "./cart.js";
import { advanceOrderStage, cancelOrder, closeReturnModal, downloadOrderInvoice, handleReturnSubmit, loadOrders, openReturnModal, renderOrders } from "./orders.js";
import { buildSearchUrl, createRouter, hydrateFiltersFromSearch, syncUrl } from "./router.js";
import { initVoiceSearch } from "./voiceSearch.js";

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
            const method = document.querySelector('input[name="paymentMethod"]:checked')?.value || "Razorpay";
            togglePaymentFields(method);
            const banner = document.getElementById("checkout-error-banner");
            if (banner) {
                banner.textContent = "";
                banner.classList.add("hidden");
            }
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
    fetchSearchResults,
    renderCategories,
    renderStoreSwitcherUI,
    syncPriceRangeBounds,
    renderBrandFilters,
    renderHeroFeatured,
    loadFacets
});

const scrollToProducts = () => scrollToProductsHelper(navigate);

async function loadConfig() {
    const data = await api("/api/config");
    config.orderStages = data.orderStages || config.orderStages;
    config.freeShippingThreshold = data.freeShippingThreshold ?? 499;
    config.deliveryFee = data.deliveryFee ?? 49;
    const trustFreeShip = document.getElementById("trust-free-shipping-label");
    if (trustFreeShip) trustFreeShip.textContent = `Free delivery ₹${config.freeShippingThreshold}+`;
    const availFreeShip = document.getElementById("availability-freeship-hint");
    if (availFreeShip) availFreeShip.textContent = `Orders ₹${config.freeShippingThreshold}+`;
    config.razorpayEnabled = Boolean(data.razorpayEnabled);
    config.razorpayKeyId = data.razorpayKeyId || "";
    config.razorpayLiveMode = Boolean(data.razorpayLiveMode);
    config.cloudinaryEnabled = Boolean(data.cloudinaryEnabled);
    config.googleClientId = (data.google_client_id || "").trim();
    config.demoAdminEnabled = data.demoAdminEnabled !== false;
    config.flashSaleEnabled = Boolean(data.flash_sale_enabled);
    config.flashSaleEndsAt = data.flash_sale_ends_at || "";
    if (Array.isArray(data.public_coupons)) {
        syncPublicCoupons(data.public_coupons);
    } else if (data.coupons && typeof data.coupons === "object") {
        syncPublicCoupons(
            Object.entries(data.coupons).map(([code, c]) => ({
                code,
                title: c.label || code,
                description: "",
                discount_type: c.type || "percent",
                discount_value: c.value || 0,
                min_order_amount: c.minOrder || 0,
                max_discount: c.maxDiscount ?? null,
                label: c.label || code,
                is_active: true,
                show_to_customers: true
            }))
        );
    } else {
        syncPublicCoupons([]);
    }
    syncFlashTimer(config.flashSaleEnabled, config.flashSaleEndsAt);
    updateRazorpayBanner();
}

async function initApp() {
    syncThemeIcons();
    updateBadges();
    initVoiceSearch({
        inputId: "search-input",
        buttonId: "voice-search-btn",
        onTranscript: (text) => {
            hideSearchDropdown();
            if (state.currentView !== "home") navigate("home");
            handleSearch(text);
        }
    });
    hydrateFiltersFromSearch(window.location.search);
    try {
        await Promise.all([loadConfig(), loadProducts(), loadSessionUser(), loadOrders()]);
        syncUrl(window.location.pathname + window.location.search, true);
        handleRoute(window.location.pathname, window.location.search);
        if (config.googleClientId && !state.user) {
            setupGoogleAuthCallbacks().then(() => maybePromptGoogleOneTap());
        }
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
    handleVerifyResetOtp,
    handleResendResetOtp,
    resetForgotOtpFlow,
    togglePasswordVisibility,
    handleResetPasswordSubmit: (e) => handleResetPasswordSubmit(e, navigate),
    handleSaveProfile,
    logoutUser,
    loadProducts,
    openAdminModal,
    openEditProductModal,
    closeAdminModal,
    deleteProduct,
    draftProductWithAI,
    triageSellerWithAI,
    renderAdminDashboard,
    switchAdminTab,
    openPolicy: (key) => {
        state.policyKey = key;
        navigate("policy");
    },
    handleAddProduct,
    advanceSellerOrder,
    cancelQuickEditProduct,
    clearAdmFieldError,
    jumpToAdminInventory,
    jumpToAdminOrders,
    openQuickEditProduct,
    saveQuickEditProduct,
    handleImageFileUpload,
    handleAdmDragOver,
    handleAdmDragLeave,
    handleAdmDrop,
    dismissAdminUploadError,
    retryAdminImageUpload,
    moveAdminImage,
    addAdminImageUrl,
    removeAdminImage,
    setAdminCoverImage,
    goToCarouselSlide,
    stepCarousel,
    handleSearch,
    clearSearch,
    renderSearchDropdown,
    hideSearchDropdown,
    applyMinMaxInputs,
    schedulePriceInputApply,
    setPage,
    toggleCategoryFacet,
    scrollNarrowStrip,
    scrollSpotlight,
    setCategory,
    setMaxPrice,
    setMaxPriceSlider,
    setMinDiscount,
    setMinPriceSlider,
    setMinRating,
    setPriceBracket,
    resetPriceRange,
    setSort,
    setStoreSection,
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
    applyCouponFromModal,
    clearCheckoutFieldError,
    deleteAdminCoupon,
    editAdminCoupon,
    openCouponsModal,
    closeCouponsModal,
    resetAdminCouponForm,
    submitAdminCouponForm,
    toggleAdminCouponField,
    toggleAdminCouponForm,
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
        return;
    }
    const catFacetCb = e.target.closest(".category-facet-checkbox");
    if (catFacetCb) {
        toggleCategoryFacet(catFacetCb.dataset.catFacet, catFacetCb.checked);
        return;
    }
    if (e.target.id === "adm-store-section") {
        const nextSec = e.target.value === "minutes" ? "minutes" : "mall";
        syncAdmGroceryFieldsVisibility(nextSec);
        const catEl = document.getElementById("adm-category");
        if (catEl) {
            const targetCats = nextSec === "minutes" ? MINUTES_CATEGORIES : MALL_CATEGORIES;
            if (!targetCats.includes(catEl.value)) {
                catEl.value = targetCats[0];
            }
        }
        return;
    }
    if (e.target.id === "adm-category") {
        const inferred = MINUTES_CATEGORIES.includes(e.target.value) ? "minutes" : "mall";
        const secEl = document.getElementById("adm-store-section");
        if (secEl) secEl.value = inferred;
        syncAdmGroceryFieldsVisibility(inferred);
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

    const subnavCatBtn = e.target.closest(".subnav-cat-btn");
    if (subnavCatBtn) {
        setCategory(subnavCatBtn.dataset.subnavCat);
        navigate("home");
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
        if (chipAction === "clear-query") clearSearch();
        else if (chipAction === "clear-category") setCategory("All");
        else if (chipAction === "clear-category-item") toggleCategoryFacet(chipVal, false);
        else if (chipAction === "clear-rating") setMinRating(0);
        else if (chipAction === "clear-discount") setMinDiscount(Number(chipVal));
        else if (chipAction === "clear-freeship") {
            const el = document.getElementById("filter-freeship");
            if (el) el.checked = false;
            toggleFreeShipping(false);
        }
        else if (chipAction === "clear-instock") {
            const el = document.getElementById("filter-instock");
            if (el) el.checked = false;
            toggleInStock(false);
        }
        else if (chipAction === "clear-price") {
            resetPriceRange();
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
    } else if (e.key === "ArrowRight" || e.key === "ArrowLeft") {
        const modal = document.getElementById("product-modal");
        const inField = ["INPUT", "TEXTAREA", "SELECT"].includes(document.activeElement?.tagName);
        if (modal && !modal.classList.contains("hidden") && !inField) {
            stepCarousel(e.key === "ArrowRight" ? 1 : -1);
        }
    } else if (e.key === "Escape") {
        hideSearchDropdown();
        closeMobileFilters();
        closeAuthModal();
        closeProductModal();
        closeAdminModal();
        closeCartDrawer();
        closeCouponsModal();
        if (typeof closeReturnModal === "function") closeReturnModal();
        if (typeof closeSellerApplyModal === "function") closeSellerApplyModal();
    }
});

window.addEventListener("resize", () => {
    if (window.innerWidth >= 768) closeMobileFilters();
});

initApp();
