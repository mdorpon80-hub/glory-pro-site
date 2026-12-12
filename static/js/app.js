/* ==========================================================================
   GLORY PRO — application shell, auth, storefront and member deck
   ========================================================================== */

import {
  $,
  $$,
  state,
  api,
  toast,
  esc,
  formatNumber,
  formatTaka,
  formatDate,
  formatDateTime,
  initials,
  setSession,
  updateUser,
  refreshSession,
  applyUserUI,
  confirmAction,
  settleConfirm,
  cancelConfirmFromClose,
  closeDialog,
  showOrderDialog,
  setFormMessage,
  setButtonBusy,
  onUnauthorized,
} from "./core.js";

import { initAdmin, refreshAdmin, resetAdmin, openAdminTab } from "./admin.js";

const app = {
  dashboardLoadedFor: null,
  dashboardLoading: false,
  adminLoadedFor: null,
  pendingRoute: null,
  userDropdownOpen: false,
};

/* --------------------------------------------------------------------------
   Routing
   -------------------------------------------------------------------------- */

const VIEWS = {
  home: "view-home",
  dashboard: "view-dashboard",
  admin: "view-admin",
};

function parseRoute() {
  const path = window.location.pathname.replace(/\/+$/, "") || "/";
  if (path === "/dashboard") return "dashboard";
  if (path === "/admin") return "admin";
  return "home";
}

function routePath(route) {
  if (route === "dashboard") return "/dashboard";
  if (route === "admin") return "/admin";
  return "/";
}

function showView(route) {
  Object.entries(VIEWS).forEach(([name, id]) => {
    const view = document.getElementById(id);
    if (view) view.hidden = name !== route;
  });
  state.view = route;
  document.body.classList.toggle("admin-mode", route === "admin");
  document.body.dataset.route = route;
  document.title =
    route === "admin"
      ? "Admin console — GLORY PRO"
      : route === "dashboard"
        ? "Member deck — GLORY PRO"
        : "GLORY PRO — Win in the dark";
  observeReveals();
  window.scrollTo({ top: 0, behavior: "auto" });
}

function navigate(route, { replace = false, push = true } = {}) {
  route = VIEWS[route] ? route : "home";
  if (route === "admin" && state.user?.role !== "admin") {
    toast("The command center is for admins only.", "error", "Access denied");
    route = "home";
    if (!state.user) openAuth("signin");
  }
  if (route === "dashboard" && !state.user) {
    app.pendingRoute = "dashboard";
    route = "home";
    openAuth("signin");
  }
  if (route === "dashboard" && state.user?.role === "admin") {
    route = "admin";
  }

  showView(route);
  if (push) {
    const path = routePath(route);
    if (replace) window.history.replaceState({ route }, "", path);
    else if (window.location.pathname !== path) window.history.pushState({ route }, "", path);
  }
  closeMobileMenu();
  hideUserDropdown();

  if (route === "dashboard") loadDashboard();
  if (route === "admin") {
    initAdmin();
    refreshAdmin();
  }
}

/* --------------------------------------------------------------------------
   Header and navigation interactions
   -------------------------------------------------------------------------- */

function closeMobileMenu() {
  const menu = $("#mobile-menu");
  if (menu) menu.hidden = true;
  $("#mobile-menu-btn")?.setAttribute("aria-expanded", "false");
  document.body.style.overflow = "";
}

function hideUserDropdown() {
  const dropdown = $("#user-dropdown");
  if (dropdown) dropdown.hidden = true;
  $("#user-menu-btn")?.setAttribute("aria-expanded", "false");
  app.userDropdownOpen = false;
}

function toggleUserDropdown() {
  const dropdown = $("#user-dropdown");
  const button = $("#user-menu-btn");
  if (!dropdown || !button) return;
  const willOpen = dropdown.hidden;
  dropdown.hidden = !willOpen;
  button.setAttribute("aria-expanded", String(willOpen));
  app.userDropdownOpen = willOpen;
}

