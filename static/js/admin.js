/* ==========================================================================
   GLORY PRO — admin command center
   ========================================================================== */

import {
  $,
  $$,
  api,
  state,
  toast,
  esc,
  formatNumber,
  formatTaka,
  formatDate,
  formatDateTime,
  initials,
  setFormMessage,
  setButtonBusy,
  confirmAction,
  openDialog,
  closeDialog,
  renderPlanGrids,
} from "./core.js";

const admin = {
  initialized: false,
  users: [],
  coupons: [],
  orders: [],
  plans: [],
  selectedUserId: null,
  selectedPlanId: null,
  orderFilter: "",
};

/* --------------------------------------------------------------------------
   Shared render helpers
   -------------------------------------------------------------------------- */

function statusBadge(status) {
  const map = {
    pending: ["pending", "Pending"],
    completed: ["completed", "Completed"],
    rejected: ["rejected", "Refunded"],
    active: ["completed", "Active"],
    disabled: ["disabled", "Disabled"],
    expired: ["expired", "Expired"],
    exhausted: ["exhausted", "Exhausted"],
  };
  const [tone, label] = map[status] || ["disabled", status || "Unknown"];
  return `<span class="badge badge--${tone}"><i></i>${esc(label)}</span>`;
}

function memberCell(user) {
  return `
    <div class="member-cell">
      <span class="avatar-letter">${esc(initials(user.username))}</span>
      <div>
        <strong>${esc(user.username)}</strong>
        <small>#${String(user.id).padStart(4, "0")}${user.role === "admin" ? " · root" : ""}</small>
      </div>
    </div>`;
}

function emptyTable(colspan, text) {
  return `<tr><td colspan="${colspan}" class="table-empty">${esc(text)}</td></tr>`;
}

function safeError(error, fallback = "Something went wrong.") {
  if (error?.status === 403) {
    toast("Admin access is required for that action.", "error", "Access denied");
    document.dispatchEvent(new CustomEvent("glory:navigate", { detail: "home" }));
  }
  return error?.message || fallback;
}

/* --------------------------------------------------------------------------
   Overview
   -------------------------------------------------------------------------- */

async function loadOverview() {
  const data = await api("/api/admin/overview");
  const stats = data.stats || {};
  const map = {
    "stat-users": formatNumber(stats.total_users || 0),
    "stat-balance": formatNumber(stats.total_balance || 0),
    "stat-pending": formatNumber(stats.pending_orders || 0),
    "stat-revenue": formatNumber(stats.revenue || 0),
  };
  Object.entries(map).forEach(([id, value]) => {
    const element = document.getElementById(id);
    if (element) element.textContent = value;
  });

  const pendingNav = $("#admin-pending-nav");
  if (pendingNav) {
    const count = Number(stats.pending_orders || 0);
    pendingNav.textContent = String(count);
    pendingNav.hidden = count === 0;
  }

  const recentOrders = $("#recent-orders-body");
  if (recentOrders) {
    recentOrders.innerHTML = (data.recent_orders || []).length
      ? data.recent_orders.map((order) => `
          <tr>
            <td><strong>#${String(order.id).padStart(4, "0")}</strong></td>
            <td>${esc(order.username || "member")}</td>
            <td>${esc(order.plan_name || "Plan")}</td>
            <td><span class="balance-amount">${formatTaka(order.amount)}</span></td>
            <td>${statusBadge(order.status)}</td>
          </tr>`).join("")
      : emptyTable(5, "No orders yet. The signal log is quiet.");
  }

  const recentUsers = $("#recent-users-list");
  if (recentUsers) {
    recentUsers.innerHTML = (data.recent_users || []).length
      ? data.recent_users.map((user) => `
          <div class="member-item">
            <span class="avatar-letter">${esc(initials(user.username))}</span>
            <div>
              <strong>${esc(user.username)}</strong>
              <small>joined ${formatDate(user.created_at, { short: true })}</small>
            </div>
            <span class="member-balance">${formatTaka(user.balance)}</span>
          </div>`).join("")
      : `<div class="admin-empty">No members yet. Create the first one.</div>`;
  }
}

/* --------------------------------------------------------------------------
   Users
   -------------------------------------------------------------------------- */

