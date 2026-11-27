import hashlib
import importlib

from django.conf import settings
from django.apps import apps
from django.db import connection
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import MonitorAccess, User

HEADER = {"HTTP_X_AGENDA_MONITOR": "1"}


def csrf(api):
    return api.get("/api/session/").data["csrf"]


def post(api, path, data):
    return api.post(path, data, format="json", HTTP_X_CSRFTOKEN=csrf(api))


class MonitorLoginTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_superuser(
            username="admin", password="admin", role="admin"
        )
        self.tech = User.objects.create_user(
            username="tech",
            password="Strong-test-438!",
            role="technician",
            is_technician=True,
            first_name="Tecnico",
        )
        self.other = User.objects.create_user(
            username="other",
            password="Strong-test-438!",
            role="technician",
            is_technician=True,
        )
        self.api = APIClient(enforce_csrf_checks=True)

    def test_normal_login_keeps_short_session(self):
        response = post(
            self.api, "/api/login/", {"username": "admin", "password": "admin"}
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertAlmostEqual(int(response.cookies["sessionid"]["max-age"]), settings.SESSION_COOKIE_AGE, delta=2)
        self.assertNotIn("agenda_monitor", response.cookies)
        self.assertEqual(settings.SESSION_COOKIE_AGE, 43200)

    def test_monitor_cookie_is_long_and_stores_no_password(self):
        denied = self.api.post(
            "/api/monitor/login/",
            {"username": "admin", "password": "admin"},
            format="json",
        )
        self.assertEqual(denied.status_code, 403)
        response = post(
            self.api,
            "/api/monitor/login/",
            {"username": "admin", "password": "admin"},
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(
            int(response.cookies["sessionid"]["max-age"]), settings.SESSION_COOKIE_AGE
        )
        cookie = response.cookies["agenda_monitor"]
        self.assertGreaterEqual(int(cookie["max-age"]), 3600 * 24 * 360)
        self.assertTrue(cookie["httponly"])
        raw = cookie.value
        self.assertNotEqual(raw, "admin")
        self.assertFalse(MonitorAccess.objects.filter(token_hash=raw).exists())
        self.assertTrue(
            MonitorAccess.objects.filter(
                token_hash=hashlib.sha256(raw.encode()).hexdigest()
            ).exists()
        )

    def test_cookie_authenticates_only_the_monitor_after_session_ends(self):
        post(
            self.api,
            "/api/monitor/login/",
            {"username": "tech", "password": "Strong-test-438!"},
        )
        del self.api.cookies["sessionid"]
        hidden = self.api.get("/api/session/")
        self.assertIsNone(hidden.data["user"])
        blocked = self.api.get("/api/appointments/")
        self.assertEqual(blocked.status_code, 403)
        opened = self.api.get("/api/bootstrap/", **HEADER)
        self.assertEqual(opened.status_code, 200)
        self.assertEqual(
            [row["id"] for row in opened.data["directory"]], [self.tech.pk]
        )
        users = self.api.get("/api/users/", **HEADER)
        self.assertEqual(users.status_code, 403)

    def test_stay_then_logout_revokes_the_monitor_cookie(self):
        post(self.api, "/api/login/", {"username": "admin", "password": "admin"})
        stayed = post(self.api, "/api/monitor/stay/", {})
        self.assertEqual(stayed.status_code, 200, stayed.data)
        self.assertIn("agenda_monitor", stayed.cookies)
        del self.api.cookies["sessionid"]
        session = self.api.get("/api/session/", **HEADER)
        self.assertEqual(session.data["user"]["id"], self.admin.pk)
        gone = self.api.post(
            "/api/monitor/logout/",
            {},
            format="json",
            HTTP_X_CSRFTOKEN=csrf(self.api),
            **HEADER,
        )
        self.assertEqual(gone.status_code, 200, gone.data)
        self.assertEqual(gone.cookies["agenda_monitor"].value, "")
        self.assertFalse(MonitorAccess.objects.exists())
        self.assertIsNone(self.api.get("/api/session/", **HEADER).data["user"])

    def test_inactive_user_cannot_reuse_the_cookie(self):
        post(
            self.api,
            "/api/monitor/login/",
            {"username": "tech", "password": "Strong-test-438!"},
        )
        self.tech.is_active = False
        self.tech.save(update_fields=["is_active"])
        del self.api.cookies["sessionid"]
        self.assertEqual(self.api.get("/api/appointments/", **HEADER).status_code, 403)

    def monitor_only(self):
        response = post(self.api, "/api/monitor/login/", {
            "username": "tech", "password": "Strong-test-438!",
        })
        self.assertEqual(response.status_code, 200, response.data)
        del self.api.cookies["sessionid"]
        self.assertEqual(self.api.get("/api/bootstrap/", **HEADER).status_code, 200)

    def test_password_reset_revokes_monitor_without_revoking_other_users(self):
        self.monitor_only()
        other = APIClient(enforce_csrf_checks=True)
        response = post(other, "/api/monitor/login/", {
            "username": "other", "password": "Strong-test-438!",
        })
        self.assertEqual(response.status_code, 200, response.data)
        del other.cookies["sessionid"]
        admin_api = APIClient()
        admin_api.force_authenticate(self.admin)
        reset = admin_api.patch(f"/api/users/{self.tech.pk}/", {
            "password": "Changed-test-98765!",
        }, format="json")
        self.assertEqual(reset.status_code, 200, reset.data)
        self.assertEqual(self.api.get("/api/bootstrap/", **HEADER).status_code, 403)
        self.assertEqual(other.get("/api/bootstrap/", **HEADER).status_code, 200)
        response = post(self.api, "/api/monitor/login/", {
            "username": "tech", "password": "Changed-test-98765!",
        })
        self.assertEqual(response.status_code, 200, response.data)

    def test_direct_password_change_revokes_but_name_change_keeps_session(self):
        self.monitor_only()
        self.tech.first_name = "Nome atualizado"
        self.tech.save(update_fields=["first_name"])
        self.assertEqual(self.api.get("/api/bootstrap/", **HEADER).status_code, 200)
        self.tech.set_password("Changed-test-98765!")
        self.tech.save(update_fields=["password"])
        self.assertEqual(self.api.get("/api/bootstrap/", **HEADER).status_code, 403)

    def test_cookie_only_write_requires_csrf(self):
        self.monitor_only()
        denied = self.api.post("/api/monitor/logout/", {}, format="json", **HEADER)
        self.assertEqual(denied.status_code, 403, denied.data)
        self.assertTrue(MonitorAccess.objects.exists())
        accepted = self.api.post("/api/monitor/logout/", {}, format="json", HTTP_X_CSRFTOKEN=csrf(self.api), **HEADER)
        self.assertEqual(accepted.status_code, 200, accepted.data)

    def test_migration_binds_existing_cookie_without_changing_token_or_expiry(self):
        self.monitor_only()
        original = MonitorAccess.objects.get(user=self.tech)
        MonitorAccess.objects.filter(pk=original.pk).update(session_auth_hash="")
        migration = importlib.import_module("core.migrations.0038_monitor_credential_binding")
        with connection.schema_editor(atomic=False) as editor:
            migration.bind_existing_sessions(apps, editor)
        updated = MonitorAccess.objects.get(pk=original.pk)
        self.assertEqual(updated.token_hash, original.token_hash)
        self.assertEqual(updated.expires_at, original.expires_at)
        self.assertEqual(updated.session_auth_hash, self.tech.get_session_auth_hash())
        self.assertEqual(self.api.get("/api/bootstrap/", **HEADER).status_code, 200)

    @override_settings(LOCAL=False)
    def test_dev_password_stays_blocked_outside_local(self):
        response = post(
            self.api,
            "/api/monitor/login/",
            {"username": "admin", "password": "admin"},
        )
        self.assertEqual(response.status_code, 403)
        self.assertFalse(MonitorAccess.objects.exists())
