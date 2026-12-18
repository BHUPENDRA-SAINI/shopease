import { api } from "./api.js";
import { renderProducts } from "./products.js";
import { config, getProduct, getTotals, saveLocalState, state, updateBadges } from "./state.js";
import { escapeHTML, formatINR, showToast } from "./ui.js";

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
    const badge = document.getElementById("cart-count");
    if (!badge) return;
    badge.classList.remove("badge-pulse");
    void badge.offsetWidth;
    badge.classList.add("badge-pulse");
}

export function addToCart(id, variant = null, silent = false) {
    const p = getProduct(id);
    if (!p) return;
    const chosenVariant = variant || p.variants?.[0] || "Standard";
    const key = `${id}__${chosenVariant}`;
    const existing = state.cart.find((c) => c.key === key);

    if (existing) existing.qty += 1;
    else state.cart.push({ key, id, variant: chosenVariant, qty: 1 });

    saveLocalState();
    pulseCartBadge();
    try {
        renderCartDrawer();
        if (state.currentView === "home") renderProducts();
        if (state.currentView === "cart") renderCartPage();
    } catch (err) {
        console.error("Cart UI refresh error:", err);
    }
    if (!silent) showToast(`Added "${p.name}" (${chosenVariant}) to cart`);
}

export function updateQty(key, delta) {
    const item = state.cart.find((c) => c.key === key);
    if (!item) return;
    item.qty += delta;
    if (item.qty <= 0) state.cart = state.cart.filter((c) => c.key !== key);
    saveLocalState();
    try {
        renderCartDrawer();
        if (state.currentView === "home") renderProducts();
        if (state.currentView === "cart") renderCartPage();
    } catch (err) {
        console.error("Cart UI refresh error:", err);
    }
}

export function removeFromCart(key) {
    state.cart = state.cart.filter((c) => c.key !== key);
    saveLocalState();
    try {
        renderCartDrawer();
        if (state.currentView === "home") renderProducts();
        if (state.currentView === "cart") renderCartPage();
    } catch (err) {
        console.error("Cart UI refresh error:", err);
    }
    showToast("Removed from cart");
}

export function openCartDrawer() {
    renderCartDrawer();
    document.getElementById("cart-drawer-backdrop")?.classList.remove("hidden");
}

export function closeCartDrawer() {
    document.getElementById("cart-drawer-backdrop")?.classList.add("hidden");
}

