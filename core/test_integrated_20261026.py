import base64
import importlib
import io
import tempfile
from datetime import timedelta
from unittest.mock import patch

from django.apps import apps
from django.db import IntegrityError, transaction
from django.test import TestCase, override_settings
from django.utils import timezone
from PIL import Image

from . import tests as workflow
from . import test_fleet_ops as fleet_fixtures
from .models import (Appointment, FleetIssue, FleetIssueOccurrence, FleetInspection,
                     PermissionProfile, User, UserTeamGroup, VehicleUse)
from .permissions import capabilities


class ProfileAndAvatarTests(TestCase):
    def setUp(self):
        workflow.WorkflowTests.setUp(self)
        folder = tempfile.TemporaryDirectory()
        self.addCleanup(folder.cleanup)
        settings = override_settings(MEDIA_ROOT=folder.name)
        settings.enable(); self.addCleanup(settings.disable)

    def profile(self, **values):
        return PermissionProfile.objects.create(name="Técnico QA", role="technician", permissions={"execute_appointments": True, "fleet_use": True, "multiple_working": True, "multiple_traveling": True}, **values)

    def test_profile_crud_revision_and_users_are_snapshots(self):
        UserTeamGroup.objects.create(name="Grupo QA", active=True)
        r = self.api.post("/api/permission-profiles/", {"name": "Equipe QA", "role": "technician", "organizational_groups": [UserTeamGroup.objects.filter(active=True).first().pk], "permissions": {"execute_appointments": True, "multiple_working": True}}, format="json")
        self.assertEqual(r.status_code, 201, r.data)
        profile = r.data
        payload = {"username": "new-tech", "first_name": "Novo técnico", "password": "QA-only-profile-392873!", "is_technician": True,
                   "permission_profile": profile["id"], "profile_version": 1, "permission_overrides": {"multiple_working": False}}
        created = self.api.post("/api/users/", payload, format="json")
        self.assertEqual(created.status_code, 201, created.data)
        new = User.objects.get(pk=created.data["id"])
        self.assertTrue(capabilities(new)["execute_appointments"])
        self.assertFalse(capabilities(new)["multiple_working"])
        saved = dict(new.permission_overrides)
        url = f"/api/permission-profiles/{profile['id']}/"
        self.assertEqual(self.api.patch(url, {"version": 1, "permissions": {"execute_appointments": False}}, format="json").status_code, 200)
        self.assertEqual(self.api.patch(url, {"version": 1, "name": "Antigo"}, format="json").status_code, 409)
        self.assertEqual(self.api.post("/api/users/", {**payload, "username": "stale-tech"}, format="json").status_code, 400)
        new.refresh_from_db(); self.assertEqual(saved, new.permission_overrides)
        self.assertEqual(self.api.delete(url, {"version": 2}, format="json").status_code, 200)
        new.refresh_from_db(); self.assertEqual(saved, new.permission_overrides)
        self.assertEqual(self.api.post("/api/users/", {**payload, "username": "removed-tech", "profile_version": 3}, format="json").status_code, 400)
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/permission-profiles/").status_code, 403)

    def test_technician_seed_matches_elias_reference_without_rewriting_users(self):
        before = list(User.objects.values("pk", "role", "permission_overrides", "password"))
        module = importlib.import_module("core.migrations.0058_seed_profiles_and_issue_history")
        module.seed(apps, None)
        profile = PermissionProfile.objects.get(name="Técnico")
        self.assertTrue(profile.permissions["gallery_photos"])
        self.assertTrue(profile.permissions["mobile_view_clients"])
        self.assertTrue(profile.permissions["resolve_mobile_sync"])
        self.assertFalse(profile.permissions["apply_discounts"])
        self.assertFalse(profile.permissions["change_prices"])
        self.assertEqual(before, list(User.objects.values("pk", "role", "permission_overrides", "password")))

    def image(self, dimensions=(800, 600)):
        out = io.BytesIO(); Image.new("RGB", dimensions, "navy").save(out, "PNG")
        return "data:image/png;base64," + base64.b64encode(out.getvalue()).decode()

    def test_avatar_size_normalization_private_preview_and_removal_revision(self):
        url = f"/api/users/{self.tech.pk}/"
        r = self.api.patch(url, {"avatar_upload": self.image(), "avatar_expected": None}, format="json")
        self.assertEqual(r.status_code, 200, r.data)
        full, thumb, revision = r.data["avatar_url"], r.data["avatar_thumb_url"], r.data["avatar_revision"]
        self.tech.refresh_from_db()
        with Image.open(self.tech.avatar.path) as img: self.assertEqual(img.size, (512, 512)); self.assertEqual(img.format, "JPEG")
        with Image.open(self.tech.avatar_thumb.path) as img: self.assertEqual(img.size, (96, 96))
        self.assertLess(self.tech.avatar.size, 1024 * 1024)
        self.api.force_authenticate(self.other)
        response = self.api.get(thumb); self.assertEqual(response.status_code, 200)
        with patch("django.core.signals.request_finished.send"): self.assertTrue(b"".join(response.streaming_content))
        self.api.force_authenticate(None)
        self.assertIn(self.api.get(full).status_code, [401, 403])
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.api.patch(url, {"avatar_remove": True, "avatar_expected": None}, format="json").status_code, 400)
        self.assertEqual(self.api.patch(url, {"avatar_remove": True, "avatar_expected": revision}, format="json").status_code, 200)
        self.assertEqual(self.api.get(full).status_code, 404)

    def test_avatar_rejects_oversize_svg_invalid_and_decompression_dimensions(self):
        url = f"/api/users/{self.tech.pk}/"
        for image in ["data:image/png;base64," + base64.b64encode(b"x" * (1024 * 1024 + 1)).decode(),
                      "data:image/svg+xml;base64,PHN2Zz4=", "data:image/png;base64,bm90LWltYWdl", self.image((5000, 5000))]:
            result = self.api.patch(url, {"avatar_upload": image, "avatar_expected": None}, format="json")
            self.assertEqual(result.status_code, 400, result.data)
        self.tech.refresh_from_db(); self.assertFalse(self.tech.avatar)


