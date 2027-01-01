import { api } from "./api.js";
import { renderProducts } from "./products.js";
import { config, getProduct, getTotals, hydrateServerCart, saveLocalState, state, updateBadges } from "./state.js";
import { escapeHTML, formatINR, showToast, syncBodyScrollLock } from "./ui.js";

let isSubmittingCheckout = false;

function getCartProductTotal(productId) {
    return state.cart
        .filter((c) => c.id === productId)
        .reduce((sum, c) => sum + c.qty, 0);
}

function groupCartByStoreSection() {
    const minutes = [];
    const mall = [];
    for (const item of state.cart) {
        const p = getProduct(item.id);
        if (!p) continue;
        if ((p.store_section || "mall") === "minutes") {
            minutes.push({ item, product: p });
        } else {
            mall.push({ item, product: p });
        }
    }
    return { minutes, mall, isMixed: minutes.length > 0 && mall.length > 0 };
}

function renderSplitDeliveryNotice(isMixed) {
    if (!isMixed) return "";
    return `
        <div class="rounded-xl border border-emerald-500/25 bg-emerald-500/10 px-3 py-2 text-[11px] leading-snug text-[#0C831F] dark:text-[#22C55E] flex items-start gap-2">
            <span class="shrink-0 mt-0.5"><svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"/></svg></span>
            <span><strong>Split delivery:</strong> Minutes items arrive in <strong>15–20 mins</strong>; Mall items ship separately in <strong>2–5 days</strong>.</span>
        </div>`;
}

function renderGroupHeading(section, count) {
    if (section === "minutes") {
        return `
            <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-emerald-500/12 dark:bg-emerald-500/12 border border-emerald-500/20">
                <span class="text-[11px] font-extrabold text-[#0C831F] dark:text-[#22C55E] flex items-center gap-1.5"><svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"/></svg> Minutes Grocery <span class="font-semibold opacity-80">(${count})</span></span>
                <span class="text-[10px] font-bold text-[#0C831F] dark:text-[#22C55E] whitespace-nowrap">15–20 min delivery</span>
            </div>`;
    }
    return `
        <div class="flex items-center justify-between gap-2 px-2.5 py-1.5 rounded-lg bg-[#EFEFF2] dark:bg-[#1B1B21] border border-black/[0.08] dark:border-white/[0.08]">
            <span class="text-[11px] font-extrabold text-[#2563EB] dark:text-[#8AB4F8] flex items-center gap-1.5"><svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m21 7.5-9-5.25L3 7.5m18 0-9 5.25m9-5.25v9l-9 5.25M3 7.5l9 5.25M3 7.5v9l9 5.25m0-9v9"/></svg> ShopEase Mall <span class="font-semibold opacity-80">(${count})</span></span>
            <span class="text-[10px] font-bold text-[#2563EB] dark:text-[#8AB4F8] whitespace-nowrap">Standard Mall delivery</span>
        </div>`;
}

function refreshCartViews() {
    try {
        renderCartDrawer();
        if (state.currentView === "home") renderProducts();
        if (state.currentView === "cart") renderCartPage();
        if (state.currentView === "checkout") renderCheckoutSummary();
    } catch (err) {
        console.error("Cart UI refresh error:", err);
    }
}

export function clearCartState() {
    state.cart = [];
    state.coupon = null;
    localStorage.removeItem("shopease_cart");
    updateBadges();
    refreshCartViews();
}

export async function syncCartFromServer() {
    if (!state.user) return;
    try {
        const data = await api("/api/cart");
        hydrateServerCart(data.items || []);
        refreshCartViews();
        if (data.adjusted) {
            showToast("Some cart items were adjusted to match live stock");
        }
    } catch (err) {
        console.error("Failed to sync cart:", err);
    }
}

export async function mergeGuestCartAfterAuth() {
    let guestItems = [];
    try {
        guestItems = JSON.parse(localStorage.getItem("shopease_cart") || "[]");
    } catch {
        guestItems = [];
    }
    if (!Array.isArray(guestItems) || guestItems.length === 0) {
        await syncCartFromServer();
        return;
    }

    const payload = {
        items: guestItems.map((item) => ({
            product_id: item.product_id ?? item.id,
            variant_key: item.variant_key ?? item.variant ?? "",
            quantity: item.quantity ?? item.qty ?? 1
        }))
    };

    try {
        const data = await api("/api/cart/merge", {
            method: "POST",
            body: JSON.stringify(payload)
        });
        localStorage.removeItem("shopease_cart");
        hydrateServerCart(data.items || []);
        refreshCartViews();
        if (data.adjusted) {
            showToast("Cart synced — some quantities were adjusted to live stock");
        } else if (data.merged_count > 0) {
            showToast(`Merged ${data.merged_count} guest cart item(s) into your account`);
        }
    } catch (err) {
        console.error("Failed to merge guest cart:", err);
        await syncCartFromServer();
    }
}