export function renderCartDrawer() {
    const bodyEl = document.getElementById("cart-drawer-body");
    const footerEl = document.getElementById("cart-drawer-footer");
    if (!bodyEl || !footerEl) return;

    const { subtotal } = getTotals();
    const threshold = config.freeShippingThreshold || 499;
    const pct = Math.min(100, Math.round((subtotal / threshold) * 100));
    const unlocked = subtotal >= threshold;
    const shippingMsg = unlocked
        ? "You unlocked FREE delivery!"
        : `Add ${formatINR(threshold - subtotal)} more for FREE delivery`;

    if (state.cart.length === 0) {
        bodyEl.innerHTML = `
            <div class="text-center py-14">
                <div class="text-4xl mb-2.5">🛒</div>
                <p class="text-slate-500 dark:text-slate-400 text-sm font-medium">Your cart is empty</p>
            </div>`;
        footerEl.innerHTML = `
            <button onclick="closeCartDrawer(); navigate('cart');" class="w-full py-2.5 rounded-[10px] border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-700 dark:text-slate-200 hover:border-indigo-500 cursor-pointer">
                View Full Cart
            </button>`;
        return;
    }

    bodyEl.innerHTML = `
        <div class="bg-slate-50 dark:bg-slate-800/70 p-3.5 rounded-xl border border-slate-200 dark:border-slate-700">
            <div class="flex items-center justify-between text-xs font-semibold mb-2 ${unlocked ? "text-emerald-600 dark:text-emerald-400" : "text-slate-700 dark:text-slate-200"}">
                <span>${unlocked ? "✓ " : ""}${shippingMsg}</span>
                <span class="tabular-nums text-[11px] opacity-80">${pct}%</span>
            </div>
            <div class="w-full h-1.5 bg-slate-200 dark:bg-slate-700 rounded-full overflow-hidden">
                <div class="h-full transition-all duration-300 ${unlocked ? "bg-emerald-500" : "bg-indigo-600 dark:bg-indigo-500"}" style="width: ${pct}%"></div>
            </div>
        </div>
    ` + state.cart.map((item) => {
        const p = getProduct(item.id);
        if (!p) return "";
        return `
            <div class="flex gap-3 bg-slate-50 dark:bg-slate-800/60 p-3 rounded-xl border border-slate-200 dark:border-slate-700/80">
                <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-16 h-16 rounded-lg object-cover shrink-0 bg-slate-100 dark:bg-slate-800">
                <div class="flex-1 min-w-0">
                    <h4 class="text-sm font-semibold text-slate-900 dark:text-white truncate">${escapeHTML(p.name)}</h4>
                    <div class="text-[11px] text-slate-500 dark:text-slate-400 tabular-nums">${escapeHTML(item.variant)} • ${formatINR(p.price)}</div>
                    <div class="flex items-center justify-between mt-2">
                        <div class="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-lg bg-white dark:bg-slate-900">
                            <button onclick="updateQty('${escapeHTML(item.key)}', -1)" class="px-2 py-0.5 text-xs font-bold cursor-pointer">−</button>
                            <span class="px-2 text-xs font-bold tabular-nums">${item.qty}</span>
                            <button onclick="updateQty('${escapeHTML(item.key)}', 1)" class="px-2 py-0.5 text-xs font-bold cursor-pointer">+</button>
                        </div>
                        <button onclick="removeFromCart('${escapeHTML(item.key)}')" class="text-xs text-rose-500 hover:underline font-semibold cursor-pointer">Remove</button>
                    </div>
                </div>
            </div>`;
    }).join("");

    footerEl.innerHTML = `
        <div class="flex items-center justify-between text-sm font-semibold mb-3">
            <span class="text-slate-500 dark:text-slate-400">Subtotal</span>
            <span class="font-display text-lg font-extrabold text-slate-900 dark:text-white tabular-nums">${formatINR(subtotal)}</span>
        </div>
        <div class="grid grid-cols-2 gap-2.5">
            <button onclick="closeCartDrawer(); navigate('cart');" class="py-2.5 rounded-[10px] border border-slate-200 dark:border-slate-700 text-xs font-semibold text-slate-800 dark:text-slate-200 hover:border-indigo-500 cursor-pointer">
                View Full Cart
            </button>
            <button onclick="closeCartDrawer(); navigate('checkout');" class="btn-primary py-2.5 text-xs font-bold cursor-pointer">
                Checkout →
            </button>
        </div>`;
}

export function applyCouponCode(code) {
    const input = document.getElementById("coupon-input");
    if (input) input.value = code;
    applyCoupon();
}

export function applyCoupon() {
    const code = (document.getElementById("coupon-input")?.value || "").trim().toUpperCase();
    const msgEl = document.getElementById("coupon-msg");
    const coupon = config.coupons[code];

    if (!coupon) {
        if (msgEl) msgEl.innerHTML = `<span class="text-rose-600">Invalid code. Try SAVE10, WELCOME200, or FLASH15</span>`;
        return;
    }

    const { subtotal } = getTotals();
    if (subtotal < coupon.minOrder) {
        if (msgEl) msgEl.innerHTML = `<span class="text-amber-600">Minimum order of ${formatINR(coupon.minOrder)} required for ${code}</span>`;
        return;
    }

    state.coupon = code;
    if (msgEl) {
        msgEl.innerHTML = `<span class="text-emerald-600 font-semibold">✔ ${code} applied (${coupon.label}) <button onclick="removeCoupon()" class="underline ml-1 text-rose-500 cursor-pointer">Remove</button></span>`;
    }
    updateCartSummary();
    showToast(`Coupon ${code} applied!`);
}