function scrollToSection(id) {
  const target = document.getElementById(id);
  if (!target) return;
  if (state.view !== "home") {
    navigate("home");
    window.setTimeout(() => {
      document.getElementById(id)?.scrollIntoView({ behavior: "smooth", block: "start" });
    }, 120);
    return;
  }
  closeMobileMenu();
  target.scrollIntoView({ behavior: "smooth", block: "start" });
}

function bindShell() {
  window.addEventListener("scroll", () => {
    $("#site-header")?.classList.toggle("is-scrolled", window.scrollY > 18);
  }, { passive: true });

  $("#mobile-menu-btn")?.addEventListener("click", () => {
    const menu = $("#mobile-menu");
    if (!menu) return;
    menu.hidden = false;
    document.body.style.overflow = "hidden";
    $("#mobile-menu-btn")?.setAttribute("aria-expanded", "true");
  });

  $("#mobile-menu-close")?.addEventListener("click", closeMobileMenu);

  $("#user-menu-btn")?.addEventListener("click", (event) => {
    event.stopPropagation();
    toggleUserDropdown();
  });

  document.addEventListener("click", (event) => {
    if (!event.target.closest("#user-dropdown") && !event.target.closest("#user-menu-btn")) {
      hideUserDropdown();
    }
  });

  document.addEventListener("click", (event) => {
    const routeLink = event.target.closest("[data-route-link]");
    if (routeLink) {
      event.preventDefault();
      navigate(routeLink.dataset.routeLink || "home");
      return;
    }
    const scrollLink = event.target.closest("[data-scroll]");
    if (scrollLink) {
      event.preventDefault();
      scrollToSection(scrollLink.dataset.scroll);
      return;
    }
    const close = event.target.closest("[data-close-dialog]");
    if (close) {
      const dialog = close.closest("dialog");
      if (dialog) closeDialog(dialog);
    }
  });

  $$("[data-close-dialog]").forEach((button) => {
    button.addEventListener("click", () => closeDialog(button.closest("dialog")));
  });

  $$("[data-toggle-password]").forEach((button) => {
    button.addEventListener("click", () => {
      const input = document.getElementById(button.dataset.togglePassword);
      if (!input) return;
      const showing = input.type === "text";
      input.type = showing ? "password" : "text";
      button.setAttribute("aria-label", showing ? "Show password" : "Hide password");
      button.classList.toggle("is-showing", !showing);
    });
  });

  $("#login-btn")?.addEventListener("click", () => openAuth("signin"));
  $("#wallet-chip")?.addEventListener("click", () => navigate("dashboard"));
  $("#hero-redeem-btn")?.addEventListener("click", () => {
    if (!state.user) {
      app.pendingRoute = "dashboard";
      openAuth("signin");
      return;
    }
    if (state.user.role === "admin") {
      navigate("admin");
      return;
    }
    navigate("dashboard");
    window.setTimeout(() => {
      $("#redeem-code")?.focus();
      $("#redeem-card")?.scrollIntoView({ behavior: "smooth", block: "center" });
    }, 240);
  });

  $("#cta-account-btn")?.addEventListener("click", () => {
    if (!state.user) {
      openAuth("signup");
      return;
    }
    navigate(state.user.role === "admin" ? "admin" : "dashboard");
  });

  $("#footer-login")?.addEventListener("click", () => {
    if (!state.user) {
      openAuth("signin");
      return;
    }
    navigate(state.user.role === "admin" ? "admin" : "dashboard");
  });

  $("#wallet-redeem-jump")?.addEventListener("click", () => {
    $("#redeem-code")?.focus();
    $("#redeem-card")?.scrollIntoView({ behavior: "smooth", block: "center" });
  });

  $("#logout-btn")?.addEventListener("click", logout);
  $("#admin-logout")?.addEventListener("click", logout);

  document.addEventListener("glory:logout", logout);
  document.addEventListener("glory:navigate", (event) => navigate(event.detail || "home"));

  window.addEventListener("popstate", () => {
    const route = parseRoute();
    showView(route);
    if (route === "admin") refreshAdmin();
    if (route === "dashboard") loadDashboard();
  });
}

