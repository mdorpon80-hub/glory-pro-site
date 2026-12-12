"""GLORY PRO — premium squad-access storefront and admin console.

A small, self-contained Flask application with a SQLite wallet, coupons,
plan orders and an admin panel. No external services are required.
"""

from __future__ import annotations

import hmac
import os
import re
import secrets
import sqlite3
import threading
import time
from contextlib import contextmanager
from datetime import date, datetime, timedelta, timezone
from functools import wraps
from pathlib import Path
from typing import Any, Iterator
from urllib.parse import urlparse

from flask import Flask, g, jsonify, render_template, request, session
from werkzeug.middleware.proxy_fix import ProxyFix
from werkzeug.security import check_password_hash, generate_password_hash

BASE_DIR = Path(__file__).resolve().parent
INSTANCE_DIR = BASE_DIR / "instance"
DEFAULT_DATABASE = INSTANCE_DIR / "glory.db"
SCHEMA_FILE = BASE_DIR / "schema.sql"

USERNAME_RE = re.compile(r"^[A-Za-z0-9_]{3,20}$")
COUPON_RE = re.compile(r"^[A-Z0-9][A-Z0-9_-]{3,31}$")
PASSWORD_METHOD = "pbkdf2:sha256:260000"

# A known hash used to keep failed-login timing closer to successful ones.
DUMMY_HASH = generate_password_hash("glory-pro-invalid-password", method=PASSWORD_METHOD)

PLAN_SEED = (
    {
        "slug": "4bot",
        "name": "4 BOT",
        "bot_count": 4,
        "price": 30,
        "days": 30,
        "tagline": "Clean entry. Tight squad.",
        "is_popular": 0,
    },
    {
        "slug": "8bot",
        "name": "8 BOT",
        "bot_count": 8,
        "price": 60,
        "days": 30,
        "tagline": "The balanced meta.",
        "is_popular": 1,
    },
    {
        "slug": "12bot",
        "name": "12 BOT",
        "bot_count": 12,
        "price": 90,
        "days": 30,
        "tagline": "Full lobby pressure.",
        "is_popular": 0,
    },
)

DEFAULT_TELEGRAM = "https://t.me/HG_CHEAT_VIP"

# Placeholder prices shipped by earlier builds. On startup these are moved to
# the current PLAN_SEED values so existing databases do not stay on old prices.
LEGACY_PLAN_PRICES = {"4bot": 499, "8bot": 899, "12bot": 1299}


# ---------------------------------------------------------------------------
# Small helpers
# ---------------------------------------------------------------------------

def _env_bool(name: str, default: bool = False) -> bool:
    raw = os.environ.get(name)
    if raw is None:
        return default
    return raw.strip().lower() in {"1", "true", "yes", "on"}


def _safe_telegram_url(raw: str) -> str:
    raw = (raw or "").strip()
    try:
        parsed = urlparse(raw)
    except ValueError:
        return DEFAULT_TELEGRAM
    if parsed.scheme != "https" or not parsed.netloc:
        return DEFAULT_TELEGRAM
    return raw


def _atomic_secret(path: Path) -> str:
    try:
        existing = path.read_text(encoding="utf-8").strip()
        if len(existing) >= 32:
            return existing
    except OSError:
        pass
    path.parent.mkdir(parents=True, exist_ok=True)
    value = secrets.token_hex(32)
    path.write_text(value, encoding="utf-8")
    try:
        path.chmod(0o600)
    except OSError:
        pass
    return value


def _secret_key() -> str:
    configured = os.environ.get("SECRET_KEY", "").strip()
    if configured:
        return configured
    secret_path = Path(os.environ.get("SECRET_FILE", str(INSTANCE_DIR / ".secret_key")))
    return _atomic_secret(secret_path)


def _utc_today() -> date:
    return datetime.now(timezone.utc).date()


def _parse_int(value: Any, minimum: int | None = None, maximum: int | None = None) -> int | None:
    if isinstance(value, bool):
        return None
    if isinstance(value, str):
        value = value.strip().replace(",", "").replace("৳", "")
        if not value:
            return None
    try:
        number = int(value)
    except (TypeError, ValueError):
        return None
    if minimum is not None and number < minimum:
        return None
    if maximum is not None and number > maximum:
        return None
    return number


def _json_dict() -> dict[str, Any]:
    data = request.get_json(silent=True)
    return data if isinstance(data, dict) else {}


def _api_error(message: str, status: int = 400, **extra: Any):
    payload = {"error": message}
    payload.update(extra)
    return jsonify(payload), status


# ---------------------------------------------------------------------------
# Database
# ---------------------------------------------------------------------------

@contextmanager
def transaction(db: sqlite3.Connection, immediate: bool = False) -> Iterator[None]:
    db.execute("BEGIN IMMEDIATE" if immediate else "BEGIN")
    try:
        yield
    except Exception:
        db.execute("ROLLBACK")
        raise
    else:
        db.execute("COMMIT")


def _connect(path: str) -> sqlite3.Connection:
    db = sqlite3.connect(path, timeout=20, isolation_level=None)
    db.row_factory = sqlite3.Row
    db.execute("PRAGMA foreign_keys = ON")
    db.execute("PRAGMA busy_timeout = 8000")
    return db