export function removeCoupon() {
    state.coupon = null;
    const input = document.getElementById("coupon-input");
    const msg = document.getElementById("coupon-msg");
    if (input) input.value = "";
    if (msg) msg.textContent = "";
    updateCartSummary();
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
    const container = document.getElementById("cart-content");
    const subtitle = document.getElementById("cart-subtitle");
    if (!container) return;

    const totalItems = state.cart.reduce((s, i) => s + i.qty, 0);
    if (subtitle) {
        subtitle.textContent = totalItems === 0 ? "Your shopping bag is empty" : `${totalItems} item${totalItems === 1 ? "" : "s"} ready for checkout`;
    }

    if (state.cart.length === 0) {
        container.innerHTML = `
            <div class="card-surface p-14 text-center max-w-lg mx-auto">
                <div class="text-5xl mb-3">🛒</div>
                <h2 class="font-display text-xl font-bold text-slate-900 dark:text-white">Your cart is empty</h2>
                <p class="text-slate-500 dark:text-slate-400 text-sm mt-1">Explore our curated essentials and add items to your bag.</p>
                <button onclick="navigate('home')" class="mt-6 btn-primary font-semibold px-6 py-2.5 text-sm cursor-pointer">Start Shopping</button>
            </div>`;
        return;
    }

    const { subtotal, discount, shipping, total } = getTotals();
    const threshold = config.freeShippingThreshold || 499;
    const pct = Math.min(100, Math.round((subtotal / threshold) * 100));
    const unlocked = subtotal >= threshold;

    container.innerHTML = `
        <div class="grid grid-cols-1 lg:grid-cols-3 gap-8 items-start">
            <div class="lg:col-span-2 space-y-4">
                <!-- Dynamic Free Shipping Progress Bar -->
                <div class="card-surface p-4">
                    <div class="flex items-center justify-between text-xs sm:text-sm font-semibold mb-2 ${unlocked ? "text-emerald-600 dark:text-emerald-400" : "text-slate-700 dark:text-slate-200"}">
                        <span>${unlocked ? "✓ You unlocked FREE delivery!" : `Add ${formatINR(threshold - subtotal)} more to unlock FREE delivery`}</span>
                        <span class="tabular-nums text-xs">${pct}%</span>
                    </div>
                    <div class="w-full h-2 bg-slate-200 dark:bg-slate-800 rounded-full overflow-hidden">
                        <div class="h-full transition-all duration-300 ${unlocked ? "bg-emerald-500" : "bg-indigo-600 dark:bg-indigo-500"}" style="width: ${pct}%"></div>
                    </div>
                </div>

                ${state.cart.map((item) => {
                    const p = getProduct(item.id);
                    if (!p) return "";
                    return `
                        <div class="card-surface p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                            <div class="flex items-center gap-4">
                                <div class="w-20 h-20 rounded-xl product-img-frame shrink-0 cursor-pointer" onclick="openProductModal(${p.id})">
                                    <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-full h-full object-cover">
                                </div>
                                <div>
                                    <span class="text-[11px] font-semibold uppercase tracking-wider text-indigo-600 dark:text-indigo-400">${escapeHTML(p.category)}</span>
                                    <h3 onclick="openProductModal(${p.id})" class="font-display font-bold text-slate-900 dark:text-white cursor-pointer hover:text-indigo-600 dark:hover:text-indigo-400">${escapeHTML(p.name)}</h3>
                                    <div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5 tabular-nums">${escapeHTML(item.variant)} • ${formatINR(p.price)} each</div>
                                </div>
                            </div>
                            <div class="flex items-center gap-4 self-end sm:self-center">
                                <div class="inline-flex items-center border border-slate-200 dark:border-slate-700 rounded-[10px] bg-slate-50 dark:bg-slate-800">
                                    <button onclick="updateQty('${escapeHTML(item.key)}', -1)" class="px-3 py-1.5 font-bold cursor-pointer">−</button>
                                    <span class="px-3 py-1.5 font-bold text-sm tabular-nums">${item.qty}</span>
                                    <button onclick="updateQty('${escapeHTML(item.key)}', 1)" class="px-3 py-1.5 font-bold cursor-pointer">+</button>
                                </div>
                                <div class="text-right min-w-[84px]">
                                    <div class="font-display font-extrabold text-slate-900 dark:text-white tabular-nums">${formatINR(p.price * item.qty)}</div>
                                    <button onclick="removeFromCart('${escapeHTML(item.key)}')" class="text-xs text-rose-500 hover:underline font-semibold cursor-pointer">Remove</button>
                                </div>
                            </div>
                        </div>`;
                }).join("")}
            </div>

            <div class="lg:col-span-1">
                <div class="card-surface p-6 sticky top-28 space-y-4">
                    <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">Order Summary</h2>
                    <div class="flex gap-2">
                        <input id="coupon-input" type="text" value="${escapeHTML(state.coupon || "")}" placeholder="Coupon code" class="flex-1 px-3 py-2 rounded-[10px] bg-slate-50 dark:bg-slate-800 border border-slate-200 dark:border-slate-700 text-xs uppercase outline-none focus:border-indigo-500">
                        <button onclick="applyCoupon()" class="px-3.5 py-2 rounded-[10px] bg-slate-900 dark:bg-slate-700 text-white text-xs font-semibold cursor-pointer">Apply</button>
                    </div>
                    <div id="coupon-msg" class="text-xs"></div>
                    <div class="flex flex-wrap gap-1.5 text-[11px]">
                        <button onclick="applyCouponCode('SAVE10')" class="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500 font-mono font-semibold cursor-pointer">SAVE10</button>
                        <button onclick="applyCouponCode('WELCOME200')" class="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500 font-mono font-semibold cursor-pointer">WELCOME200</button>
                        <button onclick="applyCouponCode('FLASH15')" class="px-2 py-1 rounded-md border border-slate-200 dark:border-slate-700 hover:border-indigo-500 font-mono font-semibold cursor-pointer">FLASH15</button>
                    </div>
                    <div class="space-y-2 pt-3 border-t border-slate-200 dark:border-slate-800 text-sm tabular-nums">
                        <div class="flex justify-between text-slate-600 dark:text-slate-400"><span>Subtotal</span><span id="sum-subtotal">${formatINR(subtotal)}</span></div>
                        <div id="sum-discount-row" class="${discount === 0 ? "hidden" : ""} flex justify-between text-emerald-600 dark:text-emerald-400 font-semibold"><span>Discount</span><span id="sum-discount">−${formatINR(discount)}</span></div>
                        <div class="flex justify-between text-slate-600 dark:text-slate-400"><span>Shipping</span><span id="sum-shipping" class="${shipping === 0 ? "text-emerald-600 dark:text-emerald-400 font-semibold" : ""}">${shipping === 0 ? "FREE" : formatINR(shipping)}</span></div>
                        <div class="flex justify-between font-display text-lg font-extrabold text-slate-900 dark:text-white pt-3 border-t border-slate-200 dark:border-slate-800"><span>Total</span><span id="sum-total">${formatINR(total)}</span></div>
                    </div>
                    <button onclick="navigate('checkout')" class="w-full btn-primary py-3 font-bold text-sm cursor-pointer">Proceed to Checkout →</button>
                </div>
            </div>
        </div>`;
}

