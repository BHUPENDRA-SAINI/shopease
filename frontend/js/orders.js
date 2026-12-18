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

export function downloadOrderInvoice(orderId) {
    const o = state.orders.find((ord) => ord.orderId === orderId);
    if (!o) return showToast("Order not found");

    const subtotal = o.items.reduce((s, item) => s + item.price * item.qty, 0);
    const shipping = subtotal >= (config.freeShippingThreshold || 499) ? 0 : (config.deliveryFee || 49);
    const discount = Math.max(0, subtotal + shipping - o.total);
    const rows = o.items.map((item) => `
        <tr>
            <td style="padding:10px;border-bottom:1px solid #e4e4ec;"><strong>${escapeHTML(item.name)}</strong><br><span style="color:#666;font-size:12px;">${escapeHTML(item.variant || "Standard")}</span></td>
            <td style="padding:10px;border-bottom:1px solid #e4e4ec;text-align:center;">${item.qty}</td>
            <td style="padding:10px;border-bottom:1px solid #e4e4ec;text-align:right;">${formatINR(item.price)}</td>
            <td style="padding:10px;border-bottom:1px solid #e4e4ec;text-align:right;font-weight:700;">${formatINR(item.price * item.qty)}</td>
        </tr>`).join("");

    const win = window.open("", "_blank", "width=760,height=900");
    if (!win) return showToast("Please allow pop-ups to download invoice");

    win.document.write(`<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="UTF-8">
<title>Invoice ${escapeHTML(o.orderId)} — ShopEase</title>
<style>
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0F172A; margin: 32px; background: #fff; }
  .header { display: flex; justify-content: space-between; border-bottom: 3px solid #4F46E5; padding-bottom: 16px; margin-bottom: 24px; }
  .brand { font-size: 26px; font-weight: 800; color: #312E81; }
  table { width: 100%; border-collapse: collapse; margin-top: 20px; }
  th { background: #F1F5F9; padding: 10px; text-align: left; font-size: 12px; text-transform: uppercase; }
  .totals { margin-top: 20px; margin-left: auto; width: 280px; font-size: 14px; }
  .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
  .grand { font-size: 18px; font-weight: 800; border-top: 2px solid #0F172A; margin-top: 6px; padding-top: 8px; color: #312E81; }
  .print-btn { margin-top: 24px; background: #4F46E5; color: #fff; border: 0; padding: 10px 20px; border-radius: 999px; font-weight: 700; cursor: pointer; }
  @media print { .print-btn { display: none; } body { margin: 12px; } }
</style>
</head>
<body>
  <div class="header">
    <div><div class="brand">ShopEase</div><div style="font-size:12px;color:#555;">100 Prestige Tower, UB City, Bengaluru 560001<br>support@shopease.com</div></div>
    <div style="text-align:right;"><div style="font-size:18px;font-weight:800;">TAX INVOICE</div><div style="font-size:13px;">Order ID: <strong>${escapeHTML(o.orderId)}</strong><br>Date: ${escapeHTML(o.date)}<br>Stage: ${escapeHTML(o.status)}</div></div>
  </div>
  <div style="display:flex;justify-content:space-between;font-size:13px;gap:24px;">
    <div><strong>Billed &amp; Shipped To:</strong><br>${escapeHTML(o.address.name)}<br>${escapeHTML(o.address.street)}<br>${escapeHTML(o.address.city)} - ${escapeHTML(o.address.pin)}<br>Phone: ${escapeHTML(o.address.phone)}</div>
    <div style="text-align:right;"><strong>Payment Info:</strong><br>Method: ${escapeHTML(o.paymentMethod)}<br>Status: ${escapeHTML(o.paymentStatus || "paid")}${o.paymentId ? `<br>Payment ID: ${escapeHTML(o.paymentId)}` : ""}</div>
  </div>
  <table>
    <thead><tr><th>Item</th><th style="text-align:center;">Qty</th><th style="text-align:right;">Unit Price</th><th style="text-align:right;">Line Total</th></tr></thead>
    <tbody>${rows}</tbody>
  </table>
  <div class="totals">
    <div><span>Subtotal</span><span>${formatINR(subtotal)}</span></div>
    ${discount > 0 ? `<div><span>Coupon Discount</span><span>−${formatINR(discount)}</span></div>` : ""}
    <div><span>Delivery Fee</span><span>${shipping === 0 ? "FREE" : formatINR(shipping)}</span></div>
    <div class="grand"><span>Grand Total</span><span>${formatINR(o.total)}</span></div>
  </div>
  <button class="print-btn" onclick="window.print()">Print / Save as PDF</button>
  <script>window.onload = function() { setTimeout(function(){ window.print(); }, 300); };</script>
</body>
</html>`);
    win.document.close();
}