async function loadUsers(query = "") {
  const suffix = query ? `?q=${encodeURIComponent(query)}` : "";
  const data = await api(`/api/admin/users${suffix}`);
  admin.users = data.users || [];
  renderUsers();
}

function renderUsers() {
  const body = $("#users-body");
  const count = $("#users-count");
  if (count) count.textContent = String(admin.users.length);
  const badge = $("#admin-users-badge");
  if (badge) {
    badge.textContent = String(admin.users.length);
    badge.hidden = admin.users.length === 0;
  }
  if (!body) return;
  if (!admin.users.length) {
    body.innerHTML = emptyTable(5, "No members found.");
    return;
  }
  body.innerHTML = admin.users.map((user) => {
    const isAdmin = user.role === "admin";
    return `
      <tr>
        <td>${memberCell(user)}</td>
        <td>${formatDate(user.created_at)}</td>
        <td>${user.is_active
          ? `<span class="status-dot status-dot--active"><i></i>Active</span>`
          : `<span class="status-dot status-dot--inactive"><i></i>Disabled</span>`}</td>
        <td>${isAdmin
          ? `<span class="balance-amount">∞ unlimited</span>`
          : `<span class="balance-amount">${formatTaka(user.balance)}</span>`}</td>
        <td>
          <div class="table-actions">
            ${isAdmin
              ? `<span class="badge badge--completed"><i></i>Root</span>`
              : `
                <button type="button" class="table-action" data-balance-user="${user.id}">
                  <svg class="icon"><use href="#i-wallet"></use></svg>Balance
                </button>
                <button type="button" class="table-action ${user.is_active ? "table-action--danger" : ""}" data-toggle-user="${user.id}">
                  <svg class="icon"><use href="#i-${user.is_active ? "x" : "check"}"></use></svg>${user.is_active ? "Disable" : "Enable"}
                </button>`}
          </div>
        </td>
      </tr>`;
  }).join("");
}

function openCreateUser() {
  const form = $("#create-user-form");
  form?.reset();
  setFormMessage($("#create-user-error"), "");
  const balance = $("#new-user-balance");
  if (balance) balance.value = "0";
  openDialog($("#create-user-dialog"));
  window.setTimeout(() => $("#new-user-username")?.focus(), 80);
}

async function createUser(event) {
  event.preventDefault();
  const button = $("#create-user-submit");
  const errorBox = $("#create-user-error");
  const username = String($("#new-user-username")?.value || "").trim();
  const password = String($("#new-user-password")?.value || "");
  const initialBalance = Number($("#new-user-balance")?.value || 0);
  setFormMessage(errorBox, "");
  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    setFormMessage(errorBox, "Username must be 3–20 letters, numbers or underscores.");
    return;
  }
  if (password.length < 6) {
    setFormMessage(errorBox, "Password must be at least 6 characters.");
    return;
  }
  setButtonBusy(button, true);
  try {
    const data = await api("/api/admin/users", {
      method: "POST",
      body: { username, password, initial_balance: initialBalance },
    });
    closeDialog($("#create-user-dialog"));
    $("#create-user-form")?.reset();
    toast(`${data.user?.username || username} is ready. Share the password privately.`, "success", "Member created");
    await Promise.all([loadUsers($("#user-search")?.value || ""), loadOverview()]);
  } catch (error) {
    setFormMessage(errorBox, safeError(error));
  } finally {
    setButtonBusy(button, false);
  }
}

function openBalanceDialog(userId) {
  const user = admin.users.find((entry) => Number(entry.id) === Number(userId));
  if (!user) return;
  admin.selectedUserId = userId;
  const label = $("#balance-user-label");
  if (label) label.textContent = `${user.username} · #${String(user.id).padStart(4, "0")}`;
  const current = $("#balance-current");
  if (current) current.textContent = formatNumber(user.balance);
  const idInput = $("#balance-user-id");
  if (idInput) idInput.value = String(userId);
  const amount = $("#balance-amount");
  if (amount) amount.value = "";
  const note = $("#balance-note");
  if (note) note.value = "";
  setFormMessage($("#balance-error"), "");
  openDialog($("#balance-dialog"));
  window.setTimeout(() => $("#balance-amount")?.focus(), 80);
}

