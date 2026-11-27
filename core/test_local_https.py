from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import User


@override_settings(ALLOWED_HOSTS=["10.1.1.6"], CSRF_TRUSTED_ORIGINS=["https://10.1.1.6:8444"])
class LocalHttpsTests(TestCase):
    def setUp(self):
        User.objects.create_user(username="httpsqa", password="QA-only-local-https-39841!")
        self.client = APIClient(enforce_csrf_checks=True)

    def token(self):
        result = self.client.get("/api/session/", HTTP_HOST="10.1.1.6:8444")
        self.assertEqual(result.status_code, 200)
        return result.data["csrf"]

    def test_tls_proxy_origin_works_without_disabling_csrf(self):
        token = self.token()
        result = self.client.post("/api/login/", {"username": "httpsqa", "password": "QA-only-local-https-39841!"}, format="json",
                                  HTTP_HOST="10.1.1.6:8444", HTTP_ORIGIN="https://10.1.1.6:8444", HTTP_X_CSRFTOKEN=token)
        self.assertEqual(result.status_code, 200, result.data)

    def test_untrusted_origin_and_missing_token_remain_blocked(self):
        token = self.token()
        for origin, headers in [("https://untrusted.example", {"HTTP_X_CSRFTOKEN": token}), ("https://10.1.1.6:8444", {})]:
            result = self.client.post("/api/login/", {"username": "httpsqa", "password": "QA-only-local-https-39841!"}, format="json",
                                      HTTP_HOST="10.1.1.6:8444", HTTP_ORIGIN=origin, **headers)
            self.assertEqual(result.status_code, 403)
