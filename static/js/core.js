/* ==========================================================================
   GLORY PRO — shared client core
   ========================================================================== */

export const state = {
  user: null,
  csrf: null,
  plans: [],
  config: {
    telegram_url: "https://t.me/HG_CHEAT_VIP",
    brand: "GLORY PRO",
    currency: "BDT",
  },
  view: "home",
  adminTab: "overview",
};

export const shell = {
  navigate: null,
};

let unauthorizedHandler = null;

export function onUnauthorized(handler) {
  unauthorizedHandler = handler;
}

export class ApiError extends Error {
  constructor(message, status = 0) {
    super(message);
    this.name = "ApiError";
    this.status = status;
  }
}

export const $ = (selector, root = document) => root.querySelector(selector);
export const $$ = (selector, root = document) => Array.from(root.querySelectorAll(selector));

export function esc(value) {
  return String(value ?? "")
    .replaceAll("&", "&amp;")
    .replaceAll("<", "&lt;")
    .replaceAll(">", "&gt;")
    .replaceAll('"', "&quot;")
    .replaceAll("'", "&#039;");
}

export function formatNumber(value) {
  const number = Number(value || 0);
  if (!Number.isFinite(number)) return "0";
  return new Intl.NumberFormat("en-US").format(number);
}

export function formatTaka(value) {
  return `৳\u00a0${formatNumber(value)}`;
}

export function formatDate(value, options = {}) {
  if (!value) return "—";
  let date;
  if (/^\d{4}-\d{2}-\d{2}$/.test(String(value))) {
    date = new Date(`${value}T12:00:00Z`);
  } else {
    date = new Date(value);
  }
  if (Number.isNaN(date.getTime())) return "—";
  if (options.monthOnly) {
    return date.toLocaleDateString("en-GB", { month: "short", year: "numeric" });
  }
  if (options.short) {
    return date.toLocaleDateString("en-GB", { day: "2-digit", month: "short" });
  }
  return date.toLocaleDateString("en-GB", {
    day: "2-digit",
    month: "short",
    year: "numeric",
  });
}

export function formatDateTime(value) {
  if (!value) return "—";
  const date = new Date(value);
  if (Number.isNaN(date.getTime())) return "—";
  return date.toLocaleString("en-GB", {
    day: "2-digit",
    month: "short",
    hour: "2-digit",
    minute: "2-digit",
  });
}

export function initials(name) {
  const clean = String(name || "G").trim();
  return (clean[0] || "G").toUpperCase();
}

export async function api(path, options = {}) {
  const method = (options.method || "GET").toUpperCase();
  const headers = new Headers(options.headers || {});
  const config = {
    credentials: "same-origin",
    method,
    headers,
  };
  if (options.body !== undefined) {
    if (typeof options.body === "string") {
      config.body = options.body;
    } else {
      headers.set("Content-Type", "application/json");
      config.body = JSON.stringify(options.body);
    }
  }
  if (!["GET", "HEAD"].includes(method) && state.csrf) {
    headers.set("X-CSRF-Token", state.csrf);
  }

  let response;
  try {
    response = await fetch(path, config);
  } catch {
    throw new ApiError("Could not reach the server. Check your connection.", 0);
  }

  let data = {};
  try {
    data = await response.json();
  } catch {
    data = {};
  }

  if (!response.ok) {
    if (
      response.status === 401 &&
      !path.startsWith("/api/auth/") &&
      typeof unauthorizedHandler === "function"
    ) {
      unauthorizedHandler();
    }
    throw new ApiError(data.error || "Something went wrong. Please try again.", response.status);
  }
  return data;
}