async function adjustBalance(event) {
  event.preventDefault();
  const button = $("#balance-submit");
  const errorBox = $("#balance-error");
  const userId = admin.selectedUserId;
  const amount = Number($("#balance-amount")?.value || 0);
  const note = String($("#balance-note")?.value || "").trim();
  setFormMessage(errorBox, "");
  if (!userId) {
    setFormMessage(errorBox, "Choose a member first.");
    return;
  }
  if (!Number.isInteger(amount) || amount === 0) {
    setFormMessage(errorBox, "Enter a non-zero amount. Use minus to deduct.");
    return;
  }
  setButtonBusy(button, true);
  try {
    const data = await api(`/api/admin/users/${userId}/balance`, {
      method: "POST",
      body: { amount, note },
    });
    closeDialog($("#balance-dialog"));
    toast(
      `${formatTaka(Math.abs(amount))} ${amount > 0 ? "credited to" : "deducted from"} ${data.user?.username || "the member"}.`,
      "success",
      "Wallet updated"
    );
    await Promise.all([loadUsers($("#user-search")?.value || ""), loadOverview()]);
  } catch (error) {
    setFormMessage(errorBox, safeError(error));
  } finally {
    setButtonBusy(button, false);
  }
}

async function toggleUser(userId) {
  const user = admin.users.find((entry) => Number(entry.id) === Number(userId));
  if (!user) return;
  const confirmed = await confirmAction({
    title: user.is_active ? "Disable this member?" : "Enable this member?",
    message: user.is_active
      ? `${user.username} will be signed out and unable to sign in until re-enabled.`
      : `${user.username} will be able to sign in again.`,
    confirmLabel: user.is_active ? "Disable member" : "Enable member",
    danger: user.is_active,
    icon: user.is_active ? "x" : "check",
  });
  if (!confirmed) return;
  try {
    await api(`/api/admin/users/${userId}/toggle`, { method: "POST" });
    toast(`${user.username} has been ${user.is_active ? "disabled" : "enabled"}.`, "success", "Member updated");
    await loadUsers($("#user-search")?.value || "");
  } catch (error) {
    toast(safeError(error), "error", "Update failed");
  }
}

/* --------------------------------------------------------------------------
   Coupons
   -------------------------------------------------------------------------- */

function randomCouponCode() {
  const alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";
  const pick = () => alphabet[Math.floor(Math.random() * alphabet.length)];
  const random = globalThis.crypto?.getRandomValues
    ? (() => {
        const bytes = new Uint8Array(6);
        globalThis.crypto.getRandomValues(bytes);
        return Array.from(bytes, (byte) => alphabet[byte % alphabet.length]).join("");
      })()
    : Array.from({ length: 6 }, pick).join("");
  return `GLORY-${random}`;
}

async function loadCoupons() {
  const data = await api("/api/admin/coupons");
  admin.coupons = data.coupons || [];
  renderCoupons();
}

function renderCoupons() {
  const body = $("#coupons-body");
  const count = $("#coupons-count");
  if (count) {
    const active = admin.coupons.filter((coupon) => coupon.status === "active").length;
    count.textContent = `${active} active`;
  }
  if (!body) return;
  if (!admin.coupons.length) {
    body.innerHTML = emptyTable(6, "No coupons yet. Create the first drop.");
    return;
  }
  body.innerHTML = admin.coupons.map((coupon) => {
    const usage = coupon.max_uses > 0
      ? `${coupon.used_count} / ${coupon.max_uses}`
      : `${coupon.used_count} / ∞`;
    return `
      <tr>
        <td>
          <span class="coupon-code">${esc(coupon.code)}
            <button type="button" class="copy-button" data-copy="${esc(coupon.code)}" aria-label="Copy coupon code">
              <svg class="icon"><use href="#i-copy"></use></svg>
            </button>
          </span>
        </td>
        <td><span class="balance-amount">${formatTaka(coupon.amount)}</span></td>
        <td>${usage}</td>
        <td>${coupon.expires_at ? formatDate(coupon.expires_at) : "Never"}</td>
        <td>${statusBadge(coupon.status)}</td>
        <td>
          <div class="table-actions">
            <button type="button" class="table-action ${coupon.is_active ? "table-action--danger" : ""}" data-toggle-coupon="${coupon.id}">
              <svg class="icon"><use href="#i-${coupon.is_active ? "x" : "check"}"></use></svg>${coupon.is_active ? "Disable" : "Enable"}
            </button>
          </div>
        </td>
      </tr>`;
  }).join("");
}

