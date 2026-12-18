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
                        ${config.orderStages.map((stage, i) => `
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
