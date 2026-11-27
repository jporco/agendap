import uuid
from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from . import tests as fixtures
from .models import (
    Appointment,
    Charge,
    EmailJob,
    ExecutionChoice,
    MobileSession,
    ScheduleReservation,
)


class CollaborationTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    book = fixtures.WorkflowTests.book
    payload = fixtures.WorkflowTests.payload

    def shared(self):
        job = self.book(partners=[self.other.pk])
        self.job = Appointment.objects.get(pk=job["id"])
        from .mobile import digest

        MobileSession.objects.create(
            user=self.other,
            token_hash=uuid.uuid4().hex,
            key_version=self.company.mobile_key_version,
            password_fingerprint=digest(self.other.password),
            expires_at=timezone.now() + timedelta(days=1),
            last_seen_at=timezone.now(),
        )
        self.api.force_authenticate(self.tech)
        return self.job

    def choose(self, mode, key=None, **extra):
        return self.api.post(
            f"/api/appointments/{self.job.pk}/execution-mode/",
            {
                "request_id": key or str(uuid.uuid4()),
                "mode": mode,
                "version": self.job.version,
                "confirm_independent_orders": True,
                **extra,
            },
            format="json",
        )

    def stage(self, user, changes, base):
        self.api.force_authenticate(user)
        return self.api.patch(
            f"/api/appointments/{self.job.pk}/joint-draft/",
            {"changes": changes, "base": base},
            format="json",
        )

    def transition(self, user, target, **values):
        self.job.refresh_from_db()
        self.api.force_authenticate(user)
        return self.api.post(
            f"/api/appointments/{self.job.pk}/transition/",
            {"version": self.job.version, "status": target, **values},
            format="json",
        )

    def test_solo_splits_once_and_does_not_copy_signatures_or_collections(self):
        self.shared()
        Charge.objects.create(
            appointment=self.job,
            label="Material",
            amount=10,
            created_by=self.admin,
            collected=True,
            collected_by=self.admin,
            collected_at=timezone.now(),
        )
        key = str(uuid.uuid4())
        first = self.choose("solo", key)
        self.assertEqual(first.status_code, 200, first.data)
        self.assertEqual(self.choose("solo", key).status_code, 200)
        self.assertEqual(Appointment.objects.count(), 2)
        self.assertEqual(ExecutionChoice.objects.count(), 1)
        own, mate = Appointment.objects.order_by("pk")
        self.assertEqual(own.execution_mode, "solo")
        self.assertEqual(mate.execution_group, own.execution_group)
        self.assertNotEqual(mate.identifier, own.identifier)
        self.assertEqual(own.crew_slots.count(), 1)
        self.assertEqual(mate.crew_slots.count(), 1)
        self.assertEqual(mate.signature, "")
        self.assertIsNone(mate.completed_at)
        self.assertFalse(mate.charges.get().collected)
        self.assertTrue(own.charges.get().collected)

    def test_partner_can_choose_solo_and_receives_the_new_identity(self):
        self.shared()
        self.api.force_authenticate(self.other)
        reply = self.choose("solo")
        self.assertEqual(reply.status_code, 200, reply.data)
        self.assertNotEqual(reply.data["id"], self.job.pk)
        self.assertEqual(reply.data["technician"], self.other.pk)
        self.assertEqual(self.transition(self.tech, "working").status_code, 200)
        mate = Appointment.objects.get(pk=reply.data["id"])
        self.assertEqual(mate.status, "scheduled")

    def test_joint_accepts_both_technicians_and_closes_only_once(self):
        self.shared()
        self.assertEqual(self.choose("joint").status_code, 200)
        self.assertEqual(self.transition(self.other, "working").status_code, 200)
        fields = {
            "resolution": "Equipamento testado em conjunto",
            "recipient_name": "Cliente QA",
            "signature": fixtures.signature(),
            "recipient_document": "52998224725",
            "document_index": 0,
        }
        current = self.api.get(f"/api/appointments/{self.job.pk}/joint-draft/").data[
            "fields"
        ]
        saved = self.stage(self.tech, fields, {key: current[key] for key in fields})
        self.assertEqual(saved.status_code, 200, saved.data)
        body = {
            "resolution": fields["resolution"],
            "recipient_name": fields["recipient_name"],
            "signature": fields["signature"],
            "recipient_document": fields["recipient_document"],
            "document_type": "CPF",
            "checklist_answers": {},
        }
        final = self.transition(self.other, "completed", **body)
        self.assertEqual(final.status_code, 200, final.data)
        self.assertEqual(Appointment.objects.count(), 1)
        self.job.refresh_from_db()
        self.assertTrue(
            all(slot.status == "completed" for slot in self.job.crew_slots.all())
        )
        self.assertIn(self.other.username, self.job.report_snapshot["technician"])
        queued = EmailJob.objects.count()
        duplicate = self.api.post(
            f"/api/appointments/{self.job.pk}/transition/",
            {"version": self.job.version - 1, "status": "completed", **body},
            format="json",
        )
        self.assertEqual(duplicate.status_code, 409)
        self.assertEqual(EmailJob.objects.count(), queued)
        self.assertEqual(
            self.stage(
                self.tech, {"resolution": "mudar"}, {"resolution": fields["resolution"]}
            ).status_code,
            409,
        )

    def test_independent_field_edits_merge_but_same_field_conflicts(self):
        self.shared()
        self.choose("joint")
        first = self.stage(self.tech, {"resolution": "Trocou cabo"}, {"resolution": ""})
        self.assertEqual(first.status_code, 200, first.data)
        second = self.stage(
            self.other, {"internal_notes": "Aguardando retorno"}, {"internal_notes": ""}
        )
        self.assertEqual(second.status_code, 200)
        conflict = self.stage(
            self.other, {"resolution": "Outro relato"}, {"resolution": ""}
        )
        self.assertEqual(conflict.status_code, 409)
        self.assertEqual(conflict.data["fields"]["resolution"], "Trocou cabo")
        self.assertEqual(
            conflict.data["fields"]["internal_notes"], "Aguardando retorno"
        )

    def test_checklist_merges_different_questions_and_protects_same_question(self):
        self.company.completion_checklist = [
            {"id": "a", "label": "Primeiro", "required": False},
            {"id": "b", "label": "Segundo", "required": False},
        ]
        self.company.save()
        self.shared()
        self.choose("joint")
        self.assertEqual(
            self.stage(self.tech, {"answers": {"a": 1}}, {"answers": {}}).status_code,
            200,
        )
        response = self.stage(self.other, {"answers": {"b": 2}}, {"answers": {}})
        self.assertEqual(response.status_code, 200)
        self.assertEqual(response.data["fields"]["answers"], {"a": 1, "b": 2})
        self.assertEqual(
            self.stage(self.other, {"answers": {"a": 2}}, {"answers": {}}).status_code,
            409,
        )

    def test_invalid_mode_unassigned_actor_stale_state_and_opt_in(self):
        self.shared()
        self.assertEqual(
            self.choose("solo", confirm_independent_orders=False).status_code, 400
        )
        self.assertEqual(self.choose("invalid").status_code, 400)
        self.assertEqual(self.choose("joint", version=0).status_code, 409)
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.choose("joint").status_code, 403)
        self.assertEqual(
            self.api.get(f"/api/appointments/{self.job.pk}/joint-draft/").status_code,
            403,
        )
        self.assertEqual(Appointment.objects.count(), 1)

    def test_cannot_change_joint_to_solo_or_split_started_legacy(self):
        self.shared()
        self.transition(self.tech, "working")
        self.job.refresh_from_db()
        self.assertEqual(self.choose("solo").status_code, 400)
        self.job.status = "scheduled"
        self.job.work_started_at = None
        self.job.save()
        self.job.refresh_from_db()
        self.assertEqual(self.choose("joint").status_code, 200)
        self.assertEqual(self.choose("solo").status_code, 409)

    def test_partner_receives_cache_and_ticket_without_gaining_legacy_execution(self):
        self.start = timezone.now() + timedelta(days=1)
        self.shared()
        session = MobileSession.objects.create(
            user=self.other,
            token_hash=uuid.uuid4().hex,
            key_version=1,
            password_fingerprint="QA",
            expires_at=timezone.now() + timedelta(days=1),
        )
        self.api.force_authenticate(self.other, token=session)
        result = self.api.post("/api/mobile/changes/", {"known": {}}, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        rows = [row for row in result.data["appointments"] if row["id"] == self.job.pk]
        self.assertTrue(rows and rows[0]["offline_ticket"])
        self.assertEqual(self.transition(self.other, "working").status_code, 403)

    def test_active_joint_order_outside_date_window_stays_in_partner_cache(self):
        self.start = timezone.now() + timedelta(days=90)
        self.shared()
        self.choose("joint")
        self.assertEqual(self.transition(self.tech, "working").status_code, 200)
        session = MobileSession.objects.create(
            user=self.other,
            token_hash=uuid.uuid4().hex,
            key_version=1,
            password_fingerprint="QA",
            expires_at=timezone.now() + timedelta(days=1),
        )
        self.api.force_authenticate(self.other, token=session)
        result = self.api.post("/api/mobile/changes/", {"known": {}}, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertIn(str(self.job.pk), result.data["manifest"])
        self.assertTrue(
            any(row["id"] == self.job.pk for row in result.data["appointments"])
        )

    def test_solo_completion_does_not_close_or_sign_other_order(self):
        self.shared()
        self.choose("solo")
        self.assertEqual(self.transition(self.tech, "working").status_code, 200)
        final = self.transition(
            self.tech,
            "completed",
            resolution="Feito sozinho",
            recipient_name="Cliente QA",
            recipient_document="52998224725",
            document_type="CPF",
            signature=fixtures.signature(),
            checklist_answers={},
        )
        self.assertEqual(final.status_code, 200, final.data)
        peer = Appointment.objects.exclude(pk=self.job.pk).get()
        self.assertEqual(peer.status, "scheduled")
        self.assertEqual(peer.signature, "")
        self.assertIsNone(peer.completed_at)


class ReservationEditTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def row(self):
        self.admin.permission_overrides = {"reserve_slots": True}
        self.admin.save()
        return ScheduleReservation.objects.create(
            technician=self.tech,
            created_by=self.admin,
            starts_at=self.start,
            ends_at=self.start + timedelta(hours=1),
            note="Original",
        )

    def edit(self, row, **values):
        return self.api.patch(
            f"/api/reservations/{row.pk}/",
            {"version": row.version, **values},
            format="json",
        )

    def test_edit_preserves_author_creation_time_and_rejects_stale_or_released(self):
        row = self.row()
        stamp = row.created_at
        self.assertEqual(self.edit(row, note="Motivo corrigido").status_code, 200)
        self.assertEqual(self.edit(row, note="Antigo").status_code, 409)
        row.refresh_from_db()
        self.assertEqual(row.created_at, stamp)
        self.assertEqual(row.created_by, self.admin)
        row.released_at = timezone.now()
        row.save()
        self.assertEqual(self.edit(row, note="Indisponível").status_code, 400)

    def test_edit_checks_other_reservations_appointments_and_permissions(self):
        row = self.row()
        self.book(technician=self.other.pk)
        self.assertEqual(self.edit(row, technician=self.other.pk).status_code, 400)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.edit(row, note="Sem permissão").status_code, 403)