/* --------------------------------------------------------------------------
   Reveal animation
   -------------------------------------------------------------------------- */

let revealObserver = null;

function observeReveals() {
  const elements = $$(".reveal");
  if (!elements.length) return;
  if (!("IntersectionObserver" in window)) {
    elements.forEach((element) => element.classList.add("is-visible"));
    return;
  }
  if (!revealObserver) {
    revealObserver = new IntersectionObserver((entries) => {
      entries.forEach((entry) => {
        if (entry.isIntersecting) {
          entry.target.classList.add("is-visible");
          revealObserver.unobserve(entry.target);
        }
      });
    }, { threshold: 0.12, rootMargin: "0px 0px -40px 0px" });
  }
  elements.forEach((element) => {
    if (element.closest("[hidden]")) return;
    if (!element.classList.contains("is-visible")) revealObserver.observe(element);
  });
}

/* --------------------------------------------------------------------------
   Auth
   -------------------------------------------------------------------------- */

function setAuthMode(mode) {
  const signin = mode !== "signup";
  $("#auth-tab-signin")?.classList.toggle("is-active", signin);
  $("#auth-tab-signup")?.classList.toggle("is-active", !signin);
  $("#auth-tab-signin")?.setAttribute("aria-selected", String(signin));
  $("#auth-tab-signup")?.setAttribute("aria-selected", String(!signin));
  const signinForm = $("#signin-form");
  const signupForm = $("#signup-form");
  if (signinForm) signinForm.hidden = !signin;
  if (signupForm) signupForm.hidden = signin;
  const title = $("#auth-title");
  const sub = $("#auth-sub");
  if (title) title.textContent = signin ? "Welcome back." : "Step into the night.";
  if (sub) {
    sub.textContent = signin
      ? "Sign in to your member deck."
      : "Create a member identity in seconds.";
  }
  setFormMessage($("#auth-error"), "");
}

function openAuth(mode = "signin") {
  setAuthMode(mode);
  const dialog = $("#auth-dialog");
  if (!dialog) return;
  if (!dialog.open) dialog.showModal();
  window.setTimeout(() => {
    const input = mode === "signup" ? $("#signup-username") : $("#signin-username");
    input?.focus();
  }, 60);
}

function closeAuth() {
  closeDialog($("#auth-dialog"));
}

async function signIn(event) {
  event.preventDefault();
  const form = $("#signin-form");
  const errorBox = $("#auth-error");
  const button = $("#signin-submit");
  setFormMessage(errorBox, "");
  const username = String($("#signin-username")?.value || "").trim();
  const password = String($("#signin-password")?.value || "");
  if (!username || !password) {
    setFormMessage(errorBox, "Enter your username and password.");
    return;
  }
  setButtonBusy(button, true);
  try {
    const payload = await api("/api/auth/login", {
      method: "POST",
      body: { username, password },
    });
    setSession(payload);
    closeAuth();
    form?.reset();
    const admin = payload.user?.role === "admin";
    toast(
      admin ? "Root access granted. Welcome to the command center." : `Welcome back, ${payload.user?.username}.`,
      "success",
      "Identity confirmed"
    );
    const destination = admin ? "admin" : "dashboard";
    app.pendingRoute = null;
    navigate(destination, { replace: state.view === "home" });
    if (admin) refreshAdmin();
    else loadDashboard();
  } catch (error) {
    setFormMessage(errorBox, error.message);
  } finally {
    setButtonBusy(button, false);
  }
}

