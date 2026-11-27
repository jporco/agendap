"""Opt-in edit of technician absences; default off for every role."""
from datetime import timedelta

from django.test import TestCase

from . import tests as fixtures
from .models import Audit, TechnicianAbsence
from .permissions import ROLE_DEFAULTS, capabilities


class EditAbsencesTests(TestCase):
    def setUp(self):
        fixtures.WorkflowTests.setUp(self)
        self.start = self.start.replace(hour=8, minute=0, second=0, microsecond=0)
        self.end = self.start + timedelta(hours=4)

    def row(self, **extra):
        data = {
            "technician": self.tech,
            "created_by": self.admin,
            "kind": "leave",
            "note": "Folga técnica",
            "starts_at": self.start,
            "ends_at": self.end,
            **extra,
        }
        return TechnicianAbsence.objects.create(**data)

    def grant(self, **extra):
        self.admin.permission_overrides = {
            **self.admin.permission_overrides,
            "manage_users": True,
            "view_team": True,
            **extra,
        }
        self.admin.save(update_fields=["permission_overrides"])
        self.api.force_authenticate(self.admin)

    def patch(self, row, **data):
        return self.api.patch(
            f"/api/absences/{row.pk}/",
            {"version": row.version, **data},
            format="json",
        )

    def test_default_off_including_admin_and_roles(self):
        self.assertFalse(capabilities(self.admin)["edit_absences"])
        self.assertTrue(
            all("edit_absences" not in defaults for defaults in ROLE_DEFAULTS.values())
        )
        row = self.row()
        self.grant()
        self.assertEqual(
            self.patch(
                row,
                note="Correção",
                starts_at=self.start.isoformat(),
                ends_at=self.end.isoformat(),
            ).status_code,
            403,
        )

    def test_edit_updates_fields_and_audits(self):
        row = self.row()
        self.grant(edit_absences=True)
        next_end = self.start + timedelta(hours=5)
        response = self.patch(
            row,
            kind="vacation",
            note="Férias corrigidas",
            starts_at=self.start.isoformat(),
            ends_at=next_end.isoformat(),
            technician=self.tech.pk,
        )
        self.assertEqual(response.status_code, 200, response.data)
        row.refresh_from_db()
        self.assertEqual(row.kind, "vacation")
        self.assertEqual(row.note, "Férias corrigidas")
        self.assertEqual(row.ends_at, next_end)
        self.assertEqual(row.version, 2)
        event = Audit.objects.get(action="edit_absence")
        self.assertEqual(event.details["before"]["note"], "Folga técnica")
        self.assertEqual(event.details["after"]["kind"], "vacation")

    def test_stale_version_and_overlap_rejected(self):
        row = self.row()
        other = self.row(
            starts_at=self.start + timedelta(hours=5),
            ends_at=self.start + timedelta(hours=6),
            note="Outra",
        )
        self.grant(edit_absences=True)
        stale = self.api.patch(
            f"/api/absences/{row.pk}/",
            {
                "version": 99,
                "starts_at": self.start.isoformat(),
                "ends_at": self.end.isoformat(),
            },
            format="json",
        )
        self.assertEqual(stale.status_code, 409)
        overlap = self.patch(
            row,
            starts_at=other.starts_at.isoformat(),
            ends_at=other.ends_at.isoformat(),
        )
        self.assertEqual(overlap.status_code, 400)
        self.assertEqual(row.version, TechnicianAbsence.objects.get(pk=row.pk).version)

    def test_create_and_remove_keep_manage_users(self):
        self.grant(edit_absences=False)
        created = self.api.post(
            "/api/absences/",
            {
                "technician": self.tech.pk,
                "kind": "leave",
                "intervals": [
                    {
                        "starts_at": self.start.isoformat(),
                        "ends_at": self.end.isoformat(),
                    }
                ],
            },
            format="json",
        )
        self.assertEqual(created.status_code, 201, created.data)
        absence = created.data[0]
        self.assertEqual(
            self.api.delete(
                f"/api/absences/{absence['id']}/",
                {"version": absence["version"]},
                format="json",
            ).status_code,
            204,
        )
