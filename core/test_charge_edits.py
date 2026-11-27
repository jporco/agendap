from copy import deepcopy
from datetime import timedelta
from decimal import Decimal

from django.test import TestCase

from . import test_completed_editing as completed_fixtures
from . import tests as fixtures
from .models import Appointment, Audit, Charge, EmailJob


class ChargeEditingTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def patch(self, job, changes, **data):
        return self.api.patch(
            f"/api/appointments/{job['id']}/",
            {"version": job["version"], "charge_changes": changes, **data},
            format="json",
        )

    def extra(self, job, collected=False):
        return Charge.objects.create(
            appointment_id=job["id"],
            created_by=self.admin,
            label="Peça original",
            amount="10",
            collected=collected,
        )

    def test_add_edit_and_text_are_atomic_audited_and_keep_existing_ids(self):
        job = self.book()
        original = self.extra(job)
        response = self.patch(
            job,
            [
                {"id": original.pk, "label": "Peça revisada", "amount": "12.50"},
                {"request_id": "new-1", "label": "Transporte", "amount": "20"},
            ],
            description="Descrição revisada na mesma operação",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["version"], job["version"] + 1)
        self.assertEqual(
            response.data["description"], "Descrição revisada na mesma operação"
        )
        original.refresh_from_db()
        self.assertEqual(original.label, "Peça revisada")
        self.assertEqual(original.amount, Decimal("12.50"))
        self.assertEqual(original.created_by, self.admin)
        self.assertEqual(len(response.data["charges"]), 2)
        audit = Audit.objects.filter(
            entity="Appointment", entity_id=job["id"], action="updated"
        ).last()
        self.assertEqual(audit.details["before"]["charges"][0]["amount"], "10.00")
        self.assertEqual(audit.details["after"]["charges"][0]["amount"], "12.50")
        self.assertIn("Valor extra adicionado", response.data["events"][-1]["note"])

    def test_invalid_extra_rolls_back_text_version_and_other_extras(self):
        job = self.book()
        response = self.patch(
            job,
            [
                {"request_id": "one", "label": "Novo", "amount": "20"},
                {"request_id": "two", "label": "Inválido", "amount": "0"},
            ],
            description="Não pode persistir parcialmente",
        )
        self.assertEqual(response.status_code, 400, response.data)
        obj = Appointment.objects.get(pk=job["id"])
        self.assertEqual(obj.version, job["version"])
        self.assertEqual(obj.description, job["description"])
        self.assertFalse(obj.charges.exists())

    def test_add_permission_is_independent_of_edit_appointment_and_prices(self):
        job = self.book()
        self.tech.permission_overrides = {
            "add_charges": True,
            "edit_charges": False,
            "edit_appointments": False,
            "change_prices": False,
        }
        self.tech.save()
        self.api.force_authenticate(self.tech)
        response = self.patch(
            job, [{"request_id": "only-add", "label": "Adicional", "amount": "30"}]
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["price"], job["price"])
        denied = self.patch(
            response.data,
            [{"request_id": "second", "label": "Outro", "amount": "40"}],
            description="Não autorizado",
        )
        self.assertEqual(denied.status_code, 403)
        self.assertEqual(Charge.objects.filter(appointment_id=job["id"]).count(), 1)

    def test_edit_permission_does_not_grant_add_or_collection(self):
        job = self.book()
        original = self.extra(job)
        self.tech.permission_overrides = {
            "edit_charges": True,
            "add_charges": False,
            "edit_appointments": False,
            "confirm_collection": False,
        }
        self.tech.save()
        self.api.force_authenticate(self.tech)
        response = self.patch(job, [{"id": original.pk, "amount": "45"}])
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(
            self.patch(
                response.data,
                [{"request_id": "new", "label": "Sem permissão", "amount": "10"}],
            ).status_code,
            403,
        )
        self.assertEqual(
            self.patch(
                response.data, [{"id": original.pk, "amount": "45", "collected": True}]
            ).status_code,
            400,
        )
        original.refresh_from_db()
        self.assertFalse(original.collected)

    def test_add_does_not_grant_edit_and_whole_batch_rolls_back(self):
        job = self.book()
        original = self.extra(job)
        self.tech.permission_overrides = {"add_charges": True, "edit_charges": False}
        self.tech.save()
        self.api.force_authenticate(self.tech)
        response = self.patch(
            job,
            [
                {"request_id": "first", "label": "Novo", "amount": "20"},
                {"id": original.pk, "amount": "1"},
            ],
        )
        self.assertEqual(response.status_code, 403, response.data)
        self.assertEqual(Charge.objects.filter(appointment_id=job["id"]).count(), 1)
        self.assertEqual(Appointment.objects.get(pk=job["id"]).version, job["version"])

    def test_collected_extra_cannot_be_changed_on_open_appointment(self):
        job = self.book()
        original = self.extra(job, True)
        self.assertEqual(
            self.patch(job, [{"id": original.pk, "amount": "20"}]).status_code, 400
        )
        original.refresh_from_db()
        self.assertEqual(original.amount, 10)

    def test_ids_from_another_appointment_and_duplicate_operations_are_rejected(self):
        job = self.book()
        another = self.book(
            starts_at=(self.start + timedelta(hours=2)).isoformat(),
            ends_at=(self.start + timedelta(hours=3)).isoformat(),
        )
        foreign = self.extra(another)
        self.assertEqual(
            self.patch(job, [{"id": foreign.pk, "amount": "20"}]).status_code, 400
        )
        self.assertEqual(
            self.patch(
                job,
                [
                    {"request_id": "same", "label": "A", "amount": "20"},
                    {"request_id": "same", "label": "B", "amount": "30"},
                ],
            ).status_code,
            400,
        )
        self.assertFalse(Charge.objects.filter(appointment_id=job["id"]).exists())

    def test_stale_retry_never_duplicates_and_request_ids_cannot_be_reused_with_different_data(
        self,
    ):
        job = self.book()
        changes = [{"request_id": "retry", "label": "Único", "amount": "10"}]
        response = self.patch(job, changes)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(self.patch(job, changes).status_code, 409)
        again = self.patch(response.data, changes)
        self.assertEqual(again.status_code, 200, again.data)
        self.assertEqual(len(again.data["charges"]), 1)
        self.assertEqual(
            self.patch(again.data, [{**changes[0], "amount": "20"}]).status_code, 400
        )

    def test_invalid_shapes_unknown_fields_and_limits_are_rejected(self):
        job = self.book()
        for data in (
            None,
            {},
            "test",
            [{}],
            [{"amount": "3", "label": "A"}],
            [{"request_id": "a", "label": "A", "amount": "NaN"}],
            [{"request_id": str(i), "label": "A", "amount": "1"} for i in range(41)],
        ):
            self.assertEqual(self.patch(job, data).status_code, 400, data)
        self.assertEqual(Appointment.objects.get(pk=job["id"]).version, job["version"])

    def test_omitted_existing_charges_are_never_deleted(self):
        job = self.book()
        original = self.extra(job)
        response = self.patch(
            job, [{"request_id": "add", "label": "Novo", "amount": "4"}]
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertTrue(Charge.objects.filter(pk=original.pk).exists())
        self.assertEqual(len(response.data["charges"]), 2)

    def test_in_progress_correction_edits_extras_without_restarting_execution(self):
        job = self.book()
        original = self.extra(job)
        obj = Appointment.objects.get(pk=job["id"])
        obj.status = "working"
        obj.work_started_at = self.start
        obj.save()
        response = self.api.post(
            f"/api/appointments/{obj.pk}/correct/",
            {
                "version": obj.version,
                "reason": "Conferência durante a execução",
                "description": "Instrução corrigida com novos materiais",
                "charge_changes": [
                    {"id": original.pk, "amount": "14"},
                    {
                        "request_id": "working-new",
                        "label": "Deslocamento adicional",
                        "amount": "5",
                    },
                ],
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        self.assertEqual(obj.status, "working")
        self.assertEqual(obj.work_started_at, self.start)
        self.assertEqual(len(response.data["charges"]), 2)
        self.assertIn(
            "charges",
            Audit.objects.filter(action="update_in_progress", entity_id=obj.pk)
            .last()
            .details["changes"],
        )

    def test_legacy_owner_group_is_read_only_without_touching_contract_groups(self):
        self.customer.group_name = "Histórico preservado"
        self.customer.api_contract_types_override = ["prestacao"]
        self.customer.save()
        response = self.api.patch(
            f"/api/clients/{self.customer.pk}/",
            {"version": self.customer.version, "group_name": "Novo agrupamento"},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.customer.refresh_from_db()
        self.assertEqual(self.customer.group_name, "Histórico preservado")
        self.assertEqual(self.customer.api_contract_types_override, ["prestacao"])


class ClosedChargeEditingTests(TestCase):
    setUp = completed_fixtures.CompletedEditingTests.setUp
    payload = completed_fixtures.CompletedEditingTests.payload
    book = completed_fixtures.CompletedEditingTests.book
    complete = completed_fixtures.CompletedEditingTests.complete
    finished = completed_fixtures.CompletedEditingTests.finished
    correct = completed_fixtures.CompletedEditingTests.correct

    def test_closed_batch_preserves_execution_signature_original_report_and_collection_receipt(
        self,
    ):
        obj = self.finished()
        extra = Charge.objects.create(
            appointment=obj,
            created_by=self.admin,
            label="Recebido",
            amount=20,
            collected=True,
            collected_by=self.tech,
            collected_at=obj.completed_at,
        )
        original = deepcopy(obj.report_snapshot)
        evidence = (
            obj.signature,
            obj.completed_at,
            obj.work_started_at,
            obj.identifier,
        )
        emails = EmailJob.objects.filter(appointment=obj).count()
        response = self.correct(
            obj,
            charge_changes=[
                {"id": extra.pk, "label": "Recebido revisado", "amount": "25"},
                {
                    "request_id": "closed-new",
                    "label": "Após conferência",
                    "amount": "8",
                },
            ],
        )
        self.assertEqual(response.status_code, 200, response.data)
        obj.refresh_from_db()
        extra.refresh_from_db()
        self.assertEqual(
            (obj.signature, obj.completed_at, obj.work_started_at, obj.identifier),
            evidence,
        )
        self.assertEqual(obj.report_snapshot["original_snapshot"], original)
        self.assertEqual(extra.collected_by, self.tech)
        self.assertEqual(extra.collected_at, obj.completed_at)
        self.assertTrue(extra.collected)
        self.assertEqual(len(obj.report_snapshot["charges"]), 2)
        self.assertEqual(EmailJob.objects.filter(appointment=obj).count(), emails)
        self.assertIn("charges", obj.report_snapshot["corrections"][-1]["changes"])

    def test_closed_batch_requires_permission_reason_and_valid_fields_with_no_partial_writes(
        self,
    ):
        obj = self.finished()
        changes = [{"request_id": "new", "label": "Novo", "amount": "8"}]
        self.assertEqual(
            self.correct(obj, charge_changes=changes, reason="").status_code, 400
        )
        self.tech.permission_overrides = {
            "add_charges": True,
            "edit_charges": True,
            "edit_completed_appointments": False,
        }
        self.tech.save()
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.correct(obj, charge_changes=changes).status_code, 403)
        self.api.force_authenticate(self.admin)
        self.assertEqual(
            self.correct(obj, charge_changes=changes, resolution="x").status_code, 400
        )
        self.assertFalse(obj.charges.exists())
