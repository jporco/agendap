from datetime import timedelta
from django.test import TestCase
from django.db import transaction, IntegrityError
from . import tests as fixtures
from .models import Appointment, Audit, Notification, ScheduleReservation, TechnicianAbsence
from .permissions import capabilities, ROLE_DEFAULTS


class CalendarCoordinationTests(TestCase):
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def setUp(self):
        fixtures.WorkflowTests.setUp(self)
        self.start = self.start.replace(hour=14, minute=0, second=0, microsecond=0)

    def enable(self, user=None):
        user = user or self.admin
        user.permission_overrides = {**user.permission_overrides, "reserve_slots": True, "view_team": True}
        user.save(update_fields=["permission_overrides"])
        self.api.force_authenticate(user)

    def reserve(self, **values):
        self.enable()
        data = {"technician": self.tech.pk, "starts_at": self.start.isoformat(), "ends_at": (self.start+timedelta(hours=1)).isoformat(), "note": "Reserva de teste", **values}
        result = self.api.post("/api/reservations/", data, format="json")
        self.assertEqual(result.status_code, 201, result.data)
        return result.data

    def test_permission_is_opt_in_including_superuser(self):
        self.assertFalse(capabilities(self.admin)["reserve_slots"])
        self.assertTrue(all("reserve_slots" not in defaults for defaults in ROLE_DEFAULTS.values()))
        r = self.api.post("/api/reservations/", {}, format="json")
        self.assertEqual(r.status_code, 403)

    def test_reservation_blocks_booking_and_is_consumed_atomically(self):
        row = self.reserve()
        self.assertEqual(self.api.post("/api/appointments/", self.payload(), format="json").status_code, 400)
        job = self.book(reservation_id=row["id"])
        reserved = ScheduleReservation.objects.get(pk=row["id"])
        self.assertEqual(reserved.appointment_id, job["id"])
        self.assertIsNotNone(reserved.released_at)
        again = self.api.post("/api/appointments/", self.payload(reservation_id=row["id"]), format="json")
        self.assertEqual(again.status_code, 400)
        self.assertEqual(Appointment.objects.count(), 1)

    def test_reservation_conflicts_and_database_guard(self):
        self.reserve()
        r = self.api.post("/api/reservations/", {"technician":self.tech.pk,"starts_at":self.start.isoformat(),"ends_at":(self.start+timedelta(minutes=30)).isoformat(),"note":"Outra reserva"}, format="json")
        self.assertEqual(r.status_code, 400)
        with self.assertRaises(IntegrityError), transaction.atomic():
            ScheduleReservation.objects.create(technician=self.tech,created_by=self.admin,starts_at=self.start,ends_at=self.start+timedelta(minutes=1))

    def test_other_user_cancellation_notifies_owner_and_stale_version_cannot_cancel(self):
        row = self.reserve()
        self.enable(self.other)
        bad = self.api.delete(f"/api/reservations/{row['id']}/", {"version":99}, format="json")
        self.assertEqual(bad.status_code,409)
        result = self.api.delete(f"/api/reservations/{row['id']}/", {"version":row["version"]}, format="json")
        self.assertEqual(result.status_code,204)
        note = Notification.objects.get(user=self.admin,kind="reservation_cancelled")
        self.assertIn(self.other.get_full_name(),note.message)
        self.assertEqual(note.context["technician_name"],self.tech.get_full_name())
        self.assertTrue(Audit.objects.filter(action="cancel_reservation").exists())

    def test_own_release_does_not_notify_and_disappears(self):
        row = self.reserve()
        self.assertEqual(self.api.delete(f"/api/reservations/{row['id']}/",{"version":row["version"]},format="json").status_code,204)
        self.assertFalse(Notification.objects.filter(kind="reservation_cancelled").exists())
        data = self.api.get(f"/api/calendar-blocks/?start={self.start.date()}&end={(self.start+timedelta(days=1)).date()}").data
        self.assertEqual(data["reservations"],[])

    def test_absence_requires_explicit_confirmation_and_is_audited(self):
        r = self.api.post("/api/absences/", {"technician":self.tech.pk,"kind":"leave","intervals":[{"starts_at":self.start.isoformat(),"ends_at":(self.start+timedelta(hours=2)).isoformat()}]}, format="json")
        self.assertEqual(r.status_code,201,r.data)
        denied = self.api.post("/api/appointments/", self.payload(), format="json")
        self.assertEqual(denied.status_code,400)
        self.assertIn("availability_override",denied.data)
        self.book(availability_override=True)
        self.assertTrue(Audit.objects.filter(action="availability_override").exists())

    def test_absence_batch_rolls_back_and_restricted_user_only_sees_self(self):
        base={"starts_at":self.start.isoformat(),"ends_at":(self.start+timedelta(hours=1)).isoformat()}
        r=self.api.post("/api/absences/",{"technician":self.tech.pk,"kind":"vacation","intervals":[base,base]},format="json")
        self.assertEqual(r.status_code,400)
        self.assertEqual(TechnicianAbsence.objects.count(),0)
        TechnicianAbsence.objects.create(technician=self.other,created_by=self.admin,kind="leave",starts_at=self.start,ends_at=self.start+timedelta(hours=1))
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/absences/").status_code,403)
        self.assertEqual(self.api.post("/api/absences/",{},format="json").status_code,403)

    def test_overlap_options_are_independent(self):
        r=self.api.patch("/api/settings/",{"allow_overlaps":True,"allow_vehicle_overlaps":False},format="json")
        self.assertEqual(r.status_code,200,r.data)
        self.book(vehicle=self.vehicle.pk)
        rejected=self.api.post("/api/appointments/",self.payload(technician=self.other.pk,vehicle=self.vehicle.pk),format="json")
        self.assertEqual(rejected.status_code,400)
        self.book(vehicle=None)

    def test_vehicle_overlap_does_not_allow_technician_overlap(self):
        r=self.api.patch("/api/settings/",{"allow_overlaps":False,"allow_vehicle_overlaps":True},format="json")
        self.assertEqual(r.status_code,200,r.data)
        self.book(vehicle=self.vehicle.pk)
        self.book(technician=self.other.pk,vehicle=self.vehicle.pk)
        self.assertEqual(self.api.post("/api/appointments/",self.payload(vehicle=None),format="json").status_code,400)

    def test_audit_history_and_cancel_notifications_identify_the_appointment(self):
        job=self.book()
        patch=self.api.patch(f"/api/appointments/{job['id']}/",{"description":"Nova solicitação","version":job["version"]},format="json")
        self.assertEqual(patch.status_code,200,patch.data)
        r=self.api.delete(f"/api/appointments/{job['id']}/",{"version":patch.data["version"],"reason":"Cancelado pelo cliente"},format="json")
        self.assertEqual(r.status_code,204)
        history=self.api.get(f"/api/appointments/{job['id']}/history/").data
        self.assertEqual(history[0]["action"],"cancel")
        self.assertIn("Cancelado",history[0]["details"]["reason"])
        notes=self.api.get("/api/notifications/").data
        self.assertEqual(notes[0]["kind"],"cancelled")
        self.assertEqual(notes[0]["context"]["identifier"],job["identifier"])
        self.assertEqual(notes[0]["context"]["client_name"],self.customer.effective["name"])
        detail=self.api.get(f"/api/appointments/{job['id']}/").data
        self.assertEqual(detail["activity"]["count"],2)
        self.assertEqual(detail["activity"]["changes"][-1]["kind"],"cancel")

    def test_deleted_notification_survives_with_no_broken_foreign_key(self):
        job=self.book()
        r=self.api.post(f"/api/appointments/{job['id']}/permanent-delete/",{"version":job["version"],"reason":"Duplicado"},format="json")
        self.assertEqual(r.status_code,204,r.data)
        note=Notification.objects.filter(user=self.admin,kind="deleted").get()
        self.assertIsNone(note.appointment_id)
        self.assertEqual(note.context["identifier"],job["identifier"])
        self.assertEqual(Audit.objects.get(action="permanent_delete").details["reason"],"Duplicado")

    def test_session_authenticated_deletion_retains_notification(self):
        job=self.book()
        self.api.force_authenticate(user=None)
        self.api.force_login(self.admin)
        r=self.api.post(f"/api/appointments/{job['id']}/permanent-delete/",{"version":job["version"]},format="json")
        self.assertEqual(r.status_code,204,r.data)
        self.assertTrue(Notification.objects.filter(user=self.admin,kind="deleted").exists())

    def test_draft_includes_client_and_accepts_short_custom_duration(self):
        import uuid
        r=self.api.post("/api/booking-drafts/",{"token":str(uuid.uuid4()),"technician":self.tech.pk,"client":self.customer.pk,"starts_at":self.start.isoformat(),"ends_at":(self.start+timedelta(minutes=12)).isoformat()},format="json")
        self.assertEqual(r.status_code,200,r.data)
        self.api.force_authenticate(self.tech)
        row=self.api.get("/api/booking-drafts/").data[0]
        self.assertEqual(row["client_name"],self.customer.effective["name"])
        self.assertEqual(row["technician_name"],self.tech.get_full_name())

    def test_reservation_note_is_stored_audited_and_sent_to_the_phone(self):
        self.enable()
        blank = self.api.post("/api/reservations/", {"technician": self.tech.pk, "starts_at": self.start.isoformat(), "ends_at": (self.start+timedelta(hours=1)).isoformat(), "note": "  "}, format="json")
        self.assertEqual(blank.status_code, 400)
        row = self.reserve(note="Troca de nobreak")
        self.assertEqual(row["note"], "Troca de nobreak")
        blocks = self.api.get(f"/api/calendar-blocks/?start={self.start.date()}&end={(self.start+timedelta(days=1)).date()}").data
        self.assertEqual(blocks["reservations"][0]["note"], "Troca de nobreak")
        self.assertEqual(Audit.objects.get(action="reserve").details["note"], "Troca de nobreak")
        from django.utils import timezone
        from .mobile import digest
        from .models import MobileSession
        near = timezone.now() + timedelta(hours=1)
        self.reserve(starts_at=near.isoformat(), ends_at=(near+timedelta(minutes=30)).isoformat(), note="Hoje no celular")
        session = MobileSession.objects.create(user=self.tech, token_hash=digest("qa-reservation"), key_version=1, password_fingerprint=digest("x"), expires_at=self.start+timedelta(days=2))
        self.api.force_authenticate(self.tech, token=session)
        sync = self.api.get(f"/api/mobile/sync/?date={self.start.date().isoformat()}").data
        self.assertEqual(sync["reservations"][0]["note"], "Troca de nobreak")
        self.assertEqual(sync["reservations"][0]["creator_name"], self.admin.get_full_name() or self.admin.username)
        changes = self.api.post("/api/mobile/changes/", {"known": {}}, format="json")
        self.assertEqual(changes.status_code, 200, changes.data)
        self.assertIn("Hoje no celular", [row["note"] for row in changes.data["reservations"]])
