"""Store API URL/key settings: persist, mask, POST+chavekey client."""

import json
import tempfile
from http.server import BaseHTTPRequestHandler, ThreadingHTTPServer
from threading import Thread
from django.test import TestCase, override_settings
from rest_framework.test import APIClient

from .models import CompanySettings, User
from . import store_api, store_config


class _Handler(BaseHTTPRequestHandler):
    key = "aabbccddeeff00112233445566778899"

    def log_message(self, *_args):
        return

    def do_POST(self):
        length = int(self.headers.get("Content-Length", "0"))
        body = self.rfile.read(length)
        auth = self.headers.get("chavekey", "")
        if auth != self.key:
            self.send_response(401)
            self.end_headers()
            self.wfile.write(b'{"error":"auth"}')
            return
        if self.path == "/api/clientes":
            payload = {
                "data": [{"Id": 1, "Nome": "Cliente", "Codigo": "001"}],
                "meta": {"total": 1, "page": 1, "pages": 1, "limit": 1},
            }
        elif self.path == "/api/clientes/search":
            payload = {
                "data": [{"Id": 1, "Nome": "Cliente", "Codigo": "001", "CPF": ""}],
                "meta": {"total": 1, "page": 1, "pages": 1, "limit": 20},
            }
        elif self.path == "/api/valores":
            payload = {
                "data": [
                    {
                        "Codigo": "S1",
                        "Descricao": "Servico",
                        "Preco": "10.00",
                        "Observacao": "",
                    }
                ],
                "meta": {
                    "total": 1,
                    "page": 1,
                    "pages": 1,
                    "limit": 1,
                    "revision": "a" * 64,
                    "unchanged": False,
                },
            }
        else:
            self.send_response(404)
            self.end_headers()
            return
        raw = json.dumps(payload).encode()
        self.send_response(200)
        self.send_header("Content-Type", "application/json")
        self.send_header("Content-Length", str(len(raw)))
        self.end_headers()
        self.wfile.write(raw)


