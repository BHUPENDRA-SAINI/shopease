import { api } from "./api.js";
import { state } from "./state.js";
import { showToast } from "./ui.js";

let activeAdminTab = "overview";
let queueStatusFilter = "";
let queueSkillFilter = "";
let selectedDigestWindowHours = 24;
let cachedHealth = null;
let _pollTimer = null;
let _pollCount = 0;
const _MAX_POLLS = 48;
const _POLL_INTERVAL_MS = 2500;
const _trackedPendingIds = new Map();

export function stopQueuePolling() {
    if (_pollTimer !== null) {
        clearTimeout(_pollTimer);
        _pollTimer = null;
    }
    _pollCount = 0;
}

const DECIDABLE_STATUSES = new Set(["draft_ready", "escalated", "fallback_manual"]);
const DEMO_ADMIN_EMAIL = "admin@shopease.demo";

export function getActiveAdminTab() {
    return activeAdminTab;
}

function isDemoAdminSession() {
    return (state.user?.email || "").trim().toLowerCase() === DEMO_ADMIN_EMAIL;
}

function el(tag, className = "", text = null) {
    const node = document.createElement(tag);
    if (className) node.className = className;
    if (text !== null && text !== undefined) node.textContent = String(text);
    return node;
}

function clearNode(node) {
    while (node.firstChild) node.removeChild(node.firstChild);
}

function statusBadgeStyle(status) {
    if (status === "approved" || status === "edited_approved") {
        return "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B]";
    }
    if (status === "draft_ready") {
        return "bg-[#642444]/15 dark:bg-[#642444]/40 text-[#642444] dark:text-[#D9B06C]";
    }
    if (status === "escalated" || status === "fallback_manual") {
        return "bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C]";
    }
    if (status === "pending") {
        return "bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C]";
    }
    if (status === "rejected" || status === "failed") {
        return "bg-[#E05263]/15 text-[#E05263]";
    }
    return "bg-[#E4E4EC] dark:bg-[#1E1E2E] text-slate-600 dark:text-[#9E9EB3]";
}

function riskBadgeStyle(riskLevel) {
    if (riskLevel === "high") return "bg-[#E05263]/15 text-[#E05263] border border-[#E05263]/30";
    if (riskLevel === "medium") return "bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#E5A93B] border border-[#E5A93B]/30";
    return "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] border border-[#2ECC8B]/30";
}

function confidencePillStyle(confidence) {
    if (confidence === null || confidence === undefined) {
        return "bg-[#E4E4EC] dark:bg-[#1E1E2E] text-slate-500 dark:text-[#9E9EB3]";
    }
    if (confidence >= 0.8) return "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B]";
    if (confidence >= 0.6) return "bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C]";
    return "bg-[#E05263]/15 text-[#E05263]";
}

function formatStatusLabel(status) {
    return String(status || "").replace(/_/g, " ").replace(/\b\w/g, (c) => c.toUpperCase());
}

function recommendedActionMeta(action) {
    if (action === "approve_live") {
        return {
            label: "Approve Live",
            cls: "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] border border-[#2ECC8B]/30"
        };
    }
    if (action === "request_edit") {
        return {
            label: "Request Edit",
            cls: "bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#E5A93B] border border-[#E5A93B]/30"
        };
    }
    if (action === "hold") {
        return {
            label: "Hold",
            cls: "bg-[#E05263]/15 text-[#E05263] border border-[#E05263]/30"
        };
    }
    if (action === "approve_dispatch") {
        return {
            label: "Approve Dispatch",
            cls: "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] border border-[#2ECC8B]/30"
        };
    }
    if (action === "hold_and_verify") {
        return {
            label: "Hold & Verify",
            cls: "bg-[#E05263]/15 text-[#E05263] border border-[#E05263]/30"
        };
    }
    if (action === "approve_seller") {
        return {
            label: "Approve Seller",
            cls: "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] border border-[#2ECC8B]/30"
        };
    }
    if (action === "hold_for_review") {
        return {
            label: "Hold for Review",
            cls: "bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#E5A93B] border border-[#E5A93B]/30"
        };
    }
    if (action === "suspend_seller") {
        return {
            label: "Suspend Seller",
            cls: "bg-[#E05263]/15 text-[#E05263] border border-[#E05263]/30"
        };
    }
    return null;
}

function isSafeHttpsUrl(raw) {
    if (typeof raw !== "string") return false;
    const trimmed = raw.trim();
    if (!trimmed || trimmed.length > 1000) return false;
    try {
        const parsed = new URL(trimmed);
        return parsed.protocol === "https:" && Boolean(parsed.hostname);
    } catch {
        return false;
    }
}

function buildAuditedImagesStrip(imageUrls, visionDegraded = false) {
    const safeUrls = (Array.isArray(imageUrls) ? imageUrls : []).filter(isSafeHttpsUrl).slice(0, 2);
    if (safeUrls.length === 0) return null;

    const box = el(
        "div",
        "rounded-xl bg-[#E4E4EC]/35 dark:bg-[#1E1E2E]/50 border border-[#D6D6E2] dark:border-white/10 p-3 space-y-2"
    );
    const headerRow = el("div", "flex flex-wrap items-center gap-2");
    headerRow.appendChild(
        el("div", "text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]", "Audited Image(s)")
    );
    if (visionDegraded) {
        headerRow.appendChild(
            el(
                "span",
                "px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] border border-[#E5A93B]/35",
                "Text-only fallback — verify image manually"
            )
        );
    }
    box.appendChild(headerRow);
    const row = el("div", "flex flex-wrap items-center gap-2");
    safeUrls.forEach((url, idx) => {
        const img = document.createElement("img");
        img.src = url.trim();
        img.alt = `Audited product image ${idx + 1}`;
        img.loading = "lazy";
        img.referrerPolicy = "no-referrer";
        img.className = "w-16 h-16 object-cover rounded-lg border border-[#D6D6E2] dark:border-white/15 bg-white dark:bg-[#151522]";
        row.appendChild(img);
    });
    box.appendChild(row);
    return box;
}

export function switchAdminTab(tab) {
    activeAdminTab = tab === "ai" ? "ai" : "overview";
    const overviewPanel = document.getElementById("admin-tab-overview");
    const aiPanel = document.getElementById("admin-tab-ai");
    const btnOverview = document.getElementById("admin-tab-btn-overview");
    const btnAi = document.getElementById("admin-tab-btn-ai");

    if (overviewPanel) overviewPanel.classList.toggle("hidden", activeAdminTab !== "overview");
    if (aiPanel) aiPanel.classList.toggle("hidden", activeAdminTab !== "ai");

    const activeClasses = ["bg-[#642444]", "text-white", "border-[#642444]"];
    const idleClasses = ["bg-white", "dark:bg-[#151522]", "text-[#0C0C14]", "dark:text-[#E4E4EC]", "border-[#D6D6E2]", "dark:border-white/15"];
    if (btnOverview && btnAi) {
        const setActive = (btn, active) => {
            btn.classList.remove(...activeClasses, ...idleClasses);
            btn.classList.add(...(active ? activeClasses : idleClasses));
        };
        setActive(btnOverview, activeAdminTab === "overview");
        setActive(btnAi, activeAdminTab === "ai");
    }

    if (activeAdminTab === "ai" && aiPanel) {
        renderAIReviewQueue(aiPanel);
    } else {
        stopQueuePolling();
    }
}

export async function draftProductWithAI(productId, skill = "listing_seo") {
    const isPolicy = skill === "listing_policy";
    try {
        showToast(isPolicy ? "Queuing multimodal policy audit..." : "Queuing AI SEO draft...");
        const data = await api("/api/agent/tasks/draft", {
            method: "POST",
            body: JSON.stringify({
                product_id: Number(productId),
                skill,
                async: true,
                idempotency_key: `ui-${productId}-${skill}-${Date.now()}`
            })
        });
        const task = data.task;
        if (!task) {
            showToast(isPolicy ? "Policy audit task created." : "Draft task created.");
            return;
        }
        if (task.status === "pending") {
            _trackedPendingIds.set(Number(task.id), { sendEmail: false });
            showToast(`Queued ${isPolicy ? "Policy Audit" : "SEO Draft"} #${task.id} — processing in background...`);
        } else if (task.status === "fallback_manual") {
            const msg = task.output?.message || (isPolicy ? "Policy audit fallback recorded — manual review ready." : "AI fallback recorded — manual review ready.");
            showToast(msg);
        } else if (task.status === "escalated") {
            showToast(isPolicy ? `Policy audit #${task.id} escalated for admin review.` : `Task #${task.id} escalated for admin review.`);
        } else {
            showToast(isPolicy ? `Policy audit #${task.id} ready for review.` : `AI draft #${task.id} ready for review.`);
        }
        if (state.user?.role === "admin") {
            switchAdminTab("ai");
        }
    } catch (err) {
        showToast(err.message || (isPolicy ? "Failed to run policy audit." : "Failed to draft AI suggestion."));
    }
}

export async function triageSellerWithAI(profileId, forceRefresh = false) {
    try {
        showToast("Running seller triage...");
        const data = await api(`/api/agent/sellers/${encodeURIComponent(profileId)}/triage`, {
            method: "POST",
            body: JSON.stringify({ force_refresh: Boolean(forceRefresh) })
        });
        const task = data?.task;
        if (!task) {
            showToast("Seller triage task created.");
        } else if (task.status === "fallback_manual") {
            showToast(task.output?.message || `Seller triage #${task.id} queued for manual review.`);
        } else if (data?.reused) {
            showToast(`Opened existing seller triage #${task.id}.`);
        } else {
            showToast(`Seller triage #${task.id} complete.`);
        }
        if (state.user?.role === "admin") {
            switchAdminTab("ai");
        }
    } catch (err) {
        showToast(err.message || "Failed to run seller triage.");
    }
}