export function toast(message, type = "info", title = "") {
  const stack = $("#toast-stack");
  if (!stack) return;
  const icons = { success: "check", error: "x", info: "spark" };
  const titles = { success: "Signal received", error: "Signal blocked", info: "Nightlink" };
  const element = document.createElement("div");
  element.className = `toast toast--${type}`;
  element.innerHTML = `
    <span class="toast__icon"><svg class="icon"><use href="#i-${icons[type] || "spark"}"></use></svg></span>
    <div class="toast__copy">
      <strong>${esc(title || titles[type] || "Nightlink")}</strong>
      <span>${esc(message)}</span>
    </div>
    <button type="button" class="toast__close" aria-label="Dismiss"><svg class="icon"><use href="#i-x"></use></svg></button>
  `;
  const remove = () => {
    if (!element.isConnected) return;
    element.classList.add("is-leaving");
    window.setTimeout(() => element.remove(), 250);
  };
  element.querySelector(".toast__close").addEventListener("click", remove);
  stack.appendChild(element);
  window.setTimeout(remove, 5400);
}

export function setFormMessage(element, message = "", type = "error") {
  if (!element) return;
  element.classList.remove("is-error", "is-success", "is-visible");
  if (!message) {
    element.textContent = "";
    return;
  }
  element.textContent = message;
  element.classList.add("is-visible", type === "success" ? "is-success" : "is-error");
}

export function setButtonBusy(button, busy) {
  if (!button) return;
  button.disabled = Boolean(busy);
  button.classList.toggle("is-loading", Boolean(busy));
}

let confirmResolver = null;

export function confirmAction({
  title = "Confirm action",
  message = "Are you sure?",
  confirmLabel = "Confirm",
  danger = false,
  icon = "shield",
} = {}) {
  const dialog = $("#confirm-dialog");
  const titleEl = $("#confirm-title");
  const messageEl = $("#confirm-message");
  const ok = $("#confirm-ok");
  if (!dialog || !titleEl || !messageEl || !ok) return Promise.resolve(window.confirm(message));

  if (confirmResolver) {
    const previous = confirmResolver;
    confirmResolver = null;
    previous(false);
    if (dialog.open) dialog.close();
  }

  titleEl.textContent = title;
  messageEl.textContent = message;
  ok.textContent = confirmLabel;
  ok.className = `button ${danger ? "button--danger" : "button--gold"}`;
  const use = $("#confirm-icon use");
  if (use) use.setAttribute("href", `#i-${icon}`);

  return new Promise((resolve) => {
    confirmResolver = resolve;
    dialog.showModal();
  });
}

export function settleConfirm(value) {
  if (!confirmResolver) return;
  const resolve = confirmResolver;
  confirmResolver = null;
  const dialog = $("#confirm-dialog");
  if (dialog?.open) dialog.close();
  resolve(value);
}

export function cancelConfirmFromClose() {
  if (!confirmResolver) return;
  const resolve = confirmResolver;
  confirmResolver = null;
  resolve(false);
}

export function setSession(data) {
  state.user = data.user || null;
  state.csrf = data.csrf || state.csrf;
  state.plans = Array.isArray(data.plans) ? data.plans : state.plans;
  state.config = { ...state.config, ...(data.config || {}) };
  applyUserUI();
  renderPlanGrids();
}

export function updateUser(user) {
  if (!user) return;
  state.user = user;
  applyUserUI();
  renderPlanGrids();
}

export async function refreshSession() {
  const data = await api("/api/me");
  setSession(data);
  return data;
}

