"""The completed editor must accept its full request contract, without rewriting evidence."""
from copy import deepcopy
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from . import test_operational_corrections as fixtures
from .crew import partner_ids, replace_partners
from .models import Appointment, Audit, EmailJob, TechnicianAbsence


class CompletedEditingTests(TestCase):
    setUp = fixtures.OperationalCorrectionsTests.setUp
    payload = fixtures.OperationalCorrectionsTests.payload
    book = fixtures.OperationalCorrectionsTests.book
    complete = fixtures.OperationalCorrectionsTests.complete

    def finished(self):
        self.start = timezone.now().replace(second=0, microsecond=0) - timedelta(minutes=30)
        obj = self.complete("email")
        obj.refresh_from_db()
        return obj

    def correct(self, obj, **fields):
        return self.api.post(f"/api/appointments/{obj.pk}/correct/", {
            "version": obj.version, "reason": "Conferência administrativa da O.S.", **fields,
        }, format="json")

    def test_existing_web_payload_with_empty_partners_can_correct_completed_job(self):
        obj = self.finished()
        original = (obj.signature, obj.completed_at, obj.work_started_at, obj.identifier)
        emails = EmailJob.objects.filter(appointment=obj).count()
        response = self.correct(obj, partners=[], description="Entregar monitor no local correto", price="0")
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        self.assertEqual(obj.price, 0)
        self.assertEqual(obj.description, "Entregar monitor no local correto")
        self.assertEqual(obj.status, "completed")
        self.assertEqual((obj.signature, obj.completed_at, obj.work_started_at, obj.identifier), original)
        self.assertEqual(EmailJob.objects.filter(appointment=obj).count(), emails)
        self.assertEqual(obj.report_snapshot["original_content"]["description"], "Verificar rede e equipamentos")

    def test_actual_partner_correction_is_audited_and_stale_retry_is_rejected(self):
        obj = self.finished()
        previous = deepcopy(obj.report_snapshot)
        response = self.correct(obj, partners=[self.other.pk])
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["partner_ids"], [self.other.pk])
        self.assertEqual(self.correct(obj, partners=[]).status_code, 409)
        obj.refresh_from_db()
        revision = obj.report_snapshot["corrections"][-1]
        self.assertEqual(revision["changes"]["partners"]["before"], [])
        self.assertEqual(revision["changes"]["partners"]["after"], [self.other.username])
        self.assertEqual(obj.report_snapshot["original_snapshot"], previous)
        self.assertTrue(Audit.objects.filter(entity_id=obj.pk, action="correct_completed").exists())
        response = self.correct(obj, partners=[])
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["partner_ids"], [])

    def test_unchanged_historical_inactive_partner_does_not_block_text_correction(self):
        obj = self.finished()
        replace_partners(obj, [self.other.pk])
        self.other.is_active = False
        self.other.save(update_fields=["is_active"])
        response = self.correct(obj, partners=[self.other.pk], resolution="Relato revisado após conferência")
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        self.assertEqual(partner_ids(obj), [self.other.pk])
        self.assertEqual(obj.resolution, "Relato revisado após conferência")

    def test_new_inactive_partner_is_rejected_without_partial_revision(self):
        obj = self.finished()
        self.other.is_active = False
        self.other.save(update_fields=["is_active"])
        before = deepcopy(obj.report_snapshot)
        response = self.correct(obj, partners=[self.other.pk], description="Texto que não deve ser salvo")
        self.assertEqual(response.status_code, 400, response.data)
        obj.refresh_from_db()
        self.assertEqual(obj.report_snapshot, before)
        self.assertEqual(partner_ids(obj), [])

    def test_unchanged_extra_partner_does_not_require_new_scheduling_permission(self):
        obj = self.finished()
        replace_partners(obj, [self.other.pk])
        self.other.is_extra_technician = True
        self.other.save(update_fields=["is_extra_technician"])
        response = self.correct(obj, partners=[self.other.pk], description="Correção apenas das instruções")
        self.assertEqual(response.status_code, 200, response.data)

    def test_conflicting_partner_edit_rolls_back_price_and_audit(self):
        obj = self.finished()
        self.book(technician=self.other.pk)
        before = deepcopy(obj.report_snapshot)
        previous_version, previous_price = obj.version, obj.price
        response = self.correct(obj, partners=[self.other.pk], price="0")
        self.assertEqual(response.status_code, 400, response.data)
        obj.refresh_from_db()
        self.assertEqual((obj.version, obj.price), (previous_version, previous_price))
        self.assertEqual(obj.report_snapshot, before)
        self.assertEqual(partner_ids(obj), [])
        self.assertFalse(Audit.objects.filter(entity_id=obj.pk, action="correct_completed").exists())

    def test_unauthorized_and_evidence_changes_stay_blocked(self):
        obj = self.finished()
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.correct(obj, partners=[], price="0").status_code, 403)
        self.api.force_authenticate(self.admin)
        for key in ["signature", "status", "completed_at", "work_started_at", "report_number", "created_by"]:
            with self.subTest(key=key):
                self.assertEqual(self.correct(obj, **{key: "invalid"}).status_code, 400)
        obj.refresh_from_db()
        self.assertFalse(obj.report_snapshot.get("corrections"))

    def test_confirmed_absence_exception_works_in_completed_editor(self):
        obj = self.finished()
        TechnicianAbsence.objects.create(technician=self.other, created_by=self.admin,
            starts_at=obj.starts_at, ends_at=obj.ends_at)
        denied = self.correct(obj, technician=self.other.pk)
        self.assertEqual(denied.status_code, 400, denied.data)
        response = self.correct(obj, technician=self.other.pk, availability_override=True)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(Audit.objects.filter(entity_id=obj.pk, action="availability_override").exists())

    def test_historical_reassignment_allows_adjacent_job_at_actual_completion(self):
        obj = self.finished()
        # The retained completed interval ends exactly where this next job begins.
        boundary = obj.completed_at.replace(second=0, microsecond=0)
        obj.completed_at = boundary
        obj.save()
        self.book(technician=self.other.pk, starts_at=boundary.isoformat(),
            ends_at=(boundary+timedelta(hours=1)).isoformat())
        response = self.correct(obj, technician=self.other.pk)
        self.assertEqual(response.status_code, 200, response.data)
