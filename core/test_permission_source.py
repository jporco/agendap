from django.test import TestCase

from .models import PermissionProfile, User
from .permissions import capabilities
from . import tests as fixtures


class PermissionSourceTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def test_profile_and_individual_grants_are_independent(self):
        profile = PermissionProfile.objects.create(
            name="Consulta", role="attendant", permissions={"view_team": True}
        )
        self.tech.permission_profile = profile
        self.tech.follow_permission_profile = True
        self.tech.permission_overrides = {"fleet_view": True, "view_team_messages": True}
        self.tech.save()
        self.assertTrue(capabilities(self.tech)["view_team"])
        self.assertFalse(capabilities(self.tech)["fleet_view"])
        self.assertFalse(capabilities(self.tech)["view_team_messages"])

        result = self.api.patch(
            f"/api/permission-profiles/{profile.pk}/",
            {"version": profile.version, "permissions": {"view_team_messages": True}},
            format="json",
        )
        self.assertEqual(result.status_code, 200, result.data)
        self.tech = User.objects.get(pk=self.tech.pk)
        self.assertTrue(capabilities(self.tech)["view_team_messages"])
        self.assertFalse(capabilities(self.tech)["view_team"])

        result = self.api.patch(
            f"/api/users/{self.tech.pk}/",
            {"follow_permission_profile": False, "read_only": True},
            format="json",
        )
        self.assertEqual(result.status_code, 200, result.data)
        self.tech.refresh_from_db()
        self.assertTrue(capabilities(self.tech)["fleet_view"])
        self.assertFalse(capabilities(self.tech)["create_appointments"])
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/team-messages/").status_code, 200)
        self.assertEqual(self.api.post("/api/team-messages/", {}, format="json").status_code, 403)

    def test_permission_required_for_notices_and_profile_required_to_follow(self):
        result = self.api.patch(
            f"/api/users/{self.tech.pk}/", {"follow_permission_profile": True}, format="json"
        )
        self.assertEqual(result.status_code, 400, result.data)
        self.tech.follow_permission_profile = False
        self.tech.permission_overrides = {"view_team": True}
        self.tech.save()
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get("/api/team-messages/").status_code, 403)

    def test_consultation_is_scoped_and_does_not_disable_client_edits(self):
        from .models import Appointment

        self.tech.follow_permission_profile = False
        self.tech.permission_overrides = {"view_agenda": True, "view_team": True, "update_client_contacts": True}
        self.tech.save()
        appointment = Appointment.objects.get(pk=self.book()["id"])
        self.api.force_authenticate(self.tech)
        grid = self.api.get("/api/appointments/?presentation=calendar")
        self.assertEqual(grid.status_code, 200)
        row = next(row for row in grid.data if row["id"] == appointment.pk)
        self.assertNotIn("description", row)
        self.assertNotIn("resolution", row)
        self.assertEqual(self.api.get(f"/api/appointments/{appointment.pk}/").status_code, 403)
        self.assertTrue(capabilities(self.tech)["view_clients"])
        self.assertFalse(capabilities(self.tech)["edit_appointments"])
        client = self.api.patch(f"/api/clients/{self.customer.pk}/contact/", {
            "version": self.customer.version, "changes": {"phone": "5332420000"},
        }, format="json")
        self.assertEqual(client.status_code, 200, client.data)
        self.assertEqual(client.data["phone"], "5332420000")

        self.tech.permission_overrides["view_appointments"] = True
        self.tech.permission_overrides["view_users"] = True
        self.tech.permission_overrides["view_settings"] = True
        self.tech.save()
        self.assertEqual(self.api.get(f"/api/appointments/{appointment.pk}/").status_code, 200)
        self.assertEqual(self.api.patch(f"/api/appointments/{appointment.pk}/", {}, format="json").status_code, 403)
        self.assertEqual(self.api.get("/api/users/").status_code, 200)
        self.assertEqual(self.api.get("/api/user-groups/").status_code, 200)
        self.assertEqual(self.api.get("/api/permission-profiles/").status_code, 200)
        self.assertEqual(self.api.patch("/api/settings/", {}, format="json").status_code, 403)
        settings = self.api.get("/api/settings/")
        self.assertEqual(settings.status_code, 200)
        self.assertNotIn("mobile_api_key", settings.data)

    def test_consultation_does_not_override_an_edit_grant(self):
        job = self.book()
        url = f"/api/appointments/{job['id']}/"
        grants = {"view_appointments": True, "edit_appointments": True}
        profile = PermissionProfile.objects.create(
            name="Consultar e editar", role="technician", permissions=grants
        )
        for follows_profile in (False, True):
            with self.subTest(follows_profile=follows_profile):
                self.tech.permission_profile = profile
                self.tech.follow_permission_profile = follows_profile
                self.tech.permission_overrides = {} if follows_profile else grants
                self.tech.read_only = False
                self.tech.save()
                self.api.force_authenticate(self.tech)
                current = self.api.get(url)
                self.assertEqual(current.status_code, 200)
                change = {"version": current.data["version"], "description": f"Editado {follows_profile}"}
                updated = self.api.patch(url, change, format="json")
                self.assertEqual(updated.status_code, 200, updated.data)
                self.assertEqual(updated.data["description"], change["description"])
                self.tech.read_only = True
                self.tech.save(update_fields=["read_only"])
                self.assertEqual(self.api.get(url).status_code, 200)
                self.assertEqual(
                    self.api.patch(url, {**change, "version": updated.data["version"]}, format="json").status_code,
                    403,
                )