export function updateRazorpayBanner() {
    const banner = document.getElementById("razorpay-mode-banner");
    const radioBadge = document.getElementById("razorpay-radio-badge");

    if (radioBadge) {
        if (config.razorpayEnabled && config.razorpayLiveMode) {
            radioBadge.textContent = "LIVE";
            radioBadge.className = "text-[10px] bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 px-1.5 py-0.5 rounded font-bold";
        } else if (config.razorpayEnabled) {
            radioBadge.textContent = "TEST";
            radioBadge.className = "text-[10px] bg-indigo-600 text-white px-1.5 py-0.5 rounded font-bold";
        } else {
            radioBadge.textContent = "DEMO";
            radioBadge.className = "text-[10px] bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 px-1.5 py-0.5 rounded font-bold";
        }
    }

    if (!banner) return;

    if (config.razorpayEnabled && config.razorpayLiveMode) {
        banner.innerHTML = `
            <span class="w-8 h-8 rounded-lg bg-emerald-600 text-white flex items-center justify-center text-sm shrink-0">🔒</span>
            <div class="text-xs leading-relaxed">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="font-bold text-slate-900 dark:text-white">Secure Live Razorpay Checkout (UPI, Cards, Netbanking)</span>
                    <span class="px-2 py-0.5 rounded-full bg-emerald-100 dark:bg-emerald-950 text-emerald-700 dark:text-emerald-300 text-[10px] font-bold">LIVE</span>
                </div>
                <p class="text-slate-500 dark:text-slate-400 mt-0.5">Orders are created server-side and verified with HMAC-SHA256 signatures and live webhooks.</p>
            </div>`;
    } else if (config.razorpayEnabled) {
        banner.innerHTML = `
            <span class="w-8 h-8 rounded-lg bg-indigo-600 text-white flex items-center justify-center text-sm shrink-0">🧪</span>
            <div class="text-xs leading-relaxed">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="font-bold text-slate-900 dark:text-white">Razorpay Test Checkout Active</span>
                    <span class="px-2 py-0.5 rounded-full bg-indigo-600 text-white text-[10px] font-bold">TEST</span>
                </div>
                <p class="text-slate-500 dark:text-slate-400 mt-0.5">Server-side Razorpay test keys are active. Use test cards or UPI (<code class="font-mono">success@razorpay</code>) to verify checkout end-to-end.</p>
            </div>`;
    } else {
        banner.innerHTML = `
            <span class="w-8 h-8 rounded-lg bg-slate-900 dark:bg-indigo-500 text-white flex items-center justify-center text-sm shrink-0">⚡</span>
            <div class="text-xs leading-relaxed">
                <div class="flex flex-wrap items-center gap-2">
                    <span class="font-bold text-slate-900 dark:text-white">Demo Simulated Checkout</span>
                    <span class="px-2 py-0.5 rounded-full bg-slate-200 dark:bg-slate-700 text-slate-700 dark:text-slate-200 text-[10px] font-bold">DEMO</span>
                </div>
                <p class="text-slate-500 dark:text-slate-400 mt-0.5">Demo Simulated Checkout (Add Razorpay keys on server to accept payments).</p>
            </div>`;
    }
}