export function prefillCheckoutAddress(force = false) {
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

function pulseCartBadge() {
    ["cart-count", "mob-cart-count"].forEach((id) => {
        const badge = document.getElementById(id);
        if (!badge) return;
        badge.classList.add("transition-transform", "duration-200", "scale-125");
        setTimeout(() => badge.classList.remove("scale-125"), 220);
    });
}

export function addToCart(id, variant = null, silent = false) {
    const p = getProduct(id);
    if (!p) return;
    const stock = p.stock ?? 15;
    if (stock <= 0) {
        showToast(`"${p.name}" is out of stock`);
        return;
    }
    const totalInCart = state.cart
        .filter((c) => c.id === id)
        .reduce((sum, c) => sum + c.qty, 0);
    if (totalInCart >= stock) {
        showToast(`Only ${stock} left in stock for "${p.name}"`);
        return;
    }
    const chosenVariant = variant || p.variants?.[0] || "Standard";
    const variantKey = chosenVariant;
    const key = `${id}__${chosenVariant}`;
    const existing = state.cart.find((c) => c.key === key);

    if (existing) existing.qty += 1;
    else state.cart.push({ key, id, product_id: id, variant: chosenVariant, variant_key: variantKey, qty: 1 });

    saveLocalState();
    pulseCartBadge();
    refreshCartViews();
    if (!silent) showToast(`Added "${p.name}" (${chosenVariant}) to cart`);

    if (state.user) {
        api("/api/cart/items", {
            method: "POST",
            body: JSON.stringify({ product_id: id, variant_key: variantKey, quantity: 1 })
        })
            .then((data) => {
                hydrateServerCart(data.items || []);
                refreshCartViews();
                if (data.adjusted) showToast(`Quantity adjusted to available stock (${stock})`);
            })
            .catch((err) => {
                showToast(err.message);
                syncCartFromServer();
            });
    }
}

export function updateQty(key, delta) {
    const item = state.cart.find((c) => c.key === key);
    if (!item) return;
    if (delta > 0) {
        const p = getProduct(item.id);
        const stock = p?.stock ?? 15;
        const totalInCart = state.cart
            .filter((c) => c.id === item.id)
            .reduce((sum, c) => sum + c.qty, 0);
        if (totalInCart + delta > stock) {
            showToast(`Only ${stock} left in stock for "${p?.name || "this item"}"`);
            return;
        }
    }
    const nextQty = item.qty + delta;
    const itemId = item.id;
    const variantKey = item.variant_key ?? item.variant ?? "";

    item.qty = nextQty;
    if (item.qty <= 0) state.cart = state.cart.filter((c) => c.key !== key);
    saveLocalState();
    refreshCartViews();

    if (state.user) {
        api("/api/cart/items", {
            method: "PUT",
            body: JSON.stringify({ product_id: itemId, variant_key: variantKey, quantity: Math.max(0, nextQty) })
        })
            .then((data) => {
                hydrateServerCart(data.items || []);
                refreshCartViews();
            })
            .catch((err) => {
                showToast(err.message);
                syncCartFromServer();
            });
    }
}

export function removeFromCart(key) {
    const item = state.cart.find((c) => c.key === key);
    state.cart = state.cart.filter((c) => c.key !== key);
    saveLocalState();
    refreshCartViews();
    showToast("Removed from cart");

    if (state.user && item) {
        const variantKey = item.variant_key ?? item.variant ?? "";
        const qs = `?variant_key=${encodeURIComponent(variantKey)}`;
        api(`/api/cart/items/${item.id}${qs}`, { method: "DELETE" })
            .then((data) => {
                hydrateServerCart(data.items || []);
                refreshCartViews();
            })
            .catch((err) => {
                console.error("Failed to remove cart item:", err);
                syncCartFromServer();
            });
    }
}

export function openCartDrawer() {
    renderCartDrawer();
    document.getElementById("cart-drawer-backdrop")?.classList.remove("hidden");
    syncBodyScrollLock();
}

export function closeCartDrawer() {
    document.getElementById("cart-drawer-backdrop")?.classList.add("hidden");
    syncBodyScrollLock();
}

export function renderCartDrawer() {
    const bodyEl = document.getElementById("cart-drawer-body");
    const footerEl = document.getElementById("cart-drawer-footer");
    if (!bodyEl || !footerEl) return;

    const { subtotal } = getTotals();
    const threshold = config.freeShippingThreshold || 499;
    const pct = Math.min(100, Math.round((subtotal / threshold) * 100));
    const shippingMsg = subtotal >= threshold
        ? "You unlocked FREE Delivery!"
        : `Add ${formatINR(threshold - subtotal)} more for FREE Delivery`;

    if (state.cart.length === 0) {
        bodyEl.innerHTML = `
            <div class="text-center py-12">
                <div class="mb-3"><svg class="w-8 h-8 mx-auto text-[#3F3F4A] dark:text-[#9A9AA6]" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 10.5V6a3.75 3.75 0 1 0-7.5 0v4.5m11.356-1.993 1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 0 1-1.12-1.243l1.264-12A1.125 1.125 0 0 1 5.513 7.5h12.974c.576 0 1.059.435 1.119 1.007Z"/></svg></div>
                <p class="text-[#3F3F4A] dark:text-[#9A9AA6] text-sm">Your cart is empty</p>
            </div>`;
        footerEl.innerHTML = `
            <button onclick="closeCartDrawer(); navigate('cart');" class="w-full min-h-[40px] py-2.5 rounded-full border border-black/[0.09] dark:border-white/[0.12] text-xs font-bold text-[#111114] dark:text-[#F5F5F7] hover:border-black/25 dark:hover:border-white/25 cursor-pointer">
                View Full Cart
            </button>`;
        return;
    }

    const { minutes, mall, isMixed } = groupCartByStoreSection();
    const renderDrawerItem = ({ item, product: p }) => {
        const stock = Number(p.stock ?? 15);
        const totalForProd = getCartProductTotal(item.id);
        const atMax = totalForProd >= stock;
        const isMinutesItem = (p.store_section || "mall") === "minutes";
        const stockHint = atMax
            ? `<span class="text-[10px] font-bold text-amber-700 dark:text-amber-400">Max stock (${stock})</span>`
            : (stock <= 5 ? `<span class="text-[10px] font-semibold text-amber-700 dark:text-amber-400">Only ${stock} left</span>` : "");
        return `
            <div class="flex gap-3 bg-[#EFEFF2]/50 dark:bg-[#1B1B21] p-3 rounded-xl border border-black/[0.09] dark:border-white/[0.08]">
                <div class="w-16 h-16 rounded-lg overflow-hidden shrink-0 bg-[#F4F4F6] dark:bg-[#1B1B22] ring-1 ring-inset ring-black/10 dark:ring-white/10">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-cover product-photo-soft">
                </div>
                <div class="flex-1 min-w-0">
                    <div class="flex items-center gap-1.5 mb-0.5 flex-wrap">
                        <span class="px-1.5 py-0.5 rounded text-[9px] font-bold ${isMinutesItem ? "bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E]" : "bg-black/[0.05] dark:bg-white/[0.08] text-[#111114] dark:text-[#F5F5F7]"}">${isMinutesItem ? `<svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"/></svg> 15–20 min` : "Mall • 2–5 days"}</span>
                        ${stockHint}
                    </div>
                    <h4 class="text-sm font-bold text-[#111114] dark:text-white truncate">${escapeHTML(p.name)}</h4>
                    <div class="flex items-center justify-between gap-2 text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6] tabular-nums">
                        <span class="truncate">${escapeHTML(item.variant)} • ${formatINR(p.price)}</span>
                        ${item.qty > 1 ? `<span class="font-bold text-[#111114] dark:text-white shrink-0">${formatINR(p.price * item.qty)}</span>` : ""}
                    </div>
                    <div class="flex items-center justify-between mt-2 gap-2">
                        <div class="inline-flex items-center h-8 border border-black/[0.1] dark:border-white/[0.12] rounded-lg bg-white dark:bg-[#131317] overflow-hidden">
                            <button data-cart-action="dec" data-cart-key="${escapeHTML(item.key)}" aria-label="Decrease quantity" class="cart-action-btn w-8 h-8 flex items-center justify-center text-sm font-bold hover:bg-black/5 dark:hover:bg-white/6 cursor-pointer transition">−</button>
                            <span class="px-2 text-xs font-bold tabular-nums min-w-[20px] text-center">${item.qty}</span>
                            <button data-cart-action="inc" data-cart-key="${escapeHTML(item.key)}" ${atMax ? "disabled title='Maximum stock reached'" : ""} aria-label="${atMax ? "Maximum stock reached" : "Increase quantity"}" class="cart-action-btn w-8 h-8 flex items-center justify-center text-sm font-bold transition ${atMax ? "opacity-40 cursor-not-allowed" : "hover:bg-black/5 dark:hover:bg-white/6 cursor-pointer"}">+</button>
                        </div>
                        <button data-cart-action="rem" data-cart-key="${escapeHTML(item.key)}" class="cart-action-btn h-8 px-2.5 rounded-full text-xs text-red-600 dark:text-red-400 hover:bg-red-500/10 font-semibold cursor-pointer transition">Remove</button>
                    </div>
                </div>
            </div>`;
    };

    const groupsHtml = [
        minutes.length ? `<div class="space-y-2.5">${renderGroupHeading("minutes", minutes.reduce((s, x) => s + x.item.qty, 0))}${minutes.map(renderDrawerItem).join("")}</div>` : "",
        mall.length ? `<div class="space-y-2.5">${renderGroupHeading("mall", mall.reduce((s, x) => s + x.item.qty, 0))}${mall.map(renderDrawerItem).join("")}</div>` : ""
    ].filter(Boolean).join("");

    const useEmeraldProgress = subtotal >= threshold || (minutes.length > 0 && mall.length === 0);
    bodyEl.innerHTML = `
        <div class="bg-[#EFEFF2]/60 dark:bg-[#1B1B21] p-3 rounded-xl border border-black/[0.09] dark:border-white/[0.08]">
            <div class="text-xs font-semibold text-[#111114] dark:text-[#F5F5F7] mb-1.5">${shippingMsg}</div>
            <div class="w-full h-1.5 bg-black/[0.09] dark:bg-white/10 rounded-full overflow-hidden">
                <div class="h-full transition-all duration-300 ${useEmeraldProgress ? "bg-[#0C831F] dark:bg-[#22C55E]" : "bg-[#111114] dark:bg-[#1D4ED8]"}" style="width: ${pct}%"></div>
            </div>
        </div>
        ${renderSplitDeliveryNotice(isMixed)}
        ${groupsHtml}
    `;

    footerEl.innerHTML = `
        <div class="flex items-center justify-between text-sm font-bold mb-3">
            <span class="text-slate-600 dark:text-[#9A9AA6]">Subtotal</span>
            <span class="text-lg font-extrabold text-[#111114] dark:text-white tabular-nums">${formatINR(subtotal)}</span>
        </div>
        <div class="grid grid-cols-2 gap-2.5">
            <button onclick="closeCartDrawer(); navigate('cart');" class="min-h-[40px] py-2.5 rounded-full border border-black/[0.09] dark:border-white/[0.12] text-xs font-bold text-[#111114] dark:text-[#F5F5F7] hover:border-black/25 dark:hover:border-white/25 cursor-pointer">
                View Full Cart
            </button>
            <button onclick="closeCartDrawer(); navigate('checkout');" class="min-h-[40px] btn-wine py-2.5 rounded-full text-xs font-bold cursor-pointer">
                Checkout →
            </button>
        </div>`;
}

export function syncPublicCoupons(publicCoupons = [], { clearIfMissing = false, invalidatedCodes = [] } = {}) {
    const list = Array.isArray(publicCoupons) ? publicCoupons : [];
    config.publicCoupons = list;
    const map = {};
    for (const c of list) {
        if (!c || !c.code) continue;
        map[c.code] = {
            type: c.discount_type || c.type || "percent",
            value: Number(c.discount_value ?? c.value ?? 0),
            minOrder: Number(c.min_order_amount ?? c.minOrder ?? 0),
            maxDiscount: c.max_discount ?? c.maxDiscount ?? null,
            label: c.label || c.title || c.code
        };
    }
    config.coupons = map;
    const invalidated = Array.isArray(invalidatedCodes)
        ? invalidatedCodes.map((x) => String(x || "").trim().toUpperCase()).filter(Boolean)
        : [];
    if (state.coupon) {
        const applied = String(state.coupon).trim().toUpperCase();
        if (invalidated.includes(applied) || (clearIfMissing && !config.coupons[applied])) {
            removeCoupon();
        }
    }
    renderStorefrontCouponsUI();
}

export function renderStorefrontCouponsUI() {
    const list = Array.isArray(config.publicCoupons) ? config.publicCoupons : [];
    const pillBtn = document.getElementById("subnav-coupons-btn");
    if (pillBtn) {
        if (list.length === 0) {
            pillBtn.classList.add("hidden");
            pillBtn.innerHTML = "";
            pillBtn.removeAttribute("title");
        } else {
            const codes = list.map((c) => c.code).join(", ");
            pillBtn.title = codes;
            pillBtn.innerHTML = `<svg class="w-3.5 h-3.5 shrink-0" fill="none" stroke="currentColor" stroke-width="1.85" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9.568 3H5.25A2.25 2.25 0 0 0 3 5.25v4.318c0 .597.237 1.17.659 1.591l9.581 9.581c.699.699 1.78.872 2.607.33a18.095 18.095 0 0 0 5.223-5.223c.542-.827.369-1.908-.33-2.607L11.16 3.66A2.25 2.25 0 0 0 9.568 3Z"/><path stroke-linecap="round" stroke-linejoin="round" d="M6 6h.008v.008H6V6Z"/></svg><span>Offers</span><span class="px-1.5 py-0.5 rounded-full bg-[#1D4ED8]/15 dark:bg-[#93C5FD]/20 text-[10px] font-bold leading-none tabular-nums">${list.length}</span>`;
            pillBtn.classList.remove("hidden");
        }
    }

    const viewBtn = document.getElementById("cart-view-coupons-btn");
    if (viewBtn) viewBtn.classList.toggle("hidden", list.length === 0);

    const placeholder = list.length > 0
        ? list.slice(0, 3).map((c) => c.code).join(" / ")
        : "Enter coupon code";
    const cartInput = document.getElementById("coupon-input");
    if (cartInput) cartInput.placeholder = placeholder;

    const chipsWrap = document.getElementById("cart-coupon-chips");
    if (chipsWrap) {
        chipsWrap.innerHTML = list.map((c) => `
            <button type="button" onclick="applyCouponCode('${escapeHTML(c.code)}')" class="text-[11px] font-semibold px-2 py-0.5 rounded-full border border-black/[0.09] dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/25 text-[#2563EB] dark:text-[#8AB4F8] cursor-pointer">${escapeHTML(c.code)}</button>
        `).join("");
    }

    const modal = document.getElementById("coupons-modal");
    if (modal && !modal.classList.contains("hidden")) {
        renderCouponsModalBody();
    }
    if (state.currentView === "checkout") {
        renderCheckoutSummary();
    }
}

function renderCouponsModalBody() {
    const body = document.getElementById("coupons-modal-body");
    if (!body) return;
    const list = Array.isArray(config.publicCoupons) ? config.publicCoupons : [];
    if (list.length === 0) {
        body.innerHTML = `
            <div class="rounded-xl border border-black/[0.09] dark:border-white/[0.08] p-6 text-center text-sm text-[#3F3F4A] dark:text-[#9A9AA6]">
                No public promo codes are active right now. Check back soon!
            </div>`;
        return;
    }
    body.innerHTML = list.map((c) => {
        const isApplied = state.coupon === c.code;
        const expiryBadge = c.expires_at
            ? `<span class="px-2 py-0.5 rounded-full bg-amber-500/12 text-amber-700 dark:text-amber-400 text-[10px] font-bold">Ends ${escapeHTML(String(c.expires_at).slice(0, 10))}</span>`
            : "";
        return `
            <div class="rounded-2xl border ${isApplied ? "border-[#0C831F] dark:border-[#22C55E] bg-emerald-500/10" : "border-black/[0.09] dark:border-white/[0.08] bg-[#EFEFF2]/40 dark:bg-[#1B1B21]"} p-4 space-y-2">
                <div class="flex items-start justify-between gap-2">
                    <div class="min-w-0">
                        <div class="flex items-center gap-2 flex-wrap">
                            <span class="font-mono text-xs font-extrabold px-2.5 py-0.5 rounded-md bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12 tracking-wider">${escapeHTML(c.code)}</span>
                            <span class="text-xs font-bold text-[#0C831F] dark:text-[#22C55E]">${escapeHTML(c.label)}</span>
                            ${expiryBadge}
                        </div>
                        <h3 class="text-sm font-extrabold text-[#111114] dark:text-white mt-1.5">${escapeHTML(c.title)}</h3>
                        ${c.description ? `<p class="text-xs text-slate-600 dark:text-[#9A9AA6] mt-0.5 leading-snug">${escapeHTML(c.description)}</p>` : ""}
                    </div>
                </div>
                <div class="flex items-center justify-between gap-2 pt-1.5 border-t border-black/[0.09]/60 dark:border-white/[0.08]">
                    <span class="text-[11px] text-[#3F3F4A] dark:text-[#9A9AA6]">${c.min_order_amount > 0 ? `Min order: ${formatINR(c.min_order_amount)}` : "No minimum order"}</span>
                    <button type="button" onclick="applyCouponFromModal('${escapeHTML(c.code)}')" class="min-h-[36px] px-3.5 py-1.5 rounded-full text-xs font-bold cursor-pointer ${isApplied ? "bg-[#0C831F] dark:bg-[#22C55E]/20 text-[#0C831F] dark:text-[#22C55E]" : "btn-wine"}">
                        ${isApplied ? "Applied" : "Apply Coupon"}
                    </button>
                </div>
            </div>`;
    }).join("");
}

export function openCouponsModal() {
    renderCouponsModalBody();
    document.getElementById("coupons-modal")?.classList.remove("hidden");
    syncBodyScrollLock();
}

export function closeCouponsModal() {
    document.getElementById("coupons-modal")?.classList.add("hidden");
    syncBodyScrollLock();
}

export function applyCouponFromModal(code) {
    const clean = String(code || "").trim().toUpperCase();
    if (!clean) return;
    navigator.clipboard?.writeText(clean).catch(() => {});
    const cartInput = document.getElementById("coupon-input");
    const checkoutInput = document.getElementById("checkout-coupon-input");
    if (cartInput) cartInput.value = clean;
    if (checkoutInput) checkoutInput.value = clean;

    if (state.currentView === "checkout") {
        applyCoupon("checkout");
    } else if (state.currentView === "cart") {
        applyCoupon("cart");
    } else {
        state.coupon = clean;
        updateCartSummary();
        showToast(`Coupon ${clean} copied & saved for checkout!`);
    }
    closeCouponsModal();
}

export function applyCouponCode(code) {
    const input = document.getElementById("coupon-input");
    if (input) input.value = code;
    applyCoupon();
}

export function applyCoupon(source = "cart") {
    const isCheckout = source === "checkout";
    const inputId = isCheckout ? "checkout-coupon-input" : "coupon-input";
    const msgId = isCheckout ? "checkout-coupon-msg" : "coupon-msg";
    const code = (document.getElementById(inputId)?.value || "").trim().toUpperCase();
    const coupon = config.coupons[code];

    const setCouponFeedback = (html) => {
        const targetMsg = document.getElementById(msgId);
        if (targetMsg) targetMsg.innerHTML = html;
        const otherMsg = document.getElementById(isCheckout ? "coupon-msg" : "checkout-coupon-msg");
        if (otherMsg && state.coupon) otherMsg.innerHTML = html;
    };

    if (!coupon) {
        const visibleCodes = (config.publicCoupons || []).map((c) => c.code);
        const hint = visibleCodes.length ? ` Try ${visibleCodes.slice(0, 3).join(", ")}.` : "";
        setCouponFeedback(`<span class="text-red-600 dark:text-red-400">Invalid or unavailable coupon code.${escapeHTML(hint)}</span>`);
        return;
    }

    const { subtotal } = getTotals();
    if (subtotal < coupon.minOrder) {
        setCouponFeedback(`<span class="text-amber-700 dark:text-amber-400">Minimum order of ${formatINR(coupon.minOrder)} required for ${escapeHTML(code)}</span>`);
        return;
    }

    state.coupon = code;
    const cartInput = document.getElementById("coupon-input");
    const checkoutInput = document.getElementById("checkout-coupon-input");
    if (cartInput) cartInput.value = code;
    if (checkoutInput) checkoutInput.value = code;
    const okHtml = `<span class="text-[#0C831F] dark:text-[#22C55E] font-semibold">${escapeHTML(code)} applied (${escapeHTML(coupon.label)}) <button type="button" onclick="removeCoupon()" class="underline ml-1 text-red-600 dark:text-red-400 cursor-pointer">Remove</button></span>`;
    updateCartSummary();
    if (isCheckout) renderCheckoutSummary();
    setCouponFeedback(okHtml);
    showToast(`Coupon ${code} applied!`);
}

export function removeCoupon() {
    state.coupon = null;
    ["coupon-input", "checkout-coupon-input"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.value = "";
    });
    ["coupon-msg", "checkout-coupon-msg"].forEach((id) => {
        const el = document.getElementById(id);
        if (el) el.textContent = "";
    });
    updateCartSummary();
    if (state.currentView === "checkout") renderCheckoutSummary();
}

export function updateCartSummary() {
    const { subtotal, discount, shipping, total } = getTotals();
    const subEl = document.getElementById("sum-subtotal");
    const discRow = document.getElementById("sum-discount-row");
    const discEl = document.getElementById("sum-discount");
    const shipEl = document.getElementById("sum-shipping");
    const totEl = document.getElementById("sum-total");

    if (subEl) subEl.textContent = formatINR(subtotal);
    if (discRow) discRow.classList.toggle("hidden", discount === 0);
    if (discEl) discEl.textContent = "−" + formatINR(discount);
    if (shipEl) shipEl.textContent = shipping === 0 ? "FREE" : formatINR(shipping);
    if (totEl) totEl.textContent = formatINR(total);
}

export function renderCartPage() {
    const container = document.getElementById("cart-items-container");
    const summaryBox = document.getElementById("cart-summary-box");
    const subtitle = document.getElementById("cart-subtitle");
    if (!container || !summaryBox) return;

    const totalItems = state.cart.reduce((sum, i) => sum + i.qty, 0);
    if (subtitle) {
        subtitle.textContent = totalItems === 0 ? "Your shopping bag is empty" : `${totalItems} item${totalItems === 1 ? "" : "s"} in your bag`;
    }

    if (state.cart.length === 0) {
        summaryBox.classList.add("hidden");
        container.className = "lg:col-span-3";
        container.innerHTML = `
            <div class="bg-white dark:bg-[#131317] rounded-2xl border border-black/[0.09] dark:border-white/[0.08] p-12 text-center">
                <div class="mb-3"><svg class="w-8 h-8 mx-auto text-[#3F3F4A] dark:text-[#9A9AA6]" fill="none" stroke="currentColor" stroke-width="1.5" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M15.75 10.5V6a3.75 3.75 0 1 0-7.5 0v4.5m11.356-1.993 1.263 12c.07.665-.45 1.243-1.119 1.243H4.25a1.125 1.125 0 0 1-1.12-1.243l1.264-12A1.125 1.125 0 0 1 5.513 7.5h12.974c.576 0 1.059.435 1.119 1.007Z"/></svg></div>
                <h2 class="text-lg font-bold text-[#111114] dark:text-white">Your cart is empty</h2>
                <p class="text-[#3F3F4A] dark:text-[#9A9AA6] text-sm mt-1">Explore our deals and add items to your cart.</p>
                <button onclick="navigate('home')" class="mt-5 btn-wine font-semibold px-6 py-2.5 rounded-full cursor-pointer">Start Shopping</button>
            </div>`;
        return;
    }

    container.className = "lg:col-span-2 space-y-4";
    summaryBox.classList.remove("hidden");
    const { minutes, mall, isMixed } = groupCartByStoreSection();
    const renderCartRow = ({ item, product: p }) => {
        const stock = Number(p.stock ?? 15);
        const totalForProd = getCartProductTotal(item.id);
        const atMax = totalForProd >= stock;
        const isMinutesItem = (p.store_section || "mall") === "minutes";
        const stockHint = atMax
            ? `<span class="px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-400 text-[10px] font-bold">Max stock (${stock})</span>`
            : (stock <= 5 ? `<span class="px-1.5 py-0.5 rounded bg-amber-500/12 text-amber-700 dark:text-amber-400 text-[10px] font-semibold">Only ${stock} left</span>` : "");
        return `
            <div class="bg-white dark:bg-[#131317] rounded-2xl border border-black/[0.09] dark:border-white/[0.08] p-3.5 sm:p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3.5 sm:gap-4">
                <div class="flex items-center gap-3.5 sm:gap-4 min-w-0 w-full sm:w-auto">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-18 h-18 sm:w-20 sm:h-20 rounded-xl object-contain bg-[#EFEFF2] dark:bg-[#1B1B21] p-1 shrink-0 cursor-pointer" onclick="openProductModal(${p.id})">
                    <div class="min-w-0 flex-1">
                        <div class="flex items-center gap-1.5 flex-wrap mb-0.5">
                            <span class="px-1.5 py-0.5 rounded text-[10px] font-bold ${isMinutesItem ? "bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E]" : "bg-black/[0.05] dark:bg-white/[0.08] text-[#111114] dark:text-[#F5F5F7]"}">${isMinutesItem ? `<svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"/></svg> 15–20 min` : "Standard Mall"}</span>
                            <span class="text-xs font-semibold text-[#3F3F4A] dark:text-[#9A9AA6]">${escapeHTML(p.category)}</span>
                            ${stockHint}
                        </div>
                        <h3 class="font-bold text-sm sm:text-base text-[#111114] dark:text-white line-clamp-2 cursor-pointer hover:text-[#2563EB] dark:hover:text-[#8AB4F8]" onclick="openProductModal(${p.id})">${escapeHTML(p.name)}</h3>
                        <div class="text-xs text-[#3F3F4A] dark:text-[#9A9AA6] mt-0.5">Option: ${escapeHTML(item.variant)} • ${formatINR(p.price)} each</div>
                    </div>
                </div>
                <div class="flex items-center justify-between sm:justify-end gap-4 w-full sm:w-auto shrink-0 pt-2 sm:pt-0 border-t border-black/[0.09]/60 dark:border-white/[0.08] sm:border-0">
                    <div class="flex items-center border border-black/[0.09] dark:border-white/[0.08] rounded-xl bg-white dark:bg-[#1B1B21]">
                        <button data-cart-action="dec" data-cart-key="${escapeHTML(item.key)}" aria-label="Decrease quantity" class="cart-action-btn min-w-[40px] min-h-[40px] flex items-center justify-center font-bold cursor-pointer">−</button>
                        <span class="px-3 font-bold text-sm tabular-nums">${item.qty}</span>
                        <button data-cart-action="inc" data-cart-key="${escapeHTML(item.key)}" ${atMax ? "disabled title='Maximum stock reached'" : ""} aria-label="${atMax ? "Maximum stock reached" : "Increase quantity"}" class="cart-action-btn min-w-[40px] min-h-[40px] flex items-center justify-center font-bold ${atMax ? "opacity-40 cursor-not-allowed" : "cursor-pointer"}">+</button>
                    </div>
                    <div class="text-right min-w-[80px]">
                        <div class="font-extrabold text-[#111114] dark:text-white tabular-nums">${formatINR(p.price * item.qty)}</div>
                        <button data-cart-action="rem" data-cart-key="${escapeHTML(item.key)}" class="cart-action-btn min-h-[36px] text-xs text-red-600 dark:text-red-400 hover:underline cursor-pointer">Remove</button>
                    </div>
                </div>
            </div>`;
    };
    const cartGroupsHtml = [
        renderSplitDeliveryNotice(isMixed),
        minutes.length ? `<div class="space-y-3">${renderGroupHeading("minutes", minutes.reduce((s, x) => s + x.item.qty, 0))}${minutes.map(renderCartRow).join("")}</div>` : "",
        mall.length ? `<div class="space-y-3">${renderGroupHeading("mall", mall.reduce((s, x) => s + x.item.qty, 0))}${mall.map(renderCartRow).join("")}</div>` : ""
    ].filter(Boolean).join("");
    container.innerHTML = cartGroupsHtml;

    const couponInput = document.getElementById("coupon-input");
    const couponMsg = document.getElementById("coupon-msg");
    if (state.coupon && config.coupons[state.coupon]) {
        const c = config.coupons[state.coupon];
        const { subtotal } = getTotals();
        if (subtotal >= c.minOrder) {
            if (couponInput) couponInput.value = state.coupon;
            if (couponMsg) {
                couponMsg.innerHTML = `<span class="text-[#0C831F] dark:text-[#22C55E] font-semibold">${escapeHTML(state.coupon)} applied (${escapeHTML(c.label)}) <button onclick="removeCoupon()" class="underline ml-1 text-red-600 dark:text-red-400 cursor-pointer">Remove</button></span>`;
            }
        } else {
            state.coupon = null;
            if (couponMsg) couponMsg.textContent = "";
        }
    }

    updateCartSummary();
    renderStorefrontCouponsUI();
}

export function updateRazorpayBanner() {
    const banner = document.getElementById("razorpay-mode-banner");
    const radioBadge = document.getElementById("razorpay-radio-badge");

    if (radioBadge) {
        if (config.razorpayEnabled && config.razorpayLiveMode) {
            radioBadge.textContent = "LIVE";
            radioBadge.className = "text-[10px] bg-[#0C831F] dark:bg-[#22C55E]/20 text-[#0C831F] dark:text-[#22C55E] px-1.5 py-0.5 rounded font-bold";
        } else if (config.razorpayEnabled) {
            radioBadge.textContent = "TEST";
            radioBadge.className = "text-[10px] bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12 px-1.5 py-0.5 rounded font-bold";
        } else {
            radioBadge.textContent = "DEMO";
            radioBadge.className = "text-[10px] bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12 px-1.5 py-0.5 rounded font-bold";
        }
    }

    if (!banner) return;

    if (config.razorpayEnabled && config.razorpayLiveMode) {
        banner.innerHTML = `
            <span class="w-8 h-8 rounded-lg bg-white dark:bg-[#131317] text-[#0C831F] dark:text-[#22C55E] flex items-center justify-center shrink-0 border border-black/[0.08] dark:border-white/[0.08]"><svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M16.5 10.5V6.75a4.5 4.5 0 1 0-9 0v3.75m-.75 11.25h10.5a2.25 2.25 0 0 0 2.25-2.25v-6.75a2.25 2.25 0 0 0-2.25-2.25H6.75a2.25 2.25 0 0 0-2.25 2.25v6.75a2.25 2.25 0 0 0 2.25 2.25Z"/></svg></span>
            <div class="text-xs leading-relaxed">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="font-bold text-[#111114] dark:text-white">Secure Live Razorpay Checkout (UPI, Cards, Netbanking)</span>
                    <span class="px-2 py-0.5 rounded-full bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E] text-[10px] font-bold">LIVE</span>
                </div>
                <p class="text-slate-600 dark:text-[#9A9AA6] mt-0.5">Orders are created server-side and verified with HMAC-SHA256 signatures and live webhooks.</p>
            </div>`;
    } else if (config.razorpayEnabled) {
        banner.innerHTML = `
            <span class="w-8 h-8 rounded-lg bg-white dark:bg-[#131317] text-[#111114] dark:text-[#F5F5F7] flex items-center justify-center shrink-0 border border-black/[0.08] dark:border-white/[0.08]"><svg class="w-4 h-4 shrink-0" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="M9.75 3.104v5.714a2.25 2.25 0 0 1-.659 1.591L5 14.5M9.75 3.104c-.251.023-.501.05-.75.082m.75-.082a24.301 24.301 0 0 1 4.5 0m0 0v5.714c0 .597.237 1.17.659 1.591L19.8 15.3M14.25 3.104c.251.023.501.05.75.082M19.8 15.3l-1.57.393A9.065 9.065 0 0 1 12 15a9.065 9.065 0 0 0-6.23-.693L5 14.5m14.8.8 1.402 1.402c1.232 1.232.65 3.318-1.067 3.611A48.309 48.309 0 0 1 12 21c-2.773 0-5.491-.235-8.135-.687-1.718-.293-2.3-2.379-1.067-3.61L5 14.5"/></svg></span>
            <div class="text-xs leading-relaxed">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="font-bold text-[#111114] dark:text-white">Razorpay Test Checkout Active</span>
                    <span class="px-2 py-0.5 rounded-full bg-[#111114] text-white dark:bg-[#1D212D] dark:text-[#7FB0FA] dark:border dark:border-white/12 text-[10px] font-bold">TEST</span>
                </div>
                <p class="text-slate-600 dark:text-[#9A9AA6] mt-0.5">Server-side Razorpay test keys are active. Use test cards or UPI to verify HMAC-SHA256 checkout end-to-end.</p>
            </div>`;
    } else {
        banner.innerHTML = `
            <span class="w-8 h-8 rounded-lg bg-white dark:bg-[#131317] text-[#111114] dark:text-[#F5F5F7] flex items-center justify-center shrink-0 border border-black/[0.08] dark:border-white/[0.08]"><svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"/></svg></span>
            <div class="text-xs leading-relaxed">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="font-bold text-[#111114] dark:text-white">Demo Simulated Checkout</span>
                    <span class="px-2 py-0.5 rounded-full bg-blue-500/12 text-[#2563EB] dark:text-[#8AB4F8] text-[10px] font-bold">DEMO</span>
                </div>
                <p class="text-slate-600 dark:text-[#9A9AA6] mt-0.5">Demo Simulated Checkout (Add Razorpay keys on server to accept payments).</p>
            </div>`;
    }
}

export function togglePaymentFields(method) {
    ["Razorpay", "COD"].forEach((m) => {
        document.getElementById(`pay-fields-${m}`)?.classList.toggle("hidden", m !== method);
    });
    document.querySelectorAll(".payment-option").forEach((label) => {
        const input = label.querySelector('input[name="paymentMethod"]');
        const active = input && input.value === method;
        label.classList.toggle("border-[#111114]", active);
        label.classList.toggle("dark:border-[#2563EB]/70", active);
        label.classList.toggle("bg-black/[0.04]", active);
        label.classList.toggle("dark:bg-[#162036]/60", active);
        label.classList.toggle("border-black/[0.09]", !active);
        label.classList.toggle("dark:border-white/[0.08]", !active);
    });
    const submitBtn = document.getElementById("place-order-btn");
    if (submitBtn && !isSubmittingCheckout) {
        submitBtn.textContent = method === "COD" ? "Place Order (Cash on Delivery)" : "Pay & Place Order";
    }
    if (method === "Razorpay") {
        updateRazorpayBanner();
    }
}

export function renderCheckoutSummary() {
    const el = document.getElementById("checkout-summary");
    if (!el) return;
    const { subtotal, discount, shipping, total } = getTotals();
    if (state.cart.length === 0) {
        el.innerHTML = `<p class="text-sm text-[#3F3F4A] dark:text-[#9A9AA6]">Your cart is empty.</p>`;
        return;
    }
    const { minutes, mall, isMixed } = groupCartByStoreSection();
    const renderCheckoutItem = ({ item, product: p }) => {
        const isMinutesItem = (p.store_section || "mall") === "minutes";
        return `
            <div class="flex items-center justify-between gap-2.5 text-xs">
                <div class="flex items-center gap-2.5 min-w-0">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-11 h-11 rounded-lg object-contain bg-[#EFEFF2] dark:bg-[#1B1B21] p-1 shrink-0">
                    <div class="min-w-0">
                        <div class="font-semibold text-[#111114] dark:text-white truncate">${escapeHTML(p.name)}</div>
                        <div class="text-[#3F3F4A] dark:text-[#9A9AA6] flex items-center gap-1.5 flex-wrap">
                            <span>${escapeHTML(item.variant)} × ${item.qty}</span>
                            <span class="px-1 py-0.2 rounded text-[9px] font-bold ${isMinutesItem ? "bg-emerald-500/12 text-[#0C831F] dark:text-[#22C55E]" : "bg-black/[0.05] dark:bg-white/[0.08] text-[#111114] dark:text-[#F5F5F7]"}">${isMinutesItem ? `<svg class="w-3.5 h-3.5 shrink-0 inline-block" fill="none" stroke="currentColor" stroke-width="1.75" viewBox="0 0 24 24" aria-hidden="true"><path stroke-linecap="round" stroke-linejoin="round" d="m3.75 13.5 10.5-11.25L12 10.5h8.25L9.75 21.75 12 13.5H3.75Z"/></svg> 15–20 min` : "Mall"}</span>
                        </div>
                    </div>
                </div>
                <span class="font-bold text-[#111114] dark:text-white tabular-nums shrink-0">${formatINR(p.price * item.qty)}</span>
            </div>`;
    };
    const checkoutGroupsHtml = [
        minutes.length ? `<div class="space-y-2">${renderGroupHeading("minutes", minutes.reduce((s, x) => s + x.item.qty, 0))}${minutes.map(renderCheckoutItem).join("")}</div>` : "",
        mall.length ? `<div class="space-y-2">${renderGroupHeading("mall", mall.reduce((s, x) => s + x.item.qty, 0))}${mall.map(renderCheckoutItem).join("")}</div>` : ""
    ].filter(Boolean).join("");
    el.innerHTML = `
        <h3 class="text-base font-extrabold text-[#111114] dark:text-white mb-3">Order Summary</h3>
        ${isMixed ? `<div class="mb-3">${renderSplitDeliveryNotice(true)}</div>` : ""}
        <div class="space-y-3 max-h-64 overflow-y-auto custom-scroll pr-1 mb-4">
            ${checkoutGroupsHtml}
        </div>
        <div class="py-3 border-t border-black/[0.09] dark:border-white/[0.08] space-y-2">
            <div class="flex items-center justify-between gap-2">
                <label for="checkout-coupon-input" class="block text-[11px] font-bold uppercase tracking-wider text-[#3F3F4A] dark:text-[#9A9AA6]">Coupon Code</label>
                ${(config.publicCoupons || []).length > 0 ? `<button type="button" onclick="openCouponsModal()" class="text-[11px] font-bold text-[#2563EB] dark:text-[#8AB4F8] hover:underline cursor-pointer">View Coupons</button>` : ""}
            </div>
            <div class="flex gap-2">
                <input id="checkout-coupon-input" type="text" value="${escapeHTML(state.coupon || "")}" placeholder="${escapeHTML((config.publicCoupons || []).length ? config.publicCoupons.slice(0, 2).map((c) => c.code).join(" / ") : "Enter coupon code")}" onkeydown="if(event.key==='Enter'){ event.preventDefault(); applyCoupon('checkout'); }" class="flex-1 min-w-0 px-3 py-2 bg-white dark:bg-[#1B1B21] border border-black/[0.09] dark:border-white/[0.08] rounded-xl text-xs uppercase outline-none focus:border-[#2563EB] dark:focus:border-[#2563EB]/70">
                <button type="button" onclick="applyCoupon('checkout')" class="px-3.5 py-2 rounded-xl bg-[#111114] dark:bg-[#1D4ED8] hover:opacity-90 dark:hover:bg-[#1E40AF] text-white dark:text-[#F8FAFC] text-xs font-bold cursor-pointer shrink-0">Apply</button>
            </div>
            ${(config.publicCoupons || []).length > 0 ? `<div class="flex flex-wrap gap-1.5">${config.publicCoupons.map((c) => `<button type="button" onclick="document.getElementById('checkout-coupon-input').value='${escapeHTML(c.code)}'; applyCoupon('checkout');" class="text-[10px] font-semibold px-2 py-0.5 rounded-full border border-black/[0.09] dark:border-white/[0.08] hover:border-black/25 dark:hover:border-white/25 text-[#2563EB] dark:text-[#8AB4F8] cursor-pointer">${escapeHTML(c.code)}</button>`).join("")}</div>` : ""}
            <div id="checkout-coupon-msg" class="text-xs min-h-[1rem]">${state.coupon && config.coupons[state.coupon] && discount > 0 ? `<span class="text-[#0C831F] dark:text-[#22C55E] font-semibold">${escapeHTML(state.coupon)} applied (${escapeHTML(config.coupons[state.coupon].label)}) <button type="button" onclick="removeCoupon()" class="underline ml-1 text-red-600 dark:text-red-400 cursor-pointer">Remove</button></span>` : ""}</div>
        </div>
        <div class="space-y-1.5 pt-3 border-t border-black/[0.09] dark:border-white/[0.08] text-xs tabular-nums">
            <div class="flex justify-between text-slate-600 dark:text-[#9A9AA6]"><span>Subtotal</span><span>${formatINR(subtotal)}</span></div>
            ${discount > 0 ? `<div class="flex justify-between text-[#0C831F] dark:text-[#22C55E] font-semibold"><span>Discount (${escapeHTML(state.coupon)})</span><span>−${formatINR(discount)}</span></div>` : ""}
            <div class="flex justify-between text-slate-600 dark:text-[#9A9AA6]"><span>Shipping</span><span>${shipping === 0 ? "FREE" : formatINR(shipping)}</span></div>
            <div class="flex justify-between text-base font-extrabold text-[#111114] dark:text-white pt-2 border-t border-black/[0.09] dark:border-white/[0.08]"><span>Total</span><span>${formatINR(total)}</span></div>
        </div>`;
}

function getCheckoutAddress() {
    return {
        name: (document.getElementById("addr-name")?.value || "").trim(),
        phone: (document.getElementById("addr-phone")?.value || "").trim(),
        street: (document.getElementById("addr-street")?.value || "").trim(),
        city: (document.getElementById("addr-city")?.value || "").trim(),
        pin: (document.getElementById("addr-pin")?.value || "").trim()
    };
}

function setFieldError(inputId, message = "") {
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

export function clearCheckoutFieldError(inputId) {
    setFieldError(inputId, "");
    showCheckoutErrorBanner("");
}

function showCheckoutErrorBanner(message = "") {
    const banner = document.getElementById("checkout-error-banner");
    if (!banner) return;
    banner.textContent = message;
    banner.classList.toggle("hidden", !message);
}

function validateCheckoutAddress(address) {
    const checks = [
        ["addr-name", address.name.length >= 2 ? "" : "Please enter your full name (at least 2 characters)."],
        ["addr-phone", /^\d{10}$/.test(address.phone) ? "" : "Enter a valid 10-digit mobile number."],
        ["addr-street", address.street.length >= 5 ? "" : "Enter your flat/house number, street, or landmark."],
        ["addr-city", address.city.length >= 2 ? "" : "Please enter your city."],
        ["addr-pin", /^\d{6}$/.test(address.pin) ? "" : "Enter a valid 6-digit pincode."]
    ];
    let firstInvalidId = null;
    for (const [id, msg] of checks) {
        setFieldError(id, msg);
        if (msg && !firstInvalidId) firstInvalidId = id;
    }
    if (firstInvalidId) {
        document.getElementById(firstInvalidId)?.focus();
        return false;
    }
    return true;
}

function setCheckoutSubmitBusy(busy, label = "") {
    isSubmittingCheckout = Boolean(busy);
    const btn = document.getElementById("place-order-btn");
    const method = document.querySelector('input[name="paymentMethod"]:checked')?.value || "Razorpay";
    if (btn) {
        btn.disabled = isSubmittingCheckout;
        btn.classList.toggle("opacity-70", isSubmittingCheckout);
        btn.classList.toggle("cursor-not-allowed", isSubmittingCheckout);
        btn.setAttribute("aria-busy", String(isSubmittingCheckout));
        if (isSubmittingCheckout) {
            btn.innerHTML = `<span class="inline-flex items-center justify-center gap-2"><span class="media-spinner" style="width:16px;height:16px;border-width:2px;"></span><span>${escapeHTML(label || "Processing Order...")}</span></span>`;
        } else {
            btn.textContent = method === "COD" ? "Place Order (Cash on Delivery)" : "Pay & Place Order";
        }
    }
    document.querySelectorAll('input[name="paymentMethod"]').forEach((r) => {
        r.disabled = isSubmittingCheckout;
    });
}

function finalizeOrderUI(order, address, navigate, updateAuthUI, toastMessage) {
    setCheckoutSubmitBusy(false);
    showCheckoutErrorBanner("");
    state.orders.unshift(order);
    if (state.user) {
        state.user = { ...state.user, ...address };
        if (updateAuthUI) updateAuthUI();
    }
    state.cart = [];
    state.coupon = null;
    saveLocalState();
    updateBadges();
    renderCartDrawer();
    navigate("orders");
    showToast(toastMessage || `Order ${order.orderId} confirmed!`);
}

export async function placeOrder(paymentMethod, paymentId = null, navigate, updateAuthUI) {
    const address = getCheckoutAddress();
    try {
        const order = await api("/api/orders", {
            method: "POST",
            body: JSON.stringify({
                items: state.cart,
                address,
                paymentMethod,
                paymentId,
                coupon: state.coupon
            })
        });
        finalizeOrderUI(order, address, navigate, updateAuthUI);
    } catch (err) {
        showCheckoutErrorBanner(err.message || "Unable to place order. Please try again.");
        showToast(err.message);
        setCheckoutSubmitBusy(false);
    }
}

export async function handleCheckoutSubmit(e, navigate, updateAuthUI) {
    e.preventDefault();
    if (isSubmittingCheckout) return;
    showCheckoutErrorBanner("");
    if (state.cart.length === 0) return showToast("Your cart is empty!");

    const address = getCheckoutAddress();
    if (!validateCheckoutAddress(address)) {
        return;
    }

    const method = document.querySelector('input[name="paymentMethod"]:checked')?.value || "Razorpay";

    if (method === "Razorpay") {
        setCheckoutSubmitBusy(true, "Initializing Razorpay...");
        let createRes;
        try {
            createRes = await api("/api/orders/razorpay/create", {
                method: "POST",
                body: JSON.stringify({
                    items: state.cart,
                    coupon: state.coupon
                })
            });
        } catch (err) {
            showCheckoutErrorBanner(err.message || "Unable to initialize Razorpay payment.");
            showToast(err.message);
            setCheckoutSubmitBusy(false);
            return;
        }

        if (createRes.mode === "live") {
            if (typeof Razorpay === "undefined") {
                const msg = "Razorpay Checkout script failed to load. Please refresh and try again.";
                showCheckoutErrorBanner(msg);
                showToast(msg);
                setCheckoutSubmitBusy(false);
                return;
            }

            const options = {
                key: createRes.keyId,
                amount: createRes.amount,
                currency: createRes.currency || "INR",
                order_id: createRes.razorpayOrderId,
                name: "ShopEase",
                description: `Order for ${state.cart.length} item(s)`,
                handler: async function (response) {
                    setCheckoutSubmitBusy(true, "Verifying Payment...");
                    try {
                        const order = await api("/api/orders/razorpay/verify", {
                            method: "POST",
                            body: JSON.stringify({
                                items: state.cart,
                                address,
                                coupon: state.coupon,
                                razorpay_order_id: response.razorpay_order_id,
                                razorpay_payment_id: response.razorpay_payment_id,
                                razorpay_signature: response.razorpay_signature
                            })
                        });
                        finalizeOrderUI(
                            order,
                            address,
                            navigate,
                            updateAuthUI,
                            `Payment verified! Order ${order.orderId} confirmed.`
                        );
                    } catch (err) {
                        showCheckoutErrorBanner(err.message || "Payment verification failed.");
                        showToast(err.message);
                        setCheckoutSubmitBusy(false);
                    }
                },
                prefill: {
                    name: address.name,
                    contact: address.phone,
                    email: state.user?.email || "customer@shopease.in"
                },
                theme: { color: "#111114" },
                modal: {
                    ondismiss: function () {
                        setCheckoutSubmitBusy(false);
                        showToast("Payment cancelled");
                    }
                }
            };

            try {
                const rzp = new Razorpay(options);
                rzp.on("payment.failed", function (resp) {
                    const desc = resp?.error?.description || "Payment failed. Please try again.";
                    showCheckoutErrorBanner(desc);
                    showToast(desc);
                    setCheckoutSubmitBusy(false);
                });
                rzp.open();
            } catch (err) {
                const msg = err?.message || "Unable to open Razorpay Checkout";
                showCheckoutErrorBanner(msg);
                showToast(msg);
                setCheckoutSubmitBusy(false);
            }
            return;
        }

        // Simulated demo fallback when server Razorpay keys are not configured
        setCheckoutSubmitBusy(true, "Completing Demo Order...");
        try {
            const order = await api("/api/orders/razorpay/verify", {
                method: "POST",
                body: JSON.stringify({
                    items: state.cart,
                    address,
                    coupon: state.coupon,
                    razorpay_order_id: createRes.razorpayOrderId,
                    razorpay_payment_id: "pay_sim_" + Date.now(),
                    razorpay_signature: "simulated"
                })
            });
            finalizeOrderUI(
                order,
                address,
                navigate,
                updateAuthUI,
                `Simulated demo checkout complete! Order ${order.orderId} confirmed.`
            );
        } catch (err) {
            showCheckoutErrorBanner(err.message || "Unable to complete checkout.");
            showToast(err.message);
            setCheckoutSubmitBusy(false);
        }
        return;
    }

    setCheckoutSubmitBusy(true, "Placing Order...");
    await placeOrder(method, null, navigate, updateAuthUI);
}