export function renderOrders() {
    const el = document.getElementById("orders-content");
    if (!el) return;
    if (state.orders.length === 0) {
        el.innerHTML = `
            <div class="card-surface p-12 text-center">
                <div class="text-5xl mb-3">📦</div>
                <h2 class="font-display text-lg font-bold text-slate-900 dark:text-white">No orders yet</h2>
                <p class="text-slate-500 dark:text-slate-400 text-sm mt-1">Place an order or login to see your order history.</p>
                <button onclick="navigate('home')" class="mt-4 btn-primary font-semibold px-6 py-2.5 rounded-full cursor-pointer">Shop Now</button>
            </div>`;
        return;
    }

    el.innerHTML = `<div class="space-y-6">` + state.orders.map((o) => {
        const cancelled = o.status === "Cancelled";
        const idx = o.stageIndex ?? 0;
        const delivered = o.status === "Delivered";
        return `
            <div class="card-surface overflow-hidden">
                <div class="bg-slate-50 dark:bg-slate-800/60 px-5 py-4 border-b border-slate-200 dark:border-slate-800 flex flex-wrap items-center justify-between gap-3 text-sm">
                    <div class="flex flex-wrap gap-6">
                        <div><span class="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 block">Order ID</span><span class="font-display font-bold text-slate-900 dark:text-white">${o.orderId}</span></div>
                        <div><span class="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 block">Date</span><span class="font-semibold text-slate-800 dark:text-slate-200">${o.date}</span></div>
                        <div><span class="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 block">Total</span><span class="font-display font-bold text-indigo-600 dark:text-indigo-400 tabular-nums">${formatINR(o.total)} <span class="text-xs font-medium text-slate-500 dark:text-slate-400">(${escapeHTML(o.paymentMethod)})</span></span></div>
                        ${o.paymentId ? `<div><span class="text-[11px] font-medium uppercase tracking-wider text-slate-500 dark:text-slate-400 block">Payment ID</span><span class="font-mono text-xs font-semibold text-slate-700 dark:text-slate-300">${escapeHTML(o.paymentId)}</span></div>` : ""}
                    </div>
                    <div class="flex flex-wrap items-center gap-2.5">
                        <span class="px-3 py-1 rounded-full text-xs font-bold ${cancelled ? "bg-red-50 dark:bg-red-950/60 text-red-700 dark:text-red-300" : delivered ? "bg-emerald-50 dark:bg-emerald-950/60 text-emerald-700 dark:text-emerald-300" : "bg-indigo-50 dark:bg-indigo-950/60 text-indigo-700 dark:text-indigo-300"}">${o.status}</span>
                        <button onclick="downloadOrderInvoice('${o.orderId}')" class="px-3 py-1 rounded-lg border border-slate-200 dark:border-slate-700 hover:border-indigo-500 text-xs font-semibold text-indigo-600 dark:text-indigo-400 cursor-pointer transition">Download Invoice</button>
                        <button onclick="window.print()" class="text-xs font-semibold text-slate-600 dark:text-slate-300 hover:underline cursor-pointer">Print</button>
                        ${!cancelled && idx < 3 && state.user?.role === "admin" ? `<button onclick="advanceOrderStage('${o.orderId}')" class="text-xs font-semibold text-indigo-600 dark:text-indigo-400 hover:underline cursor-pointer">Simulate Next Step →</button>` : ""}
                        ${!cancelled && idx < 2 ? `<button onclick="cancelOrder('${o.orderId}')" class="text-xs font-semibold text-red-600 dark:text-red-400 hover:underline cursor-pointer">Cancel</button>` : ""}
                    </div>
                </div>

                ${!cancelled ? `
                <div class="px-5 pt-5">
                    <div class="grid grid-cols-4 gap-2 text-center text-[11px] font-semibold">
                        ${config.orderStages.map((stage, i) => `
                            <div>
                                <div class="h-1.5 rounded-full mb-1.5 transition-colors ${i <= idx ? (delivered ? "bg-emerald-500" : "bg-indigo-600 dark:bg-indigo-500") : "bg-slate-200 dark:bg-slate-800"}"></div>
                                <span class="${i <= idx ? (delivered ? "text-emerald-600 dark:text-emerald-400" : "text-indigo-600 dark:text-indigo-400") : "text-slate-400"}">${stage}</span>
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