async function createCoupon(event) {
  event.preventDefault();
  const button = $("#coupon-submit");
  const message = $("#coupon-message");
  const rawCode = String($("#coupon-code")?.value || "").trim().toUpperCase();
  const amount = Number($("#coupon-amount")?.value || 0);
  const maxUses = Number($("#coupon-uses")?.value || 0);
  const expiry = String($("#coupon-expiry")?.value || "");
  setFormMessage(message, "");
  if (!Number.isInteger(amount) || amount < 1) {
    setFormMessage(message, "Enter a coupon amount of at least ৳1.");
    return;
  }
  if (!Number.isInteger(maxUses) || maxUses < 0) {
    setFormMessage(message, "Max uses must be 0 (unlimited) or a positive number.");
    return;
  }
  setButtonBusy(button, true);
  try {
    const data = await api("/api/admin/coupons", {
      method: "POST",
      body: { code: rawCode, amount, max_uses: maxUses, expires_at: expiry },
    });
    setFormMessage(
      message,
      `${data.coupon?.code || "Coupon"} is live for ${formatTaka(data.coupon?.amount || amount)}.`,
      "success"
    );
    const form = $("#coupon-form");
    form?.reset();
    const uses = $("#coupon-uses");
    if (uses) uses.value = "0";
    toast(`${data.coupon?.code} created. Share it with the squad.`, "success", "Coupon dropped");
    await Promise.all([loadCoupons(), loadOverview()]);
  } catch (error) {
    setFormMessage(message, safeError(error));
  } finally {
    setButtonBusy(button, false);
  }
}

async function toggleCoupon(couponId) {
  try {
    await api(`/api/admin/coupons/${couponId}/toggle`, { method: "POST" });
    toast("Coupon status updated.", "success", "Drop updated");
    await Promise.all([loadCoupons(), loadOverview()]);
  } catch (error) {
    toast(safeError(error), "error", "Update failed");
  }
}

async function copyText(value) {
  try {
    await navigator.clipboard.writeText(value);
    toast(`${value} copied to clipboard.`, "success", "Copied");
  } catch {
    const textarea = document.createElement("textarea");
    textarea.value = value;
    textarea.style.position = "fixed";
    textarea.style.opacity = "0";
    document.body.appendChild(textarea);
    textarea.select();
    try {
      document.execCommand("copy");
      toast(`${value} copied to clipboard.`, "success", "Copied");
    } catch {
      toast("Could not copy automatically. Select the code manually.", "error", "Copy failed");
    } finally {
      textarea.remove();
    }
  }
}

/* --------------------------------------------------------------------------
   Orders
   -------------------------------------------------------------------------- */

async function loadOrders(filter = admin.orderFilter) {
  admin.orderFilter = filter;
  const suffix = filter ? `?status=${encodeURIComponent(filter)}` : "";
  const data = await api(`/api/admin/orders${suffix}`);
  admin.orders = data.orders || [];
  renderOrders();
}

function renderOrders() {
  const body = $("#orders-body");
  if (!body) return;
  if (!admin.orders.length) {
    body.innerHTML = emptyTable(7, "No orders match this filter.");
    return;
  }
  body.innerHTML = admin.orders.map((order) => `
    <tr>
      <td><strong>#${String(order.id).padStart(4, "0")}</strong></td>
      <td>${esc(order.username || "member")}</td>
      <td>${esc(order.plan_name || "Plan")} <span class="status-dot">· ${order.bot_count || "?"} bot</span></td>
      <td><span class="balance-amount">${formatTaka(order.amount)}</span></td>
      <td>${formatDateTime(order.created_at)}</td>
      <td>${statusBadge(order.status)}</td>
      <td>
        <div class="table-actions">
          ${order.status === "pending" ? `
            <button type="button" class="table-action" data-approve-order="${order.id}">
              <svg class="icon"><use href="#i-check"></use></svg>Approve
            </button>
            <button type="button" class="table-action table-action--danger" data-reject-order="${order.id}">
              <svg class="icon"><use href="#i-refresh"></use></svg>Refund
            </button>` : `<span class="status-dot">${order.status === "completed" ? "Cleared" : "Closed"}</span>`}
        </div>
      </td>
    </tr>`).join("");
}