class ConcurrentExecutionTests(TestCase):
    setUp = workflow.WorkflowTests.setUp
    payload = workflow.WorkflowTests.payload
    book = workflow.WorkflowTests.book

    def jobs(self, car=False):
        a = self.book(vehicle=self.vehicle.pk if car else None)
        b = self.book(vehicle=self.vehicle.pk if car else None, starts_at=(self.start + timedelta(hours=2)).isoformat(), ends_at=(self.start + timedelta(hours=3)).isoformat())
        self.api.force_authenticate(self.tech)
        return a, b

    def move(self, obj, status):
        return self.api.post(f"/api/appointments/{obj['id']}/transition/", {"version": obj["version"], "status": status}, format="json")

    def test_multiple_travel_and_work_default_on_same_car_same_owner(self):
        a, b = self.jobs(car=True)
        self.assertTrue(capabilities(self.tech)["multiple_traveling"])
        a = self.move(a, "traveling"); self.assertEqual(a.status_code, 200, a.data)
        b = self.move(b, "traveling"); self.assertEqual(b.status_code, 200, b.data)
        a = self.move(a.data, "working"); self.assertEqual(a.status_code, 200, a.data)
        b = self.move(b.data, "working"); self.assertEqual(b.status_code, 200, b.data)
        self.assertEqual(VehicleUse.objects.filter(released_at=None).count(), 2)
        self.assertEqual(set(VehicleUse.objects.values_list("responsible_id", flat=True)), {self.tech.pk})

    def test_permissions_independent_paused_counts_and_resume_not_deadlocked(self):
        a, b = self.jobs()
        self.tech.permission_overrides = {"multiple_traveling": False, "multiple_working": False}; self.tech.save()
        a = self.move(a, "traveling").data
        self.assertEqual(self.move(b, "traveling").status_code, 400)
        # One travel and one work are different limits.
        b = self.move(b, "working").data
        paused = self.move(b, "paused").data
        self.assertEqual(self.move(a, "working").status_code, 400)
        resumed = self.move(paused, "working")
        self.assertEqual(resumed.status_code, 200, resumed.data)

    def test_database_still_forbids_same_car_different_responsibles(self):
        a, _ = self.jobs(car=True)
        self.assertEqual(self.move(a, "traveling").status_code, 200)
        self.api.force_authenticate(self.admin)
        other = self.book(technician=self.other.pk, starts_at=(self.start + timedelta(hours=4)).isoformat(), ends_at=(self.start + timedelta(hours=5)).isoformat())
        with self.assertRaises(IntegrityError), transaction.atomic():
            VehicleUse.objects.create(vehicle=self.vehicle, appointment_id=other["id"], responsible=self.other)

    def test_migration_allows_old_workers_but_rejects_forged_owner(self):
        from django.db import connection
        from django.db.migrations.loader import MigrationLoader
        old_apps = MigrationLoader(connection).project_state([("core", "0056_vehicle_deleted_at")]).apps
        old_user = old_apps.get_model("core", "User").objects.create(username="old-worker-qa", password="!")
        self.assertFalse(User.objects.get(pk=old_user.pk).avatar)
        a, _ = self.jobs()
        use = old_apps.get_model("core", "VehicleUse").objects.create(vehicle_id=self.vehicle.pk, appointment_id=a["id"])
        self.assertEqual(VehicleUse.objects.get(pk=use.pk).responsible_id, self.tech.pk)
        with self.assertRaises(IntegrityError), transaction.atomic():
            VehicleUse.objects.filter(pk=use.pk).update(responsible=self.other)


