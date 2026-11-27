from datetime import timedelta

from django.test import TestCase

from . import tests as fixtures
from .models import Appointment, Audit, CompanySettings, Event
from .offline_sync import policy_digest


class ServiceChecklistTests(TestCase):
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def setUp(self):
        fixtures.WorkflowTests.setUp(self)
        self.company.require_signature = False
        self.company.completion_checklist = [
            {"id": "global", "label": "Item geral", "required": True}
        ]
        self.company.save()
        self.global_item = {"id": "global", "label": "Item geral", "required": True}
        self.custom = [
            {"id": "foto_tinta", "label": "Tirou foto antes e depois da tinta?", "required": True},
            {"id": "foto_impressora", "label": "Tirou foto da impressora?", "required": True},
        ]

    def working(self, row):
        self.api.force_authenticate(self.tech)
        result = self.api.post(
            f"/api/appointments/{row['id']}/transition/",
            {"version": row["version"], "status": "working"},
            format="json",
        )
        self.assertEqual(result.status_code, 200, result.data)
        return result.data

    def close(self, row, answers):
        return self.api.post(
            f"/api/appointments/{row['id']}/transition/",
            {
                "version": row["version"],
                "status": "completed",
                "resolution": "Serviço realizado no local",
                "recipient_name": "Recebedor",
                "checklist_answers": answers,
            },
            format="json",
        )

    def test_default_uses_global_list_without_copying_it(self):
        self.service.completion_checklist = self.custom
        self.service.save()
        row = self.book()
        self.assertEqual(row["completion_requirements"]["checklist"], [self.global_item])
        self.assertEqual(self.service.checklist_mode, "default")
        self.assertEqual(
            CompanySettings.objects.get(pk=1).completion_checklist, [self.global_item]
        )
        row = self.working(row)
        self.assertEqual(self.close(row, {}).status_code, 400)
        self.assertEqual(self.close(row, {"global": False}).status_code, 400)
        done = self.close(row, {"global": True})
        self.assertEqual(done.status_code, 200, done.data)
        saved = Appointment.objects.get(pk=row["id"])
        self.assertEqual(saved.checklist_answers, {"global": True})
        self.assertEqual(
            saved.report_snapshot["requirements"]["checklist"], [self.global_item]
        )
        self.assertTrue(
            Event.objects.filter(appointment=saved, kind="completed").exists()
        )
        self.assertTrue(
            Audit.objects.filter(entity="Appointment", entity_id=saved.pk, action="completed").exists()
        )
        again = self.close(done.data, {"global": False})
        self.assertEqual(again.status_code, 400)
        saved.refresh_from_db()
        self.assertEqual(saved.checklist_answers, {"global": True})

    def test_custom_list_is_required_and_frozen_after_finish(self):
        probe = Appointment.objects.select_related("service", "client").get(
            pk=self.book()["id"]
        )
        before = policy_digest(probe, self.company)
        updated = self.api.patch(
            f"/api/services/{self.service.pk}/",
            {"checklist_mode": "custom", "completion_checklist": self.custom},
            format="json",
        )
        self.assertEqual(updated.status_code, 200, updated.data)
        self.assertEqual(
            CompanySettings.objects.get(pk=1).completion_checklist, [self.global_item]
        )
        row = self.book(
            starts_at=(self.start + timedelta(hours=3)).isoformat(),
            ends_at=(self.start + timedelta(hours=4)).isoformat(),
        )
        self.assertEqual(row["completion_requirements"]["checklist"], self.custom)
        opened = Appointment.objects.select_related("service", "client").get(pk=row["id"])
        self.assertNotEqual(before, policy_digest(opened, self.company))
        row = self.working(row)
        self.assertEqual(self.close(row, {}).status_code, 400)
        self.assertEqual(
            self.close(row, {"foto_tinta": True, "foto_impressora": False}).status_code,
            400,
        )
        done = self.close(row, {"foto_tinta": True, "foto_impressora": True})
        self.assertEqual(done.status_code, 200, done.data)
        saved = Appointment.objects.get(pk=row["id"])
        self.assertEqual(
            [item["label"] for item in saved.report_snapshot["requirements"]["checklist"]],
            [item["label"] for item in self.custom],
        )
        self.service.completion_checklist = []
        self.service.save()
        saved.refresh_from_db()
        self.assertEqual(len(saved.report_snapshot["requirements"]["checklist"]), 2)
        detail = self.api.get(f"/api/appointments/{saved.pk}/")
        self.assertEqual(len(detail.data["completion_requirements"]["checklist"]), 2)

    def test_custom_empty_does_not_fall_back_and_optional_allows_nao(self):
        self.service.checklist_mode = "custom"
        self.service.completion_checklist = []
        self.service.save()
        row = self.working(self.book())
        self.assertEqual(row["completion_requirements"]["checklist"], [])
        done = self.close(row, {})
        self.assertEqual(done.status_code, 200, done.data)
        self.service.completion_checklist = [
            {"id": "opcional", "label": "Observou o equipamento?", "required": False}
        ]
        self.service.save()
        later = self.working(
            self.book(
                starts_at=(self.start + timedelta(hours=3)).isoformat(),
                ends_at=(self.start + timedelta(hours=4)).isoformat(),
            )
        )
        self.assertEqual(self.close(later, {}).status_code, 400)
        accepted = self.close(later, {"opcional": False})
        self.assertEqual(accepted.status_code, 200, accepted.data)

    def test_invalid_item_and_catalog_permission(self):
        rejected = self.api.patch(
            f"/api/services/{self.service.pk}/",
            {
                "checklist_mode": "custom",
                "completion_checklist": [
                    {"id": "x", "label": "Pergunta", "required": "yes"}
                ],
            },
            format="json",
        )
        self.assertEqual(rejected.status_code, 400)
        self.api.force_authenticate(self.tech)
        denied = self.api.patch(
            f"/api/services/{self.service.pk}/",
            {"checklist_mode": "custom"},
            format="json",
        )
        self.assertEqual(denied.status_code, 403)
        self.service.refresh_from_db()
        self.assertEqual(self.service.checklist_mode, "default")

    def test_default_mode_drops_private_items(self):
        saved = self.api.patch(
            f"/api/services/{self.service.pk}/",
            {"checklist_mode": "custom", "completion_checklist": self.custom},
            format="json",
        )
        self.assertEqual(saved.status_code, 200, saved.data)
        cleared = self.api.patch(
            f"/api/services/{self.service.pk}/",
            {"checklist_mode": "default", "completion_checklist": self.custom},
            format="json",
        )
        self.assertEqual(cleared.status_code, 200, cleared.data)
        self.assertEqual(cleared.data["checklist_mode"], "default")
        self.assertEqual(cleared.data["completion_checklist"], [])
        self.service.refresh_from_db()
        self.assertEqual(self.service.completion_checklist, [])
