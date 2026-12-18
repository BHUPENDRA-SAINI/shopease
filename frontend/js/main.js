import { api } from "./api.js";
import { config, state, updateBadges } from "./state.js";
import {
    copyCoupon,
    createNavigator,
    scrollToProducts as scrollToProductsHelper,
    showToast,
    startFlashTimer,
    syncThemeIcons,
    toggleTheme
} from "./ui.js";
import {
    closeAuthModal,
    handleAuthSubmit,
    handleSaveProfile,
    loadSessionUser,
    loginDemoUser,
    logoutUser,
    openAuthModal,
    switchAuthTab,
    updateAuthUI
} from "./auth.js";
import {
    clearSearch,
    closeAdminModal,
    closeProductModal,
    handleAddProduct,
    handleAddReview,
    handleSearch,
    hideSearchDropdown,
    loadProducts,
    openAdminModal,
    openProductModal,
    renderSearchDropdown,
    renderWishlist,
    resetFilters,
    selectVariant,
    setCategory,
    setMaxPrice,
    setSort,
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
    togglePaymentFields,
    updateQty
} from "./cart.js";
import { advanceOrderStage, cancelOrder, loadOrders, renderOrders } from "./orders.js";

const navigate = createNavigator({
    cart: renderCartPage,
    checkout: () => prefillCheckoutAddress(false),
    wishlist: renderWishlist,
    orders: renderOrders
});

const scrollToProducts = () => scrollToProductsHelper(navigate);

async function loadConfig() {
    const data = await api("/api/config");
    config.coupons = data.coupons || {};
    config.orderStages = data.orderStages || config.orderStages;
    config.freeShippingThreshold = data.freeShippingThreshold ?? 499;
    config.deliveryFee = data.deliveryFee ?? 49;
}

async function initApp() {
    syncThemeIcons();
    updateBadges();
    startFlashTimer();
    try {
        await Promise.all([loadConfig(), loadProducts(), loadSessionUser(), loadOrders()]);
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
    loginDemoUser,
    handleAuthSubmit,
    handleSaveProfile,
    logoutUser,
    openAdminModal,
    closeAdminModal,
    handleAddProduct,
    handleSearch,
    clearSearch,
    renderSearchDropdown,
    hideSearchDropdown,
    setCategory,
    setMaxPrice,
    setSort,
    resetFilters,
    openProductModal,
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
    togglePaymentFields,
    handleCheckoutSubmit: (e) => handleCheckoutSubmit(e, navigate, updateAuthUI),
    advanceOrderStage,
    cancelOrder
});

initApp();