async function approveOrder(orderId) {
  const order = admin.orders.find((entry) => Number(entry.id) === Number(orderId));
  const confirmed = await confirmAction({
    title: `Approve order #${String(orderId).padStart(4, "0")}?`,
    message: `${order?.username || "The member"}'s ${order?.plan_name || "plan"} request will be marked completed. Contact them on Telegram for activation.`,
    confirmLabel: "Approve & activate",
    icon: "check",
  });
  if (!confirmed) return;
  try {
    await api(`/api/admin/orders/${orderId}/approve`, { method: "POST" });
    toast("Order approved. The member is cleared for the night.", "success", "Signal cleared");
    await Promise.all([loadOrders(), loadOverview()]);
  } catch (error) {
    toast(safeError(error), "error", "Approval failed");
  }
}

async function rejectOrder(orderId) {
  const order = admin.orders.find((entry) => Number(entry.id) === Number(orderId));
  const confirmed = await confirmAction({
    title: `Refund order #${String(orderId).padStart(4, "0")}?`,
    message: `${formatTaka(order?.amount || 0)} will be returned to ${order?.username || "the member"}'s wallet immediately.`,
    confirmLabel: "Reject & refund",
    danger: true,
    icon: "refresh",
  });
  if (!confirmed) return;
  try {
    await api(`/api/admin/orders/${orderId}/reject`, { method: "POST" });
    toast("Order rejected. The full amount was refunded automatically.", "success", "Refund complete");
    await Promise.all([loadOrders(), loadOverview()]);
  } catch (error) {
    toast(safeError(error), "error", "Refund failed");
  }
}

/* --------------------------------------------------------------------------
   Plans
   -------------------------------------------------------------------------- */

async function loadPlans() {
  const data = await api("/api/admin/plans");
  admin.plans = data.plans || [];
  renderAdminPlans();
}

function renderAdminPlans() {
  const grid = $("#admin-plan-grid");
  if (!grid) return;
  if (!admin.plans.length) {
    grid.innerHTML = `<div class="admin-empty">No plans configured. Check the database seed.</div>`;
    return;
  }
  grid.innerHTML = admin.plans.map((plan) => `
    <article class="admin-plan ${plan.is_popular ? "is-popular" : ""}">
      <div class="admin-plan__top">
        <span class="mono-label">${esc(plan.slug || "plan")}</span>
        <span class="plan-admin-badge">${plan.is_popular ? "MOST POPULAR" : plan.is_active ? "LIVE" : "HIDDEN"}</span>
      </div>
      <h3>${esc(plan.bot_count)} <span>BOT</span></h3>
      <div class="admin-plan__price">
        <span class="taka">৳</span><strong>${formatNumber(plan.price)}</strong><small>/ ${plan.days} days</small>
      </div>
      <p class="admin-plan-tagline">${esc(plan.tagline || "No tagline set.")}</p>
      <div class="admin-plan__actions">
        <button type="button" class="table-action" data-edit-plan="${plan.id}">
          <svg class="icon"><use href="#i-edit"></use></svg>Edit plan
        </button>
        <span class="admin-plan__meta">${plan.is_active ? "Visible on storefront" : "Hidden from storefront"}</span>
      </div>
    </article>`).join("");
}