class StoreConfigTests(TestCase):
    def setUp(self):
        self.media = tempfile.TemporaryDirectory()
        self.addCleanup(self.media.cleanup)
        self.override = override_settings(
            MEDIA_ROOT=self.media.name,
            STORE_API_BASE_URL="",
            STORE_API_KEY="",
        )
        self.override.enable()
        self.addCleanup(self.override.disable)
        CompanySettings.objects.get_or_create(pk=1)
        self.admin = User.objects.create_superuser(
            username="storecfg", password="test", role="admin"
        )
        self.api = APIClient()
        self.api.force_authenticate(self.admin)
        self.server = ThreadingHTTPServer(("127.0.0.1", 0), _Handler)
        self.port = self.server.server_address[1]
        self.thread = Thread(target=self.server.serve_forever, daemon=True)
        self.thread.start()
        self.addCleanup(self.server.shutdown)

    def _save(self):
        base = f"http://127.0.0.1:{self.port}"
        return self.api.patch(
            "/api/settings/store/",
            {"base_url": base, "chavekey": _Handler.key},
            format="json",
        ), base

    def test_save_masks_key_and_posts_with_header(self):
        saved, base = self._save()
        self.assertEqual(saved.status_code, 200, saved.data)
        self.assertEqual(saved.data["base_url"], base)
        self.assertTrue(saved.data["key_configured"])
        self.assertTrue(saved.data["key_hint"].endswith(_Handler.key[-4:]))
        self.assertNotIn(_Handler.key, json.dumps(saved.data))
        tested = self.api.post("/api/settings/store/", {}, format="json")
        self.assertEqual(tested.status_code, 200, tested.data)
        self.assertEqual(tested.data["detail"], "API conectada.")
        rows, meta = store_api.search_clients("Cliente", 1)
        self.assertEqual(meta["total"], 1)
        self.assertEqual(rows[0]["Id"], 1)
        prices = store_api.post("/api/valores", {"page": 1, "limit": 1})
        self.assertEqual(prices["meta"]["total"], 1)

    def test_env_fallback_when_file_empty(self):
        with override_settings(
            MEDIA_ROOT=self.media.name,
            STORE_API_BASE_URL=f"http://127.0.0.1:{self.port}",
            STORE_API_KEY=_Handler.key,
        ):
            self.assertTrue(store_config.configured())
            state = self.api.get("/api/settings/store/")
            self.assertEqual(state.status_code, 200)
            self.assertEqual(state.data["source"], "env")
            self.assertNotIn(_Handler.key, json.dumps(state.data))

    def test_reject_path_in_base_url(self):
        bad = self.api.patch(
            "/api/settings/store/",
            {
                "base_url": f"http://127.0.0.1:{self.port}/api",
                "chavekey": _Handler.key,
            },
            format="json",
        )
        self.assertEqual(bad.status_code, 400)

    def test_disable_requires_admin_password_and_allows_local_create(self):
        saved, _base = self._save()
        self.assertEqual(saved.status_code, 200, saved.data)
        self.assertTrue(saved.data["configured"])
        blocked = self.api.post(
            "/api/clients/",
            {"local_data": {"name": "Local bloqueado"}},
            format="json",
        )
        self.assertEqual(blocked.status_code, 405)
        wrong = self.api.post(
            "/api/settings/store/",
            {"action": "disable", "password": "wrong"},
            format="json",
        )
        self.assertEqual(wrong.status_code, 400)
        self.assertTrue(store_config.configured())
        disabled = self.api.post(
            "/api/settings/store/",
            {"action": "disable", "password": "test"},
            format="json",
        )
        self.assertEqual(disabled.status_code, 200, disabled.data)
        self.assertFalse(disabled.data["enabled"])
        self.assertFalse(disabled.data["configured"])
        self.assertFalse(store_config.configured())
        created = self.api.post(
            "/api/clients/",
            {"local_data": {"name": "Cliente local QA"}},
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        self.assertEqual(created.data["data"]["name"], "Cliente local QA")
        self.assertFalse(created.data["api_check_enabled"])
        status = self.api.get("/api/store-clients/status/")
        self.assertEqual(status.status_code, 200)
        self.assertEqual(status.data["api_status"], "disabled")
        self.assertFalse(status.data["configured"])
        boot = self.api.get("/api/bootstrap/")
        self.assertEqual(boot.status_code, 200)
        self.assertFalse(boot.data["company"]["api_configured"])

    def test_enable_requires_admin_password_and_blocks_local_create(self):
        saved, _base = self._save()
        self.assertEqual(saved.status_code, 200, saved.data)
        disabled = self.api.post(
            "/api/settings/store/",
            {"action": "disable", "password": "test"},
            format="json",
        )
        self.assertEqual(disabled.status_code, 200, disabled.data)
        keep = self.api.patch(
            "/api/settings/store/",
            {"base_url": f"http://127.0.0.1:{self.port}"},
            format="json",
        )
        self.assertEqual(keep.status_code, 200, keep.data)
        self.assertFalse(keep.data["enabled"])
        self.assertFalse(store_config.configured())
        wrong = self.api.post(
            "/api/settings/store/",
            {"action": "enable", "password": "wrong"},
            format="json",
        )
        self.assertEqual(wrong.status_code, 400)
        enabled = self.api.post(
            "/api/settings/store/",
            {"action": "enable", "password": "test"},
            format="json",
        )
        self.assertEqual(enabled.status_code, 200, enabled.data)
        self.assertTrue(enabled.data["enabled"])
        self.assertTrue(enabled.data["configured"])
        self.assertTrue(store_config.configured())
        blocked = self.api.post(
            "/api/clients/",
            {"local_data": {"name": "Local bloqueado de novo"}},
            format="json",
        )
        self.assertEqual(blocked.status_code, 405)
        boot = self.api.get("/api/bootstrap/")
        self.assertTrue(boot.data["company"]["api_configured"])
        status = self.api.get("/api/store-clients/status/")
        self.assertEqual(status.data["api_status"], "configured")

    def test_unreachable_returns_technical_cause(self):
        saved = self.api.patch(
            "/api/settings/store/",
            {
                "base_url": "http://127.0.0.1:1",
                "chavekey": _Handler.key,
            },
            format="json",
        )
        self.assertEqual(saved.status_code, 200, saved.data)
        tested = self.api.post("/api/settings/store/", {}, format="json")
        self.assertEqual(tested.status_code, 400)
        detail = tested.data
        if isinstance(detail, list):
            text = " ".join(str(part) for part in detail)
        elif isinstance(detail, dict):
            text = str(detail.get("detail") or detail)
        else:
            text = str(detail)
        self.assertTrue(
            "API da loja" in text or "Conexão" in text or "Rede" in text,
            text,
        )
        self.assertNotEqual(text, store_api.UNAVAILABLE)