export async function runDailyDigestWithAI({ sendEmail = false, forceRefresh = false, windowHours = 24 } = {}) {
    const hours = Number(windowHours) || 24;
    try {
        showToast(sendEmail ? "Generating Daily Ops Digest & sending email..." : "Generating Daily Ops Digest...");
        const data = await api("/api/agent/digest/run", {
            method: "POST",
            body: JSON.stringify({
                send_email: Boolean(sendEmail),
                force_refresh: Boolean(forceRefresh),
                window_hours: hours,
                async: true
            })
        });
        const task = data?.task;
        if (task?.status === "pending") {
            _trackedPendingIds.set(Number(task.id), { sendEmail: Boolean(sendEmail) });
            showToast(
                sendEmail
                    ? "Generating Daily Ops Digest & emailing via Brevo in background..."
                    : "Generating Daily Ops Digest in background..."
            );
        } else if (sendEmail && data?.email_delivery?.sent) {
            showToast("Daily Ops Digest ready & emailed via Brevo.");
        } else if (sendEmail && !data?.email_delivery?.sent) {
            showToast("Digest ready, but email not sent: " + (data?.email_delivery?.error || "Email not configured"));
        } else {
            showToast(data?.reused ? "Loaded today's Daily Ops Digest." : "Daily Ops Digest generated.");
        }
        const aiPanel = document.getElementById("admin-tab-ai");
        if (aiPanel) await renderAIReviewQueue(aiPanel);
        return data;
    } catch (err) {
        showToast(err.message || "Failed to generate Daily Ops Digest.");
        return null;
    }
}

async function submitTaskDecision(taskId, action, edits = null, reviewNote = "", sellerAction = null) {
    try {
        const body = { action, review_note: reviewNote };
        if (action === "edit_and_approve" && edits !== null) body.edits = edits;
        if (sellerAction) body.seller_action = sellerAction;
        await api(`/api/agent/tasks/${taskId}/decision`, {
            method: "POST",
            body: JSON.stringify(body)
        });
        const label = sellerAction && action !== "reject"
            ? formatStatusLabel(sellerAction)
            : action === "reject"
                ? "rejected"
                : action === "edit_and_approve"
                    ? "edited & approved"
                    : "approved";
        showToast(`Task #${taskId} ${label}.`);
        if (action !== "reject" && !sellerAction && typeof window.loadProducts === "function") {
            await window.loadProducts();
        }
        const aiPanel = document.getElementById("admin-tab-ai");
        if (aiPanel) await renderAIReviewQueue(aiPanel);
    } catch (err) {
        showToast(err.message || "Decision failed.");
    }
}

async function deleteSingleTask(taskId) {
    if (!window.confirm(`Delete Task #${taskId}?`)) return;
    try {
        await api(`/api/agent/tasks/${taskId}`, { method: "DELETE" });
        showToast(`Deleted Task #${taskId}.`);
        const aiPanel = document.getElementById("admin-tab-ai");
        if (aiPanel) await renderAIReviewQueue(aiPanel);
    } catch (err) {
        showToast(err.message || `Failed to delete Task #${taskId}.`);
    }
}

async function clearAgentTasks(scope) {
    const promptMsg =
        scope === "all"
            ? "Delete ALL AI review tasks and run logs?"
            : "Clear all resolved AI review tasks (approved, rejected, fallback, failed)?";
    if (!window.confirm(promptMsg)) return;
    try {
        const res = await api(`/api/agent/tasks?scope=${encodeURIComponent(scope)}`, { method: "DELETE" });
        const count = Number(res?.deleted_count || 0);
        showToast(
            scope === "all"
                ? `Cleared ${count} AI task${count === 1 ? "" : "s"}.`
                : `Cleared ${count} resolved task${count === 1 ? "" : "s"}.`
        );
        const aiPanel = document.getElementById("admin-tab-ai");
        if (aiPanel) await renderAIReviewQueue(aiPanel);
    } catch (err) {
        showToast(err.message || "Failed to clear AI tasks.");
    }
}

function buildHealthBanner(health) {
    const card = el(
        "div",
        "bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-4 sm:p-5 shadow-sm flex flex-wrap items-center justify-between gap-3"
    );

    const left = el("div", "space-y-1 min-w-0");
    const titleRow = el("div", "flex flex-wrap items-center gap-2");
    titleRow.appendChild(el("h2", "text-base font-extrabold text-[#0C0C14] dark:text-white", "AI Ops Copilot Status"));

    const statusText = formatStatusLabel(health?.status || "disabled");
    const statusCls =
        health?.status === "ready"
            ? "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B]"
            : health?.status === "disabled"
                ? "bg-[#E4E4EC] dark:bg-[#1E1E2E] text-slate-600 dark:text-[#9E9EB3]"
                : "bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C]";
    titleRow.appendChild(el("span", `px-2.5 py-0.5 rounded-full text-[11px] font-bold ${statusCls}`, statusText));

    if (isDemoAdminSession() || health?.demo_admin_lockdown) {
        titleRow.appendChild(
            el(
                "span",
                "px-2.5 py-0.5 rounded-full text-[11px] font-bold bg-[#E05263]/15 text-[#E05263]",
                "Demo Admin Read-Only"
            )
        );
    }

    left.appendChild(titleRow);

    const spend = Number(health?.daily_cost_usd || 0).toFixed(4);
    const cap = Number(health?.daily_cost_cap_usd || 0).toFixed(2);
    const pending = Number(health?.pending_review_count || 0);
    const workersPart = health?.async_workers
        ? ` • Workers: ${Number(health.async_workers.in_flight || 0)}/${Number(health.async_workers.max_workers || 0)}`
        : "";
    const subtitle = `Daily spend: $${spend} / $${cap} • Pending review: ${pending} • DB: ${health?.database || "sqlite"}${workersPart}`;
    left.appendChild(el("p", "text-xs text-slate-500 dark:text-[#9E9EB3] tabular-nums", subtitle));
    card.appendChild(left);

    const right = el("div", "flex flex-wrap items-center gap-2 shrink-0");
    const refreshBtn = el(
        "button",
        "min-h-[36px] px-3.5 py-1.5 rounded-full border border-[#D6D6E2] dark:border-white/15 hover:border-[#642444] text-xs font-bold text-[#0C0C14] dark:text-[#E4E4EC] cursor-pointer",
        "Refresh Queue"
    );
    refreshBtn.type = "button";
    refreshBtn.addEventListener("click", () => {
        const aiPanel = document.getElementById("admin-tab-ai");
        if (aiPanel) renderAIReviewQueue(aiPanel);
    });
    right.appendChild(refreshBtn);

    const demoLocked = isDemoAdminSession() || Boolean(health?.demo_admin_lockdown);
    if (!demoLocked) {
        const clearResolvedBtn = el(
            "button",
            "min-h-[36px] px-3.5 py-1.5 rounded-full border border-[#D6D6E2] dark:border-white/15 hover:border-[#642444] text-xs font-bold text-[#0C0C14] dark:text-[#E4E4EC] cursor-pointer",
            "Clear Resolved"
        );
        clearResolvedBtn.type = "button";
        clearResolvedBtn.addEventListener("click", () => clearAgentTasks("resolved"));
        right.appendChild(clearResolvedBtn);

        const clearAllBtn = el(
            "button",
            "min-h-[36px] px-3.5 py-1.5 rounded-full border border-[#E05263]/45 hover:bg-[#E05263]/10 text-xs font-bold text-[#E05263] cursor-pointer",
            "Clear All"
        );
        clearAllBtn.type = "button";
        clearAllBtn.addEventListener("click", () => clearAgentTasks("all"));
        right.appendChild(clearAllBtn);
    }

    card.appendChild(right);

    return card;
}

function buildFiltersBar() {
    const bar = el("div", "flex flex-wrap items-center justify-between gap-2.5");

    const statusWrap = el("div", "flex flex-wrap gap-1.5");
    const statuses = [
        ["", "All"],
        ["pending", "Processing"],
        ["draft_ready", "Draft Ready"],
        ["escalated", "Escalated"],
        ["fallback_manual", "Fallback"],
        ["approved", "Approved"],
        ["edited_approved", "Edited"],
        ["rejected", "Rejected"],
        ["failed", "Failed"]
    ];
    for (const [val, label] of statuses) {
        const active = queueStatusFilter === val;
        const btn = el(
            "button",
            `px-3 py-1 rounded-full text-[11px] font-bold cursor-pointer transition ${
                active
                    ? "bg-[#642444] text-white"
                    : "bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-slate-600 dark:text-[#E4E4EC]"
            }`,
            label
        );
        btn.type = "button";
        btn.addEventListener("click", () => {
            queueStatusFilter = val;
            const aiPanel = document.getElementById("admin-tab-ai");
            if (aiPanel) renderAIReviewQueue(aiPanel);
        });
        statusWrap.appendChild(btn);
    }

    const skillSelect = el(
        "select",
        "px-3 py-1.5 rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/15 text-xs font-semibold text-[#0C0C14] dark:text-white outline-none"
    );
    skillSelect.setAttribute("aria-label", "Filter by AI skill");
    for (const [val, label] of [
        ["", "All skills"],
        ["listing_seo", "Listing SEO"],
        ["listing_policy", "Listing Policy"],
        ["order_risk", "Order Risk (COD)"],
        ["seller_triage", "Seller Triage"],
        ["daily_digest", "Daily Ops Digest"]
    ]) {
        const opt = el("option", "", label);
        opt.value = val;
        if (queueSkillFilter === val) opt.selected = true;
        skillSelect.appendChild(opt);
    }
    skillSelect.addEventListener("change", () => {
        queueSkillFilter = skillSelect.value;
        const aiPanel = document.getElementById("admin-tab-ai");
        if (aiPanel) renderAIReviewQueue(aiPanel);
    });

    bar.appendChild(statusWrap);
    bar.appendChild(skillSelect);
    return bar;
}

