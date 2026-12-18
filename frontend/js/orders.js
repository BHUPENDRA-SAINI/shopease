import { api } from "./api.js";
import { config, state, updateBadges } from "./state.js";
import { escapeHTML, formatINR, showToast } from "./ui.js";

export async function loadOrders() {
    state.orders = await api("/api/orders");
    updateBadges();
    if (state.currentView === "orders") renderOrders();
}

export async function advanceOrderStage(orderId) {
    try {
        const updated = await api(`/api/orders/${orderId}/advance`, { method: "PATCH" });
        state.orders = state.orders.map((o) => (o.orderId === orderId ? updated : o));
        renderOrders();
        showToast(`Order ${orderId} updated to: ${updated.status}`);
    } catch (err) {
        showToast(err.message);
    }
}

export async function cancelOrder(orderId) {
    try {
        const updated = await api(`/api/orders/${orderId}/cancel`, { method: "PATCH" });
        state.orders = state.orders.map((o) => (o.orderId === orderId ? updated : o));
        renderOrders();
        showToast(`Order ${orderId} cancelled`);
    } catch (err) {
        showToast(err.message);
    }
}

export function renderOrders() {
    const el = document.getElementById("orders-content");
    if (!el) return;
    if (state.orders.length === 0) {
        el.innerHTML = `
            <div class="bg-white dark:bg-[#151522] rounded-2xl border border-[#D6D6E2] dark:border-white/10 p-12 text-center">
                <div class="text-5xl mb-3">📦</div>
                <h2 class="text-lg font-bold text-[#0C0C14] dark:text-white">No orders yet</h2>
                <p class="text-slate-500 dark:text-[#9E9EB3] text-sm mt-1">Place an order or login to see your order history.</p>
                <button onclick="navigate('home')" class="mt-4 btn-wine font-semibold px-6 py-2.5 rounded-full cursor-pointer">Shop Now</button>
            </div>`;
        return;
    }

    el.innerHTML = `<div class="space-y-6">` + state.orders.map((o) => {
        const cancelled = o.status === "Cancelled";
        const idx = o.stageIndex ?? 0;
        const delivered = o.status === "Delivered";
        return `
            <div class="bg-white dark:bg-[#151522] rounded-2xl border border-[#D6D6E2] dark:border-white/10 overflow-hidden shadow-sm">
                <div class="bg-[#E4E4EC]/60 dark:bg-[#1E1E2E] px-5 py-3.5 border-b border-[#D6D6E2] dark:border-white/10 flex flex-wrap items-center justify-between gap-3 text-sm">
                    <div class="flex flex-wrap gap-6">
                        <div><span class="text-xs text-slate-500 dark:text-[#9E9EB3] block">Order ID</span><span class="font-bold text-[#0C0C14] dark:text-white">${o.orderId}</span></div>
                        <div><span class="text-xs text-slate-500 dark:text-[#9E9EB3] block">Date</span><span class="font-semibold">${o.date}</span></div>
                        <div><span class="text-xs text-slate-500 dark:text-[#9E9EB3] block">Total</span><span class="font-bold text-[#642444] dark:text-[#D9B06C] tabular-nums">${formatINR(o.total)} (${escapeHTML(o.paymentMethod)})</span></div>
                        ${o.paymentId ? `<div><span class="text-xs text-slate-500 dark:text-[#9E9EB3] block">Payment ID</span><span class="font-mono text-xs font-semibold">${escapeHTML(o.paymentId)}</span></div>` : ""}
                    </div>
                    <div class="flex items-center gap-2.5">
                        <span class="px-3 py-1 rounded-full text-xs font-bold ${cancelled ? "bg-[#E05263]/15 text-[#E05263]" : delivered ? "bg-[#2ECC8B]/15 text-[#2ECC8B]" : "bg-[#642444]/15 dark:bg-[#642444]/40 text-[#642444] dark:text-[#D9B06C]"}">${o.status}</span>
                        <button onclick="window.print()" class="text-xs font-semibold text-slate-600 dark:text-[#E4E4EC] hover:underline cursor-pointer">Print</button>
                        ${!cancelled && idx < 3 && state.user?.role === "admin" ? `<button onclick="advanceOrderStage('${o.orderId}')" class="text-xs font-semibold text-[#642444] dark:text-[#D9B06C] hover:underline cursor-pointer">Simulate Next Step →</button>` : ""}
                        ${!cancelled && idx < 2 ? `<button onclick="cancelOrder('${o.orderId}')" class="text-xs font-semibold text-[#E05263] hover:underline cursor-pointer">Cancel</button>` : ""}
                    </div>
                </div>

                ${!cancelled ? `
                <div class="px-5 pt-5">
                    <div class="grid grid-cols-4 gap-2 text-center text-[11px] font-semibold">
                        ${config.orderStages.map((stage, i) => `
                            <div>
                                <div class="h-1.5 rounded-full mb-1.5 ${i <= idx ? (delivered ? "bg-[#2ECC8B]" : "bg-[#642444]") : "bg-[#D6D6E2] dark:bg-white/10"}"></div>
                                <span class="${i <= idx ? (delivered ? "text-[#2ECC8B]" : "text-[#642444] dark:text-[#D9B06C]") : "text-[#9E9EB3]"}">${stage}</span>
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
