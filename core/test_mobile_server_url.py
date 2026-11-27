from django.test import RequestFactory, SimpleTestCase, override_settings

from .mobile_server_url import from_request


@override_settings(
    ALLOWED_HOSTS=["10.1.1.6", "unknown.local", "127.0.0.1", "localhost"],
    CSRF_TRUSTED_ORIGINS=[
        "http://10.1.1.6:8019",
        "https://agenda.cominformatica.com",
    ],
)
class MobileServerUrlTests(SimpleTestCase):
    def setUp(self):
        self.factory = RequestFactory()

    def test_prefers_matching_trusted_origin(self):
        request = self.factory.get("/", HTTP_HOST="10.1.1.6:8019")
        self.assertEqual(from_request(request), "http://10.1.1.6:8019")

    def test_falls_back_to_public_https(self):
        request = self.factory.get("/", HTTP_HOST="unknown.local")
        self.assertEqual(from_request(request), "https://agenda.cominformatica.com")

    @override_settings(CSRF_TRUSTED_ORIGINS=["http://127.0.0.1:8018"])
    def test_uses_request_when_no_public_https(self):
        request = self.factory.get("/", HTTP_HOST="127.0.0.1:8018")
        self.assertEqual(from_request(request), "http://127.0.0.1:8018")
