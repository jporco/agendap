from datetime import timedelta
from unittest.mock import patch

from django.conf import settings
from django.contrib.sessions.models import Session
from django.test import TestCase
from django.utils import timezone
from rest_framework.test import APIClient

from .models import User


class WebSessionTests(TestCase):
    def setUp(self):
        self.user = User.objects.create_user(username="session-qa", password="QA-only-session-54819!", role="technician")
        self.api = APIClient()

    def enter(self):
        result=self.api.post("/api/login/", {"username":self.user.username,"password":"QA-only-session-54819!"},format="json")
        self.assertEqual(result.status_code,200,result.data)

    def test_workday_is_absolute_twelve_hours_and_polling_never_extends_it(self):
        self.assertEqual(settings.SESSION_COOKIE_AGE,43200)
        self.enter()
        first=self.api.get("/api/session/").data
        expiry=self.api.session.get_expiry_date()
        self.assertAlmostEqual((expiry-timezone.now()).total_seconds(),43200,delta=5)
        with patch("django.utils.timezone.now",return_value=timezone.now()+timedelta(hours=5)):
            self.assertEqual(self.api.get("/api/session/").status_code,200)
        self.assertEqual(self.api.session.get_expiry_date(),expiry)
        self.assertIsNotNone(first["expires_at"])
        self.assertIn("server_now",first)

    def test_expired_or_revoked_session_has_machine_readable_auth_error(self):
        self.enter()
        Session.objects.filter(session_key=self.api.session.session_key).update(expire_date=timezone.now()-timedelta(seconds=1))
        self.assertIsNone(self.api.get("/api/session/").data["user"])
        failure=self.api.get("/api/bootstrap/")
        self.assertIn(failure.status_code,(401,403))
        self.assertEqual(failure.data["code"],"authentication_required")

    def test_permission_denial_does_not_claim_logout(self):
        self.enter()
        result=self.api.get("/api/permission-profiles/")
        self.assertEqual(result.status_code,403)
        self.assertNotEqual(result.data.get("code"),"authentication_required")
        self.assertEqual(self.api.get("/api/session/").data["user"]["id"],self.user.pk)

    def test_password_reset_invalidates_existing_session(self):
        self.enter()
        self.user.set_password("QA-only-other-session-93187!");self.user.save()
        self.assertIsNone(self.api.get("/api/session/").data["user"])