def _seed_database(app: Flask) -> None:
    database_path = Path(app.config["DATABASE"])
    database_path.parent.mkdir(parents=True, exist_ok=True)
    schema = Path(app.config["SCHEMA_FILE"]).read_text(encoding="utf-8")
    db = _connect(str(database_path))
    try:
        db.execute("PRAGMA journal_mode = WAL")
        db.execute("PRAGMA synchronous = NORMAL")
        db.executescript(schema)

        for plan in PLAN_SEED:
            db.execute(
                """
                INSERT OR IGNORE INTO plans
                    (slug, name, bot_count, price, days, tagline, is_popular, is_active)
                VALUES (?, ?, ?, ?, ?, ?, ?, 1)
                """,
                (
                    plan["slug"],
                    plan["name"],
                    plan["bot_count"],
                    plan["price"],
                    plan["days"],
                    plan["tagline"],
                    plan["is_popular"],
                ),
            )

        for plan in PLAN_SEED:
            legacy_price = LEGACY_PLAN_PRICES.get(plan["slug"])
            if legacy_price is None or legacy_price == plan["price"]:
                continue
            db.execute(
                "UPDATE plans SET price = ? WHERE slug = ? AND price = ?",
                (plan["price"], plan["slug"], legacy_price),
            )

        has_admin = db.execute("SELECT 1 FROM users WHERE role = 'admin' LIMIT 1").fetchone()
        if not has_admin:
            admin_username = str(app.config["ADMIN_USERNAME"]).strip() or "NOBITA"
            admin_password = str(app.config["ADMIN_PASSWORD"])
            password_hash = generate_password_hash(admin_password, method=PASSWORD_METHOD)
            existing = db.execute(
                "SELECT id FROM users WHERE username = ? COLLATE NOCASE", (admin_username,)
            ).fetchone()
            if existing:
                db.execute(
                    "UPDATE users SET role = 'admin', password_hash = ?, is_active = 1 WHERE id = ?",
                    (password_hash, existing["id"]),
                )
            else:
                db.execute(
                    """
                    INSERT INTO users (username, password_hash, role, balance, is_active)
                    VALUES (?, ?, 'admin', 0, 1)
                    """,
                    (admin_username, password_hash),
                )
    finally:
        db.close()
    try:
        database_path.chmod(0o600)
    except OSError:
        pass


def get_db() -> sqlite3.Connection:
    if "db" not in g:
        g.db = _connect(str(request_app_config("DATABASE")))
    return g.db


def request_app_config(key: str) -> Any:
    # Kept as a tiny indirection so get_db stays easy to test.
    from flask import current_app

    return current_app.config[key]


def close_db(_exc: BaseException | None = None) -> None:
    db = g.pop("db", None)
    if db is not None:
        db.close()


# ---------------------------------------------------------------------------
# Serializers
# ---------------------------------------------------------------------------

def user_payload(row: sqlite3.Row | None) -> dict[str, Any] | None:
    if row is None:
        return None
    return {
        "id": row["id"],
        "username": row["username"],
        "role": row["role"],
        "balance": row["balance"],
        "is_unlimited": row["role"] == "admin",
        "is_active": bool(row["is_active"]),
        "created_at": row["created_at"],
        "last_login_at": row["last_login_at"],
    }


def plan_payload(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "slug": row["slug"],
        "name": row["name"],
        "bot_count": row["bot_count"],
        "price": row["price"],
        "days": row["days"],
        "tagline": row["tagline"],
        "is_popular": bool(row["is_popular"]),
        "is_active": bool(row["is_active"]),
    }


def order_payload(row: sqlite3.Row) -> dict[str, Any]:
    data = {
        "id": row["id"],
        "amount": row["amount"],
        "status": row["status"],
        "created_at": row["created_at"],
        "updated_at": row["updated_at"],
        "plan_name": row["plan_name"] if "plan_name" in row.keys() else None,
        "bot_count": row["bot_count"] if "bot_count" in row.keys() else None,
        "username": row["username"] if "username" in row.keys() else None,
    }
    return data


def transaction_payload(row: sqlite3.Row) -> dict[str, Any]:
    return {
        "id": row["id"],
        "amount": row["amount"],
        "kind": row["kind"],
        "note": row["note"],
        "created_at": row["created_at"],
    }


def coupon_payload(row: sqlite3.Row) -> dict[str, Any]:
    today = _utc_today().isoformat()
    if not row["is_active"]:
        status = "disabled"
    elif row["expires_at"] and row["expires_at"] < today:
        status = "expired"
    elif row["max_uses"] > 0 and row["used_count"] >= row["max_uses"]:
        status = "exhausted"
    else:
        status = "active"
    return {
        "id": row["id"],
        "code": row["code"],
        "amount": row["amount"],
        "max_uses": row["max_uses"],
        "used_count": row["used_count"],
        "expires_at": row["expires_at"],
        "is_active": bool(row["is_active"]),
        "status": status,
        "created_at": row["created_at"],
    }


# ---------------------------------------------------------------------------
# Application factory
# ---------------------------------------------------------------------------

