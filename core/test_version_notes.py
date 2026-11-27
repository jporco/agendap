from pathlib import Path

from django.conf import settings
from django.test import TestCase

from . import tests as fixtures
from .models import PermissionProfile
from .permissions import PERMISSIONS, ROLE_DEFAULTS, capabilities


class VersionNotesAndAuditPermissionTests(TestCase):
    def setUp(self):
        fixtures.WorkflowTests.setUp(self)

    def test_version_notes_requires_permission_and_returns_markdown(self):
        path = Path(settings.BASE_DIR) / "docs" / "notas-de-versao.md"
        self.assertTrue(path.is_file())
        data = self.api.get("/api/version-notes/").data
        self.assertIn("Agenda Ponto Com", data["markdown"])
        self.assertTrue(data["markdown"].startswith("#"))
        self.tech.permission_overrides = {"view_version_notes": False}
        self.tech.save()
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/version-notes/").status_code, 403)

    def test_audit_requires_view_audit_not_view_reports(self):
        self.tech.permission_overrides = {"view_reports": True, "view_audit": False}
        self.tech.save()
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/audit/").status_code, 403)
        self.tech.permission_overrides = {"view_reports": False, "view_audit": True}
        self.tech.save()
        self.assertEqual(self.api.get("/api/audit/").status_code, 200)

    def test_permission_labels_defaults_and_profile_backfill(self):
        self.assertEqual(
            PERMISSIONS["view_audit"],
            "Configurações: consultar auditoria",
        )
        self.assertEqual(
            PERMISSIONS["view_version_notes"],
            "Configurações: consultar notas da versão",
        )
        self.assertIn("view_audit", ROLE_DEFAULTS["admin"])
        self.assertIn("view_version_notes", ROLE_DEFAULTS["manager"])
        profile = PermissionProfile.objects.create(
            name="Perfil legado auditoria",
            role="manager",
            permissions={"view_settings": True, "manage_settings": True},
        )
        permissions = dict(profile.permissions)
        permissions.setdefault("view_audit", True)
        permissions.setdefault("view_version_notes", True)
        profile.permissions = permissions
        profile.version += 1
        profile.save(update_fields=["permissions", "version"])
        self.admin.follow_permission_profile = True
        self.admin.permission_profile = profile
        self.admin.permission_overrides = {}
        self.admin.save()
        caps = capabilities(self.admin)
        self.assertTrue(caps["view_audit"])
        self.assertTrue(caps["view_version_notes"])