function parseGroundingList(raw) {
    if (Array.isArray(raw)) {
        return raw.map((item) => String(item ?? "").trim()).filter(Boolean);
    }
    if (typeof raw === "string" && raw.trim()) {
        try {
            const parsed = JSON.parse(raw);
            if (Array.isArray(parsed)) {
                return parsed.map((item) => String(item ?? "").trim()).filter(Boolean);
            }
        } catch {
            return [];
        }
    }
    return [];
}

function buildGroundingStrip(task) {
    const gc = task.grounding_context || {};
    const snap = task.input_snapshot || {};
    const brand = String(gc.brand ?? snap.brand ?? "").trim();
    const category = String(gc.category ?? snap.category ?? "").trim();
    const specs = parseGroundingList(gc.specs ?? snap.specs ?? snap.specs_json);
    const variants = parseGroundingList(gc.variants ?? snap.variants ?? snap.variants_json);

    if (!brand && !category && specs.length === 0 && variants.length === 0) {
        return null;
    }

    const box = el(
        "div",
        "rounded-xl bg-[#E4E4EC]/40 dark:bg-[#1E1E2E]/60 border border-[#D6D6E2] dark:border-white/10 p-3 space-y-2"
    );

    const headerRow = el("div", "flex flex-wrap items-center gap-1.5");
    headerRow.appendChild(
        el(
            "span",
            "text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3] mr-1",
            "Catalog Grounding (DB Facts)"
        )
    );
    if (brand) {
        headerRow.appendChild(
            el(
                "span",
                "px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#642444]/12 dark:bg-[#642444]/35 text-[#642444] dark:text-[#D9B06C] border border-[#642444]/25 dark:border-[#D9B06C]/30",
                `Brand: ${brand}`
            )
        );
    }
    if (category) {
        headerRow.appendChild(
            el(
                "span",
                "px-2 py-0.5 rounded-full text-[10px] font-bold bg-white dark:bg-[#151522] text-[#0C0C14] dark:text-[#E4E4EC] border border-[#D6D6E2] dark:border-white/15",
                `Category: ${category}`
            )
        );
    }
    box.appendChild(headerRow);

    if (specs.length > 0) {
        const specsRow = el("div", "flex flex-wrap items-center gap-1.5");
        specsRow.appendChild(
            el("span", "text-[10px] font-semibold text-slate-500 dark:text-[#9E9EB3] mr-0.5", "Specs:")
        );
        for (const spec of specs) {
            specsRow.appendChild(
                el(
                    "span",
                    "px-2 py-0.5 rounded-md text-[10px] font-medium bg-white dark:bg-[#151522] text-[#0C0C14] dark:text-[#E4E4EC] border border-[#D6D6E2] dark:border-white/10",
                    spec
                )
            );
        }
        box.appendChild(specsRow);
    }

    if (variants.length > 0) {
        const varRow = el("div", "flex flex-wrap items-center gap-1.5");
        varRow.appendChild(
            el("span", "text-[10px] font-semibold text-slate-500 dark:text-[#9E9EB3] mr-0.5", "Variants:")
        );
        for (const variant of variants) {
            varRow.appendChild(
                el(
                    "span",
                    "px-2 py-0.5 rounded-md text-[10px] font-medium bg-[#2ECC8B]/12 text-[#0F7650] dark:text-[#2ECC8B] border border-[#2ECC8B]/25",
                    variant
                )
            );
        }
        box.appendChild(varRow);
    }

    return box;
}

function buildCodTriageBar() {
    const bar = el(
        "div",
        "bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3"
    );

    const left = el("div", "min-w-0");
    left.appendChild(el("div", "text-xs font-extrabold text-[#0C0C14] dark:text-white", "Triage COD Order"));
    left.appendChild(
        el(
            "div",
            "text-[11px] text-slate-500 dark:text-[#9E9EB3]",
            "Deterministic-first risk check (LLM invoked only on borderline scores)."
        )
    );
    bar.appendChild(left);

    const form = el("div", "flex flex-wrap items-center gap-2 w-full sm:w-auto");
    const orderInput = el(
        "input",
        "flex-1 sm:w-48 min-w-[160px] px-3 py-2 rounded-lg bg-[#F4F4F8] dark:bg-[#1E1E2E] border border-[#D6D6E2] dark:border-white/15 text-xs text-[#0C0C14] dark:text-white outline-none focus:border-[#642444]"
    );
    orderInput.type = "text";
    orderInput.placeholder = "Order ID (e.g. SE-123456)";
    orderInput.setAttribute("aria-label", "COD Order ID");

    const triageBtn = el(
        "button",
        "min-h-[36px] px-4 py-1.5 rounded-full bg-[#642444] hover:bg-[#822F59] text-white text-xs font-bold cursor-pointer whitespace-nowrap",
        "Run COD Triage"
    );
    triageBtn.type = "button";

    const runTriage = async () => {
        const oid = orderInput.value.trim();
        if (!oid) {
            showToast("Enter a COD Order ID first.");
            return;
        }
        triageBtn.disabled = true;
        try {
            showToast(`Running COD triage for ${oid}...`);
            const data = await api(`/api/agent/orders/${encodeURIComponent(oid)}/triage`, {
                method: "POST",
                body: JSON.stringify({ idempotency_key: `ui-cod-${oid}-${Date.now()}` })
            });
            const task = data.task;
            if (task?.status === "fallback_manual") {
                showToast(task.output?.message || `COD triage #${task.id} queued for manual review.`);
            } else {
                showToast(`COD triage #${task?.id || ""} complete.`);
            }
            orderInput.value = "";
            const aiPanel = document.getElementById("admin-tab-ai");
            if (aiPanel) await renderAIReviewQueue(aiPanel);
        } catch (err) {
            showToast(err.message || "COD triage failed.");
        } finally {
            triageBtn.disabled = false;
        }
    };

    triageBtn.addEventListener("click", runTriage);
    orderInput.addEventListener("keydown", (e) => {
        if (e.key === "Enter") {
            e.preventDefault();
            runTriage();
        }
    });

    form.appendChild(orderInput);
    form.appendChild(triageBtn);
    bar.appendChild(form);
    return bar;
}

function buildDailyDigestBar() {
    const demoLocked = isDemoAdminSession() || Boolean(cachedHealth?.demo_admin_lockdown);
    const bar = el(
        "div",
        "bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-4 shadow-sm flex flex-wrap items-center justify-between gap-3"
    );

    const left = el("div", "min-w-0");
    left.appendChild(el("div", "text-xs font-extrabold text-[#0C0C14] dark:text-white", "Daily Ops Digest"));
    left.appendChild(
        el(
            "div",
            "text-[11px] text-slate-500 dark:text-[#9E9EB3]",
            "Non-PII Mall & Minutes ops brief with optional Brevo email delivery."
        )
    );
    bar.appendChild(left);

    const controls = el("div", "flex flex-wrap items-center gap-2 w-full sm:w-auto");
    const winSelect = el(
        "select",
        "min-h-[36px] px-3 py-1.5 rounded-lg bg-[#F4F4F8] dark:bg-[#1E1E2E] border border-[#D6D6E2] dark:border-white/15 text-xs font-semibold text-[#0C0C14] dark:text-white outline-none focus:border-[#642444]"
    );
    winSelect.id = "digest-window-select";
    winSelect.setAttribute("aria-label", "Digest time window");
    for (const [val, label] of [
        [24, "24h"],
        [48, "48h"],
        [168, "7d (168h)"]
    ]) {
        const opt = el("option", "", label);
        opt.value = String(val);
        if (Number(selectedDigestWindowHours) === val) opt.selected = true;
        winSelect.appendChild(opt);
    }
    winSelect.addEventListener("change", () => {
        selectedDigestWindowHours = Number(winSelect.value) || 24;
    });

    const genBtn = el(
        "button",
        "min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#642444] hover:bg-[#822F59] text-white text-xs font-bold cursor-pointer whitespace-nowrap",
        "✨ Generate Digest"
    );
    genBtn.type = "button";

    const emailBtn = el(
        "button",
        "min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#44142C]/10 dark:bg-[#D9B06C]/15 border border-[#642444]/35 dark:border-[#D9B06C]/40 hover:bg-[#642444]/20 text-[#44142C] dark:text-[#D9B06C] text-xs font-bold cursor-pointer whitespace-nowrap",
        "📧 Generate & Email"
    );
    emailBtn.type = "button";

    if (demoLocked) {
        for (const b of [genBtn, emailBtn]) {
            b.disabled = true;
            b.title = "Demo Admin cannot run or decide AI tasks (HTTP 403).";
            b.classList.add("opacity-60", "cursor-not-allowed");
        }
    } else {
        const trigger = async (sendEmail, activeBtn, busyLabel) => {
            const origGen = genBtn.textContent;
            const origEmail = emailBtn.textContent;
            genBtn.disabled = true;
            emailBtn.disabled = true;
            activeBtn.textContent = busyLabel;
            const hours = Number(winSelect.value) || 24;
            selectedDigestWindowHours = hours;
            try {
                await runDailyDigestWithAI({ sendEmail, forceRefresh: false, windowHours: hours });
            } finally {
                if (genBtn.isConnected) {
                    genBtn.disabled = false;
                    genBtn.textContent = origGen;
                }
                if (emailBtn.isConnected) {
                    emailBtn.disabled = false;
                    emailBtn.textContent = origEmail;
                }
            }
        };
        genBtn.addEventListener("click", () => trigger(false, genBtn, "Generating..."));
        emailBtn.addEventListener("click", () => trigger(true, emailBtn, "Sending..."));
    }

    controls.appendChild(winSelect);
    controls.appendChild(genBtn);
    controls.appendChild(emailBtn);
    bar.appendChild(controls);
    return bar;
}

