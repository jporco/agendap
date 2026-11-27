import tempfile
from pathlib import Path

from django.test import SimpleTestCase


class FrontendLoadingTests(SimpleTestCase):
    def test_html_revalidates_and_only_existing_assets_are_cached(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            self.settings(BASE_DIR=Path(directory)),
        ):
            dist = Path(directory) / "frontend" / "dist"
            assets = dist / "assets"
            assets.mkdir(parents=True)
            (dist / "index.html").write_text("<!doctype html><title>Agenda QA</title>")
            (assets / "index-hash.js").write_text("export const ready = true;")
            for url in ["/", "/index.html", "/agenda"]:
                response = self.client.get(url)
                self.assertEqual(response.status_code, 200)
                self.assertEqual(response["Cache-Control"], "no-cache")
                self.assertIn("script-src 'self'", response["Content-Security-Policy"])
                self.assertNotIn(
                    "script-src 'self' 'unsafe-inline'",
                    response["Content-Security-Policy"],
                )
                self.assertIn(b"Agenda QA", b"".join(response.streaming_content))
            response = self.client.get("/assets/index-hash.js")
            self.assertEqual(response.status_code, 200)
            self.assertEqual(
                response["Cache-Control"], "public, max-age=31536000, immutable"
            )
            self.assertIn("javascript", response["Content-Type"])
            self.assertIn(b"export const ready", b"".join(response.streaming_content))
            for url in ["/assets/missing.js", "/assets/missing.css", "/missing.png"]:
                self.assertEqual(self.client.get(url).status_code, 404)

    def test_unbuilt_frontend_remains_explicit_service_error(self):
        with (
            tempfile.TemporaryDirectory() as directory,
            self.settings(BASE_DIR=Path(directory)),
        ):
            self.assertEqual(self.client.get("/").status_code, 503)