async function signUp(event) {
  event.preventDefault();
  const form = $("#signup-form");
  const errorBox = $("#auth-error");
  const button = $("#signup-submit");
  setFormMessage(errorBox, "");
  const username = String($("#signup-username")?.value || "").trim();
  const password = String($("#signup-password")?.value || "");
  const confirm = String($("#signup-confirm")?.value || "");

  if (!/^[A-Za-z0-9_]{3,20}$/.test(username)) {
    setFormMessage(errorBox, "Username must be 3–20 letters, numbers or underscores.");
    return;
  }
  if (password.length < 6) {
    setFormMessage(errorBox, "Password must be at least 6 characters.");
    return;
  }
  if (password !== confirm) {
    setFormMessage(errorBox, "The passwords do not match.");
    return;
  }
  setButtonBusy(button, true);
  try {
    const payload = await api("/api/auth/signup", {
      method: "POST",
      body: { username, password },
    });
    setSession(payload);
    closeAuth();
    form?.reset();
    app.pendingRoute = null;
    toast("Your identity is live. Load the wallet to unlock a plan.", "success", "Welcome to GLORY");
    navigate("dashboard", { replace: false });
    loadDashboard();
  } catch (error) {
    setFormMessage(errorBox, error.message);
  } finally {
    setButtonBusy(button, false);
  }
}

async function logout() {
  try {
    const response = await api("/api/auth/logout", { method: "POST" });
    state.csrf = response.csrf || state.csrf;
  } catch {
    // Clear the UI even if the session had already expired.
  }
  state.user = null;
  app.dashboardLoadedFor = null;
  app.adminLoadedFor = null;
  resetAdmin();
  applyUserUI();
  navigate("home");
  hideUserDropdown();
  toast("You have left the deck. Session closed.", "info", "Signed out");
}

/* --------------------------------------------------------------------------
   Member deck
   -------------------------------------------------------------------------- */

function orderStatusBadge(status) {
  const map = {
    pending: ["pending", "Pending"],
    completed: ["completed", "Completed"],
    rejected: ["rejected", "Refunded"],
  };
  const [tone, label] = map[status] || ["disabled", status || "Unknown"];
  return `<span class="badge badge--${tone}"><i></i>${esc(label)}</span>`;
}

function transactionMeta(kind) {
  const map = {
    coupon: { label: "Coupon reward", icon: "ticket", tone: "gold" },
    purchase: { label: "Plan purchase", icon: "bolt", tone: "gold" },
    refund: { label: "Wallet refund", icon: "refresh", tone: "green" },
    admin_credit: { label: "Admin credit", icon: "plus", tone: "green" },
    admin_debit: { label: "Admin debit", icon: "minus", tone: "" },
  };
  return map[kind] || { label: kind || "Wallet movement", icon: "wallet", tone: "" };
}

function renderOrders(orders) {
  const list = $("#orders-list");
  const count = $("#orders-count");
  if (count) count.textContent = String(orders.length);
  if (!list) return;
  if (!orders.length) {
    list.innerHTML = `
      <div class="empty-state">
        <svg class="icon"><use href="#i-box"></use></svg>
        <p>No plans yet. Your first request will appear here.</p>
      </div>`;
    return;
  }
  list.innerHTML = orders.map((order) => `
    <div class="activity-row order-row">
      <span class="activity-icon ${order.status === "pending" ? "activity-icon--gold" : order.status === "completed" ? "activity-icon--green" : ""}">
        <svg class="icon"><use href="#i-${order.status === "completed" ? "check" : order.status === "rejected" ? "refresh" : "clock"}"></use></svg>
      </span>
      <div class="activity-copy">
        <strong>${esc(order.plan_name || "Plan")} · #${String(order.id).padStart(4, "0")}</strong>
        <small>${formatDateTime(order.created_at)} · ${formatTaka(order.amount)}</small>
      </div>
      <div class="order-actions">
        ${orderStatusBadge(order.status)}
        ${order.status === "pending" ? `<button type="button" class="button button--ghost" data-cancel-order="${order.id}">Cancel</button>` : ""}
      </div>
    </div>
  `).join("");
}