function buildDailyDigestBox(task, out) {
    const metrics = task.digest_metrics && typeof task.digest_metrics === "object"
        ? task.digest_metrics
        : (task.input_snapshot && typeof task.input_snapshot === "object" ? task.input_snapshot : {});
    const orders = metrics.orders && typeof metrics.orders === "object" ? metrics.orders : {};
    const inv = metrics.inventory && typeof metrics.inventory === "object" ? metrics.inventory : {};
    const sellers = metrics.sellers && typeof metrics.sellers === "object" ? metrics.sellers : {};
    const returns = metrics.returns && typeof metrics.returns === "object" ? metrics.returns : {};
    const aiOps = metrics.ai_ops && typeof metrics.ai_ops === "object" ? metrics.ai_ops : {};

    const container = el("div", "space-y-3");

    if (out.headline) {
        container.appendChild(
            el("h3", "text-sm sm:text-base font-extrabold text-[#0C0C14] dark:text-white leading-snug", out.headline)
        );
    }
    if (out.executive_summary) {
        container.appendChild(
            el("p", "text-xs text-slate-600 dark:text-[#E4E4EC] leading-relaxed", out.executive_summary)
        );
    }

    if (Object.keys(metrics).length > 0) {
        const kpiGrid = el("div", "grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-5 gap-2");

        const makeKpiCard = (label, mainVal, lines = []) => {
            const c = el("div", "rounded-xl bg-[#E4E4EC]/40 dark:bg-[#1E1E2E]/60 border border-[#D6D6E2] dark:border-white/10 px-3 py-2.5 space-y-1");
            c.appendChild(el("div", "text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]", label));
            c.appendChild(el("div", "text-xs font-extrabold text-[#0C0C14] dark:text-white tabular-nums", mainVal));
            for (const { text, tone } of lines) {
                const cls =
                    tone === "alert"
                        ? "text-[11px] font-bold text-[#E05263] tabular-nums"
                        : tone === "warn"
                            ? "text-[11px] font-bold text-[#8A5A12] dark:text-[#E5A93B] tabular-nums"
                            : "text-[11px] text-slate-500 dark:text-[#9E9EB3] tabular-nums";
                c.appendChild(el("div", cls, text));
            }
            kpiGrid.appendChild(c);
        };

        const rev = Number(orders.revenue_24h || 0).toLocaleString("en-IN");
        const totalOrd = Number(orders.total_24h || 0);
        const codCnt = Number(orders.cod_count_24h || 0);
        const prepaidCnt = Number(orders.prepaid_count_24h || 0);
        makeKpiCard("24h Revenue & Orders", `₹${rev} / ${totalOrd} order${totalOrd === 1 ? "" : "s"}`, [
            { text: `${codCnt} COD • ${prepaidCnt} Prepaid`, tone: "normal" }
        ]);

        const mallLow = Number(inv.mall_low_stock_count || 0);
        const minLow = Number(inv.minutes_low_stock_count || 0);
        const perishLow = Number(inv.perishable_low_stock_count || 0);
        makeKpiCard("Low Stock", `Mall: ${mallLow} • Minutes: ${minLow}`, [
            { text: `Perishable: ${perishLow}`, tone: perishLow > 0 ? "alert" : "normal" }
        ]);

        const pendingSellers = Number(sellers.pending_applications || 0);
        const missingFssai = Number(sellers.grocery_missing_fssai_count || 0);
        makeKpiCard("Sellers & FSSAI", `Pending: ${pendingSellers}`, [
            { text: `Missing FSSAI: ${missingFssai}`, tone: missingFssai > 0 ? "alert" : "normal" }
        ]);

        const openReturns = Number(returns.open_returns_count || 0);
        const pendingAi = Number(aiOps.pending_review_count || 0);
        makeKpiCard("Returns & AI Queue", `Returns: ${openReturns}`, [
            { text: `Pending AI: ${pendingAi}`, tone: pendingAi > 0 ? "warn" : "normal" }
        ]);

        const spend = Number(aiOps.daily_cost_usd || 0).toFixed(4);
        const cap = Number(aiOps.daily_cost_cap_usd || 0.5).toFixed(2);
        const nearCap = Number(aiOps.daily_cost_cap_usd || 0) > 0 && Number(aiOps.daily_cost_usd || 0) >= 0.8 * Number(aiOps.daily_cost_cap_usd || 0);
        makeKpiCard("AI Spend Today", `$${spend} / $${cap}`, [
            { text: `${Number(aiOps.tasks_24h || 0)} task(s) in window`, tone: nearCap ? "warn" : "normal" }
        ]);

        container.appendChild(kpiGrid);
    }

    const samples = Array.isArray(inv.low_stock_samples) ? inv.low_stock_samples : [];
    if (samples.length > 0) {
        const sampleWrap = el("div", "flex flex-wrap items-center gap-1.5");
        sampleWrap.appendChild(
            el("span", "text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3] mr-0.5", "Low Stock:")
        );
        for (const s of samples) {
            const secLabel = s.store_section === "minutes" ? "Minutes" : "Mall";
            const toneCls = s.is_perishable
                ? "bg-[#E05263]/12 text-[#E05263] border border-[#E05263]/30"
                : "bg-[#E5A93B]/15 text-[#8A5A12] dark:text-[#D9B06C] border border-[#E5A93B]/30";
            sampleWrap.appendChild(
                el("span", `px-2 py-0.5 rounded-full text-[10px] font-bold ${toneCls}`, `${s.name || "SKU"} • ${secLabel} • ${Number(s.stock ?? 0)} left`)
            );
        }
        container.appendChild(sampleWrap);
    }

    const sectionsGrid = el("div", "grid grid-cols-1 md:grid-cols-3 gap-3");
    const makeListBox = (title, items, boxCls, titleCls, emptyText = null) => {
        const box = el("div", `rounded-xl border p-3 space-y-1.5 ${boxCls}`);
        box.appendChild(el("div", `text-[10px] font-bold uppercase tracking-wider ${titleCls}`, title));
        const arr = Array.isArray(items) ? items : [];
        if (arr.length === 0) {
            box.appendChild(el("div", "text-xs text-slate-500 dark:text-[#9E9EB3]", emptyText || "None"));
        } else {
            const ul = el("ul", "list-disc list-inside space-y-1 text-xs text-[#0C0C14] dark:text-[#E4E4EC]");
            for (const item of arr) {
                ul.appendChild(el("li", "", item));
            }
            box.appendChild(ul);
        }
        sectionsGrid.appendChild(box);
    };

    const alerts = Array.isArray(out.risk_alerts) ? out.risk_alerts : [];
    makeListBox(
        "Top Priorities",
        out.top_priorities,
        "bg-[#E4E4EC]/35 dark:bg-[#1E1E2E]/50 border-[#D6D6E2] dark:border-white/10",
        "text-[#642444] dark:text-[#D9B06C]"
    );
    makeListBox(
        "Risk Alerts",
        alerts,
        alerts.length > 0
            ? "bg-[#E05263]/8 border-[#E05263]/30"
            : "bg-[#2ECC8B]/8 border-[#2ECC8B]/25",
        alerts.length > 0 ? "text-[#E05263]" : "text-[#0F7650] dark:text-[#2ECC8B]",
        "No critical risk alerts"
    );
    makeListBox(
        "Recommended Actions",
        out.recommended_actions,
        "bg-[#2ECC8B]/8 border-[#2ECC8B]/25",
        "text-[#0F7650] dark:text-[#2ECC8B]"
    );
    container.appendChild(sectionsGrid);

    return container;
}

function buildOrderRiskBox(snapshot, out) {
    const box = el(
        "div",
        "rounded-xl bg-[#E4E4EC]/40 dark:bg-[#1E1E2E]/60 border border-[#D6D6E2] dark:border-white/10 p-3.5 space-y-2.5"
    );
    box.appendChild(
        el("div", "text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]", "COD Risk Signals (Non-PII)")
    );

    const grid = el("div", "grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-6 gap-2");
    const addMetric = (label, value, ok = null) => {
        const cell = el("div", "rounded-lg bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 px-2.5 py-2");
        cell.appendChild(el("div", "text-[10px] text-slate-500 dark:text-[#9E9EB3]", label));
        const valCls =
            ok === true
                ? "text-xs font-bold text-[#0F7650] dark:text-[#2ECC8B] tabular-nums"
                : ok === false
                    ? "text-xs font-bold text-[#E05263] tabular-nums"
                    : "text-xs font-bold text-[#0C0C14] dark:text-white tabular-nums";
        cell.appendChild(el("div", valCls, value));
        grid.appendChild(cell);
    };

    addMetric("COD Total", `₹${snapshot.total ?? "—"}`);
    addMetric("Items / Qty", `${snapshot.item_count ?? 0} / ${snapshot.total_qty ?? 0}`);
    addMetric("Pincode", snapshot.has_valid_pin ? "Valid" : "Invalid/Missing", Boolean(snapshot.has_valid_pin));
    addMetric("Phone", snapshot.has_valid_phone ? "Valid" : "Invalid/Missing", Boolean(snapshot.has_valid_phone));
    const addrOk = Boolean(snapshot.has_city) && Number(snapshot.street_length || 0) >= 10;
    addMetric("Address", addrOk ? `${snapshot.city || "OK"} (${snapshot.street_length})` : "Incomplete", addrOk);
    addMetric("Prior Cancels", `${snapshot.prior_cancelled_count ?? 0} / ${snapshot.prior_order_count ?? 0}`, Number(snapshot.prior_cancelled_count || 0) === 0);
    box.appendChild(grid);

    const rules = Array.isArray(out.deterministic_rules) ? out.deterministic_rules : [];
    if (rules.length > 0) {
        const ruleRow = el("div", "flex flex-wrap items-center gap-1.5");
        ruleRow.appendChild(el("span", "text-[10px] font-semibold text-slate-500 dark:text-[#9E9EB3] mr-0.5", "Rules:"));
        for (const r of rules) {
            ruleRow.appendChild(
                el("span", "px-2 py-0.5 rounded-md text-[10px] font-medium bg-white dark:bg-[#151522] text-[#0C0C14] dark:text-[#E4E4EC] border border-[#D6D6E2] dark:border-white/10", r)
            );
        }
        box.appendChild(ruleRow);
    }

    const reasons = Array.isArray(out.reasons) ? out.reasons : [];
    if (reasons.length > 0) {
        const list = el("ul", "list-disc list-inside space-y-1 text-xs text-[#0C0C14] dark:text-[#E4E4EC]");
        for (const reason of reasons) {
            list.appendChild(el("li", "", reason));
        }
        box.appendChild(list);
    }

    return box;
}

