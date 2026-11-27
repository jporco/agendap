"""Case corrections and carry-forward; run only during the reserved QA window."""
from django.test import TestCase
from .models import Audit, FleetInspection, FleetIssue, FleetIssueOccurrence
from .permissions import allowed
from .test_fleet_ops import FleetTests


class Fleet136Tests(TestCase):
    setUp = FleetTests.setUp
    ready = FleetTests.ready
    data = FleetTests.data
    operate = FleetTests.operate

    def issue(self, **extra):
        return FleetIssue.objects.create(vehicle=self.vehicle, actor=self.tech,
            description="Para-brisa trincado", item="lights", **extra)

    def grant(self, **extra):
        self.admin.permission_overrides = {"fleet_view_issues": True, "fleet_resolve_issues": True, **extra}
        self.admin.save()
        self.api.force_authenticate(self.admin)

    def patch(self, row, **data):
        return self.api.patch(f"/api/fleet/issues/{row.pk}/", {"version": row.version, **data}, format="json")

    def test_admin_cannot_correct_or_reopen_by_default(self):
        row = self.issue()
        self.grant()
        self.assertFalse(allowed(self.admin, "fleet_edit_issues"))
        self.assertEqual(self.patch(row, description="Nova observação", reason="Correção de digitação").status_code, 403)
        self.assertEqual(self.patch(row, state="resolved", resolution="Para-brisa substituído").status_code, 200)
        row.refresh_from_db()
        for payload in [{"resolution": "Outra resolução"}, {"state": "pending"}, {"state": "resolved", "resolution": "Outra resolução"}]:
            self.assertEqual(self.patch(row, reason="Correção de digitação", **payload).status_code, 403)

    def test_correction_keeps_original_inspection_and_audits_before_after(self):
        self.ready()
        payload = self.data(); payload["answers"]["lights"] = False
        response = self.operate(payload)
        self.assertEqual(response.status_code, 201, response.data)
        inspection = FleetInspection.objects.get(pk=response.data["inspection"])
        occurrence = FleetIssueOccurrence.objects.get()
        original = (inspection.notes, inspection.answers, inspection.items_snapshot,
            list(inspection.photos.values_list("pk", flat=True)), occurrence.notes)
        row = FleetIssue.objects.get()
        self.grant(fleet_edit_issues=True)
        self.assertEqual(self.patch(row, description="Farol esquerdo queimado", reason="Especificar o lado correto").status_code, 200)
        event = Audit.objects.get(action="fleet_issue_corrected")
        self.assertEqual(event.details["before"]["description"], row.description)
        self.assertEqual(event.details["after"]["description"], "Farol esquerdo queimado")
        self.assertEqual(event.actor_id, self.admin.pk)
        inspection.refresh_from_db(); occurrence.refresh_from_db()
        self.assertEqual(original, (inspection.notes, inspection.answers, inspection.items_snapshot,
            list(inspection.photos.values_list("pk", flat=True)), occurrence.notes))

    def test_resolution_correction_keeps_original_solver_and_reopening_is_audited(self):
        row = self.issue(); self.grant(fleet_edit_issues=True)
        self.assertEqual(self.patch(row, state="resolved", resolution="Lâmpada substituída").status_code, 200)
        row.refresh_from_db(); solver, instant = row.resolved_by_id, row.resolved_at
        self.assertEqual(self.patch(row, resolution="Lâmpada e fusível substituídos", reason="Complementar o reparo realizado").status_code, 200)
        row.refresh_from_db(); self.assertEqual((row.resolved_by_id, row.resolved_at), (solver, instant))
        self.assertEqual(self.patch(row, state="pending", reason="Problema voltou a ocorrer").status_code, 200)
        row.refresh_from_db(); self.assertEqual(row.resolution, "")
        self.assertIsNone(row.resolved_by_id); self.assertIsNone(row.resolved_at)
        events = Audit.objects.filter(action="fleet_issue_corrected").order_by("pk")
        self.assertEqual(events.count(), 2)
        self.assertEqual(events.last().details["before"]["resolution"], "Lâmpada e fusível substituídos")

    def test_observation_revision_is_an_event_and_never_overwrites_evidence(self):
        self.ready()
        payload = self.data(); payload["answers"]["lights"] = False
        self.assertEqual(self.operate(payload).status_code, 201)
        row, occurrence = FleetIssue.objects.get(), FleetIssueOccurrence.objects.get()
        inspection = occurrence.inspection
        original = (occurrence.notes, inspection.notes, inspection.answers)
        self.grant(fleet_edit_issues=True)
        self.assertEqual(self.patch(row, occurrence=occurrence.pk, observation="Observação corrigida", reason="Correção do relato original").status_code, 200)
        occurrence.refresh_from_db(); inspection.refresh_from_db()
        self.assertEqual(original, (occurrence.notes, inspection.notes, inspection.answers))
        result = self.api.get(f"/api/fleet/issues/{row.pk}/occurrences/").data["results"][0]
        self.assertEqual(result["notes"], original[0])
        self.assertEqual(result["notes_revision"]["notes"], "Observação corrigida")
        event = Audit.objects.get(action="fleet_issue_observation_corrected")
        self.assertEqual(event.details["before"]["notes"], original[0])
        row.refresh_from_db()
        self.assertEqual(self.patch(row, occurrence=occurrence.pk, observation="", reason="Remover observação equivocada").status_code, 200)
        event = Audit.objects.filter(action="fleet_issue_observation_corrected").order_by("pk").last()
        self.assertEqual(event.details["before"]["notes"], "Observação corrigida")

    def test_version_reason_and_resolution_permission(self):
        row = self.issue(); self.grant(fleet_edit_issues=True, fleet_resolve_issues=False)
        self.assertEqual(self.patch(row, description="Relato corrigido").status_code, 400)
        self.assertEqual(self.patch(row, state="resolved", resolution="Lâmpada substituída", description="Relato corrigido", reason="Especificar relato").status_code, 403)
        self.assertEqual(self.patch(row, description="Relato corrigido", reason="Especificar relato").status_code, 200)
        self.assertEqual(self.patch(row, description="Relato concorrente", reason="Tentativa concorrente").status_code, 409)
        self.assertEqual(Audit.objects.filter(action="fleet_issue_corrected").count(), 1)

    def test_open_cases_persist_across_normal_checklists_without_retyping(self):
        self.ready(); row = self.issue()
        manual = FleetIssue.objects.create(vehicle=self.vehicle, actor=self.other, description="Porta traseira riscada")
        def known():
            return next(car for car in self.api.get("/api/fleet/").data["vehicles"] if car["id"] == self.vehicle.pk)["open_issues"]
        self.assertEqual({r["id"] for r in known()}, {row.pk, manual.pk})
        result = self.operate(self.data()); self.assertEqual(result.status_code, 201, result.data)
        row.refresh_from_db(); self.assertEqual(row.state, "pending")
        self.assertEqual(FleetIssue.objects.count(), 2)
        result = self.operate(self.data(action="return", inspect=False)); self.assertEqual(result.status_code, 201, result.data)
        result = self.operate(self.data()); self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(FleetIssue.objects.count(), 2)
        self.grant(); self.assertEqual(self.patch(row, state="resolved", resolution="Lâmpada substituída").status_code, 200)
        self.api.force_authenticate(self.tech)
        self.assertEqual([r["id"] for r in known()], [manual.pk])

    def test_severity_history_survives_new_clients_omitting_the_field(self):
        row = self.issue(severity="high"); self.grant()
        self.assertEqual(self.patch(row, state="resolved", resolution="Lâmpada substituída").status_code, 200)
        row.refresh_from_db(); self.assertEqual(row.severity, "high")
        self.api.force_authenticate(self.tech)
        result = self.api.post("/api/fleet/issues/", {"vehicle": self.vehicle.pk, "description": "Novo problema manual"}, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(FleetIssue.objects.get(pk=result.data["id"]).severity, "medium")