class IssueOccurrenceTests(TestCase):
    setUp = workflow.WorkflowTests.setUp
    ready = fleet_fixtures.FleetTests.ready
    data = fleet_fixtures.FleetTests.data
    operate = fleet_fixtures.FleetTests.operate

    def report(self, action="pickup"):
        self.ready()
        data = self.data(action); data["answers"]["brakes"] = False
        data["notes"] = "Freio faz ruído"
        response = self.operate(data)
        self.assertEqual(response.status_code, 201, response.data)
        return response

    def test_repeat_creates_occurrences_not_duplicate_cases_and_read_only_exact_evidence(self):
        first = self.report(); second = self.report("daily")
        self.assertEqual(FleetIssue.objects.count(), 1)
        issue = FleetIssue.objects.get()
        self.assertEqual(issue.occurrences.count(), 2)
        self.api.force_authenticate(self.admin)
        result = self.api.get("/api/fleet/issues/?state=pending&q=ruído").data["results"]
        self.assertEqual(len(result), 1)
        self.assertEqual(result[0]["occurrence_count"], 2)
        records = self.api.get(f"/api/fleet/issues/{issue.pk}/occurrences/").data["results"]
        self.assertEqual(len(records), 2)
        r = self.api.get(f"/api/fleet/issues/{issue.pk}/occurrences/{records[0]['id']}/inspection/")
        self.assertEqual(r.status_code, 200)
        self.assertEqual(r.data["inspections"][0]["id"], second.data["inspection"])
        self.assertEqual(len(r.data["inspections"][0]["photos"]), 5)
        self.assertEqual(issue.state, "pending")
        # Idempotent reconciliation and backfill cannot duplicate observations.
        from .fleet_issues import record_occurrences
        for inspection in FleetInspection.objects.select_related("custody__vehicle", "actor"):
            record_occurrences(inspection=inspection)
        self.assertEqual(FleetIssueOccurrence.objects.count(), 2)

    def test_resolved_case_then_new_problem_starts_new_case_and_normal_does_not_resolve(self):
        self.report()
        old = FleetIssue.objects.get()
        old.state = "resolved"; old.resolved_at = timezone.now() - timedelta(seconds=1); old.resolution = "Reparo realizado"; old.save()
        self.report("daily")
        self.assertEqual(FleetIssue.objects.count(), 2)
        good = self.data("daily")
        self.assertEqual(self.operate(good).status_code, 201)
        self.assertEqual(FleetIssue.objects.filter(state="pending").count(), 1)

