from django.test import TestCase
from . import fleet_checklist
from .test_fleet_ops import FleetTests
from .models import Audit, FleetInspection, FleetIssue


class FleetChecklistTests(TestCase):
    setUp = FleetTests.setUp
    payload = FleetTests.payload
    book = FleetTests.book
    ready = FleetTests.ready
    data = FleetTests.data
    operate = FleetTests.operate

    def config(self):
        self.api.force_authenticate(self.admin)
        return self.api.get("/api/fleet/checklist/").data

    def save(self, config, rows):
        return self.api.post(
            "/api/fleet/checklist/",
            {"revision": config["revision"], "items": rows},
            format="json",
        )

    def test_permission_defaults_and_explicit_management(self):
        self.ready()
        self.assertEqual(self.api.get("/api/fleet/checklist/").status_code, 403)
        self.assertEqual(
            self.api.post("/api/fleet/checklist/", {}, format="json").status_code, 403
        )
        self.tech.permission_overrides = {"fleet_manage": True}
        self.tech.save()
        self.assertEqual(self.api.get("/api/fleet/checklist/").status_code, 200)

    def test_add_rename_remove_and_optimistic_lock(self):
        config = self.config()
        rows = [{"id": "wipers", "label": "Limpadores"}, *config["items"][1:]]
        saved = self.save(config, rows)
        self.assertEqual(saved.status_code, 200, saved.data)
        self.assertEqual(self.save(config, config["items"]).status_code, 409)
        self.assertTrue(Audit.objects.filter(action="fleet_checklist_updated").exists())
        self.api.force_authenticate(self.tech)
        overview = self.api.get("/api/fleet/").data
        self.assertEqual(overview["items"]["wipers"], "Limpadores")
        self.assertNotIn("oil", overview["items"])

    def test_validation_never_erases_last_item_or_allows_duplicates(self):
        config = self.config()
        for rows in [
            [],
            [{"id": "x", "label": "A"}, {"id": "x", "label": "B"}],
            [{"id": "x", "label": "A"}, {"id": "y", "label": " a "}],
            [{"id": "invalid space", "label": "A"}],
            [{"id": "x", "label": " "}],
            [{"id": f"x{i}", "label": f"Item {i}"} for i in range(41)],
        ]:
            self.assertEqual(self.save(config, rows).status_code, 400)
        self.assertEqual(self.config(), config)

    def test_open_signed_form_keeps_old_items_and_history_survives_edits(self):
        self.ready()
        ticket = self.api.get("/api/fleet/").data["checklist_ticket"]
        data = self.data()
        data["checklist_ticket"] = ticket
        config = self.config()
        self.assertEqual(
            self.save(config, [{"id": "wipers", "label": "Limpadores"}]).status_code,
            200,
        )
        self.api.force_authenticate(self.tech)
        response = self.operate(data)
        self.assertEqual(response.status_code, 201, response.data)
        inspection = FleetInspection.objects.get(pk=response.data["inspection"])
        self.assertEqual(inspection.items_snapshot, fleet_checklist.DEFAULT_ITEMS)
        history = self.api.get("/api/fleet/history/").data
        self.assertEqual(
            history["results"][0]["inspections"][0]["items"]["oil"], "Óleo"
        )

    def test_custom_item_problem_uses_original_label_and_idempotency(self):
        self.ready(self.admin)
        config = self.config()
        self.assertEqual(
            self.save(config, [{"id": "wipers", "label": "Limpadores"}]).status_code,
            200,
        )
        self.api.force_authenticate(self.tech)
        overview = self.api.get("/api/fleet/").data
        data = self.data()
        data.update(
            answers={"wipers": False}, checklist_ticket=overview["checklist_ticket"]
        )
        result = self.operate(data)
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(self.operate(data).status_code, 200)
        self.assertEqual(FleetInspection.objects.count(), 1)
        self.assertIn("Limpadores", FleetIssue.objects.get().description)
        self.assertEqual(
            FleetInspection.objects.get().items_snapshot, {"wipers": "Limpadores"}
        )

    def test_forged_and_other_account_tickets_are_rejected(self):
        self.ready()
        ticket = self.api.get("/api/fleet/").data["checklist_ticket"]
        data = self.data()
        data["checklist_ticket"] = "forged"
        self.assertEqual(self.operate(data).status_code, 400)
        data["checklist_ticket"] = ticket
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.operate(data).status_code, 400)
        self.assertEqual(FleetInspection.objects.count(), 0)

    def test_legacy_apk_keeps_original_form_after_configuration_changes(self):
        self.ready()
        data = self.data()
        config = self.config()
        self.assertEqual(
            self.save(config, [{"id": "wipers", "label": "Limpadores"}]).status_code,
            200,
        )
        self.api.force_authenticate(self.tech)
        result = self.operate(data)
        self.assertEqual(result.status_code, 201, result.data)
        self.assertEqual(
            FleetInspection.objects.get().items_snapshot, fleet_checklist.DEFAULT_ITEMS
        )
