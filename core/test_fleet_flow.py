from datetime import timedelta

from django.test import TestCase
from django.utils import timezone

from . import test_fleet_ops as fixtures
from .models import (
    Appointment,
    FleetCustody,
    FleetInspection,
    FleetIssue,
    FleetLeg,
    FleetProblemAlert,
    FleetProblemRead,
    Notification,
)


class FleetFlowTests(TestCase):
    setUp = fixtures.FleetTests.setUp
    payload = fixtures.FleetTests.payload
    book = fixtures.FleetTests.book
    data = fixtures.FleetTests.data
    operate = fixtures.FleetTests.operate

    def test_transfer_with_reconciled_equal_timestamps_still_requires_check(self):
        import uuid
        self.configure(transfer=True)
        at=timezone.now()-timedelta(minutes=10)
        first=FleetCustody.objects.create(user=self.tech,vehicle=self.vehicle,start_km=1,start_fuel='half',started_at=at,ended_at=at)
        FleetInspection.objects.create(custody=first,actor=self.tech,kind='pickup',day=timezone.localdate(at),created_at=at,odometer=1,fuel='half',request_id=uuid.uuid4(),fingerprint='qa',answers={})
        FleetCustody.objects.create(user=self.other,vehicle=self.vehicle,start_km=1,start_fuel='half',started_at=at,ended_at=at)
        car=next(c for c in self.api.get('/api/fleet/').data['vehicles'] if c['id']==self.vehicle.pk)
        self.assertTrue(car['check_required'])

    def configure(self, daily=False, transfer=False, passing=False):
        self.company.fleet_enabled = True
        self.company.fleet_checklist_required = daily
        self.company.fleet_transfer_checklist_required = transfer
        self.company.fleet_pass_checklist_required = passing
        self.company.save()
        self.api.force_authenticate(self.tech)

    def test_both_rules_default_off_and_independent_optimistic_update(self):
        self.assertFalse(self.company.fleet_checklist_required)
        self.assertFalse(self.company.fleet_transfer_checklist_required)
        self.assertFalse(self.company.fleet_pass_checklist_required)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/fleet/policy/").status_code, 403)
        self.api.force_authenticate(self.admin)
        initial = self.api.get("/api/fleet/policy/").data
        self.assertIn("pass_checklist_required", initial)
        changed = {**initial, "pass_checklist_required": True}
        self.assertEqual(
            self.api.post("/api/fleet/policy/", changed, format="json").status_code, 200
        )
        self.assertEqual(
            self.api.post("/api/fleet/policy/", initial, format="json").status_code, 409
        )
        self.company.refresh_from_db()
        self.assertFalse(self.company.fleet_checklist_required)
        self.assertFalse(self.company.fleet_transfer_checklist_required)
        self.assertTrue(self.company.fleet_pass_checklist_required)

    def test_optional_pickup_and_transfer_do_not_fabricate_inspection(self):
        self.configure()
        self.assertEqual(self.operate(self.data(inspect=False)).status_code, 201)
        self.assertFalse(self.api.get("/api/fleet/").data["own"]["check_required"])
        self.assertEqual(self.operate(self.data("return", False)).status_code, 201)
        self.api.force_authenticate(self.other)
        self.assertEqual(
            self.operate(self.data(inspect=False, user=self.other)).status_code, 201
        )
        self.assertFalse(FleetInspection.objects.exists())

    def test_daily_only_is_vehicle_day_not_every_appointment_or_holder(self):
        self.configure(daily=True)
        self.assertEqual(self.operate(self.data(inspect=False)).status_code, 400)
        self.assertEqual(self.operate(self.data()).status_code, 201)
        self.assertEqual(self.operate(self.data("return", False)).status_code, 201)
        self.api.force_authenticate(self.other)
        self.assertEqual(
            self.operate(self.data(inspect=False, user=self.other)).status_code, 201
        )
        FleetInspection.objects.update(day=timezone.localdate() - timedelta(days=1))
        self.assertTrue(self.api.get("/api/fleet/").data["own"]["check_required"])

    def test_transfer_only_requires_new_holder_not_same_holder_next_day(self):
        self.configure(transfer=True)
        self.assertEqual(self.operate(self.data(inspect=False)).status_code, 201)
        self.assertEqual(self.operate(self.data("return", False)).status_code, 201)
        self.api.force_authenticate(self.other)
        self.assertEqual(
            self.operate(self.data(inspect=False, user=self.other)).status_code, 400
        )
        self.assertEqual(self.operate(self.data(user=self.other)).status_code, 201)
        FleetInspection.objects.update(day=timezone.localdate() - timedelta(days=1))
        self.assertFalse(self.api.get("/api/fleet/").data["own"]["check_required"])

    def test_pass_rule_alone_requires_receiver_check_in_not_return(self):
        """Terceira regra: passar o carro exige check-in de quem recebe; devolver não."""
        self.configure(passing=True)
        self.assertEqual(self.operate(self.data(inspect=False)).status_code, 201)
        self.assertEqual(self.operate(self.data("return", False)).status_code, 201)
        self.api.force_authenticate(self.other)
        free = next(
            c for c in self.api.get("/api/fleet/").data["vehicles"] if c["id"] == self.vehicle.pk
        )
        self.assertTrue(free["responsible_changed"])
        self.assertTrue(free["check_required"])
        self.assertEqual(
            self.operate(self.data(inspect=False, user=self.other)).status_code, 400
        )
        self.assertEqual(self.operate(self.data(user=self.other)).status_code, 201)
        self.assertEqual(self.operate(self.data("return", False, user=self.other)).status_code, 201)
        self.assertEqual(self.operate(self.data(inspect=False, user=self.other)).status_code, 201)

    def test_request_handoff_requires_checklist_for_receiver_not_same_tech_same_day(self):
        """Passar o carro (solicitar + devolver): com a regra ligada, quem recebe faz check-in; quem devolve não."""
        from .models import FleetRequest

        self.configure(daily=True, transfer=True)
        self.assertEqual(self.operate(self.data()).status_code, 201)
        overview = self.api.get("/api/fleet/").data
        self.assertIn("viewer", overview)
        own = overview["own"]
        self.assertFalse(own["check_required"])
        car = next(c for c in overview["vehicles"] if c["id"] == self.vehicle.pk)
        self.assertEqual(car["last_holder"], self.tech.pk)
        self.assertFalse(car["responsible_changed"])

        self.api.force_authenticate(self.other)
        asked = self.api.post(
            "/api/fleet/requests/", {"vehicle": self.vehicle.pk}, format="json"
        )
        self.assertEqual(asked.status_code, 200, asked.data)
        waiting = next(
            c for c in self.api.get("/api/fleet/").data["vehicles"] if c["id"] == self.vehicle.pk
        )
        self.assertTrue(waiting["responsible_changed"])
        self.assertTrue(waiting["check_required"])

        self.api.force_authenticate(self.tech)
        self.assertEqual(self.operate(self.data("return", False)).status_code, 201)
        self.assertEqual(FleetRequest.objects.get().state, "ready")

        self.api.force_authenticate(self.other)
        free = next(
            c for c in self.api.get("/api/fleet/").data["vehicles"] if c["id"] == self.vehicle.pk
        )
        self.assertTrue(free["responsible_changed"])
        self.assertTrue(free["check_required"])
        self.assertEqual(
            self.operate(self.data(inspect=False, user=self.other)).status_code, 400
        )
        self.assertEqual(self.operate(self.data(user=self.other)).status_code, 201)
        self.assertEqual(self.operate(self.data("return", False, user=self.other)).status_code, 201)

        # Same technician reclaims the same day with nobody else in between: no new check-in.
        self.assertEqual(self.operate(self.data(inspect=False, user=self.other)).status_code, 201)
        again = self.api.get("/api/fleet/").data
        self.assertFalse(again["own"]["check_required"])
        held = next(c for c in again["vehicles"] if c["id"] == self.vehicle.pk)
        self.assertFalse(held["responsible_changed"])
        self.assertEqual(held["last_holder"], self.other.pk)

    def test_problem_read_does_not_resolve_issue_and_repeat_evidence_has_new_alert(
        self,
    ):
        self.configure()
        first = self.data()
        first["answers"]["brakes"] = False
        response = self.operate(first)
        self.assertEqual(response.status_code, 201, response.data)
        self.assertEqual(self.operate(first).status_code, 200)
        second = self.data("daily")
        second["answers"]["brakes"] = False
        self.assertEqual(self.operate(second).status_code, 201)
        self.assertEqual(FleetIssue.objects.count(), 1)
        self.assertEqual(FleetProblemAlert.objects.count(), 2)
        self.assertEqual(self.api.get("/api/fleet/problem-alerts/").status_code, 403)
        self.api.force_authenticate(self.admin)
        result = self.api.get("/api/fleet/problem-alerts/").data
        self.assertEqual(result["unread"], 2)
        pk = result["results"][0]["id"]
        detail = self.api.get(f"/api/fleet/problem-alerts/{pk}/")
        self.assertEqual(len(detail.data["inspection"]["photos"]), 5)
        self.assertFalse(FleetProblemRead.objects.exists())
        self.assertEqual(
            self.api.post(
                f"/api/fleet/problem-alerts/{pk}/", {"action":"acknowledge"}, format="json"
            ).status_code,
            200,
        )
        self.api.post(f"/api/fleet/problem-alerts/{pk}/", {"action":"acknowledge"}, format="json")
        self.assertEqual(FleetProblemRead.objects.count(), 1)
        self.assertEqual(self.api.get("/api/fleet/problem-alerts/").data["unread"], 1)
        self.assertEqual(FleetIssue.objects.get().state, "pending")
        self.tech.permission_overrides = {
            **self.tech.permission_overrides,
            "fleet_reports": True,
        }
        self.tech.save()
        self.api.force_authenticate(self.tech)
        self.assertEqual(
            self.api.get("/api/fleet/problem-alerts/?summary=1").data["unread"], 2
        )

    def test_no_car_choice_does_not_link_current_custody(self):
        job = self.book()
        self.configure()
        self.operate(self.data(inspect=False))
        response = self.api.post(
            f"/api/appointments/{job['id']}/transition/",
            {"version": job["version"], "status": "working", "vehicle": None},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        saved = Appointment.objects.get(pk=job["id"])
        self.assertIsNone(saved.vehicle_id)
        self.assertFalse(FleetLeg.objects.filter(appointment=saved).exists())
        from .fleet_offline import link_jobs

        self.assertEqual(link_jobs(FleetCustody.objects.get()), [])

    def test_same_car_valid_inspection_starts_without_repeating_and_no_self_alert(self):
        job = self.book()
        self.configure(daily=True, transfer=True)
        self.operate(self.data())
        Notification.objects.all().delete()
        response = self.api.post(
            f"/api/appointments/{job['id']}/transition/",
            {
                "version": job["version"],
                "status": "traveling",
                "vehicle": self.vehicle.pk,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(FleetInspection.objects.count(), 1)
        self.assertEqual(FleetLeg.objects.count(), 1)
        self.assertFalse(Notification.objects.filter(user=self.tech).exists())
        notice = Notification.objects.get(user=self.admin)
        self.assertEqual(notice.context["actor_id"], self.tech.pk)
        self.assertTrue(notice.context["client_name"])
        self.assertEqual(
            notice.context["technician_name"],
            self.tech.get_full_name() or self.tech.username,
        )

    def test_old_inspection_cannot_bypass_daily_rule_in_online_start(self):
        job = self.book()
        self.configure(daily=True)
        self.operate(self.data())
        FleetInspection.objects.update(day=timezone.localdate() - timedelta(days=1))
        response = self.api.post(
            f"/api/appointments/{job['id']}/transition/",
            {
                "version": job["version"],
                "status": "working",
                "vehicle": self.vehicle.pk,
            },
            format="json",
        )
        self.assertEqual(response.status_code, 400)
        self.assertEqual(Appointment.objects.get(pk=job["id"]).status, "scheduled")
