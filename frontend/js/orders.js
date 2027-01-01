import { api } from "./api.js";
import { config, getProduct, state, updateBadges } from "./state.js";
import { escapeHTML, formatINR, showToast } from "./ui.js";

function renderOrderItemSectionBadge(item) {
    const section = item?.store_section || getProduct(item?.id)?.store_section || "mall";
    const isMinutes = section === "minutes";
    return `<span class="px-1.5 py-0.5 rounded text-[9px] font-bold shrink-0 ${isMinutes ? "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B]" : "bg-[#642444]/12 dark:bg-[#642444]/40 text-[#642444] dark:text-[#D9B06C]"}">${isMinutes ? "⚡ 15–20 min" : "Mall"}</span>`;
}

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

export function openReturnModal(orderId) {
    const idEl = document.getElementById("return-order-id");
    const subEl = document.getElementById("return-modal-subtitle");
    const detailsEl = document.getElementById("return-details");
    if (idEl) idEl.value = orderId;
    if (subEl) subEl.textContent = `Order ${orderId} — eligible within 7 days of delivery.`;
    if (detailsEl) detailsEl.value = "";
    document.getElementById("return-request-modal")?.classList.remove("hidden");
}

export function closeReturnModal() {
    document.getElementById("return-request-modal")?.classList.add("hidden");
}

export async function handleReturnSubmit(e) {
    e.preventDefault();
    const orderId = document.getElementById("return-order-id")?.value || "";
    const reason = document.getElementById("return-reason")?.value || "";
    const details = (document.getElementById("return-details")?.value || "").trim();
    if (!orderId || !reason) return;
    try {
        await api(`/api/orders/${encodeURIComponent(orderId)}/return`, {
            method: "POST",
            body: JSON.stringify({ reason, details })
        });
        closeReturnModal();
        await loadOrders();
        showToast(`Return requested for ${orderId}`);
    } catch (err) {
        showToast(err.message);
    }
}