export function applyUserUI() {
  const user = state.user;
  const loggedIn = Boolean(user);
  const isAdmin = loggedIn && user.role === "admin";

  const loginBtn = $("#login-btn");
  const walletChip = $("#wallet-chip");
  const userMenuBtn = $("#user-menu-btn");
  const walletAmount = $("#wallet-amount");
  const name = user?.username || "member";

  if (loginBtn) {
    loginBtn.hidden = loggedIn;
    loginBtn.classList.toggle("is-hidden", loggedIn);
  }
  if (walletChip) {
    walletChip.hidden = !loggedIn;
    walletChip.classList.toggle("is-hidden", !loggedIn);
  }
  if (userMenuBtn) {
    userMenuBtn.hidden = !loggedIn;
    userMenuBtn.classList.toggle("is-hidden", !loggedIn);
  }

  if (walletAmount) {
    walletAmount.textContent = isAdmin ? "∞" : formatNumber(user?.balance || 0);
  }
  const walletTaka = $("#wallet-chip .taka");
  if (walletTaka) walletTaka.hidden = isAdmin;
  if (user && walletChip) {
    walletChip.setAttribute(
      "aria-label",
      isAdmin ? "Admin wallet, unlimited" : `Wallet balance ${formatTaka(user.balance)}`
    );
  }

  $$(".admin-only").forEach((element) => {
    element.hidden = !isAdmin;
  });

  if (user) {
    const letter = initials(user.username);
    const idMap = {
      "user-avatar-letter": letter,
      "dropdown-avatar": letter,
      "admin-avatar": letter,
      "user-menu-name": user.username,
      "dropdown-name": user.username,
      "dropdown-role": isAdmin ? "Super admin" : "Member",
      "admin-name": user.username,
    };
    Object.entries(idMap).forEach(([id, value]) => {
      const element = document.getElementById(id);
      if (element) element.textContent = value;
    });
    const dot = $("#dropdown-role");
    if (dot) dot.textContent = isAdmin ? "Super admin · unlimited" : "Member";
  } else {
    const dropdown = $("#user-dropdown");
    if (dropdown) dropdown.hidden = true;
    const menuBtn = $("#user-menu-btn");
    if (menuBtn) menuBtn.setAttribute("aria-expanded", "false");
  }

  const firstName = $("#dash-name");
  if (firstName) firstName.textContent = name;
  const dashBalance = $("#dash-balance");
  if (dashBalance) dashBalance.textContent = formatNumber(user?.balance || 0);
  const dashBalanceLarge = $("#dash-balance-large");
  if (dashBalanceLarge) dashBalanceLarge.textContent = formatNumber(user?.balance || 0);
  const walletNote = $("#dash-wallet-note");
  if (walletNote) {
    walletNote.textContent = user?.balance > 0 ? "Funded and ready" : "Ready for deployment";
  }
  const since = $("#dash-since");
  if (since) since.textContent = user ? formatDate(user.created_at, { monthOnly: true }) : "—";
  const status = $("#dash-status");
  if (status) status.textContent = isAdmin ? "Root access" : "Verified member";

  const cta = $("#cta-account-btn");
  if (cta) {
    if (!loggedIn) {
      cta.innerHTML = `Create free account <svg class="icon"><use href="#i-arrow-right"></use></svg>`;
    } else {
      cta.innerHTML = `Open ${isAdmin ? "admin console" : "member deck"} <svg class="icon"><use href="#i-arrow-right"></use></svg>`;
    }
  }
  const footerLogin = $("#footer-login");
  if (footerLogin) footerLogin.textContent = loggedIn ? "Member deck" : "Sign in";

  // Plan labels depend on the current identity (guest / member / admin).
  renderPlanGrids();
}

function telegramHref(message) {
  const base = state.config.telegram_url || "https://t.me/HG_CHEAT_VIP";
  const separator = base.includes("?") ? "&" : "?";
  return `${base}${separator}text=${encodeURIComponent(message)}`;
}

function planTier(plan) {
  const map = { 4: "STARTER", 8: "PRIME", 12: "ELITE" };
  return map[plan.bot_count] || "SQUAD";
}

function planButtonLabel(plan) {
  if (!state.user) return "Sign in to buy";
  if (state.user.role === "admin") return "Manage in console";
  const balance = Number(state.user.balance || 0);
  if (balance >= Number(plan.price)) return `Pay ${formatTaka(plan.price)} with wallet`;
  return `Top up ${formatTaka(Math.max(0, plan.price - balance))}`;
}