function buildSellerTriageBox(task, out) {
    const sc = task.seller_context || {};
    const snap = task.input_snapshot || {};
    const storeName = String(sc.store_name ?? snap.store_name ?? "Store").trim() || "Store";
    const currentStatus = String(sc.current_status ?? snap.current_status ?? "pending").trim() || "pending";
    const sellsGroceries = sc.sells_groceries !== undefined ? Boolean(sc.sells_groceries) : Boolean(snap.sells_groceries);
    const hasValidFssai = sc.has_valid_fssai !== undefined ? Boolean(sc.has_valid_fssai) : Boolean(snap.has_valid_fssai);
    const hasValidPhone = sc.has_valid_phone !== undefined ? Boolean(sc.has_valid_phone) : Boolean(snap.has_valid_phone);
    const addrLen = Number(sc.pickup_address_length ?? snap.pickup_address_length ?? 0);

    const box = el(
        "div",
        "rounded-xl bg-[#E4E4EC]/40 dark:bg-[#1E1E2E]/60 border border-[#D6D6E2] dark:border-white/10 p-3.5 space-y-2.5"
    );
    box.appendChild(
        el("div", "text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3]", "Seller Compliance Context (Non-PII)")
    );

    const chips = el("div", "flex flex-wrap items-center gap-1.5");
    const addChip = (text, tone = "neutral") => {
        const clsMap = {
            neutral: "bg-white dark:bg-[#151522] text-[#0C0C14] dark:text-[#E4E4EC] border border-[#D6D6E2] dark:border-white/15",
            good: "bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] border border-[#2ECC8B]/30",
            warn: "bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] border border-[#E5A93B]/35",
            bad: "bg-[#E05263]/15 text-[#E05263] border border-[#E05263]/30",
            brand: "bg-[#642444]/12 dark:bg-[#642444]/35 text-[#642444] dark:text-[#D9B06C] border border-[#642444]/25 dark:border-[#D9B06C]/30"
        };
        chips.appendChild(el("span", `px-2.5 py-0.5 rounded-full text-[10px] font-bold ${clsMap[tone] || clsMap.neutral}`, text));
    };

    addChip(storeName, "neutral");
    addChip(
        formatStatusLabel(currentStatus),
        currentStatus === "approved" ? "good" : currentStatus === "suspended" ? "bad" : "warn"
    );
    addChip(sellsGroceries ? "Groceries" : "Mall", "brand");
    if (sellsGroceries) {
        addChip(hasValidFssai ? "FSSAI Valid" : "No FSSAI", hasValidFssai ? "good" : "warn");
    }
    addChip(hasValidPhone ? "Phone Valid" : "Phone Invalid", hasValidPhone ? "good" : "bad");
    addChip(`Address: ${addrLen} chars`, addrLen >= 15 ? "neutral" : "warn");
    box.appendChild(chips);

    const complianceFlags = Array.isArray(out.compliance_flags) ? out.compliance_flags : [];
    if (complianceFlags.length > 0) {
        const cfRow = el("div", "flex flex-wrap items-center gap-1.5");
        cfRow.appendChild(el("span", "text-[10px] font-semibold text-slate-500 dark:text-[#9E9EB3] mr-0.5", "Compliance:"));
        for (const cf of complianceFlags) {
            cfRow.appendChild(
                el(
                    "span",
                    "px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] border border-[#E5A93B]/35",
                    cf
                )
            );
        }
        box.appendChild(cfRow);
    }

    const reasons = Array.isArray(out.reasons) ? out.reasons : [];
    if (reasons.length > 0) {
        const list = el("ul", "list-disc list-inside space-y-1 text-xs text-[#0C0C14] dark:text-[#E4E4EC]");
        for (const reason of reasons) {
            list.appendChild(el("li", "", reason));
        }
        box.appendChild(list);
    }

    return box;
}

function buildDiffRow(label, currentVal, proposedVal, multiline = false) {
    const grid = el("div", "grid grid-cols-1 md:grid-cols-2 gap-3");

    const curCol = el("div", "bg-[#E4E4EC]/50 dark:bg-[#1E1E2E]/70 border border-[#D6D6E2] dark:border-white/10 rounded-xl p-3");
    curCol.appendChild(el("div", "text-[10px] font-bold uppercase tracking-wider text-slate-500 dark:text-[#9E9EB3] mb-1", `Current ${label}`));
    curCol.appendChild(
        el("div", "text-xs text-[#0C0C14] dark:text-[#E4E4EC] whitespace-pre-wrap break-words leading-relaxed", currentVal || "—")
    );

    const propCol = el("div", "bg-white dark:bg-[#0C0C14]/70 border border-[#642444]/35 dark:border-[#D9B06C]/30 rounded-xl p-3");
    propCol.appendChild(
        el("div", "text-[10px] font-bold uppercase tracking-wider text-[#642444] dark:text-[#D9B06C] mb-1", `Proposed ${label} (editable)`)
    );

    const inputEl = multiline
        ? el("textarea", "w-full px-2.5 py-2 rounded-lg bg-[#F4F4F8] dark:bg-[#1E1E2E] border border-[#D6D6E2] dark:border-white/15 text-xs text-[#0C0C14] dark:text-white outline-none focus:border-[#642444] resize-y")
        : el("input", "w-full px-2.5 py-2 rounded-lg bg-[#F4F4F8] dark:bg-[#1E1E2E] border border-[#D6D6E2] dark:border-white/15 text-xs text-[#0C0C14] dark:text-white outline-none focus:border-[#642444]");
    if (multiline) {
        inputEl.rows = 3;
    } else {
        inputEl.type = "text";
    }
    inputEl.value = proposedVal || "";
    propCol.appendChild(inputEl);

    grid.appendChild(curCol);
    grid.appendChild(propCol);
    return { grid, inputEl };
}