function renderTransactions(transactions) {
  const list = $("#transactions-list");
  const count = $("#transactions-count");
  if (count) count.textContent = String(transactions.length);
  if (!list) return;
  if (!transactions.length) {
    list.innerHTML = `
      <div class="empty-state">
        <svg class="icon"><use href="#i-wallet"></use></svg>
        <p>Your balance movements will show here.</p>
      </div>`;
    return;
  }
  list.innerHTML = transactions.map((tx) => {
    const meta = transactionMeta(tx.kind);
    const positive = Number(tx.amount) >= 0;
    return `
      <div class="activity-row">
        <span class="activity-icon ${meta.tone === "green" ? "activity-icon--green" : meta.tone === "gold" ? "activity-icon--gold" : ""}">
          <svg class="icon"><use href="#i-${meta.icon}"></use></svg>
        </span>
        <div class="activity-copy">
          <strong>${esc(meta.label)}</strong>
          <small>${esc(tx.note || formatDateTime(tx.created_at))}</small>
        </div>
        <span class="activity-amount ${positive ? "is-plus" : "is-minus"}">${positive ? "+" : "−"} ${formatTaka(Math.abs(tx.amount))}</span>
      </div>
    `;
  }).join("");
}

async function loadDashboard() {
  if (!state.user || state.user.role === "admin") return;
  if (app.dashboardLoading) return;
  app.dashboardLoading = true;
  try {
    const data = await api("/api/dashboard");
    if (data.user) updateUser(data.user);
    const stats = data.stats || {};
    const pending = $("#dash-pending");
    const completed = $("#dash-active-plans");
    if (pending) pending.textContent = formatNumber(stats.pending_orders || 0);
    if (completed) completed.textContent = formatNumber(stats.completed_orders || 0);
    renderOrders(data.orders || []);
    renderTransactions(data.transactions || []);
    app.dashboardLoadedFor = state.user?.id || null;
    const now = new Date();
    const date = $("#dash-date");
    if (date) {
      date.textContent = now
        .toLocaleDateString("en-GB", { weekday: "short", day: "2-digit", month: "short" })
        .toUpperCase();
    }
    const year = $("#dash-year");
    if (year) year.textContent = String(now.getFullYear());
  } catch (error) {
    if (error.status !== 401) toast(error.message, "error", "Deck offline");
  } finally {
    app.dashboardLoading = false;
  }
}

async function redeemCoupon(event) {
  event.preventDefault();
  const input = $("#redeem-code");
  const button = $("#redeem-btn");
  const message = $("#redeem-message");
  const code = String(input?.value || "").trim();
  setFormMessage(message, "");
  if (!code) {
    setFormMessage(message, "Enter a coupon code to unlock.");
    input?.focus();
    return;
  }
  setButtonBusy(button, true);
  try {
    const data = await api("/api/coupons/redeem", {
      method: "POST",
      body: { code },
    });
    updateUser(data.user);
    setFormMessage(message, data.message || `৳${formatNumber(data.amount)} added to your wallet.`, "success");
    if (input) input.value = "";
    toast(data.message || "Coupon redeemed.", "success", "Balance unlocked");
    await loadDashboard();
  } catch (error) {
    setFormMessage(message, error.message);
  } finally {
    setButtonBusy(button, false);
  }
}

async function cancelOrder(orderId) {
  const confirmed = await confirmAction({
    title: "Cancel this request?",
    message: "The full amount goes back to your wallet immediately. This cannot be undone.",
    confirmLabel: "Cancel & refund",
    danger: true,
    icon: "refresh",
  });
  if (!confirmed) return;
  try {
    const data = await api(`/api/orders/${orderId}/cancel`, { method: "POST" });
    if (data.user) updateUser(data.user);
    toast("Order cancelled. The full amount is back in your wallet.", "success", "Refund issued");
    await loadDashboard();
  } catch (error) {
    toast(error.message, "error", "Could not cancel");
  }
}