export function togglePaymentFields(method) {
    ["Razorpay", "UPI", "Card", "COD"].forEach((m) => {
        document.getElementById(`pay-fields-${m}`)?.classList.toggle("hidden", m !== method);
    });
    document.querySelectorAll(".payment-option").forEach((label) => {
        const input = label.querySelector('input[name="paymentMethod"]');
        const active = input && input.value === method;
        label.classList.toggle("border-indigo-600", active);
        label.classList.toggle("bg-indigo-50/60", active);
        label.classList.toggle("dark:bg-indigo-950/35", active);
        label.classList.toggle("border-slate-200", !active);
        label.classList.toggle("dark:border-slate-700", !active);
    });
    if (method === "Razorpay") {
        updateRazorpayBanner();
    }
}

export function fillUpiSuffix(suffix) {
    const input = document.getElementById("upi-id");
    if (!input) return;
    const base = input.value.split("@")[0].trim() || "yourname";
    input.value = base + suffix;
    input.focus();
}

export function formatCardNumber(input) {
    const digits = input.value.replace(/\D/g, "").slice(0, 16);
    input.value = digits.replace(/(.{4})/g, "$1 ").trim();
}

export function formatExpiry(input) {
    const digits = input.value.replace(/\D/g, "").slice(0, 4);
    input.value = digits.length > 2 ? `${digits.slice(0, 2)}/${digits.slice(2)}` : digits;
}