function buildTaskCard(task) {
    const card = el(
        "article",
        "bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-4 sm:p-5 shadow-sm space-y-4"
    );

    const out = task.output || {};
    const cur = task.input_snapshot || {};
    const isOrderRisk = task.skill === "order_risk";
    const isSellerTriage = task.skill === "seller_triage";
    const isDailyDigest = task.skill === "daily_digest";
    const sellerCtx = task.seller_context || {};
    const digestMetrics = task.digest_metrics && typeof task.digest_metrics === "object"
        ? task.digest_metrics
        : (isDailyDigest ? cur : {});
    const digestFallback = isDailyDigest && (
        task.status === "fallback_manual" ||
        out.mode === "deterministic_fallback" ||
        (Array.isArray(task.flags) && task.flags.includes("deterministic_fallback"))
    );

    // Header row
    const header = el("div", "flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-[#D6D6E2] dark:border-white/10");
    const headLeft = el("div", "space-y-1 min-w-0");
    const titleLine = el("div", "flex flex-wrap items-center gap-2");
    titleLine.appendChild(el("span", "font-extrabold text-sm text-[#0C0C14] dark:text-white", `Task #${task.id}`));
    titleLine.appendChild(
        el(
            "span",
            "px-2 py-0.5 rounded-full bg-[#E4E4EC] dark:bg-[#1E1E2E] text-[10px] font-bold text-[#0C0C14] dark:text-[#E4E4EC]",
            isSellerTriage ? "Seller Triage" : isDailyDigest ? "Daily Ops Digest" : task.skill
        )
    );
    if (task.status === "pending") {
        const procBadge = el(
            "span",
            `inline-flex items-center gap-1.5 px-2.5 py-0.5 rounded-full text-[10px] font-bold ${statusBadgeStyle("pending")}`
        );
        procBadge.appendChild(el("span", "w-1.5 h-1.5 rounded-full bg-[#E5A93B] animate-pulse"));
        procBadge.appendChild(el("span", "", "Processing"));
        titleLine.appendChild(procBadge);
    } else if (task.status === "failed") {
        titleLine.appendChild(el("span", `px-2.5 py-0.5 rounded-full text-[10px] font-bold ${statusBadgeStyle("failed")}`, "Failed"));
    } else {
        titleLine.appendChild(el("span", `px-2.5 py-0.5 rounded-full text-[10px] font-bold ${statusBadgeStyle(task.status)}`, formatStatusLabel(task.status)));
    }
    headLeft.appendChild(titleLine);

    const metaLine = isOrderRisk
        ? `Order ${cur.order_id || "—"} • COD ₹${cur.total ?? "—"} • ${task.created_at || ""}`
        : isSellerTriage
            ? `Seller #${sellerCtx.seller_profile_id ?? task.entity_id ?? "—"} • ${sellerCtx.store_name || cur.store_name || "Store"} • ${task.created_at || ""}`
            : isDailyDigest
                ? `Digest ${digestMetrics.digest_date || task.entity_id || "—"} • ${digestMetrics.window_hours || 24}h window • ${task.created_at || ""}`
                : `Product #${task.entity_id ?? "—"} • ${cur.name || "Untitled"} • ${task.created_at || ""}`;
    headLeft.appendChild(el("div", "text-xs text-slate-500 dark:text-[#9E9EB3] break-words", metaLine));

    const headRight = el("div", "flex flex-wrap items-center gap-1.5");
    if (isDailyDigest) {
        if (digestMetrics.digest_date) {
            headRight.appendChild(
                el(
                    "span",
                    "px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#642444]/12 dark:bg-[#642444]/35 text-[#642444] dark:text-[#D9B06C] border border-[#642444]/25 dark:border-[#D9B06C]/30",
                    digestMetrics.digest_date
                )
            );
        }
        headRight.appendChild(
            el(
                "span",
                "px-2 py-0.5 rounded-full text-[10px] font-bold bg-white dark:bg-[#151522] text-[#0C0C14] dark:text-[#E4E4EC] border border-[#D6D6E2] dark:border-white/15 tabular-nums",
                `${digestMetrics.window_hours || 24}h`
            )
        );
        if (digestFallback) {
            headRight.appendChild(
                el(
                    "span",
                    "px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] border border-[#E5A93B]/35",
                    "Deterministic Fallback"
                )
            );
        }
        if (task.status !== "pending" && task.email_delivery?.requested) {
            if (task.email_delivery.sent) {
                headRight.appendChild(
                    el(
                        "span",
                        "px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#2ECC8B]/15 text-[#0F7650] dark:text-[#2ECC8B] border border-[#2ECC8B]/30",
                        "📧 Emailed via Brevo"
                    )
                );
            } else {
                const emailWarn = el(
                    "span",
                    "px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] border border-[#E5A93B]/35",
                    "Email not sent"
                );
                if (task.email_delivery.error) {
                    emailWarn.title = String(task.email_delivery.error);
                }
                headRight.appendChild(emailWarn);
            }
        }
    }
    const recMeta = recommendedActionMeta(out.recommended_action);
    if (recMeta) {
        headRight.appendChild(
            el("span", `px-2.5 py-0.5 rounded-full text-[10px] font-bold ${recMeta.cls}`, recMeta.label)
        );
    }
    if (isOrderRisk || isSellerTriage) {
        const modeLabel =
            out.mode === "borderline_llm"
                ? "Borderline LLM"
                : out.mode === "deterministic_fallback"
                    ? "Fallback"
                    : isSellerTriage
                        ? "0 LLM calls • Deterministic"
                        : "Deterministic";
        headRight.appendChild(
            el(
                "span",
                "px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E4E4EC] dark:bg-[#1E1E2E] text-[#0C0C14] dark:text-[#E4E4EC] border border-[#D6D6E2] dark:border-white/15",
                modeLabel
            )
        );
        if (out.risk_score !== undefined && out.risk_score !== null) {
            headRight.appendChild(
                el(
                    "span",
                    "px-2 py-0.5 rounded-full text-[10px] font-bold tabular-nums bg-white dark:bg-[#151522] text-[#0C0C14] dark:text-[#E4E4EC] border border-[#D6D6E2] dark:border-white/15",
                    isSellerTriage ? `${out.risk_score}/100` : `Risk Score: ${out.risk_score}/100`
                )
            );
        }
    }
    if (out.router?.used_vision_fallback) {
        headRight.appendChild(
            el(
                "span",
                "px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#642444]/12 dark:bg-[#642444]/35 text-[#642444] dark:text-[#D9B06C] border border-[#642444]/25 dark:border-[#D9B06C]/30",
                "Vision fallback"
            )
        );
    }
    const confLabel = task.confidence !== null && task.confidence !== undefined ? `${Math.round(task.confidence * 100)}% conf` : "No conf";
    headRight.appendChild(el("span", `px-2.5 py-0.5 rounded-full text-[10px] font-bold tabular-nums ${confidencePillStyle(task.confidence)}`, confLabel));
    headRight.appendChild(el("span", `px-2.5 py-0.5 rounded-full text-[10px] font-bold uppercase ${riskBadgeStyle(task.risk_level)}`, `${task.risk_level || "low"} risk`));

    const cardDemoLocked = isDemoAdminSession() || Boolean(cachedHealth?.demo_admin_lockdown);
    if (!cardDemoLocked) {
        const delBtn = el(
            "button",
            "px-2 py-0.5 rounded-full text-[10px] font-bold border border-[#E05263]/35 text-[#E05263] hover:bg-[#E05263]/10 cursor-pointer",
            "Delete"
        );
        delBtn.type = "button";
        delBtn.addEventListener("click", () => deleteSingleTask(task.id));
        headRight.appendChild(delBtn);
    }

    header.appendChild(headLeft);
    header.appendChild(headRight);
    card.appendChild(header);

    const demoLocked = isDemoAdminSession() || Boolean(cachedHealth?.demo_admin_lockdown);

    if (task.status === "pending") {
        const procBox = el(
            "div",
            "rounded-xl bg-[#E5A93B]/10 dark:bg-[#1E1E2E]/70 border border-[#E5A93B]/30 px-4 py-3 flex items-center gap-2.5 text-xs font-medium text-[#8A5A12] dark:text-[#D9B06C]"
        );
        procBox.appendChild(el("span", "w-2 h-2 rounded-full bg-[#E5A93B] animate-pulse shrink-0"));
        procBox.appendChild(el("span", "", "AI worker is running in the background — this card updates automatically."));
        card.appendChild(procBox);
        return card;
    }

    if (task.status === "failed") {
        const errText = out.error || task.error_message || "Background task failed. Please retry.";
        const failBox = el(
            "div",
            "rounded-xl bg-[#E05263]/10 border border-[#E05263]/35 px-4 py-3 space-y-1"
        );
        failBox.appendChild(el("div", "text-[11px] font-bold text-[#E05263]", "Task Failed"));
        failBox.appendChild(el("div", "text-xs text-[#0C0C14] dark:text-[#E4E4EC] break-words", errText));
        card.appendChild(failBox);

        if (isDailyDigest || task.entity_type === "product") {
            const actions = el("div", "flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#D6D6E2] dark:border-white/10");
            const retryBtn = el(
                "button",
                "min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#642444] hover:bg-[#822F59] text-white text-xs font-bold cursor-pointer",
                "🔄 Retry"
            );
            retryBtn.type = "button";
            if (demoLocked) {
                retryBtn.disabled = true;
                retryBtn.title = "Demo Admin cannot run or decide AI tasks (HTTP 403).";
                retryBtn.classList.add("opacity-60", "cursor-not-allowed");
            } else {
                retryBtn.addEventListener("click", async () => {
                    retryBtn.disabled = true;
                    if (isDailyDigest) {
                        await runDailyDigestWithAI({ forceRefresh: true });
                    } else {
                        await draftProductWithAI(task.entity_id, task.skill);
                    }
                    if (retryBtn.isConnected) retryBtn.disabled = false;
                });
            }
            actions.appendChild(retryBtn);
            card.appendChild(actions);
        }
        return card;
    }

    // Flags / violations badges
    const flags = Array.isArray(task.flags) ? task.flags : [];
    if (flags.length > 0) {
        const flagsWrap = el("div", "flex flex-wrap gap-1.5");
        for (const f of flags) {
            flagsWrap.appendChild(
                el(
                    "span",
                    "px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E5A93B]/15 text-[#8A5A12] dark:text-[#D9B06C] border border-[#E5A93B]/30",
                    f
                )
            );
        }
        card.appendChild(flagsWrap);
    }

    // Summary / fallback / policy notes (strictly textContent)
    const summaryText = out.seo_summary || out.message || out.notes || "";
    if (summaryText) {
        card.appendChild(el("p", "text-xs text-slate-600 dark:text-[#E4E4EC] leading-relaxed", summaryText));
    }

    if (Array.isArray(out.violations) && out.violations.length > 0) {
        const violBox = el("div", "rounded-xl bg-[#E05263]/8 border border-[#E05263]/25 p-3 space-y-1.5");
        violBox.appendChild(el("div", "text-[11px] font-bold text-[#E05263]", "Policy Findings"));
        for (const v of out.violations) {
            const line = `[${v.severity || "medium"}] ${v.code || "policy"}: ${v.recommendation || v.evidence || ""}`;
            violBox.appendChild(el("div", "text-xs text-[#0C0C14] dark:text-[#E4E4EC]", line));
        }
        card.appendChild(violBox);
    }

    const canDecide = DECIDABLE_STATUSES.has(task.status);

    if (isOrderRisk) {
        card.appendChild(buildOrderRiskBox(cur, out));

        if (!canDecide) {
            const doneLine = el("div", "text-xs font-semibold text-slate-500 dark:text-[#9E9EB3] pt-1");
            const opsDecision = task.applied_patch?.ops_decision ? ` (${formatStatusLabel(task.applied_patch.ops_decision)})` : "";
            doneLine.textContent = `Decision recorded: ${formatStatusLabel(task.status)}${opsDecision}${task.reviewed_at ? ` at ${task.reviewed_at}` : ""}${task.review_note ? ` — ${task.review_note}` : ""}`;
            card.appendChild(doneLine);
            return card;
        }

        const noteInput = el(
            "input",
            "w-full px-3 py-2 rounded-lg bg-[#F4F4F8] dark:bg-[#1E1E2E] border border-[#D6D6E2] dark:border-white/15 text-xs text-[#0C0C14] dark:text-white outline-none focus:border-[#642444]"
        );
        noteInput.type = "text";
        noteInput.placeholder = "Optional reviewer note...";

        const actions = el("div", "flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#D6D6E2] dark:border-white/10");
        actions.appendChild(noteInput);

        const btnRow = el("div", "flex flex-wrap items-center gap-2 shrink-0");
        const approveDispatchBtn = el(
            "button",
            "min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#2ECC8B]/20 hover:bg-[#2ECC8B]/30 text-[#0F7650] dark:text-[#2ECC8B] text-xs font-bold cursor-pointer",
            "Approve Dispatch"
        );
        approveDispatchBtn.type = "button";
        approveDispatchBtn.addEventListener("click", () => submitTaskDecision(task.id, "approve", null, noteInput.value.trim()));

        const holdVerifyBtn = el(
            "button",
            "min-h-[36px] px-3.5 py-1.5 rounded-full border border-[#E05263]/40 hover:bg-[#E05263]/10 text-[#E05263] text-xs font-bold cursor-pointer",
            "Hold & Verify"
        );
        holdVerifyBtn.type = "button";
        holdVerifyBtn.addEventListener("click", () => submitTaskDecision(task.id, "reject", null, noteInput.value.trim()));

        if (demoLocked) {
            for (const b of [approveDispatchBtn, holdVerifyBtn]) {
                b.title = "Demo Admin cannot decide AI tasks (HTTP 403).";
                b.classList.add("opacity-70");
            }
        }
        btnRow.appendChild(approveDispatchBtn);
        btnRow.appendChild(holdVerifyBtn);
        actions.appendChild(btnRow);
        card.appendChild(actions);
        return card;
    }

    if (isSellerTriage) {
        card.appendChild(buildSellerTriageBox(task, out));

        const isAdmin = state.user?.role === "admin";
        if (!canDecide) {
            const applied = task.applied_patch || {};
            const actionPart = applied.seller_action ? ` • Action: ${formatStatusLabel(applied.seller_action)}` : "";
            const statusPart = applied.new_status ? ` • New Status: ${formatStatusLabel(applied.new_status)}` : "";
            const doneLine = el("div", "text-xs font-semibold text-slate-500 dark:text-[#9E9EB3] pt-1");
            doneLine.textContent = `Decision recorded: ${formatStatusLabel(task.status)}${actionPart}${statusPart}${task.reviewed_at ? ` at ${task.reviewed_at}` : ""}${task.review_note ? ` — ${task.review_note}` : ""}`;
            card.appendChild(doneLine);
            return card;
        }

        if (!isAdmin) {
            return card;
        }

        const noteInput = el(
            "input",
            "w-full px-3 py-2 rounded-lg bg-[#F4F4F8] dark:bg-[#1E1E2E] border border-[#D6D6E2] dark:border-white/15 text-xs text-[#0C0C14] dark:text-white outline-none focus:border-[#642444]"
        );
        noteInput.type = "text";
        noteInput.placeholder = "Optional reviewer note...";

        const actions = el("div", "flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#D6D6E2] dark:border-white/10");
        actions.appendChild(noteInput);

        const recommended = out.recommended_action || "";
        const btnRow = el("div", "flex flex-wrap items-center gap-2 shrink-0");

        const approveSellerBtn = el(
            "button",
            `min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#2ECC8B]/20 hover:bg-[#2ECC8B]/30 text-[#0F7650] dark:text-[#2ECC8B] text-xs font-bold cursor-pointer${recommended === "approve_seller" ? " ring-2 ring-[#2ECC8B] ring-offset-1 dark:ring-offset-[#151522]" : ""}`,
            "Approve Seller"
        );
        approveSellerBtn.type = "button";
        approveSellerBtn.addEventListener("click", () =>
            submitTaskDecision(task.id, "approve", null, noteInput.value.trim(), "approve_seller")
        );

        const holdSellerBtn = el(
            "button",
            `min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#E5A93B]/20 hover:bg-[#E5A93B]/30 text-[#8A5A12] dark:text-[#D9B06C] text-xs font-bold cursor-pointer${recommended === "hold_for_review" ? " ring-2 ring-[#E5A93B] ring-offset-1 dark:ring-offset-[#151522]" : ""}`,
            "Hold"
        );
        holdSellerBtn.type = "button";
        holdSellerBtn.addEventListener("click", () =>
            submitTaskDecision(task.id, "edit_and_approve", null, noteInput.value.trim(), "hold_for_review")
        );

        const suspendSellerBtn = el(
            "button",
            `min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#E05263]/15 hover:bg-[#E05263]/25 border border-[#E05263]/40 text-[#E05263] text-xs font-bold cursor-pointer${recommended === "suspend_seller" ? " ring-2 ring-[#E05263] ring-offset-1 dark:ring-offset-[#151522]" : ""}`,
            "Suspend"
        );
        suspendSellerBtn.type = "button";
        suspendSellerBtn.addEventListener("click", () =>
            submitTaskDecision(task.id, "edit_and_approve", null, noteInput.value.trim(), "suspend_seller")
        );

        const dismissSellerBtn = el(
            "button",
            "min-h-[36px] px-3.5 py-1.5 rounded-full border border-[#D6D6E2] dark:border-white/15 hover:bg-[#E4E4EC]/50 dark:hover:bg-[#1E1E2E] text-[#0C0C14] dark:text-[#E4E4EC] text-xs font-bold cursor-pointer",
            "Dismiss"
        );
        dismissSellerBtn.type = "button";
        dismissSellerBtn.addEventListener("click", () =>
            submitTaskDecision(task.id, "reject", null, noteInput.value.trim())
        );

        if (demoLocked) {
            for (const b of [approveSellerBtn, holdSellerBtn, suspendSellerBtn, dismissSellerBtn]) {
                b.disabled = true;
                b.title = "Demo Admin cannot decide AI tasks (HTTP 403).";
                b.classList.add("opacity-60", "cursor-not-allowed");
            }
        }

        btnRow.appendChild(approveSellerBtn);
        btnRow.appendChild(holdSellerBtn);
        btnRow.appendChild(suspendSellerBtn);
        btnRow.appendChild(dismissSellerBtn);
        actions.appendChild(btnRow);
        card.appendChild(actions);
        return card;
    }

    if (isDailyDigest) {
        card.appendChild(buildDailyDigestBox(task, out));

        const winHours = Number(digestMetrics.window_hours) || 24;
        const actions = el("div", "flex flex-wrap items-center justify-end gap-2 pt-2 border-t border-[#D6D6E2] dark:border-white/10");

        const emailDigestBtn = el(
            "button",
            "min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#44142C]/10 dark:bg-[#D9B06C]/15 border border-[#642444]/35 dark:border-[#D9B06C]/40 hover:bg-[#642444]/20 text-[#44142C] dark:text-[#D9B06C] text-xs font-bold cursor-pointer",
            "📧 Email via Brevo"
        );
        emailDigestBtn.type = "button";

        const regenDigestBtn = el(
            "button",
            "min-h-[36px] px-3.5 py-1.5 rounded-full border border-[#D6D6E2] dark:border-white/15 hover:border-[#642444] text-[#0C0C14] dark:text-[#E4E4EC] text-xs font-bold cursor-pointer",
            "🔄 Regenerate"
        );
        regenDigestBtn.type = "button";

        if (demoLocked) {
            for (const b of [emailDigestBtn, regenDigestBtn]) {
                b.disabled = true;
                b.title = "Demo Admin cannot run or decide AI tasks (HTTP 403).";
                b.classList.add("opacity-60", "cursor-not-allowed");
            }
        } else {
            emailDigestBtn.addEventListener("click", async () => {
                emailDigestBtn.disabled = true;
                regenDigestBtn.disabled = true;
                await runDailyDigestWithAI({ sendEmail: true, forceRefresh: false, windowHours: winHours });
                if (emailDigestBtn.isConnected) emailDigestBtn.disabled = false;
                if (regenDigestBtn.isConnected) regenDigestBtn.disabled = false;
            });
            regenDigestBtn.addEventListener("click", async () => {
                emailDigestBtn.disabled = true;
                regenDigestBtn.disabled = true;
                await runDailyDigestWithAI({ sendEmail: false, forceRefresh: true, windowHours: winHours });
                if (emailDigestBtn.isConnected) emailDigestBtn.disabled = false;
                if (regenDigestBtn.isConnected) regenDigestBtn.disabled = false;
            });
        }

        actions.appendChild(emailDigestBtn);
        actions.appendChild(regenDigestBtn);
        card.appendChild(actions);
        return card;
    }

    // Read-only audited product image thumbnails for listing_policy
    const visionDegraded =
        Boolean(out.router?.vision_degraded_to_text) ||
        (Array.isArray(task.flags) && task.flags.includes("vision_unavailable_text_only"));
    if (task.skill === "listing_policy" && Array.isArray(cur.image_urls)) {
        const auditedStrip = buildAuditedImagesStrip(cur.image_urls, visionDegraded);
        if (auditedStrip) {
            card.appendChild(auditedStrip);
        } else if (visionDegraded) {
            card.appendChild(
                el(
                    "span",
                    "inline-block w-fit px-2 py-0.5 rounded-full text-[10px] font-bold bg-[#E5A93B]/20 text-[#8A5A12] dark:text-[#D9B06C] border border-[#E5A93B]/35",
                    "Text-only fallback — verify image manually"
                )
            );
        }
    }

    // Read-only catalog grounding strip (brand, category, specs, variants)
    const groundingStrip = buildGroundingStrip(task);
    if (groundingStrip) {
        card.appendChild(groundingStrip);
    }

    // Diff view: Current vs Proposed (editable)
    const prop = task.proposed_patch || {};
    const nameRow = buildDiffRow("Title", cur.name || "", prop.name ?? cur.name ?? "", false);
    const descRow = buildDiffRow("Description", cur.description || "", prop.description ?? cur.description ?? "", true);
    const tagsRow = buildDiffRow("Tags", cur.tags || "", prop.tags ?? cur.tags ?? "", false);
    card.appendChild(nameRow.grid);
    card.appendChild(descRow.grid);
    card.appendChild(tagsRow.grid);

    if (!canDecide) {
        const doneLine = el("div", "text-xs font-semibold text-slate-500 dark:text-[#9E9EB3] pt-1");
        doneLine.textContent = `Decision recorded: ${formatStatusLabel(task.status)}${task.reviewed_at ? ` at ${task.reviewed_at}` : ""}${task.review_note ? ` — ${task.review_note}` : ""}`;
        card.appendChild(doneLine);
        nameRow.inputEl.disabled = true;
        descRow.inputEl.disabled = true;
        tagsRow.inputEl.disabled = true;
        return card;
    }

    const noteInput = el(
        "input",
        "w-full px-3 py-2 rounded-lg bg-[#F4F4F8] dark:bg-[#1E1E2E] border border-[#D6D6E2] dark:border-white/15 text-xs text-[#0C0C14] dark:text-white outline-none focus:border-[#642444]"
    );
    noteInput.type = "text";
    noteInput.placeholder = "Optional reviewer note...";

    const actions = el("div", "flex flex-col sm:flex-row sm:items-center justify-between gap-3 pt-2 border-t border-[#D6D6E2] dark:border-white/10");
    actions.appendChild(noteInput);

    const btnRow = el("div", "flex flex-wrap items-center gap-2 shrink-0");

    const approveBtn = el("button", "min-h-[36px] px-3.5 py-1.5 rounded-full bg-[#2ECC8B]/20 hover:bg-[#2ECC8B]/30 text-[#0F7650] dark:text-[#2ECC8B] text-xs font-bold cursor-pointer", "Approve");
    approveBtn.type = "button";
    approveBtn.addEventListener("click", () => submitTaskDecision(task.id, "approve", null, noteInput.value.trim()));

    const editBtn = el("button", "min-h-[36px] px-3.5 py-1.5 rounded-full btn-wine text-xs font-bold cursor-pointer", "Edit & Approve");
    editBtn.type = "button";
    editBtn.addEventListener("click", () => {
        submitTaskDecision(
            task.id,
            "edit_and_approve",
            {
                name: nameRow.inputEl.value.trim(),
                description: descRow.inputEl.value.trim(),
                tags: tagsRow.inputEl.value.trim()
            },
            noteInput.value.trim()
        );
    });

    const rejectBtn = el("button", "min-h-[36px] px-3.5 py-1.5 rounded-full border border-[#E05263]/40 hover:bg-[#E05263]/10 text-[#E05263] text-xs font-bold cursor-pointer", "Reject");
    rejectBtn.type = "button";
    rejectBtn.addEventListener("click", () => submitTaskDecision(task.id, "reject", null, noteInput.value.trim()));

    if (demoLocked) {
        for (const b of [approveBtn, editBtn, rejectBtn]) {
            b.title = "Demo Admin cannot approve, edit, or reject AI tasks (HTTP 403).";
            b.classList.add("opacity-70");
        }
    }

    btnRow.appendChild(approveBtn);
    btnRow.appendChild(editBtn);
    btnRow.appendChild(rejectBtn);
    actions.appendChild(btnRow);
    card.appendChild(actions);

    return card;
}