export function downloadOrderInvoice(orderId) {
    const o = state.orders.find((ord) => ord.orderId === orderId);
    if (!o) return showToast("Order not found");

    const computedSubtotal = o.items.reduce((s, item) => s + item.price * item.qty, 0);
    const hasSnapshot = Number(o.subtotal) > 0;
    const subtotal = hasSnapshot ? Number(o.subtotal) : computedSubtotal;
    const shipping = hasSnapshot
        ? Number(o.shipping ?? 0)
        : (subtotal >= (config.freeShippingThreshold || 499) ? 0 : (config.deliveryFee || 49));
    const discount = hasSnapshot
        ? Number(o.discount ?? 0)
        : Math.max(0, subtotal + shipping - o.total);
    const couponLabel = o.couponCode ? ` (${escapeHTML(o.couponCode)})` : "";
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
  body { font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", sans-serif; color: #0C0C14; margin: 32px; background: #fff; }
  .header { display: flex; justify-content: space-between; border-bottom: 3px solid #642444; padding-bottom: 16px; margin-bottom: 24px; }
  .brand { font-size: 26px; font-weight: 800; color: #44142C; }
  table { width: 100%; border-collapse: collapse; margin-top: 20px; }
  th { background: #E4E4EC; padding: 10px; text-align: left; font-size: 12px; text-transform: uppercase; }
  .totals { margin-top: 20px; margin-left: auto; width: 280px; font-size: 14px; }
  .totals div { display: flex; justify-content: space-between; padding: 4px 0; }
  .grand { font-size: 18px; font-weight: 800; border-top: 2px solid #0C0C14; margin-top: 6px; padding-top: 8px; color: #44142C; }
  .print-btn { margin-top: 24px; background: #642444; color: #fff; border: 0; padding: 10px 20px; border-radius: 999px; font-weight: 700; cursor: pointer; }
  @media print { .print-btn { display: none; } body { margin: 12px; } }
</style>
</head>
<body>
  <div class="header">
    <div><div class="brand">ShopEase</div><div style="font-size:12px;color:#555;">100 Prestige Tower, UB City, Bengaluru 560001<br>support@shopease.com</div></div>
    <div style="text-align:right;"><div style="font-size:18px;font-weight:800;">TAX INVOICE</div><div style="font-size:13px;">Order ID: <strong>${escapeHTML(o.orderId)}</strong><br>Date: ${escapeHTML(o.date)}<br>Stage: ${escapeHTML(o.status)}</div></div>
  </div>
  ${(o.refundStatus || o.refund_status) === "refunded" ? `<div style="margin-bottom:18px;padding:10px 14px;border:2px solid #E05263;background:#fff5f6;color:#9b1c2c;border-radius:8px;font-weight:700;font-size:13px;">REFUNDED — Amount: ${formatINR(o.total)}${(o.razorpayRefundId || o.razorpay_refund_id) ? ` • Refund Ref: ${escapeHTML(o.razorpayRefundId || o.razorpay_refund_id)}` : ""}</div>` : ""}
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
    ${discount > 0 ? `<div><span>Coupon Discount${couponLabel}</span><span>−${formatINR(discount)}</span></div>` : ""}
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
        const refStatus = (o.refundStatus || o.refund_status || "").toLowerCase();
        const rr = o.return_request || null;
        const refId = o.razorpayRefundId || o.razorpay_refund_id || (rr ? rr.razorpay_refund_id : "") || "";
        const canRequestReturn = delivered && !["requested", "approved", "refunded"].includes(refStatus) && state.user;
        const returnBadge = refStatus === "requested"
            ? `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C]">Return Requested</span>`
            : refStatus === "approved"
                ? `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#642444]/15 dark:bg-[#642444]/35 text-[#642444] dark:text-[#D9B06C]">Return Approved</span>`
                : refStatus === "rejected"
                    ? `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#E05263]/15 text-[#E05263]">Return Rejected${rr?.admin_note ? `: ${escapeHTML(rr.admin_note)}` : ""}</span>`
                    : refStatus === "refunded"
                        ? `<span class="px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B]">Refunded • ${formatINR(rr?.refund_amount ?? o.total)}${refId ? ` (${escapeHTML(refId)})` : ""}</span>`
                        : "";
        return `
            <div class="bg-white dark:bg-[#151522] rounded-2xl border border-[#D6D6E2] dark:border-white/10 overflow-hidden shadow-sm">
                <div class="bg-[#E4E4EC]/60 dark:bg-[#1E1E2E] px-5 py-3.5 border-b border-[#D6D6E2] dark:border-white/10 flex flex-wrap items-center justify-between gap-3 text-sm">
                    <div class="flex flex-wrap gap-6">
                        <div><span class="text-xs text-slate-500 dark:text-[#9E9EB3] block">Order ID</span><span class="font-bold text-[#0C0C14] dark:text-white">${o.orderId}</span></div>
                        <div><span class="text-xs text-slate-500 dark:text-[#9E9EB3] block">Date</span><span class="font-semibold">${o.date}</span></div>
                        <div><span class="text-xs text-slate-500 dark:text-[#9E9EB3] block">Total</span><span class="font-bold text-[#642444] dark:text-[#D9B06C] tabular-nums">${formatINR(o.total)} (${escapeHTML(o.paymentMethod)})</span></div>
                        ${o.paymentId ? `<div><span class="text-xs text-slate-500 dark:text-[#9E9EB3] block">Payment ID</span><span class="font-mono text-xs font-semibold">${escapeHTML(o.paymentId)}</span></div>` : ""}
                    </div>
                    <div class="flex flex-wrap items-center gap-2">
                        <span class="px-3 py-1 rounded-full text-xs font-bold ${cancelled ? "bg-[#E05263]/15 text-[#E05263]" : delivered ? "bg-[#2ECC8B]/15 text-[#2ECC8B]" : "bg-[#642444]/15 dark:bg-[#642444]/40 text-[#642444] dark:text-[#D9B06C]"}">${o.status}</span>
                        ${returnBadge}
                        ${canRequestReturn ? `<button onclick="openReturnModal('${o.orderId}')" class="min-h-[36px] px-3 py-1.5 rounded-full border border-[#E5A93B]/60 text-[#8A5A12] dark:text-[#E5A93B] hover:bg-[#E5A93B]/10 text-xs font-bold cursor-pointer">Request Return</button>` : ""}
                        <button onclick="downloadOrderInvoice('${o.orderId}')" class="min-h-[36px] px-3 py-1.5 rounded-full border border-[#D6D6E2] dark:border-white/20 text-slate-700 dark:text-[#E4E4EC] hover:border-[#642444] text-xs font-semibold cursor-pointer">Download Invoice</button>
                        <button onclick="window.print()" class="min-h-[36px] px-3 py-1.5 rounded-full border border-[#D6D6E2] dark:border-white/20 text-slate-700 dark:text-[#E4E4EC] hover:border-[#642444] text-xs font-semibold cursor-pointer">Print</button>
                        ${!cancelled && idx < 3 && state.user?.role === "admin" ? `<button onclick="advanceOrderStage('${o.orderId}')" class="min-h-[36px] px-3 py-1.5 rounded-full bg-[#642444] hover:bg-[#822F59] text-white text-xs font-semibold cursor-pointer">Simulate Next Step →</button>` : ""}
                        ${!cancelled && idx < 2 ? `<button onclick="cancelOrder('${o.orderId}')" class="min-h-[36px] px-3 py-1.5 rounded-full border border-[#E05263]/40 text-[#E05263] hover:bg-[#E05263]/10 text-xs font-semibold cursor-pointer sm:ml-1">Cancel</button>` : ""}
                    </div>
                </div>

                ${!cancelled ? `
                <div class="px-5 pt-5">
                    <div class="grid grid-cols-4 gap-2 text-center text-[11px] font-semibold">
                        ${config.orderStages.map((stage, i) => `
                            <div>
                                <div class="h-1.5 rounded-full mb-1.5 ${i <= idx ? (delivered ? "bg-[#2ECC8B]" : "bg-[#642444]") : "bg-[#D6D6E2] dark:bg-white/10"}"></div>
                                <span class="${i <= idx ? (delivered ? "text-[#0F7650] dark:text-[#2ECC8B]" : "text-[#642444] dark:text-[#D9B06C]") : "text-slate-500 dark:text-[#9E9EB3]"}">${stage}</span>
                            </div>`).join("")}
                    </div>
                </div>` : ""}

                <div class="p-4 sm:p-5 space-y-3">
                    ${o.items.map((item) => `
                        <div class="flex items-center justify-between gap-3 text-sm">
                            <div class="flex items-center gap-3 min-w-0">
                                <img src="${item.image}" onerror="this.src='${item.fallback}'" class="w-12 h-12 rounded-lg object-contain bg-[#E4E4EC] dark:bg-[#1E1E2E] p-1 shrink-0">
                                <div class="min-w-0">
                                    <div class="flex items-center gap-1.5 flex-wrap">
                                        <span class="font-semibold text-[#0C0C14] dark:text-white truncate max-w-full">${escapeHTML(item.name)}</span>
                                        ${renderOrderItemSectionBadge(item)}
                                    </div>
                                    <div class="text-xs text-slate-600 dark:text-[#9E9EB3]">${escapeHTML(item.variant || "Standard")} • Qty: ${item.qty} × ${formatINR(item.price)}</div>
                                </div>
                            </div>
                            <span class="font-bold text-[#0C0C14] dark:text-white tabular-nums shrink-0">${formatINR(item.price * item.qty)}</span>
                        </div>`).join("")}
                    <div class="pt-3 border-t border-[#D6D6E2] dark:border-white/10 text-xs text-slate-600 dark:text-[#9E9EB3]">
                        <strong class="text-[#0C0C14] dark:text-[#E4E4EC]">Ship to:</strong> ${escapeHTML(o.address.name)}, ${escapeHTML(o.address.street)}, ${escapeHTML(o.address.city)} - ${escapeHTML(o.address.pin)} (${escapeHTML(o.address.phone)})
                    </div>
                </div>
            </div>`;
    }).join("") + `</div>`;
}