export function planCardHTML(plan, { compact = false } = {}) {
  const popular = Boolean(plan.is_popular);
  const label = planButtonLabel(plan);
  const price = Number(plan.price || 0);
  const days = Number(plan.days || 30);
  const telegram = telegramHref(
    `Hi GLORY PRO, I want the ${plan.bot_count} BOT plan (${days} days) for ${formatTaka(price)}. My username is ${state.user?.username || "new member"}.`
  );
  return `
    <article class="plan-card ${popular ? "plan-card--popular" : ""} ${compact ? "plan-card--compact" : ""}" data-plan-id="${plan.id}">
      <div class="plan-top">
        <span class="plan-kicker">${esc(planTier(plan))} // ${days} DAYS</span>
        ${popular ? `<span class="plan-badge">MOST POPULAR</span>` : `<span class="plan-kicker">${String(plan.bot_count).padStart(2, "0")} SLOTS</span>`}
      </div>
      <div class="plan-name"><strong>${esc(plan.bot_count)}</strong><span>BOT</span></div>
      <p class="plan-tagline">${esc(plan.tagline || "Built for the night.")}</p>
      <div class="plan-price">
        <span class="taka">৳</span>
        <strong>${formatNumber(price)}</strong>
        <small>/ ${days} days</small>
      </div>
      <ul class="plan-features">
        <li><svg class="icon"><use href="#i-check"></use></svg>${esc(plan.bot_count)} GLORY accounts per drop</li>
        <li><svg class="icon"><use href="#i-check"></use></svg>${days}-day access window</li>
        <li><svg class="icon"><use href="#i-check"></use></svg>FF GLORY PRO bio + prefix</li>
        <li><svg class="icon"><use href="#i-check"></use></svg>Telegram delivery</li>
      </ul>
      <div class="plan-actions">
        <button type="button" class="button ${popular ? "button--gold" : "button--ghost"}" data-buy-plan="${plan.id}">${esc(label)}</button>
        <a class="plan-telegram" href="${esc(telegram)}" target="_blank" rel="noopener noreferrer">
          <svg class="icon icon--fill"><use href="#i-telegram"></use></svg>Order on Telegram
        </a>
      </div>
    </article>
  `;
}

function emptyPlansHTML() {
  return `
    <div class="empty-state" style="grid-column:1/-1;min-height:160px;border:1px solid var(--line);border-radius:var(--radius-md)">
      <svg class="icon"><use href="#i-moon"></use></svg>
      <p>No active plans right now. Check the Telegram desk for the next drop.</p>
    </div>
  `;
}

export function renderPlanGrids() {
  const plans = state.plans.filter((plan) => plan.is_active !== false);
  const home = $("#home-plans");
  const dashboard = $("#dashboard-plans");
  if (home) {
    home.innerHTML = plans.length
      ? plans.map((plan) => planCardHTML(plan)).join("")
      : emptyPlansHTML();
  }
  if (dashboard) {
    dashboard.innerHTML = plans.length
      ? plans.map((plan) => planCardHTML(plan, { compact: true })).join("")
      : emptyPlansHTML();
  }
}

export function showOrderDialog(order) {
  const dialog = $("#order-dialog");
  if (!dialog) return;
  const number = $("#order-dialog-number");
  const text = $("#order-dialog-text");
  const link = $("#order-dialog-link");
  const orderNumber = `#${String(order.id).padStart(4, "0")}`;
  if (number) number.textContent = orderNumber;
  if (text) {
    text.textContent = `${order.plan_name || "Your"} request is pending review. Send the order number on Telegram to activate it.`;
  }
  if (link) {
    link.href = telegramHref(
      `Hi GLORY PRO, please activate order ${orderNumber} (${order.plan_name || "plan"}) for ${state.user?.username || "my account"}.`
    );
  }
  if (!dialog.open) dialog.showModal();
}

export function openDialog(dialog) {
  if (!dialog) return;
  if (!dialog.open) dialog.showModal();
}

export function closeDialog(dialog) {
  if (dialog?.open) dialog.close();
}