function _toastTaskCompletion(task, meta) {
    if (!task) return;
    if (task.status === "failed") {
        showToast(`Task #${task.id} failed: ${task.output?.error || "Please retry."}`);
        return;
    }
    if (task.skill === "daily_digest" && (meta?.sendEmail || task.email_delivery?.requested)) {
        if (task.email_delivery?.sent) {
            showToast("Daily Ops Digest ready & emailed via Brevo.");
        } else {
            showToast("Digest ready, but email not sent: " + (task.email_delivery?.error || "Email not configured"));
        }
        return;
    }
    showToast(`Task #${task.id} is ready for review.`);
}

function _scheduleQueuePoll(container) {
    if (_pollTimer !== null) {
        clearTimeout(_pollTimer);
        _pollTimer = null;
    }
    if (!container || !container.isConnected || getActiveAdminTab() !== "ai" || _pollCount >= _MAX_POLLS) {
        return;
    }
    _pollTimer = setTimeout(async () => {
        _pollTimer = null;
        if (!container.isConnected || getActiveAdminTab() !== "ai" || _pollCount >= _MAX_POLLS) {
            return;
        }
        _pollCount += 1;
        let shouldRerender = false;
        let hasPending = false;

        try {
            if (_trackedPendingIds.size > 0) {
                const trackedEntries = Array.from(_trackedPendingIds.entries());
                const results = await Promise.allSettled(
                    trackedEntries.map(([id]) => api(`/api/agent/tasks/${encodeURIComponent(id)}`))
                );
                results.forEach((res, idx) => {
                    const [id, meta] = trackedEntries[idx];
                    if (res.status === "fulfilled") {
                        const t = res.value?.task;
                        if (t && t.status !== "pending") {
                            _trackedPendingIds.delete(id);
                            _toastTaskCompletion(t, meta);
                            shouldRerender = true;
                        } else if (t) {
                            hasPending = true;
                        } else {
                            _trackedPendingIds.delete(id);
                            shouldRerender = true;
                        }
                    } else {
                        hasPending = true;
                    }
                });
            }

            if (shouldRerender) {
                if (container.isConnected && getActiveAdminTab() === "ai") {
                    await renderAIReviewQueue(container, { preservePollCount: true });
                }
                return;
            }

            if (!hasPending) {
                // Queue had untracked pending task(s); re-fetch cleanly to refresh statuses
                if (container.isConnected && getActiveAdminTab() === "ai") {
                    await renderAIReviewQueue(container, { preservePollCount: true, silent: true });
                }
                return;
            }

            _scheduleQueuePoll(container);
        } catch {
            if (container.isConnected && getActiveAdminTab() === "ai" && _pollCount < _MAX_POLLS) {
                _scheduleQueuePoll(container);
            }
        }
    }, _POLL_INTERVAL_MS);
}