def create_app(test_config: dict[str, Any] | None = None) -> Flask:
    app = Flask(__name__)
    app.wsgi_app = ProxyFix(app.wsgi_app, x_for=1, x_proto=1, x_host=1)
    app.config.from_mapping(
        SECRET_KEY=_secret_key(),
        DATABASE=os.environ.get("DATABASE_PATH", str(DEFAULT_DATABASE)),
        SCHEMA_FILE=str(SCHEMA_FILE),
        SESSION_COOKIE_NAME="glory_session",
        SESSION_COOKIE_HTTPONLY=True,
        SESSION_COOKIE_SAMESITE="Lax",
        SESSION_COOKIE_SECURE=_env_bool("COOKIE_SECURE", bool(os.environ.get("RENDER"))),
        PERMANENT_SESSION_LIFETIME=timedelta(days=14),
        ADMIN_USERNAME=os.environ.get("ADMIN_USER", "NOBITA"),
        ADMIN_PASSWORD=os.environ.get("ADMIN_PASSWORD", "NBA"),
        TELEGRAM_URL=_safe_telegram_url(os.environ.get("TELEGRAM_URL", DEFAULT_TELEGRAM)),
        LOGIN_RATE_LIMIT=8,
        LOGIN_RATE_WINDOW=600,
        MAX_CONTENT_LENGTH=64 * 1024,
        JSON_SORT_KEYS=False,
    )
    if test_config:
        app.config.update(test_config)

    app.teardown_appcontext(close_db)
    _seed_database(app)

    attempts: dict[str, list[float]] = {}
    attempts_lock = threading.Lock()

    def rate_limited(bucket: str, key: str, limit: int, window: int) -> bool:
        now = time.monotonic()
        composite = f"{bucket}:{key}"
        with attempts_lock:
            rows = [ts for ts in attempts.get(composite, []) if now - ts < window]
            if len(rows) >= limit:
                attempts[composite] = rows
                return True
            rows.append(now)
            attempts[composite] = rows
        return False

    def clear_rate_limit(bucket: str, key: str) -> None:
        with attempts_lock:
            attempts.pop(f"{bucket}:{key}", None)

    def ensure_csrf() -> str:
        token = session.get("csrf")
        if not token:
            token = secrets.token_urlsafe(32)
            session["csrf"] = token
        session.permanent = True
        return token

    def fresh_session(user_row: sqlite3.Row) -> None:
        session.clear()
        session["uid"] = user_row["id"]
        session["csrf"] = secrets.token_urlsafe(32)
        session.permanent = True

    def active_plans() -> list[dict[str, Any]]:
        rows = get_db().execute(
            "SELECT * FROM plans WHERE is_active = 1 ORDER BY bot_count ASC, id ASC"
        ).fetchall()
        return [plan_payload(row) for row in rows]

    def session_payload(user_row: sqlite3.Row | None) -> dict[str, Any]:
        return {
            "user": user_payload(user_row),
            "csrf": ensure_csrf(),
            "plans": active_plans(),
            "config": {
                "telegram_url": app.config["TELEGRAM_URL"],
                "brand": "GLORY PRO",
                "currency": "BDT",
            },
        }

    def current_user_row() -> sqlite3.Row | None:
        return g.get("user")

    # ----- request lifecycle -------------------------------------------------

    @app.before_request
    def load_logged_in_user():
        if request.path.startswith("/static/"):
            return None
        g.user = None
        uid = session.get("uid")
        if not uid:
            return None
        db = get_db()
        row = db.execute("SELECT * FROM users WHERE id = ?", (uid,)).fetchone()
        if row is None or not row["is_active"]:
            session.clear()
            return None
        g.user = row
        return None

    @app.before_request
    def csrf_guard():
        if request.method not in {"POST", "PUT", "PATCH", "DELETE"}:
            return None
        if not request.path.startswith("/api/"):
            return None
        expected = session.get("csrf", "")
        supplied = request.headers.get("X-CSRF-Token", "")
        if not expected or not supplied or not hmac.compare_digest(expected, supplied):
            return _api_error("Security token expired. Please refresh and try again.", 403)
        return None

    @app.after_request
    def security_headers(response):
        response.headers.setdefault("X-Content-Type-Options", "nosniff")
        response.headers.setdefault("X-Frame-Options", "DENY")
        response.headers.setdefault("Referrer-Policy", "strict-origin-when-cross-origin")
        response.headers.setdefault(
            "Permissions-Policy", "camera=(), microphone=(), geolocation=()"
        )
        response.headers.setdefault(
            "Content-Security-Policy",
            "default-src 'self'; "
            "script-src 'self'; "
            "style-src 'self' 'unsafe-inline' https://fonts.googleapis.com; "
            "font-src https://fonts.gstatic.com; "
            "img-src 'self' data:; "
            "connect-src 'self'; "
            "base-uri 'none'; form-action 'self'; frame-ancestors 'none'",
        )
        if request.is_secure:
            response.headers.setdefault(
                "Strict-Transport-Security", "max-age=31536000; includeSubDomains"
            )
        if request.path.startswith("/api/"):
            response.headers["Cache-Control"] = "no-store"
        elif request.path.startswith("/static/"):
            response.headers.setdefault("Cache-Control", "public, max-age=31536000, immutable")
        else:
            response.headers["Cache-Control"] = "no-store"
        return response

    def login_required(view):
        @wraps(view)
        def wrapped(*args, **kwargs):
            if not current_user_row():
                return _api_error("Please sign in first.", 401)
            return view(*args, **kwargs)

        return wrapped

    def admin_required(view):
        @wraps(view)
        def wrapped(*args, **kwargs):
            user = current_user_row()
            if user is None:
                return _api_error("Please sign in first.", 401)
            if user["role"] != "admin":
                return _api_error("Admin access only.", 403)
            return view(*args, **kwargs)

        return wrapped

    # ----- HTML --------------------------------------------------------------

    def render_page(route: str):
        return render_template(
            "index.html",
            initial_route=route,
            telegram_url=app.config["TELEGRAM_URL"],
            year=_utc_today().year,
        )

    @app.get("/")
    def home_page():
        return render_page("home")

    @app.get("/dashboard")
    def dashboard_page():
        return render_page("dashboard")

    @app.get("/admin")
    def admin_page():
        return render_page("admin")

    @app.get("/healthz")
    @app.get("/api/ping")
    def health():
        return jsonify({"ok": True, "service": "glory-pro"})

    # ----- Session / public --------------------------------------------------

    @app.get("/api/me")
    def api_me():
        return jsonify(session_payload(current_user_row()))

    @app.get("/api/plans")
    def api_plans():
        return jsonify({"plans": active_plans()})

    @app.post("/api/auth/login")
    def api_login():
        data = _json_dict()
        username = str(data.get("username", "")).strip()
        password = str(data.get("password", ""))
        ip = request.remote_addr or "unknown"
        if not username or not password:
            return _api_error("Enter your username and password.")
        if len(username) > 64 or len(password) > 256:
            return _api_error("Username or password is incorrect.", 401)
        if rate_limited("login", f"{ip}:{username.lower()}", app.config["LOGIN_RATE_LIMIT"], app.config["LOGIN_RATE_WINDOW"]):
            return _api_error("Too many attempts. Please wait a few minutes.", 429)

        db = get_db()
        row = db.execute(
            "SELECT * FROM users WHERE username = ? COLLATE NOCASE", (username,)
        ).fetchone()
        valid = check_password_hash(row["password_hash"] if row else DUMMY_HASH, password)
        if not row or not valid:
            return _api_error("Username or password is incorrect.", 401)
        if not row["is_active"]:
            return _api_error("This account is disabled. Contact support.", 403)

        clear_rate_limit("login", f"{ip}:{username.lower()}")
        db.execute(
            "UPDATE users SET last_login_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
            (row["id"],),
        )
        fresh_session(row)
        updated = db.execute("SELECT * FROM users WHERE id = ?", (row["id"],)).fetchone()
        return jsonify(session_payload(updated))

    @app.post("/api/auth/signup")
    def api_signup():
        data = _json_dict()
        username = str(data.get("username", "")).strip()
        password = str(data.get("password", ""))
        ip = request.remote_addr or "unknown"

        if not USERNAME_RE.fullmatch(username):
            return _api_error("Username must be 3–20 letters, numbers or underscores.")
        if len(password) < 6:
            return _api_error("Password must be at least 6 characters.")
        if len(password) > 128:
            return _api_error("Password is too long.")
        if rate_limited("signup", ip, 12, 3600):
            return _api_error("Too many sign-ups from this address. Try later.", 429)

        password_hash = generate_password_hash(password, method=PASSWORD_METHOD)
        db = get_db()
        try:
            with transaction(db, immediate=True):
                cur = db.execute(
                    """
                    INSERT INTO users (username, password_hash, role, balance, is_active)
                    VALUES (?, ?, 'user', 0, 1)
                    """,
                    (username, password_hash),
                )
                user_id = cur.lastrowid
        except sqlite3.IntegrityError:
            return _api_error("That username is already taken.", 409)

        row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        fresh_session(row)
        return jsonify(session_payload(row)), 201

    @app.post("/api/auth/logout")
    def api_logout():
        session.clear()
        token = ensure_csrf()
        return jsonify({"ok": True, "csrf": token})

    # ----- User dashboard ----------------------------------------------------

    @app.get("/api/dashboard")
    @login_required
    def api_dashboard():
        user = current_user_row()
        if user["role"] == "admin":
            return _api_error("Use the admin console.", 400)
        db = get_db()
        orders = db.execute(
            """
            SELECT o.*, p.name AS plan_name, p.bot_count AS bot_count
            FROM orders o JOIN plans p ON p.id = o.plan_id
            WHERE o.user_id = ? ORDER BY o.id DESC LIMIT 25
            """,
            (user["id"],),
        ).fetchall()
        transactions = db.execute(
            "SELECT * FROM transactions WHERE user_id = ? ORDER BY id DESC LIMIT 30",
            (user["id"],),
        ).fetchall()
        counts = db.execute(
            """
            SELECT
                COUNT(*) AS total,
                SUM(CASE WHEN status = 'pending' THEN 1 ELSE 0 END) AS pending,
                SUM(CASE WHEN status = 'completed' THEN 1 ELSE 0 END) AS completed
            FROM orders WHERE user_id = ?
            """,
            (user["id"],),
        ).fetchone()
        fresh = db.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
        return jsonify(
            {
                "user": user_payload(fresh),
                "orders": [order_payload(row) for row in orders],
                "transactions": [transaction_payload(row) for row in transactions],
                "stats": {
                    "total_orders": int(counts["total"] or 0),
                    "pending_orders": int(counts["pending"] or 0),
                    "completed_orders": int(counts["completed"] or 0),
                },
            }
        )

    @app.post("/api/coupons/redeem")
    @login_required
    def api_redeem_coupon():
        user = current_user_row()
        if user["role"] == "admin":
            return _api_error("The admin wallet is unlimited — no coupon needed.", 400)
        data = _json_dict()
        code = str(data.get("code", "")).strip().upper()
        if not code or len(code) > 40:
            return _api_error("Enter a coupon code.")

        db = get_db()
        today = _utc_today().isoformat()
        try:
            with transaction(db, immediate=True):
                coupon = db.execute(
                    "SELECT * FROM coupons WHERE code = ? COLLATE NOCASE", (code,)
                ).fetchone()
                if coupon is None or not coupon["is_active"]:
                    raise ValueError("This coupon is not valid.")
                if coupon["expires_at"] and coupon["expires_at"] < today:
                    raise ValueError("This coupon has expired.")
                if coupon["max_uses"] > 0 and coupon["used_count"] >= coupon["max_uses"]:
                    raise ValueError("This coupon has reached its limit.")
                already = db.execute(
                    "SELECT 1 FROM redemptions WHERE coupon_id = ? AND user_id = ?",
                    (coupon["id"], user["id"]),
                ).fetchone()
                if already:
                    raise ValueError("You already redeemed this coupon.")
                db.execute(
                    "INSERT INTO redemptions (coupon_id, user_id, amount) VALUES (?, ?, ?)",
                    (coupon["id"], user["id"], coupon["amount"]),
                )
                db.execute(
                    "UPDATE coupons SET used_count = used_count + 1 WHERE id = ?",
                    (coupon["id"],),
                )
                db.execute(
                    "UPDATE users SET balance = balance + ? WHERE id = ?",
                    (coupon["amount"], user["id"]),
                )
                db.execute(
                    """
                    INSERT INTO transactions (user_id, amount, kind, note)
                    VALUES (?, ?, 'coupon', ?)
                    """,
                    (user["id"], coupon["amount"], f"Coupon {coupon['code']}"),
                )
        except ValueError as exc:
            return _api_error(str(exc))
        except sqlite3.IntegrityError:
            return _api_error("You already redeemed this coupon.")

        fresh = db.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
        return jsonify(
            {
                "ok": True,
                "amount": coupon["amount"],
                "balance": fresh["balance"],
                "user": user_payload(fresh),
                "message": f"৳{coupon['amount']:,} added to your wallet.",
            }
        )

    @app.post("/api/orders")
    @login_required
    def api_create_order():
        user = current_user_row()
        if user["role"] == "admin":
            return _api_error("The admin account does not need a plan.", 400)
        data = _json_dict()
        plan_id = _parse_int(data.get("plan_id"), 1)
        if plan_id is None:
            return _api_error("Choose a valid plan.")

        db = get_db()
        try:
            with transaction(db, immediate=True):
                plan = db.execute(
                    "SELECT * FROM plans WHERE id = ? AND is_active = 1", (plan_id,)
                ).fetchone()
                if plan is None:
                    raise ValueError("This plan is not available.")
                existing = db.execute(
                    """
                    SELECT id FROM orders
                    WHERE user_id = ? AND plan_id = ? AND status = 'pending'
                    LIMIT 1
                    """,
                    (user["id"], plan_id),
                ).fetchone()
                if existing:
                    raise ValueError("You already have a pending request for this plan.")
                changed = db.execute(
                    "UPDATE users SET balance = balance - ? WHERE id = ? AND balance >= ?",
                    (plan["price"], user["id"], plan["price"]),
                )
                if changed.rowcount != 1:
                    raise ValueError("Your wallet balance is too low. Redeem a coupon or top up.")
                cur = db.execute(
                    "INSERT INTO orders (user_id, plan_id, amount, status) VALUES (?, ?, ?, 'pending')",
                    (user["id"], plan_id, plan["price"]),
                )
                order_id = cur.lastrowid
                db.execute(
                    """
                    INSERT INTO transactions (user_id, amount, kind, note)
                    VALUES (?, ?, 'purchase', ?)
                    """,
                    (user["id"], -plan["price"], f"{plan['name']} plan · order #{order_id}"),
                )
        except ValueError as exc:
            return _api_error(str(exc))

        fresh = db.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
        order = db.execute(
            """
            SELECT o.*, p.name AS plan_name, p.bot_count AS bot_count
            FROM orders o JOIN plans p ON p.id = o.plan_id WHERE o.id = ?
            """,
            (order_id,),
        ).fetchone()
        return jsonify({"ok": True, "user": user_payload(fresh), "order": order_payload(order)}), 201

    @app.post("/api/orders/<int:order_id>/cancel")
    @login_required
    def api_cancel_order(order_id: int):
        user = current_user_row()
        db = get_db()
        try:
            with transaction(db, immediate=True):
                order = db.execute(
                    "SELECT * FROM orders WHERE id = ? AND user_id = ?", (order_id, user["id"])
                ).fetchone()
                if order is None:
                    raise ValueError("Order not found.")
                if order["status"] != "pending":
                    raise ValueError("Only pending orders can be cancelled.")
                db.execute(
                    "UPDATE orders SET status = 'rejected', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
                    (order_id,),
                )
                db.execute(
                    "UPDATE users SET balance = balance + ? WHERE id = ?",
                    (order["amount"], user["id"]),
                )
                db.execute(
                    """
                    INSERT INTO transactions (user_id, amount, kind, note)
                    VALUES (?, ?, 'refund', ?)
                    """,
                    (user["id"], order["amount"], f"Refund · order #{order_id}"),
                )
        except ValueError as exc:
            return _api_error(str(exc))
        fresh = db.execute("SELECT * FROM users WHERE id = ?", (user["id"],)).fetchone()
        return jsonify({"ok": True, "user": user_payload(fresh), "status": "rejected"})

    # ----- Admin overview ----------------------------------------------------

    @app.get("/api/admin/overview")
    @admin_required
    def api_admin_overview():
        db = get_db()
        stats = {
            "total_users": db.execute(
                "SELECT COUNT(*) FROM users WHERE role = 'user'"
            ).fetchone()[0],
            "total_balance": db.execute(
                "SELECT COALESCE(SUM(balance), 0) FROM users WHERE role = 'user'"
            ).fetchone()[0],
            "pending_orders": db.execute(
                "SELECT COUNT(*) FROM orders WHERE status = 'pending'"
            ).fetchone()[0],
            "revenue": db.execute(
                "SELECT COALESCE(SUM(amount), 0) FROM orders WHERE status = 'completed'"
            ).fetchone()[0],
            "active_coupons": db.execute(
                """
                SELECT COUNT(*) FROM coupons
                WHERE is_active = 1
                  AND (expires_at IS NULL OR expires_at >= date('now'))
                  AND (max_uses = 0 OR used_count < max_uses)
                """
            ).fetchone()[0],
        }
        recent_orders = db.execute(
            """
            SELECT o.*, u.username AS username, p.name AS plan_name, p.bot_count AS bot_count
            FROM orders o JOIN users u ON u.id = o.user_id JOIN plans p ON p.id = o.plan_id
            ORDER BY o.id DESC LIMIT 7
            """
        ).fetchall()
        recent_users = db.execute(
            "SELECT * FROM users WHERE role = 'user' ORDER BY id DESC LIMIT 6"
        ).fetchall()
        return jsonify(
            {
                "stats": stats,
                "recent_orders": [order_payload(row) for row in recent_orders],
                "recent_users": [user_payload(row) for row in recent_users],
            }
        )

    # ----- Admin users -------------------------------------------------------

    @app.get("/api/admin/users")
    @admin_required
    def api_admin_users():
        q = str(request.args.get("q", "")).strip()[:50]
        db = get_db()
        params: list[Any] = []
        clause = ""
        if q:
            clause = "WHERE username LIKE ?"
            params.append(f"%{q}%")
        rows = db.execute(
            f"""
            SELECT * FROM users {clause}
            ORDER BY CASE role WHEN 'admin' THEN 0 ELSE 1 END, id DESC
            LIMIT 300
            """,
            params,
        ).fetchall()
        return jsonify({"users": [user_payload(row) for row in rows]})

    @app.post("/api/admin/users")
    @admin_required
    def api_admin_create_user():
        data = _json_dict()
        username = str(data.get("username", "")).strip()
        password = str(data.get("password", ""))
        initial_balance = _parse_int(data.get("initial_balance", 0), 0, 10_000_000) or 0
        if not USERNAME_RE.fullmatch(username):
            return _api_error("Username must be 3–20 letters, numbers or underscores.")
        if len(password) < 6:
            return _api_error("Password must be at least 6 characters.")
        password_hash = generate_password_hash(password, method=PASSWORD_METHOD)
        db = get_db()
        try:
            with transaction(db, immediate=True):
                cur = db.execute(
                    """
                    INSERT INTO users (username, password_hash, role, balance, is_active)
                    VALUES (?, ?, 'user', ?, 1)
                    """,
                    (username, password_hash, initial_balance),
                )
                user_id = cur.lastrowid
                if initial_balance:
                    db.execute(
                        """
                        INSERT INTO transactions (user_id, amount, kind, note)
                        VALUES (?, ?, 'admin_credit', 'Opening balance')
                        """,
                        (user_id, initial_balance),
                    )
        except sqlite3.IntegrityError:
            return _api_error("That username is already taken.", 409)
        row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return jsonify({"ok": True, "user": user_payload(row)}), 201

    @app.post("/api/admin/users/<int:user_id>/balance")
    @admin_required
    def api_admin_adjust_balance(user_id: int):
        data = _json_dict()
        amount = _parse_int(data.get("amount"), -10_000_000, 10_000_000)
        note = str(data.get("note", "")).strip()[:120]
        if amount is None or amount == 0:
            return _api_error("Enter a non-zero amount (use minus to deduct).")
        db = get_db()
        try:
            with transaction(db, immediate=True):
                user = db.execute(
                    "SELECT * FROM users WHERE id = ? AND role = 'user'", (user_id,)
                ).fetchone()
                if user is None:
                    raise ValueError("User not found.")
                if user["balance"] + amount < 0:
                    raise ValueError("That deduction is larger than the user's balance.")
                db.execute(
                    "UPDATE users SET balance = balance + ? WHERE id = ?", (amount, user_id)
                )
                db.execute(
                    """
                    INSERT INTO transactions (user_id, amount, kind, note)
                    VALUES (?, ?, ?, ?)
                    """,
                    (
                        user_id,
                        amount,
                        "admin_credit" if amount > 0 else "admin_debit",
                        note or "Admin adjustment",
                    ),
                )
        except ValueError as exc:
            return _api_error(str(exc))
        row = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return jsonify({"ok": True, "user": user_payload(row)})

    @app.post("/api/admin/users/<int:user_id>/toggle")
    @admin_required
    def api_admin_toggle_user(user_id: int):
        db = get_db()
        with transaction(db, immediate=True):
            user = db.execute(
                "SELECT * FROM users WHERE id = ? AND role = 'user'", (user_id,)
            ).fetchone()
            if user is None:
                return _api_error("User not found.", 404)
            db.execute(
                "UPDATE users SET is_active = ? WHERE id = ?",
                (0 if user["is_active"] else 1, user_id),
            )
            updated = db.execute("SELECT * FROM users WHERE id = ?", (user_id,)).fetchone()
        return jsonify({"ok": True, "user": user_payload(updated)})

    # ----- Admin coupons -----------------------------------------------------

    def new_coupon_code() -> str:
        alphabet = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789"
        return "GLORY-" + "".join(secrets.choice(alphabet) for _ in range(6))

    @app.get("/api/admin/coupons")
    @admin_required
    def api_admin_coupons():
        rows = get_db().execute("SELECT * FROM coupons ORDER BY id DESC LIMIT 300").fetchall()
        return jsonify({"coupons": [coupon_payload(row) for row in rows]})

    @app.post("/api/admin/coupons")
    @admin_required
    def api_admin_create_coupon():
        data = _json_dict()
        raw_code = str(data.get("code", "")).strip().upper()
        amount = _parse_int(data.get("amount"), 1, 1_000_000)
        max_uses = _parse_int(data.get("max_uses", 0), 0, 1_000_000)
        raw_expiry = str(data.get("expires_at", "")).strip()
        if amount is None:
            return _api_error("Coupon amount must be between ৳1 and ৳1,000,000.")
        if max_uses is None:
            return _api_error("Use limit must be 0 (unlimited) or a positive number.")
        if raw_code:
            if not COUPON_RE.fullmatch(raw_code):
                return _api_error("Code must be 4–32 characters: A–Z, 0–9, _ or -.")
            code = raw_code
        else:
            code = new_coupon_code()
        expires_at = None
        if raw_expiry:
            try:
                parsed = date.fromisoformat(raw_expiry)
            except ValueError:
                return _api_error("Expiry must be a valid date.")
            if parsed < _utc_today():
                return _api_error("Expiry cannot be in the past.")
            expires_at = parsed.isoformat()

        db = get_db()
        for _ in range(8):
            try:
                with transaction(db, immediate=True):
                    cur = db.execute(
                        """
                        INSERT INTO coupons (code, amount, max_uses, expires_at, is_active)
                        VALUES (?, ?, ?, ?, 1)
                        """,
                        (code, amount, max_uses, expires_at),
                    )
                    coupon_id = cur.lastrowid
                break
            except sqlite3.IntegrityError:
                if raw_code:
                    return _api_error("That coupon code already exists.", 409)
                code = new_coupon_code()
        else:
            return _api_error("Could not generate a unique coupon. Try again.", 500)
        row = db.execute("SELECT * FROM coupons WHERE id = ?", (coupon_id,)).fetchone()
        return jsonify({"ok": True, "coupon": coupon_payload(row)}), 201

    @app.post("/api/admin/coupons/<int:coupon_id>/toggle")
    @admin_required
    def api_admin_toggle_coupon(coupon_id: int):
        db = get_db()
        with transaction(db, immediate=True):
            coupon = db.execute("SELECT * FROM coupons WHERE id = ?", (coupon_id,)).fetchone()
            if coupon is None:
                return _api_error("Coupon not found.", 404)
            db.execute(
                "UPDATE coupons SET is_active = ? WHERE id = ?",
                (0 if coupon["is_active"] else 1, coupon_id),
            )
            updated = db.execute("SELECT * FROM coupons WHERE id = ?", (coupon_id,)).fetchone()
        return jsonify({"ok": True, "coupon": coupon_payload(updated)})

    # ----- Admin orders ------------------------------------------------------

    @app.get("/api/admin/orders")
    @admin_required
    def api_admin_orders():
        status = str(request.args.get("status", "")).strip().lower()
        db = get_db()
        params: list[Any] = []
        clause = ""
        if status in {"pending", "completed", "rejected"}:
            clause = "WHERE o.status = ?"
            params.append(status)
        rows = db.execute(
            f"""
            SELECT o.*, u.username AS username, p.name AS plan_name, p.bot_count AS bot_count
            FROM orders o JOIN users u ON u.id = o.user_id JOIN plans p ON p.id = o.plan_id
            {clause}
            ORDER BY o.id DESC LIMIT 300
            """,
            params,
        ).fetchall()
        return jsonify({"orders": [order_payload(row) for row in rows]})

    @app.post("/api/admin/orders/<int:order_id>/approve")
    @admin_required
    def api_admin_approve_order(order_id: int):
        db = get_db()
        with transaction(db, immediate=True):
            order = db.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
            if order is None:
                return _api_error("Order not found.", 404)
            if order["status"] != "pending":
                return _api_error("This order is no longer pending.")
            db.execute(
                "UPDATE orders SET status = 'completed', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
                (order_id,),
            )
        return jsonify({"ok": True, "status": "completed"})

    @app.post("/api/admin/orders/<int:order_id>/reject")
    @admin_required
    def api_admin_reject_order(order_id: int):
        db = get_db()
        try:
            with transaction(db, immediate=True):
                order = db.execute("SELECT * FROM orders WHERE id = ?", (order_id,)).fetchone()
                if order is None:
                    raise ValueError("Order not found.")
                if order["status"] != "pending":
                    raise ValueError("Only pending orders can be refunded.")
                db.execute(
                    "UPDATE orders SET status = 'rejected', updated_at = strftime('%Y-%m-%dT%H:%M:%fZ', 'now') WHERE id = ?",
                    (order_id,),
                )
                db.execute(
                    "UPDATE users SET balance = balance + ? WHERE id = ?",
                    (order["amount"], order["user_id"]),
                )
                db.execute(
                    """
                    INSERT INTO transactions (user_id, amount, kind, note)
                    VALUES (?, ?, 'refund', ?)
                    """,
                    (order["user_id"], order["amount"], f"Refund · order #{order_id}"),
                )
        except ValueError as exc:
            return _api_error(str(exc))
        return jsonify({"ok": True, "status": "rejected"})

    # ----- Admin plans / password -------------------------------------------

    @app.get("/api/admin/plans")
    @admin_required
    def api_admin_plans():
        rows = get_db().execute("SELECT * FROM plans ORDER BY bot_count ASC, id ASC").fetchall()
        return jsonify({"plans": [plan_payload(row) for row in rows]})

    @app.put("/api/admin/plans/<int:plan_id>")
    @admin_required
    def api_admin_update_plan(plan_id: int):
        data = _json_dict()
        db = get_db()
        plan = db.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        if plan is None:
            return _api_error("Plan not found.", 404)

        price = _parse_int(data.get("price", plan["price"]), 0, 10_000_000)
        days = _parse_int(data.get("days", plan["days"]), 1, 3650)
        tagline = str(data.get("tagline", plan["tagline"])).strip()[:160]
        is_popular = bool(data.get("is_popular", bool(plan["is_popular"])))
        is_active = bool(data.get("is_active", bool(plan["is_active"])))
        if price is None or days is None:
            return _api_error("Price must be 0–10,000,000 and duration 1–3650 days.")

        with transaction(db, immediate=True):
            if is_popular:
                db.execute("UPDATE plans SET is_popular = 0 WHERE id != ?", (plan_id,))
            db.execute(
                """
                UPDATE plans SET price = ?, days = ?, tagline = ?, is_popular = ?, is_active = ?
                WHERE id = ?
                """,
                (price, days, tagline, 1 if is_popular else 0, 1 if is_active else 0, plan_id),
            )
        updated = db.execute("SELECT * FROM plans WHERE id = ?", (plan_id,)).fetchone()
        return jsonify({"ok": True, "plan": plan_payload(updated)})

    @app.post("/api/admin/password")
    @admin_required
    def api_admin_password():
        data = _json_dict()
        current_password = str(data.get("current_password", ""))
        new_password = str(data.get("new_password", ""))
        if len(new_password) < 6:
            return _api_error("New password must be at least 6 characters.")
        admin = current_user_row()
        if not check_password_hash(admin["password_hash"], current_password):
            return _api_error("Current password is incorrect.", 403)
        db = get_db()
        db.execute(
            "UPDATE users SET password_hash = ? WHERE id = ?",
            (generate_password_hash(new_password, method=PASSWORD_METHOD), admin["id"]),
        )
        return jsonify({"ok": True, "message": "Admin password updated."})

    # ----- Errors ------------------------------------------------------------

    @app.errorhandler(404)
    def not_found(error):
        if request.path.startswith("/api/"):
            return _api_error("Not found.", 404)
        return render_page("home"), 404

    @app.errorhandler(405)
    def method_not_allowed(error):
        if request.path.startswith("/api/"):
            return _api_error("Method not allowed.", 405)
        return _api_error("Method not allowed.", 405)

    return app


app = create_app()


if __name__ == "__main__":
    port = int(os.environ.get("PORT", "5000"))
    debug = _env_bool("FLASK_DEBUG", False)
    app.run(host="0.0.0.0", port=port, debug=debug)
