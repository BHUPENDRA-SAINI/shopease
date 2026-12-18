import { api } from "./api.js";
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

export function addToCart(id, variant = null, silent = false) {
    const p = getProduct(id);
    if (!p) return;
    const chosenVariant = variant || p.variants?.[0] || "Standard";
    const key = `${id}__${chosenVariant}`;
    const existing = state.cart.find((c) => c.key === key);

    if (existing) existing.qty += 1;
    else state.cart.push({ key, id, variant: chosenVariant, qty: 1 });

    saveLocalState();
    renderCartDrawer();
    if (state.currentView === "home") renderProducts();
    if (state.currentView === "cart") renderCartPage();
    if (!silent) showToast(`Added "${p.name}" (${chosenVariant}) to cart`);
}

export function updateQty(key, delta) {
    const item = state.cart.find((c) => c.key === key);
    if (!item) return;
    item.qty += delta;
    if (item.qty <= 0) state.cart = state.cart.filter((c) => c.key !== key);
    saveLocalState();
    renderCartDrawer();
    if (state.currentView === "home") renderProducts();
    if (state.currentView === "cart") renderCartPage();
}

export function removeFromCart(key) {
    state.cart = state.cart.filter((c) => c.key !== key);
    saveLocalState();
    renderCartDrawer();
    if (state.currentView === "home") renderProducts();
    if (state.currentView === "cart") renderCartPage();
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
    const shippingMsg = subtotal >= threshold
        ? "🎉 You unlocked FREE Delivery!"
        : `Add ${formatINR(threshold - subtotal)} more for FREE Delivery`;

    if (state.cart.length === 0) {
        bodyEl.innerHTML = `
            <div class="text-center py-12">
                <div class="text-4xl mb-2">🛒</div>
                <p class="text-slate-500 dark:text-[#9E9EB3] text-sm">Your cart is empty</p>
            </div>`;
        footerEl.innerHTML = `
            <button onclick="closeCartDrawer(); navigate('cart');" class="w-full py-2.5 rounded-full border border-[#D6D6E2] dark:border-white/20 text-xs font-bold text-[#0C0C14] dark:text-[#E4E4EC] hover:border-[#642444] cursor-pointer">
                View Full Cart
            </button>`;
        return;
    }

    bodyEl.innerHTML = `
        <div class="bg-[#E4E4EC]/60 dark:bg-[#1E1E2E] p-3 rounded-xl border border-[#D6D6E2] dark:border-white/10">
            <div class="text-xs font-semibold text-[#0C0C14] dark:text-[#E4E4EC] mb-1.5">${shippingMsg}</div>
            <div class="w-full h-1.5 bg-[#D6D6E2] dark:bg-white/10 rounded-full overflow-hidden">
                <div class="h-full transition-all duration-300 ${subtotal >= threshold ? "bg-[#2ECC8B]" : "bg-[#642444]"}" style="width: ${pct}%"></div>
            </div>
        </div>
    ` + state.cart.map((item) => {
        const p = getProduct(item.id);
        if (!p) return "";
        return `
            <div class="flex gap-3 bg-[#E4E4EC]/50 dark:bg-[#1E1E2E] p-3 rounded-xl border border-[#D6D6E2] dark:border-white/10">
                <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-16 h-16 rounded-lg object-cover shrink-0 bg-[#E4E4EC]">
                <div class="flex-1 min-w-0">
                    <h4 class="text-sm font-bold text-[#0C0C14] dark:text-white truncate">${escapeHTML(p.name)}</h4>
                    <div class="text-[11px] text-slate-500 dark:text-[#9E9EB3] tabular-nums">${escapeHTML(item.variant)} • ${formatINR(p.price)}</div>
                    <div class="flex items-center justify-between mt-2">
                        <div class="inline-flex items-center border border-[#D6D6E2] dark:border-white/15 rounded-lg bg-white dark:bg-[#151522]">
                            <button onclick="updateQty('${escapeHTML(item.key)}', -1)" class="px-2 py-0.5 text-xs font-bold cursor-pointer">−</button>
                            <span class="px-2 text-xs font-bold tabular-nums">${item.qty}</span>
                            <button onclick="updateQty('${escapeHTML(item.key)}', 1)" class="px-2 py-0.5 text-xs font-bold cursor-pointer">+</button>
                        </div>
                        <button onclick="removeFromCart('${escapeHTML(item.key)}')" class="text-xs text-[#E05263] font-semibold cursor-pointer">Remove</button>
                    </div>
                </div>
            </div>`;
    }).join("");

    footerEl.innerHTML = `
        <div class="flex items-center justify-between text-sm font-bold mb-3">
            <span class="text-slate-600 dark:text-[#9E9EB3]">Subtotal</span>
            <span class="text-lg font-extrabold text-[#0C0C14] dark:text-white tabular-nums">${formatINR(subtotal)}</span>
        </div>
        <div class="grid grid-cols-2 gap-2.5">
            <button onclick="closeCartDrawer(); navigate('cart');" class="py-2.5 rounded-full border border-[#D6D6E2] dark:border-white/20 text-xs font-bold text-[#0C0C14] dark:text-[#E4E4EC] hover:border-[#642444] cursor-pointer">
                View Full Cart
            </button>
            <button onclick="closeCartDrawer(); navigate('checkout');" class="btn-wine py-2.5 rounded-full text-xs font-bold cursor-pointer">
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
    const container = document.getElementById("cart-items-container");
    const summaryBox = document.getElementById("cart-summary-box");
    if (!container || !summaryBox) return;

    if (state.cart.length === 0) {
        summaryBox.classList.add("hidden");
        container.innerHTML = `
            <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-12 text-center">
                <div class="text-5xl mb-3">🛒</div>
                <h2 class="text-lg font-bold text-slate-900 dark:text-white">Your cart is empty</h2>
                <p class="text-slate-500 dark:text-slate-400 text-sm mt-1">Explore our deals and add items to your cart.</p>
                <button onclick="navigate('home')" class="mt-5 bg-indigo-600 hover:bg-indigo-700 text-white font-semibold px-6 py-2.5 rounded-xl cursor-pointer">Start Shopping</button>
            </div>`;
        return;
    }

    summaryBox.classList.remove("hidden");
    container.innerHTML = state.cart.map((item) => {
        const p = getProduct(item.id);
        if (!p) return "";
        return `
            <div class="bg-white dark:bg-slate-900 rounded-2xl border border-slate-200 dark:border-slate-800 p-4 flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div class="flex items-center gap-4">
                    <img src="${p.image}" onerror="this.src='${p.fallback}'" class="w-20 h-20 rounded-xl object-cover bg-slate-100 dark:bg-slate-800 cursor-pointer" onclick="openProductModal(${p.id})">
                    <div>
                        <span class="text-xs font-semibold text-indigo-600 dark:text-indigo-400">${escapeHTML(p.category)}</span>
                        <h3 class="font-bold text-slate-900 dark:text-white">${escapeHTML(p.name)}</h3>
                        <div class="text-xs text-slate-500 mt-0.5">Option: ${escapeHTML(item.variant)} • ${formatINR(p.price)} each</div>
                    </div>
                </div>
                <div class="flex items-center gap-4 self-end sm:self-center">
                    <div class="flex items-center border border-slate-300 dark:border-slate-700 rounded-xl">
                        <button onclick="updateQty('${escapeHTML(item.key)}', -1)" class="px-3 py-1.5 font-bold cursor-pointer">−</button>
                        <span class="px-3 py-1.5 font-bold text-sm">${item.qty}</span>
                        <button onclick="updateQty('${escapeHTML(item.key)}', 1)" class="px-3 py-1.5 font-bold cursor-pointer">+</button>
                    </div>
                    <div class="text-right min-w-[80px]">
                        <div class="font-extrabold text-slate-900 dark:text-white">${formatINR(p.price * item.qty)}</div>
                        <button onclick="removeFromCart('${escapeHTML(item.key)}')" class="text-xs text-rose-600 hover:underline cursor-pointer">Remove</button>
                    </div>
                </div>
            </div>`;
    }).join("");

    updateCartSummary();
}

export function togglePaymentFields(method) {
    document.getElementById("razorpay-note")?.classList.toggle("hidden", method !== "Razorpay");
    document.getElementById("upi-field")?.classList.toggle("hidden", method !== "UPI");
}

export async function placeOrder(paymentMethod, paymentId = null, navigate, updateAuthUI) {
    const address = {
        name: document.getElementById("addr-name").value.trim(),
        phone: document.getElementById("addr-phone").value.trim(),
        street: document.getElementById("addr-street").value.trim(),
        city: document.getElementById("addr-city").value.trim(),
        pin: document.getElementById("addr-pin").value.trim()
    };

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
        showToast(`Order ${order.orderId} confirmed! 🎉`);
    } catch (err) {
        showToast(err.message);
    }
}

export function handleCheckoutSubmit(e, navigate, updateAuthUI) {
    e.preventDefault();
    if (state.cart.length === 0) return showToast("Your cart is empty!");

    const method = document.querySelector('input[name="payment"]:checked').value;
    if (method === "UPI" && !document.getElementById("upi-id").value.trim().includes("@")) {
        return showToast("Please enter a valid UPI ID (e.g. name@okaxis)");
    }

    const { total } = getTotals();

    if (method === "Razorpay") {
        const name = document.getElementById("addr-name").value.trim();
        const phone = document.getElementById("addr-phone").value.trim();

        if (typeof Razorpay === "undefined") {
            return placeOrder("Razorpay (Demo)", "pay_demo_" + Date.now(), navigate, updateAuthUI);
        }

        const options = {
            key: "rzp_test_YourTestKeyHere",
            amount: total * 100,
            currency: "INR",
            name: "ShopEase Store",
            description: `Order for ${state.cart.length} item(s)`,
            handler: function (response) {
                placeOrder("Razorpay", response.razorpay_payment_id, navigate, updateAuthUI);
            },
            prefill: { name, contact: phone, email: state.user?.email || "customer@shopease.in" },
            theme: { color: "#4f46e5" },
            modal: {
                ondismiss: function () {
                    showToast("Payment cancelled");
                }
            }
        };

        try {
            const rzp = new Razorpay(options);
            rzp.on("payment.failed", function () {
                showToast("Razorpay test key not configured — completing as Demo Payment.");
                placeOrder("Razorpay (Demo)", "pay_demo_" + Date.now(), navigate, updateAuthUI);
            });
            rzp.open();
        } catch {
            placeOrder("Razorpay (Demo)", "pay_demo_" + Date.now(), navigate, updateAuthUI);
        }
        return;
    }

    placeOrder(method, null, navigate, updateAuthUI);
}
