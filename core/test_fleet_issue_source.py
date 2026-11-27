"""Exact, read-only access to the inspection that originated a fleet issue."""
import uuid
from unittest.mock import patch

from django.test import TestCase
from django.utils import timezone

from . import test_fleet_ops as fixtures
from .models import FleetInspection, FleetIssue, FleetProblemAlert, FleetProblemRead, Vehicle


class FleetIssueSourceTests(TestCase):
    setUp = fixtures.FleetTests.setUp
    ready = fixtures.FleetTests.ready
    data = fixtures.FleetTests.data
    operate = fixtures.FleetTests.operate
    pickup = fixtures.FleetTests.pickup

    def source(self):
        self.pickup()
        inspection = FleetInspection.objects.get()
        # Legacy issue: no FleetProblemAlert ledger entry exists.
        issue = FleetIssue.objects.create(
            vehicle=self.vehicle, inspection=inspection, actor=self.tech,
            description="Para-brisa com problema", item="windscreen",
        )
        return issue, inspection

    def url(self, issue):
        return f"/api/fleet/issues/{issue.pk}/inspection/"

    def test_exact_source_not_newest_inspection_and_no_mutations(self):
        issue, original = self.source()
        later = FleetInspection.objects.create(
            custody=original.custody, actor=self.tech, kind="daily",
            day=timezone.localdate(), odometer=1100, fuel="full", answers={},
            notes="Outra inspeção que não originou a avaria",
            request_id=uuid.uuid4(), fingerprint="qa-later-inspection",
        )
        self.api.force_authenticate(self.admin)
        before = (FleetIssue.objects.values().get(), FleetProblemRead.objects.count())
        row = self.api.get("/api/fleet/issues/").data["results"][0]
        self.assertEqual(row["source"], {"inspection": original.pk, "custody": original.custody_id})
        response = self.api.get(self.url(issue))
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["source_issue"], issue.pk)
        self.assertEqual(response.data["id"], original.custody_id)
        self.assertEqual([i["id"] for i in response.data["inspections"]], [original.pk])
        self.assertNotEqual(original.pk, later.pk)
        self.assertEqual(len(response.data["inspections"][0]["photos"]), 5)
        self.assertEqual(before, (FleetIssue.objects.values().get(), FleetProblemRead.objects.count()))
        self.assertFalse(FleetProblemAlert.objects.exists())
        self.assertEqual(self.api.post(self.url(issue), {}, format="json").status_code, 405)

    def test_owner_can_open_but_other_technician_cannot(self):
        issue, inspection = self.source()
        self.assertEqual(self.api.get(self.url(issue)).status_code, 200)
        self.api.force_authenticate(self.other)
        self.assertEqual(self.api.get("/api/fleet/issues/").data["results"],[])
        self.assertEqual(self.api.get(self.url(issue)).status_code, 404)
        photo = inspection.photos.first()
        self.assertEqual(self.api.get(f"/api/fleet/photos/{photo.pk}/file/").status_code, 404)
        issue.state = "resolved"
        issue.save()
        self.assertEqual(self.api.get(self.url(issue)).status_code, 404)

    def test_maintenance_can_read_legacy_problem_photos_not_unrelated_history(self):
        issue, inspection = self.source()
        self.other.permission_overrides = {"fleet_maintenance": True}
        self.other.save()
        self.api.force_authenticate(self.other)
        self.assertEqual(self.api.get(self.url(issue)).status_code, 200)
        for photo in inspection.photos.all():
            response = self.api.get(f"/api/fleet/photos/{photo.pk}/file/")
            self.assertEqual(response.status_code, 200)
            with patch("django.core.signals.request_finished.send"):
                self.assertEqual(b"".join(response.streaming_content), b"qa-photo")
        self.assertEqual(self.api.get("/api/fleet/history/").data["results"], [])
        unrelated = self.data()["photos"][0]
        self.assertEqual(self.api.get(f"/api/fleet/photos/{unrelated}/file/").status_code, 404)
        self.other.permission_overrides = {"fleet_view": False, "fleet_maintenance": True}
        self.other.save()
        self.api.force_authenticate(self.other)
        self.assertEqual(self.api.get(self.url(issue)).status_code, 403)
        photo = inspection.photos.first()
        self.assertEqual(self.api.get(f"/api/fleet/photos/{photo.pk}/file/").status_code, 404)

    def test_manual_unknown_and_inconsistent_sources_never_guess(self):
        issue, inspection = self.source()
        self.api.force_authenticate(self.admin)
        manual = FleetIssue.objects.create(vehicle=self.vehicle, actor=self.tech, description="Relato manual")
        rows = self.api.get("/api/fleet/issues/").data["results"]
        self.assertIsNone(next(r for r in rows if r["id"] == manual.pk)["source"])
        self.assertEqual(self.api.get(self.url(manual)).status_code, 404)
        self.assertEqual(self.api.get("/api/fleet/issues/99999999/inspection/").status_code, 404)
        issue.vehicle = Vehicle.objects.create(name="Outro", plate="TESTE02")
        issue.save()
        rows = self.api.get("/api/fleet/issues/").data["results"]
        self.assertIsNone(next(r for r in rows if r["id"] == issue.pk)["source"])
        self.assertEqual(self.api.get(self.url(issue)).status_code, 403)