export async function renderAIReviewQueue(container, options = {}) {
    if (!container) return;
    const preservePollCount = Boolean(options?.preservePollCount);
    const silent = Boolean(options?.silent);

    if (_pollTimer !== null) {
        clearTimeout(_pollTimer);
        _pollTimer = null;
    }
    if (!preservePollCount) {
        _pollCount = 0;
    }

    if (!silent) {
        clearNode(container);
        container.appendChild(el("div", "text-sm text-slate-500 dark:text-[#9E9EB3] py-6", "Loading AI Review Queue..."));
    }

    try {
        const params = new URLSearchParams();
        if (queueStatusFilter) params.set("status", queueStatusFilter);
        if (queueSkillFilter) params.set("skill", queueSkillFilter);
        params.set("limit", "50");
        const qs = params.toString();

        const [health, queueData] = await Promise.all([
            api("/api/agent/health"),
            api(`/api/agent/tasks${qs ? `?${qs}` : ""}`)
        ]);
        if (!container.isConnected || getActiveAdminTab() !== "ai") {
            return;
        }
        cachedHealth = health;

        clearNode(container);
        const wrapper = el("div", "space-y-4");
        wrapper.appendChild(buildHealthBanner(health));
        const actionBars = el("div", "grid grid-cols-1 xl:grid-cols-2 gap-4");
        actionBars.appendChild(buildCodTriageBar());
        actionBars.appendChild(buildDailyDigestBar());
        wrapper.appendChild(actionBars);
        wrapper.appendChild(buildFiltersBar());

        const tasks = Array.isArray(queueData?.tasks) ? queueData.tasks : [];
        if (tasks.length === 0) {
            const empty = el(
                "div",
                "bg-white dark:bg-[#151522] border border-[#D6D6E2] dark:border-white/10 rounded-2xl p-8 text-center"
            );
            empty.appendChild(el("div", "text-sm font-bold text-[#0C0C14] dark:text-white", "No AI review tasks match this filter."));
            empty.appendChild(
                el(
                    "p",
                    "text-xs text-slate-500 dark:text-[#9E9EB3] mt-1",
                    "Use \"Draft with AI\" or \"Policy Audit\" on any product row in Inventory Management to queue an SEO or multimodal policy review."
                )
            );
            wrapper.appendChild(empty);
        } else {
            const list = el("div", "space-y-4");
            for (const t of tasks) {
                list.appendChild(buildTaskCard(t));
            }
            wrapper.appendChild(list);
        }
        container.appendChild(wrapper);

        const anyPending = tasks.some((t) => t.status === "pending");
        if (anyPending || _trackedPendingIds.size > 0) {
            _scheduleQueuePoll(container);
        } else {
            stopQueuePolling();
        }
    } catch (err) {
        stopQueuePolling();
        if (!container.isConnected) return;
        clearNode(container);
        const errCard = el(
            "div",
            "bg-white dark:bg-[#151522] border border-[#E05263]/40 rounded-2xl p-6 text-sm text-[#E05263]",
            err.message || "Unable to load AI Review Queue."
        );
        container.appendChild(errCard);
    }
}