function openPlanDialog(planId) {
  const plan = admin.plans.find((entry) => Number(entry.id) === Number(planId));
  if (!plan) return;
  admin.selectedPlanId = plan.id;
  const idInput = $("#plan-id");
  if (idInput) idInput.value = String(plan.id);
  const price = $("#plan-price");
  if (price) price.value = String(plan.price);
  const days = $("#plan-days");
  if (days) days.value = String(plan.days);
  const tagline = $("#plan-tagline");
  if (tagline) tagline.value = plan.tagline || "";
  const popular = $("#plan-popular");
  if (popular) popular.checked = Boolean(plan.is_popular);
  const active = $("#plan-active");
  if (active) active.checked = Boolean(plan.is_active);
  setFormMessage($("#plan-error"), "");
  openDialog($("#plan-dialog"));
}

async function savePlan(event) {
  event.preventDefault();
  const button = $("#plan-submit");
  const errorBox = $("#plan-error");
  const planId = admin.selectedPlanId;
  const price = Number($("#plan-price")?.value || 0);
  const days = Number($("#plan-days")?.value || 0);
  const tagline = String($("#plan-tagline")?.value || "").trim();
  const isPopular = Boolean($("#plan-popular")?.checked);
  const isActive = Boolean($("#plan-active")?.checked);
  setFormMessage(errorBox, "");
  if (!planId) {
    setFormMessage(errorBox, "Choose a plan to edit.");
    return;
  }
  if (!Number.isInteger(price) || price < 0) {
    setFormMessage(errorBox, "Price must be 0 or more.");
    return;
  }
  if (!Number.isInteger(days) || days < 1) {
    setFormMessage(errorBox, "Duration must be at least 1 day.");
    return;
  }
  setButtonBusy(button, true);
  try {
    const data = await api(`/api/admin/plans/${planId}`, {
      method: "PUT",
      body: { price, days, tagline, is_popular: isPopular, is_active: isActive },
    });
    closeDialog($("#plan-dialog"));
    toast(`${data.plan?.name || "Plan"} saved. The storefront is updated.`, "success", "Pricing synced");
    await loadPlans();
    state.plans = admin.plans.filter((plan) => plan.is_active);
    renderPlanGrids();
  } catch (error) {
    setFormMessage(errorBox, safeError(error));
  } finally {
    setButtonBusy(button, false);
  }
}

/* --------------------------------------------------------------------------
   Password
   -------------------------------------------------------------------------- */

function openPasswordDialog() {
  $("#password-form")?.reset();
  setFormMessage($("#password-error"), "");
  openDialog($("#password-dialog"));
  window.setTimeout(() => $("#password-current")?.focus(), 80);
}

async function changePassword(event) {
  event.preventDefault();
  const button = $("#password-submit");
  const errorBox = $("#password-error");
  const current = String($("#password-current")?.value || "");
  const next = String($("#password-new")?.value || "");
  const confirm = String($("#password-confirm")?.value || "");
  setFormMessage(errorBox, "");
  if (next.length < 6) {
    setFormMessage(errorBox, "New password must be at least 6 characters.");
    return;
  }
  if (next !== confirm) {
    setFormMessage(errorBox, "The new passwords do not match.");
    return;
  }
  setButtonBusy(button, true);
  try {
    const data = await api("/api/admin/password", {
      method: "POST",
      body: { current_password: current, new_password: next },
    });
    closeDialog($("#password-dialog"));
    $("#password-form")?.reset();
    toast(data.message || "Admin password updated.", "success", "Security updated");
  } catch (error) {
    setFormMessage(errorBox, safeError(error));
  } finally {
    setButtonBusy(button, false);
  }
}

/* --------------------------------------------------------------------------
   Tabs and boot
   -------------------------------------------------------------------------- */

export function openAdminTab(tab) {
  const target = ["overview", "users", "coupons", "orders", "plans"].includes(tab) ? tab : "overview";
  $$(".admin-tab").forEach((button) => {
    button.classList.toggle("is-active", button.dataset.adminTab === target);
  });
  $$("[data-admin-panel]").forEach((panel) => {
    panel.classList.toggle("is-active", panel.dataset.adminPanel === target);
  });
  if (target === "overview") loadOverview().catch(() => {});
  if (target === "users") loadUsers($("#user-search")?.value || "").catch(() => {});
  if (target === "coupons") loadCoupons().catch(() => {});
  if (target === "orders") loadOrders().catch(() => {});
  if (target === "plans") loadPlans().catch(() => {});
  $("#admin-title")?.scrollIntoView({ behavior: "smooth", block: "start" });
}