async function buyPlan(planId) {
  const plan = state.plans.find((entry) => Number(entry.id) === Number(planId));
  if (!plan) return;

  if (!state.user) {
    app.pendingRoute = "dashboard";
    openAuth("signin");
    return;
  }
  if (state.user.role === "admin") {
    navigate("admin");
    openAdminTab("plans");
    return;
  }
  const balance = Number(state.user.balance || 0);
  const price = Number(plan.price || 0);
  if (balance < price) {
    toast(
      `Your wallet is ৳${formatNumber(price - balance)} short. Redeem a coupon or ask the desk for a top-up.`,
      "error",
      "Balance too low"
    );
    window.open(state.config.telegram_url, "_blank", "noopener,noreferrer");
    return;
  }

  const confirmed = await confirmAction({
    title: `Order ${plan.bot_count} GLORY accounts?`,
    message: `${formatTaka(price)} will be deducted from your wallet and held until an admin approves the request. Rejections are refunded in full.`,
    confirmLabel: "Confirm & pay",
    icon: "bolt",
  });
  if (!confirmed) return;

  try {
    const data = await api("/api/orders", {
      method: "POST",
      body: { plan_id: Number(plan.id) },
    });
    if (data.user) updateUser(data.user);
    showOrderDialog(data.order);
    if (state.view === "dashboard") loadDashboard();
    toast("Order logged. Send the order number on Telegram for activation.", "success", "Signal sent");
  } catch (error) {
    toast(error.message, "error", "Order blocked");
    if (error.status === 401) openAuth("signin");
  }
}

function bindMemberDeck() {
  $("#redeem-form")?.addEventListener("submit", redeemCoupon);
  $("#auth-tab-signin")?.addEventListener("click", () => setAuthMode("signin"));
  $("#auth-tab-signup")?.addEventListener("click", () => setAuthMode("signup"));
  $("#signin-form")?.addEventListener("submit", signIn);
  $("#signup-form")?.addEventListener("submit", signUp);

  document.addEventListener("click", (event) => {
    const buy = event.target.closest("[data-buy-plan]");
    if (buy) {
      event.preventDefault();
      buyPlan(buy.dataset.buyPlan);
      return;
    }
    const cancel = event.target.closest("[data-cancel-order]");
    if (cancel) {
      event.preventDefault();
      cancelOrder(cancel.dataset.cancelOrder);
    }
  });
}

/* --------------------------------------------------------------------------
   Boot
   -------------------------------------------------------------------------- */

async function boot() {
  document.body.classList.add("js-reveal");
  bindShell();
  bindMemberDeck();
  initAdmin();
  observeReveals();

  const initial = parseRoute();
  try {
    await refreshSession();
  } catch {
    // The storefront still works read-only if the session endpoint is offline.
  }

  onUnauthorized(() => {
    const wasMember = Boolean(state.user);
    state.user = null;
    applyUserUI();
    resetAdmin();
    if (state.view === "dashboard" || state.view === "admin") {
      navigate("home", { replace: true });
    }
    if (wasMember) toast("Your session expired. Sign in again to continue.", "error", "Session closed");
  });

  if (initial === "admin") {
    if (state.user?.role === "admin") {
      initAdmin();
      await refreshAdmin();
      showView("admin");
      window.history.replaceState({ route: "admin" }, "", "/admin");
    } else {
      showView("home");
      window.history.replaceState({ route: "home" }, "", "/");
      toast("Sign in with an admin account to open the command center.", "error", "Access denied");
      if (!state.user) openAuth("signin");
    }
  } else if (initial === "dashboard") {
    if (state.user && state.user.role !== "admin") {
      showView("dashboard");
      await loadDashboard();
    } else if (state.user?.role === "admin") {
      navigate("admin", { replace: true });
    } else {
      app.pendingRoute = "dashboard";
      showView("home");
      window.history.replaceState({ route: "home" }, "", "/");
      openAuth("signin");
    }
  } else {
    showView("home");
  }

  applyUserUI();
}

if (document.readyState === "loading") {
  document.addEventListener("DOMContentLoaded", boot);
} else {
  boot();
}

// Confirm dialog needs to resolve false for Escape and backdrop dismissal.
const confirmDialog = $("#confirm-dialog");
confirmDialog?.addEventListener("cancel", () => cancelConfirmFromClose());
confirmDialog?.addEventListener("close", () => cancelConfirmFromClose());
$("#confirm-cancel")?.addEventListener("click", () => settleConfirm(false));
$("#confirm-ok")?.addEventListener("click", () => settleConfirm(true));
