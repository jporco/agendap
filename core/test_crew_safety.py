"""Regression coverage for every booking participant, not only the lead."""
from datetime import timedelta

from .models import Appointment, Audit, ScheduleReservation, TechnicianAbsence, TechnicianBooking, User
from .test_shared_crew import SharedCrewTests


class CrewSafetyTests(SharedCrewTests):
    def book(self, lead=None, partners=None, hours=0):
        result = self.api.post("/api/appointments/", self.payload(lead or self.lead.pk, partners, hours), format="json")
        self.assertEqual(result.status_code, 201, result.data)
        return result.data

    def patch(self, row, **changes):
        return self.api.patch(f"/api/appointments/{row['id']}/", {"version": row["version"], **changes}, format="json")

    def block(self, model, hours=2):
        return model.objects.create(
            technician=self.mate, created_by=self.admin,
            starts_at=self.start + timedelta(hours=hours),
            ends_at=self.start + timedelta(hours=hours + 1),
        )

    def test_own_only_cannot_add_another_technician(self):
        self.lead.role = "technician"
        self.lead.save()
        self.api.force_authenticate(self.lead)
        result = self.api.post("/api/appointments/", self.payload(self.lead.pk, [self.mate.pk]), format="json")
        self.assertEqual(result.status_code, 400, result.data)
        self.assertFalse(Appointment.objects.exists())

    def test_extra_partner_requires_optional_permission_even_for_admin(self):
        self.mate.is_extra_technician = True
        self.mate.save()
        result = self.api.post("/api/appointments/", self.payload(self.lead.pk, [self.mate.pk]), format="json")
        self.assertEqual(result.status_code, 403, result.data)
        self.assertFalse(Appointment.objects.exists())
        self.admin.permission_overrides = {"schedule_extra_technicians": True}
        self.admin.save()
        row = self.book(partners=[self.mate.pk])
        self.admin.permission_overrides = {}
        self.admin.save()
        result = self.patch(row, partners=[self.mate.pk], description="Instrução sem reagendamento")
        self.assertEqual(result.status_code, 200, result.data)
        result = self.patch(result.data, starts_at=(self.start+timedelta(hours=2)).isoformat(), ends_at=(self.start+timedelta(hours=3)).isoformat())
        self.assertEqual(result.status_code, 403, result.data)

    def test_partner_change_requires_reschedule_not_just_content_permission(self):
        row = self.book()
        editor = User.objects.create_user(username="crew-editor", role="attendant", permission_overrides={"reschedule_appointments": False})
        self.api.force_authenticate(editor)
        result = self.patch(row, partners=[self.mate.pk])
        self.assertEqual(result.status_code, 403, result.data)
        result = self.patch(row, partners=[], description="Apenas conteúdo")
        self.assertEqual(result.status_code, 200, result.data)

    def test_lead_cannot_overlap_someone_already_assigned_as_partner(self):
        self.book(partners=[self.mate.pk])
        result = self.api.post("/api/appointments/", self.payload(self.mate.pk), format="json")
        self.assertEqual(result.status_code, 400, result.data)
        self.assertEqual(Appointment.objects.count(), 1)

    def test_reservation_sees_additional_technician_and_frees_early_completion(self):
        row = self.book(partners=[self.mate.pk])
        self.admin.permission_overrides = {"reserve_slots": True}
        self.admin.save()
        payload = {"technician": self.mate.pk, "note": "Reserva teste", "starts_at": self.start.isoformat(), "ends_at": (self.start+timedelta(hours=1)).isoformat()}
        result = self.api.post("/api/reservations/", payload, format="json")
        self.assertEqual(result.status_code, 400, result.data)
        job = Appointment.objects.get(pk=row["id"])
        job.status = "completed"
        job.completed_at = self.start+timedelta(minutes=20)
        job.save()
        payload["starts_at"] = job.completed_at.isoformat()
        result = self.api.post("/api/reservations/", payload, format="json")
        self.assertEqual(result.status_code, 201, result.data)

    def test_retained_partner_absence_and_reservation_block_drag_without_list(self):
        row = self.book(partners=[self.mate.pk])
        for model in [TechnicianAbsence, ScheduleReservation]:
            with self.subTest(model=model.__name__):
                block = self.block(model)
                result = self.patch(row, starts_at=(self.start+timedelta(hours=2)).isoformat(), ends_at=(self.start+timedelta(hours=3)).isoformat())
                self.assertEqual(result.status_code, 400, result.data)
                job = Appointment.objects.get(pk=row["id"])
                self.assertEqual(job.starts_at, self.start)
                self.assertEqual(job.version, row["version"])
                block.delete()

    def test_removing_partner_allows_moving_to_their_busy_slot_and_audits_names(self):
        row = self.book(partners=[self.mate.pk])
        self.book(self.mate.pk, hours=2)
        result = self.patch(row, partners=[], starts_at=(self.start+timedelta(hours=2)).isoformat(), ends_at=(self.start+timedelta(hours=3)).isoformat())
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(result.data["partner_ids"], [])
        audit = Audit.objects.get(entity_id=row["id"], action="rescheduled")
        self.assertEqual(audit.details["before"]["partners"], [self.mate.username])
        self.assertEqual(audit.details["after"]["partners"], [])

    def test_failed_move_does_not_remove_partner_or_change_version(self):
        row = self.book(partners=[self.mate.pk])
        self.book(hours=2)
        result = self.patch(row, partners=[], starts_at=(self.start+timedelta(hours=2)).isoformat(), ends_at=(self.start+timedelta(hours=3)).isoformat())
        self.assertEqual(result.status_code, 400, result.data)
        job = Appointment.objects.get(pk=row["id"])
        self.assertEqual(job.version, row["version"])
        self.assertTrue(job.crew_slots.filter(technician=self.mate, is_lead=False).exists())

    def test_shared_job_prevents_deletion_but_admin_can_still_disable_access(self):
        row = self.book(partners=[self.mate.pk])
        self.assertEqual(self.api.delete(f"/api/users/{self.mate.pk}/").status_code, 400)
        result = self.api.patch(f"/api/users/{self.mate.pk}/", {"is_active": False}, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        result = self.api.post("/api/appointments/", self.payload(self.other.pk, [self.mate.pk], hours=2), format="json")
        self.assertEqual(result.status_code, 400, result.data)
        self.assertTrue(TechnicianBooking.objects.filter(appointment_id=row["id"], technician=self.mate).exists())

    def swap(self, a, b, **options):
        return self.api.post("/api/appointments/swap/", {"first": a["id"], "second": b["id"], "first_version": a["version"], "second_version": b["version"], "mode": "positions", **options}, format="json")

    def test_simultaneous_swap_does_not_conflict_with_old_crew_mirrors(self):
        a, b = self.book(partners=[self.mate.pk]), self.book(self.other.pk)
        result = self.swap(a, b)
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(Appointment.objects.get(pk=a["id"]).technician_id, self.other.pk)
        self.assertEqual(Appointment.objects.get(pk=b["id"]).technician_id, self.lead.pk)
        self.assertEqual(TechnicianBooking.objects.filter(enforce_overlap=True).count(), 3)

    def test_failed_swap_restores_both_jobs_guards_and_audit(self):
        a, b = self.book(partners=[self.mate.pk]), self.book(self.other.pk, hours=2)
        self.block(TechnicianAbsence)
        before = list(TechnicianBooking.objects.order_by("pk").values())
        for mode, policy in [("positions", "target"), ("technicians", "target")]:
            result = self.swap(a, b, mode=mode, time_policy=policy)
            self.assertEqual(result.status_code, 400, result.data)
            self.assertEqual(list(TechnicianBooking.objects.order_by("pk").values()), before)
            self.assertFalse(Audit.objects.filter(action="swap").exists())
            self.assertEqual(Appointment.objects.get(pk=a["id"]).version, a["version"])

    def test_swap_checks_retained_partner_against_third_appointment(self):
        a, b = self.book(partners=[self.mate.pk]), self.book(self.other.pk, hours=2)
        self.book(self.mate.pk, hours=2)
        result = self.swap(a, b)
        self.assertEqual(result.status_code, 400, result.data)
        self.assertEqual(Appointment.objects.get(pk=a["id"]).starts_at, self.start)
        self.assertTrue(TechnicianBooking.objects.filter(appointment_id=a["id"], technician=self.mate, enforce_overlap=True).exists())

    def test_execution_checks_all_participants_but_only_lead_can_record(self):
        self.mate.permission_overrides = {"multiple_working": False}
        self.mate.save()
        a = self.book(partners=[self.mate.pk])
        b = self.book(self.mate.pk, hours=2)
        self.api.force_authenticate(self.lead)
        result = self.api.post(f"/api/appointments/{a['id']}/transition/", {"version": a["version"], "status": "working"}, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        self.mate.permission_overrides = {"execute_appointments": True, "multiple_working": False}
        self.mate.save()
        self.api.force_authenticate(self.mate)
        result = self.api.post(f"/api/appointments/{b['id']}/transition/", {"version": b["version"], "status": "working"}, format="json")
        self.assertEqual(result.status_code, 400, result.data)