export async function refreshAdmin() {
  if (!state.user || state.user.role !== "admin") return;
  const tasks = [loadOverview(), loadUsers($("#user-search")?.value || ""), loadCoupons(), loadOrders(), loadPlans()];
  const results = await Promise.allSettled(tasks);
  const failed = results.find((result) => result.status === "rejected");
  if (failed) {
    const message = safeError(failed.reason, "Could not load the command center.");
    if (failed.reason?.status !== 401) {
      toast(message, "error", "Console offline");
    }
  }
}

export function resetAdmin() {
  admin.users = [];
  admin.coupons = [];
  admin.orders = [];
  admin.plans = [];
  admin.selectedUserId = null;
  admin.selectedPlanId = null;
  admin.orderFilter = "";
}

function bindAdmin() {
  if (admin.initialized) return;
  admin.initialized = true;

  $$(".admin-tab").forEach((button) => {
    button.addEventListener("click", () => openAdminTab(button.dataset.adminTab));
  });

  $("#admin-refresh")?.addEventListener("click", async () => {
    const button = $("#admin-refresh");
    button?.classList.add("is-loading");
    await refreshAdmin();
    button?.classList.remove("is-loading");
    toast("Command center synced.", "success", "Signals refreshed");
  });

  $("#new-user-btn")?.addEventListener("click", openCreateUser);
  $("#create-user-form")?.addEventListener("submit", createUser);
  $("#balance-form")?.addEventListener("submit", adjustBalance);
  $("#coupon-form")?.addEventListener("submit", createCoupon);
  $("#plan-form")?.addEventListener("submit", savePlan);
  $("#password-form")?.addEventListener("submit", changePassword);
  $("#change-password-btn")?.addEventListener("click", openPasswordDialog);

  $("#coupon-generate")?.addEventListener("click", () => {
    const input = $("#coupon-code");
    if (input) input.value = randomCouponCode();
  });

  $("#order-filter")?.addEventListener("change", (event) => {
    loadOrders(event.target.value).catch((error) => toast(safeError(error), "error", "Filter failed"));
  });

  let searchTimer = null;
  $("#user-search")?.addEventListener("input", (event) => {
    window.clearTimeout(searchTimer);
    const query = event.target.value.trim();
    searchTimer = window.setTimeout(() => {
      loadUsers(query).catch((error) => toast(safeError(error), "error", "Search failed"));
    }, 260);
  });

  document.addEventListener("click", (event) => {
    if (!state.user || state.user.role !== "admin") return;

    const tabJump = event.target.closest("[data-admin-jump]");
    if (tabJump) {
      event.preventDefault();
      const tab = tabJump.dataset.adminJump;
      openAdminTab(tab);
      const action = tabJump.dataset.adminAction;
      if (action === "new-user") openCreateUser();
      if (action === "new-coupon") {
        openAdminTab("coupons");
        window.setTimeout(() => $("#coupon-amount")?.focus(), 180);
      }
      return;
    }

    const balanceButton = event.target.closest("[data-balance-user]");
    if (balanceButton) {
      openBalanceDialog(balanceButton.dataset.balanceUser);
      return;
    }

    const toggleButton = event.target.closest("[data-toggle-user]");
    if (toggleButton) {
      toggleUser(toggleButton.dataset.toggleUser);
      return;
    }

    const copyButton = event.target.closest("[data-copy]");
    if (copyButton) {
      copyText(copyButton.dataset.copy);
      return;
    }

    const couponToggle = event.target.closest("[data-toggle-coupon]");
    if (couponToggle) {
      toggleCoupon(couponToggle.dataset.toggleCoupon);
      return;
    }

    const approve = event.target.closest("[data-approve-order]");
    if (approve) {
      approveOrder(approve.dataset.approveOrder);
      return;
    }

    const reject = event.target.closest("[data-reject-order]");
    if (reject) {
      rejectOrder(reject.dataset.rejectOrder);
      return;
    }

    const editPlan = event.target.closest("[data-edit-plan]");
    if (editPlan) openPlanDialog(editPlan.dataset.editPlan);
  });
}

export function initAdmin() {
  bindAdmin();
}
