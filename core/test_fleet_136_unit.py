"""In-memory authorization/state checks; no database connection is permitted."""
from types import SimpleNamespace
from unittest import TestCase
from unittest.mock import patch
from datetime import datetime, timezone
from rest_framework.exceptions import PermissionDenied, ValidationError
from .fleet_issue_changes import update_issue


class Fleet136UnitTests(TestCase):
    def setUp(self):
        self.user = SimpleNamespace(permission_overrides={}, is_superuser=True, is_authenticated=True, is_active=True, role="admin")
        self.row = SimpleNamespace(description="Farol queimado", state="pending", resolution="", resolved_by_id=None, resolved_by=None, resolved_at=None, version=1, save=lambda **kw: None)
        self.audit = self.enterContext(patch("core.fleet_issue_changes.audit"))
        self.ack = self.enterContext(patch("core.fleet_alerts.acknowledge_issue"))
        self.enterContext(patch("django.db.backends.base.base.BaseDatabaseWrapper.ensure_connection", side_effect=AssertionError("DB proibido nesta suíte")))

    def apply(self, **data):
        return update_issue(self.row, {"version": self.row.version, **data}, self.user)

    def test_superuser_needs_explicit_correction_permission(self):
        with self.assertRaises(PermissionDenied): self.apply(description="Outro relato", reason="Correção necessária")
        self.audit.assert_not_called()

    def test_first_resolution_uses_existing_permission(self):
        with self.assertRaises(PermissionDenied): self.apply(state="resolved", resolution="Lâmpada trocada")
        self.user.permission_overrides["fleet_resolve_issues"] = True
        self.apply(state="resolved", resolution="Lâmpada trocada")
        self.assertEqual(self.row.state, "resolved"); self.assertEqual(self.row.version, 2)
        self.ack.assert_called_once()
        self.assertEqual(self.audit.call_args.args[3]["before"]["state"], "pending")

    def test_correction_requires_reason_and_keeps_original_resolution_identity(self):
        self.user.permission_overrides["fleet_edit_issues"] = True
        self.row.state, self.row.resolution = "resolved", "Lâmpada trocada"
        instant = datetime(2026, 11, 5, tzinfo=timezone.utc)
        self.row.resolved_at, self.row.resolved_by_id = instant, 41
        with self.assertRaises(ValidationError): self.apply(resolution="Lâmpada e fusível trocados")
        self.apply(resolution="Lâmpada e fusível trocados", reason="Complementar o reparo")
        self.assertEqual((self.row.resolved_by_id, self.row.resolved_at), (41, instant))
        self.assertEqual(self.audit.call_args.args[1], "fleet_issue_corrected")

    def test_reopen_records_previous_resolution_and_clears_current_case(self):
        self.user.permission_overrides["fleet_edit_issues"] = True
        self.row.state, self.row.resolution = "resolved", "Lâmpada trocada"
        self.apply(state="pending", reason="Problema voltou a ocorrer")
        self.assertEqual(self.row.resolution, ""); self.assertIsNone(self.row.resolved_at)
        self.assertEqual(self.audit.call_args.args[3]["before"]["resolution"], "Lâmpada trocada")

    def test_edit_permission_does_not_grant_first_resolution(self):
        self.user.permission_overrides["fleet_edit_issues"] = True
        with self.assertRaises(PermissionDenied): self.apply(description="Outro relato", state="resolved", resolution="Lâmpada trocada", reason="Corrigir texto")

    def test_version_conflict_prevents_mutation(self):
        from rest_framework.exceptions import APIException
        self.user.permission_overrides["fleet_edit_issues"] = True
        with self.assertRaises(APIException) as raised: update_issue(self.row, {"version": 99, "description": "Outro relato", "reason": "Corrigir texto"}, self.user)
        self.assertEqual(raised.exception.status_code, 409)
        self.assertEqual(self.row.description, "Farol queimado"); self.audit.assert_not_called()

    def test_invalid_resolution_and_unrelated_fields_rejected(self):
        self.user.permission_overrides["fleet_resolve_issues"] = True
        for data in [{"state": "resolved", "resolution": ""}, {"state": "pending", "resolution": "Texto indevido"}, {"severity": "high"}]:
            with self.assertRaises(ValidationError): self.apply(**data)
        self.audit.assert_not_called()

    def test_observation_revision_creates_event_without_editing_original(self):
        self.user.permission_overrides["fleet_edit_issues"] = True
        original = SimpleNamespace(pk=81, notes="Texto original")
        self.row.occurrences = object()
        with patch("django.shortcuts.get_object_or_404", return_value=original), patch(
            "core.fleet_issue_changes.observation_revisions", return_value={81: {"notes": "Revisão anterior"}}
        ):
            self.apply(occurrence=81, observation="Nova revisão", reason="Corrigir informação complementar")
        self.assertEqual(original.notes, "Texto original")
        self.assertEqual(self.row.description, "Farol queimado")
        self.assertEqual(self.row.version, 2)
        self.assertEqual(self.audit.call_args.args[1], "fleet_issue_observation_corrected")
        self.assertEqual(self.audit.call_args.args[3]["before"]["notes"], "Revisão anterior")
        self.assertEqual(self.audit.call_args.args[3]["after"]["notes"], "Nova revisão")
        self.ack.assert_not_called()

    def test_observation_revision_cannot_mix_case_changes(self):
        self.user.permission_overrides["fleet_edit_issues"] = True
        with self.assertRaises(ValidationError): self.apply(occurrence=81, observation="Nova revisão", state="resolved", reason="Correção necessária")
        self.audit.assert_not_called()