export function renderCheckoutSummary() {
    const el = document.getElementById("checkout-summary");
    if (!el) return;
    const { subtotal, discount, shipping, total } = getTotals();
    if (state.cart.length === 0) {
        el.innerHTML = `<p class="text-sm text-slate-500 dark:text-[#9E9EB3]">Your cart is empty.</p>`;
        return;
    }
    el.innerHTML = `
        <h3 class="text-base font-extrabold text-[#0C0C14] dark:text-white mb-4">Order Summary</h3>
        <div class="space-y-2.5 max-h-56 overflow-y-auto custom-scroll pr-1 mb-4">
            ${state.cart.map((item) => {
                const p = getProduct(item.id);
                if (!p) return "";
                return `
                    <div class="flex items-center justify-between gap-2 text-xs">
                        <div class="min-w-0">
                            <div class="font-semibold text-[#0C0C14] dark:text-white truncate">${escapeHTML(p.name)}</div>
                            <div class="text-slate-500 dark:text-[#9E9EB3]">${escapeHTML(item.variant)} × ${item.qty}</div>
                        </div>
                        <span class="font-bold text-[#0C0C14] dark:text-white tabular-nums shrink-0">${formatINR(p.price * item.qty)}</span>
                    </div>`;
            }).join("")}
        </div>
        <div class="space-y-1.5 pt-3 border-t border-[#D6D6E2] dark:border-white/10 text-xs tabular-nums">
            <div class="flex justify-between text-slate-600 dark:text-[#9E9EB3]"><span>Subtotal</span><span>${formatINR(subtotal)}</span></div>
            ${discount > 0 ? `<div class="flex justify-between text-[#2ECC8B] font-semibold"><span>Discount (${escapeHTML(state.coupon)})</span><span>−${formatINR(discount)}</span></div>` : ""}
            <div class="flex justify-between text-slate-600 dark:text-[#9E9EB3]"><span>Shipping</span><span>${shipping === 0 ? "FREE" : formatINR(shipping)}</span></div>
            <div class="flex justify-between text-base font-extrabold text-[#0C0C14] dark:text-white pt-2 border-t border-[#D6D6E2] dark:border-white/10"><span>Total</span><span>${formatINR(total)}</span></div>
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

function finalizeOrderUI(order, address, navigate, updateAuthUI, toastMessage) {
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
    showToast(toastMessage || `Order ${order.orderId} confirmed! 🎉`);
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
        showToast(err.message);
    }
}

export async function handleCheckoutSubmit(e, navigate, updateAuthUI) {
    e.preventDefault();
    if (state.cart.length === 0) return showToast("Your cart is empty!");

    const method = document.querySelector('input[name="paymentMethod"]:checked')?.value || "COD";
    if (method === "UPI" && !(document.getElementById("upi-id")?.value || "").trim().includes("@")) {
        return showToast("Please enter a valid UPI ID (e.g. name@okaxis)");
    }

    if (method === "Razorpay") {
        const address = getCheckoutAddress();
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
            return showToast(err.message);
        }

        if (createRes.mode === "live") {
            if (typeof Razorpay === "undefined") {
                return showToast("Razorpay Checkout script failed to load. Please refresh and try again.");
            }

            const options = {
                key: createRes.keyId,
                amount: createRes.amount,
                currency: createRes.currency || "INR",
                order_id: createRes.razorpayOrderId,
                name: "ShopEase",
                description: `Order for ${state.cart.length} item(s)`,
                handler: async function (response) {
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
                        showToast(err.message);
                    }
                },
                prefill: {
                    name: address.name,
                    contact: address.phone,
                    email: state.user?.email || "customer@shopease.in"
                },
                theme: { color: "#4F46E5" },
                modal: {
                    ondismiss: function () {
                        showToast("Payment cancelled");
                    }
                }
            };

            try {
                const rzp = new Razorpay(options);
                rzp.on("payment.failed", function (resp) {
                    const desc = resp?.error?.description || "Payment failed. Please try again.";
                    showToast(desc);
                });
                rzp.open();
            } catch (err) {
                showToast(err?.message || "Unable to open Razorpay Checkout");
            }
            return;
        }

        // Simulated demo fallback when server Razorpay keys are not configured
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
            showToast(err.message);
        }
        return;
    }

    placeOrder(method, null, navigate, updateAuthUI);
}
