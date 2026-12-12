"""Offline backend tests for the GLORY PRO Flask application.

Run from the project root:

    python -m unittest discover -s tests -v
"""

from __future__ import annotations

import atexit
import os
import shutil
import tempfile
import unittest
from pathlib import Path

# Keep the module-level default app from touching the real instance database.
_IMPORT_TMP = Path(tempfile.mkdtemp(prefix="glory-import-"))
atexit.register(shutil.rmtree, _IMPORT_TMP, True)
os.environ.setdefault("SECRET_KEY", "glory-pro-test-secret-key-0123456789")
os.environ["DATABASE_PATH"] = str(_IMPORT_TMP / "bootstrap.db")

from app import create_app  # noqa: E402


class GloryAppTestCase(unittest.TestCase):
    def setUp(self) -> None:
        self.tmp = Path(tempfile.mkdtemp(prefix="glory-test-"))
        self.database = self.tmp / "test.db"
        self.app = create_app(
            {
                "TESTING": True,
                "SECRET_KEY": "glory-pro-test-secret-key-0123456789",
                "DATABASE": str(self.database),
                "SESSION_COOKIE_SECURE": False,
                "LOGIN_RATE_LIMIT": 50,
            }
        )
        self.tokens: dict[int, str] = {}

    def tearDown(self) -> None:
        self.app = None
        shutil.rmtree(self.tmp, ignore_errors=True)

    # ----- helpers ---------------------------------------------------------

    def client(self, name: str = "default"):
        client = self.app.test_client()
        response = client.get("/api/me")
        self.assertEqual(response.status_code, 200)
        self.tokens[id(client)] = response.get_json()["csrf"]
        return client

    def csrf(self, client) -> str:
        return self.tokens[id(client)]

    def request(self, client, method: str, path: str, payload=None, csrf: bool = True):
        headers = {}
        if csrf:
            headers["X-CSRF-Token"] = self.csrf(client)
        response = client.open(path, method=method, json=payload, headers=headers)
        if response.is_json:
            data = response.get_json()
            if isinstance(data, dict) and data.get("csrf"):
                self.tokens[id(client)] = data["csrf"]
        return response

    def signup(self, client, username: str, password: str = "secret123"):
        response = self.request(
            client,
            "POST",
            "/api/auth/signup",
            {"username": username, "password": password},
        )
        self.assertEqual(response.status_code, 201, response.get_data(as_text=True))
        return response.get_json()

    def login(self, client, username: str, password: str, expected: int = 200):
        response = self.request(
            client,
            "POST",
            "/api/auth/login",
            {"username": username, "password": password},
        )
        self.assertEqual(response.status_code, expected, response.get_data(as_text=True))
        return response

    def admin_login(self, client):
        response = self.login(client, "NOBITA", "NBA")
        self.assertEqual(response.get_json()["user"]["role"], "admin")
        return response

    def create_coupon(self, client, code="GLORY-TEST", amount=500, max_uses=0, expires_at=""):
        response = self.request(
            client,
            "POST",
            "/api/admin/coupons",
            {"code": code, "amount": amount, "max_uses": max_uses, "expires_at": expires_at},
        )
        self.assertEqual(response.status_code, 201, response.get_data(as_text=True))
        return response.get_json()["coupon"]

    def get_balance(self, client) -> int:
        return self.request(client, "GET", "/api/me").get_json()["user"]["balance"]

    # ----- public ----------------------------------------------------------

    def test_pages_and_health_render(self):
        client = self.client()
        for path in ("/", "/dashboard", "/admin"):
            response = client.get(path)
            self.assertEqual(response.status_code, 200)
            self.assertIn(b"GLORY", response.data)
        self.assertEqual(client.get("/healthz").get_json()["ok"], True)
        plans = client.get("/api/plans").get_json()["plans"]
        self.assertEqual([plan["bot_count"] for plan in plans], [4, 8, 12])

    def test_csrf_and_auth_validation(self):
        client = self.client()
        response = client.post(
            "/api/auth/signup",
            json={"username": "nocsrf", "password": "secret123"},
        )
        self.assertEqual(response.status_code, 403)
        response = self.request(
            client, "POST", "/api/auth/signup", {"username": "x", "password": "123"}
        )
        self.assertEqual(response.status_code, 400)
        response = self.request(
            client,
            "POST",
            "/api/auth/signup",
            {"username": "good_name", "password": "short"},
        )
        self.assertEqual(response.status_code, 400)
        self.signup(client, "good_name")
        response = self.request(
            client,
            "POST",
            "/api/auth/signup",
            {"username": "good_name", "password": "secret123"},
        )
        self.assertEqual(response.status_code, 409)

    def test_admin_credentials_and_unlimited_wallet(self):
        client = self.client()
        self.admin_login(client)
        payload = client.get("/api/me").get_json()
        self.assertEqual(payload["user"]["username"], "NOBITA")
        self.assertTrue(payload["user"]["is_unlimited"])
        response = self.request(
            client, "POST", "/api/orders", {"plan_id": payload["plans"][0]["id"]}
        )
        self.assertEqual(response.status_code, 400)
        response = self.request(
            client,
            "POST",
            "/api/coupons/redeem",
            {"code": "ANY"},
        )
        self.assertEqual(response.status_code, 400)

    def test_member_cannot_reach_admin_api(self):
        client = self.client()
        self.signup(client, "member1")
        self.assertEqual(self.request(client, "GET", "/api/admin/overview").status_code, 403)
        self.assertEqual(self.request(client, "GET", "/api/admin/users").status_code, 403)

    # ----- coupons ---------------------------------------------------------

    def test_coupon_redeem_once_per_member(self):
        admin = self.client()
        self.admin_login(admin)
        self.create_coupon(admin, code="GLORY-DROP", amount=750)

        member = self.client()
        self.signup(member, "coupon_user")
        response = self.request(
            member, "POST", "/api/coupons/redeem", {"code": "glory-drop"}
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["balance"], 750)
        self.assertEqual(self.get_balance(member), 750)

        response = self.request(
            member, "POST", "/api/coupons/redeem", {"code": "GLORY-DROP"}
        )
        self.assertEqual(response.status_code, 400)
        self.assertIn("already redeemed", response.get_json()["error"])

        other = self.client()
        self.signup(other, "coupon_user2")
        response = self.request(
            other, "POST", "/api/coupons/redeem", {"code": "GLORY-DROP"}
        )
        self.assertEqual(response.status_code, 200)

    def test_coupon_limits_expiry_and_disable(self):
        admin = self.client()
        self.admin_login(admin)
        self.create_coupon(admin, code="GLORY-ONE", amount=100, max_uses=1)

        first = self.client()
        self.signup(first, "limit_one")
        self.assertEqual(
            self.request(first, "POST", "/api/coupons/redeem", {"code": "GLORY-ONE"}).status_code,
            200,
        )
        second = self.client()
        self.signup(second, "limit_two")
        self.assertEqual(
            self.request(second, "POST", "/api/coupons/redeem", {"code": "GLORY-ONE"}).status_code,
            400,
        )

        response = self.request(
            admin,
            "POST",
            "/api/admin/coupons",
            {"amount": 50, "max_uses": 0, "expires_at": "2000-01-01"},
        )
        self.assertEqual(response.status_code, 400)

        coupon = self.create_coupon(admin, code="GLORY-OFF", amount=80)
        response = self.request(
            admin, "POST", f"/api/admin/coupons/{coupon['id']}/toggle"
        )
        self.assertEqual(response.status_code, 200)
        third = self.client()
        self.signup(third, "limit_three")
        self.assertEqual(
            self.request(third, "POST", "/api/coupons/redeem", {"code": "GLORY-OFF"}).status_code,
            400,
        )

    # ----- orders ----------------------------------------------------------

    def test_order_lifecycle_and_approval(self):
        admin = self.client()
        self.admin_login(admin)
        self.create_coupon(admin, code="GLORY-FUND", amount=1000)

        member = self.client()
        self.signup(member, "buyer_one")
        self.request(member, "POST", "/api/coupons/redeem", {"code": "GLORY-FUND"})
        plans = member.get("/api/plans").get_json()["plans"]
        plan = next(item for item in plans if item["bot_count"] == 4)

        response = self.request(member, "POST", "/api/orders", {"plan_id": plan["id"]})
        self.assertEqual(response.status_code, 201)
        order = response.get_json()["order"]
        self.assertEqual(order["status"], "pending")
        self.assertEqual(response.get_json()["user"]["balance"], 1000 - plan["price"])

        # No duplicate pending request for the same plan.
        duplicate = self.request(member, "POST", "/api/orders", {"plan_id": plan["id"]})
        self.assertEqual(duplicate.status_code, 400)

        dashboard = self.request(member, "GET", "/api/dashboard").get_json()
        self.assertEqual(dashboard["stats"]["pending_orders"], 1)
        self.assertEqual(dashboard["orders"][0]["status"], "pending")

        response = self.request(
            admin, "POST", f"/api/admin/orders/{order['id']}/approve"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["status"], "completed")
        dashboard = self.request(member, "GET", "/api/dashboard").get_json()
        self.assertEqual(dashboard["stats"]["completed_orders"], 1)
        self.assertEqual(dashboard["user"]["balance"], 1000 - plan["price"])

    def test_order_rejection_refunds_and_member_cancel_refunds(self):
        admin = self.client()
        self.admin_login(admin)
        self.create_coupon(admin, code="GLORY-CASH", amount=1500)

        member = self.client()
        self.signup(member, "buyer_refund")
        self.request(member, "POST", "/api/coupons/redeem", {"code": "GLORY-CASH"})
        plans = member.get("/api/plans").get_json()["plans"]
        plan = plans[0]

        first = self.request(member, "POST", "/api/orders", {"plan_id": plan["id"]})
        self.assertEqual(first.status_code, 201)
        first_order = first.get_json()["order"]
        response = self.request(
            admin, "POST", f"/api/admin/orders/{first_order['id']}/reject"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(self.get_balance(member), 1500)

        second = self.request(member, "POST", "/api/orders", {"plan_id": plan["id"]})
        self.assertEqual(second.status_code, 201)
        second_order = second.get_json()["order"]
        response = self.request(
            member, "POST", f"/api/orders/{second_order['id']}/cancel"
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["status"], "rejected")
        self.assertEqual(self.get_balance(member), 1500)

        # A rejected order cannot be refunded twice.
        response = self.request(
            admin, "POST", f"/api/admin/orders/{second_order['id']}/reject"
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(self.get_balance(member), 1500)

    def test_low_balance_order_is_rejected(self):
        member = self.client()
        self.signup(member, "broke_user")
        plan = member.get("/api/plans").get_json()["plans"][0]
        response = self.request(member, "POST", "/api/orders", {"plan_id": plan["id"]})
        self.assertEqual(response.status_code, 400)
        self.assertIn("too low", response.get_json()["error"])
        self.assertEqual(self.get_balance(member), 0)

    # ----- admin -----------------------------------------------------------

    def test_admin_user_creation_and_balance_controls(self):
        admin = self.client()
        self.admin_login(admin)
        response = self.request(
            admin,
            "POST",
            "/api/admin/users",
            {"username": "created_user", "password": "secret123", "initial_balance": 300},
        )
        self.assertEqual(response.status_code, 201)
        user = response.get_json()["user"]
        self.assertEqual(user["balance"], 300)

        response = self.request(
            admin,
            "POST",
            f"/api/admin/users/{user['id']}/balance",
            {"amount": 200, "note": "Top-up"},
        )
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.get_json()["user"]["balance"], 500)

        response = self.request(
            admin,
            "POST",
            f"/api/admin/users/{user['id']}/balance",
            {"amount": -900, "note": "Too much"},
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(
            self.request(admin, "GET", "/api/admin/users").get_json()["users"][1]["balance"],
            500,
        )

        response = self.request(admin, "POST", f"/api/admin/users/{user['id']}/toggle")
        self.assertEqual(response.status_code, 200)
        self.assertFalse(response.get_json()["user"]["is_active"])

        blocked = self.client()
        self.login(blocked, "created_user", "secret123", expected=403)

    def test_admin_plan_update_storefront(self):
        admin = self.client()
        self.admin_login(admin)
        plans = self.request(admin, "GET", "/api/admin/plans").get_json()["plans"]
        plan = plans[1]
        response = self.request(
            admin,
            "PUT",
            f"/api/admin/plans/{plan['id']}",
            {
                "price": 999,
                "days": 45,
                "tagline": "Updated tagline",
                "is_popular": True,
                "is_active": True,
            },
        )
        self.assertEqual(response.status_code, 200)
        updated = response.get_json()["plan"]
        self.assertEqual(updated["price"], 999)
        self.assertEqual(updated["days"], 45)
        self.assertTrue(updated["is_popular"])

        public = self.client().get("/api/plans").get_json()["plans"]
        public_plan = next(item for item in public if item["id"] == plan["id"])
        self.assertEqual(public_plan["price"], 999)
        self.assertEqual(sum(1 for item in public if item["is_popular"]), 1)

        response = self.request(
            admin,
            "PUT",
            f"/api/admin/plans/{plan['id']}",
            {"price": 999, "days": 45, "is_active": False},
        )
        self.assertEqual(response.status_code, 200)
        public = self.client().get("/api/plans").get_json()["plans"]
        self.assertNotIn(plan["id"], [item["id"] for item in public])

    def test_admin_password_change(self):
        admin = self.client()
        self.admin_login(admin)
        response = self.request(
            admin,
            "POST",
            "/api/admin/password",
            {"current_password": "wrong", "new_password": "newpass123"},
        )
        self.assertEqual(response.status_code, 403)
        response = self.request(
            admin,
            "POST",
            "/api/admin/password",
            {"current_password": "NBA", "new_password": "newpass123"},
        )
        self.assertEqual(response.status_code, 200)

        fresh = self.client()
        self.login(fresh, "NOBITA", "NBA", expected=401)
        self.login(fresh, "NOBITA", "newpass123")


if __name__ == "__main__":
    unittest.main()
