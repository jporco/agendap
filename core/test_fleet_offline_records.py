import io
import uuid
from datetime import timedelta

from django.core.files.uploadedfile import SimpleUploadedFile
from django.test import TestCase
from django.utils import timezone
from PIL import Image

from . import test_fleet_ops as fixtures
from .models import (
    Appointment,
    FleetCustody,
    FleetInspection,
    FleetLeg,
    FleetOfflineRecord,
    FleetPhoto,
)


class FleetOfflineRecordTests(TestCase):
    setUp = fixtures.FleetTests.setUp
    payload = fixtures.FleetTests.payload
    book = fixtures.FleetTests.book
    ready = fixtures.FleetTests.ready
    data = fixtures.FleetTests.data

    def test_late_offline_record_for_removed_vehicle_preserves_evidence_without_reactivation(self):
        self.ready()
        operation = self.data()
        self.api.force_authenticate(self.admin)
        response = self.api.delete(f"/api/fleet/vehicles/{self.vehicle.pk}/", {"version": self.vehicle.version}, format="json")
        self.assertEqual(response.status_code, 200, response.data)
        self.api.force_authenticate(self.tech)
        record = self.capture(operation)
        response = self.reconcile(record)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["state"], "reconciled")
        self.assertEqual(len(response.data["photos"]), 5)
        self.assertFalse(FleetCustody.objects.exists())
        self.vehicle.refresh_from_db()
        self.assertFalse(self.vehicle.active)
        self.assertIsNotNone(self.vehicle.deleted_at)
        self.assertNotIn(self.vehicle.pk, [car["id"] for car in response.data["fleet"]["vehicles"]])

    def test_acknowledgement_contains_current_custody_without_followup_get(self):
        self.ready()
        record=self.capture()
        result=self.reconcile(record)
        self.assertEqual(result.data['state'],'applied')
        self.assertEqual(result.data['fleet']['own']['vehicle'],self.vehicle.pk)
        self.assertFalse(result.data['fleet']['own']['check_required'])
        again=self.reconcile(record)
        self.assertEqual(again.data['fleet']['own']['id'],result.data['fleet']['own']['id'])

    def test_policy_changed_while_offline_preserves_signed_optional_pickup(self):
        self.ready()
        self.company.fleet_checklist_required=False
        self.company.fleet_transfer_checklist_required=False
        self.company.save()
        authorization=self.api.get('/api/fleet/').data['offline_authorization']
        record=self.capture(self.data(inspect=False),authorization=authorization)
        self.company.fleet_checklist_required=True
        self.company.fleet_transfer_checklist_required=True
        self.company.save()
        result=self.reconcile(record)
        self.assertEqual(result.status_code,200,result.data)
        self.assertEqual(result.data['state'],'applied')
        self.assertFalse(FleetInspection.objects.exists())
        self.assertTrue(self.api.get('/api/fleet/').data['own']['check_required'])

    def test_conflicting_offline_problem_keeps_photos_and_one_readable_alert(self):
        from .models import FleetProblemAlert
        self.ready()
        FleetCustody.objects.create(vehicle=self.vehicle,user=self.other,start_km=0,start_fuel='half')
        operation=self.data();operation['answers']['brakes']=False
        record=self.capture(operation)
        result=self.reconcile(record)
        self.assertEqual(result.data['state'],'reconciled')
        self.assertEqual(FleetProblemAlert.objects.count(),1)
        self.reconcile(record)
        self.assertEqual(FleetProblemAlert.objects.count(),1)
        self.assertEqual(FleetCustody.objects.get(ended_at=None).user,self.other)
        self.api.force_authenticate(self.admin)
        pk=FleetProblemAlert.objects.get().pk
        detail=self.api.get(f'/api/fleet/problem-alerts/{pk}/').data
        self.assertEqual(len(detail['offline']['photos']),5)
        self.assertIn('Freios',detail['problems'])
        self.assertIsNone(detail.get('inspection'))

    def capture(self, operation=None, **fields):
        operation = operation or self.data()
        self.media = operation.pop("photos", [])
        record = {
            "id": operation["request_id"],
            "actor": self.tech.pk,
            "occurred_at": (timezone.now() - timedelta(minutes=10)).isoformat(),
            "operation": operation,
            "observed": {},
            "items": fixtures.ITEMS,
            **fields,
        }
        response = self.api.post("/api/fleet/offline/", record, format="json")
        self.assertEqual(response.status_code, 201, response.data)
        return record

    def reconcile(self, record):
        return self.api.post(
            f"/api/fleet/offline/{record['id']}/reconcile/",
            {"photos": self.media},
            format="json",
        )

    def test_three_technicians_handoff_reconciles_full_chain_despite_arrival_order(
        self,
    ):
        self.ready()
        FleetCustody.objects.create(
            vehicle=self.vehicle,
            user=self.admin,
            start_km=1000,
            start_fuel="full",
            started_at=timezone.now() - timedelta(hours=2),
        )
        pairs = []
        for user, minutes in [(self.other, 20), (self.tech, 40)]:
            self.api.force_authenticate(user)
            pickup = self.capture(
                self.data(user=user),
                actor=user.pk,
                occurred_at=(timezone.now() - timedelta(minutes=minutes)).isoformat(),
            )
            self.assertEqual(self.reconcile(pickup).data["state"], "reconciled")
            returned = self.capture(
                self.data("return", False, user=user),
                actor=user.pk,
                observed={"pickup_request": pickup["id"]},
                occurred_at=(
                    timezone.now() - timedelta(minutes=minutes - 10)
                ).isoformat(),
            )
            self.assertEqual(self.reconcile(returned).data["state"], "reconciled")
            pairs.extend([pickup, returned])
        self.api.force_authenticate(self.admin)
        response = self.api.post(
            "/api/fleet/operate/", self.data("return", False), format="json"
        )
        self.assertEqual(response.status_code, 201, response.data)
        for record in pairs:
            row = FleetOfflineRecord.objects.get(pk=record["id"])
            self.assertEqual(row.state, "applied", row.note)
            self.assertEqual(row.occurred_at.isoformat(), record["occurred_at"])
        self.assertEqual(FleetCustody.objects.count(), 3)
        self.assertFalse(FleetCustody.objects.filter(ended_at=None).exists())

    def test_compatible_pickup_auto_applies_original_time_and_retries_once(self):
        self.ready()
        record = self.capture()
        response = self.reconcile(record)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["state"], "applied")
        self.assertEqual(self.reconcile(record).status_code, 200)
        self.assertEqual(FleetInspection.objects.count(), 1)
        self.assertEqual(
            FleetCustody.objects.get().started_at.isoformat(), record["occurred_at"]
        )
        self.assertIsNotNone(FleetOfflineRecord.objects.get().reconciled_at)

    def test_contradictory_holder_is_automatically_sealed_with_both_facts(self):
        self.ready()
        custody = FleetCustody.objects.create(
            vehicle=self.vehicle,
            user=self.admin,
            start_km=1000,
            start_fuel="full",
            started_at=timezone.now() - timedelta(hours=1),
        )
        record = self.capture(observed={"vehicle": {"odometer": 900, "holder": None}})
        response = self.reconcile(record)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["state"], "reconciled")
        self.assertIsNotNone(response.data["reconciled_at"])
        self.assertEqual(
            response.data["server_snapshot"]["holder"]["user"], self.admin.pk
        )
        self.assertEqual(response.data["observed"]["vehicle"]["odometer"], 900)
        self.assertEqual(len(response.data["photos"]), 5)
        self.assertEqual(FleetCustody.objects.get().pk, custody.pk)
        self.assertEqual(FleetInspection.objects.count(), 0)
        self.assertEqual(
            FleetOfflineRecord.objects.get().payload["operation"]["answers"],
            {key: True for key in fixtures.ITEMS},
        )

    def test_harmless_vehicle_version_change_reconciles_without_manual_unlock(self):
        self.ready()
        record = self.capture()
        self.vehicle.version += 1
        self.vehicle.notes = "Nova observação da administração"
        self.vehicle.save()
        response = self.reconcile(record)
        self.assertEqual(response.data["state"], "applied", response.data)
        self.vehicle.refresh_from_db()
        self.assertEqual(self.vehicle.notes, "Nova observação da administração")

    def test_lower_odometer_preserves_both_values_and_does_not_block_delivery(self):
        self.ready()
        record = self.capture()
        self.vehicle.odometer = 2500
        self.vehicle.version += 1
        self.vehicle.save()
        response = self.reconcile(record)
        self.assertEqual(response.data["state"], "reconciled", response.data)
        self.assertEqual(response.data["server_snapshot"]["odometer"], 2500)
        self.assertEqual(response.data["odometer"], 1000)

    def test_return_applies_historical_time_only_to_the_same_custody(self):
        self.ready()
        custody = FleetCustody.objects.create(
            vehicle=self.vehicle,
            user=self.tech,
            start_km=1000,
            start_fuel="full",
            started_at=timezone.now() - timedelta(hours=1),
        )
        record = self.capture(
            self.data(action="return", inspect=False), observed={"custody": custody.pk}
        )
        response = self.reconcile(record)
        self.assertEqual(response.data["state"], "applied", response.data)
        custody.refresh_from_db()
        self.assertEqual(custody.ended_at.isoformat(), record["occurred_at"])

    def test_wrong_phone_clock_is_recorded_not_a_manual_sync_block(self):
        self.ready()
        record = self.capture(
            occurred_at=(timezone.now() + timedelta(days=2)).isoformat()
        )
        response = self.reconcile(record)
        self.assertEqual(response.data["state"], "reconciled", response.data)
        self.assertEqual(FleetCustody.objects.count(), 0)

    def test_revocation_preserves_prior_authorized_facts_but_not_live_authority(self):
        self.ready()
        lease = self.api.get("/api/fleet/").data["offline_authorization"]
        operation = self.data()
        self.tech.permission_overrides = {"fleet_use": False}
        self.tech.save()
        record = self.capture(operation, authorization=lease)
        response = self.reconcile(record)
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["state"], "reconciled")
        self.assertEqual(FleetCustody.objects.count(), 0)

    def test_photo_bytes_idempotent_even_if_fleet_was_disabled(self):
        self.ready()
        record = self.capture(self.data(inspect=False))
        self.company.fleet_enabled = False
        self.company.save()
        raw = io.BytesIO()
        Image.new("RGB", (20, 20), "blue").save(raw, format="JPEG")
        import hashlib

        photo_id = uuid.UUID(
            bytes=hashlib.md5(f"{record['id']}:front".encode()).digest(), version=3
        )
        path = f"/api/fleet/photos/?offline_record={record['id']}&photo_id={photo_id}"
        for status in [201, 200]:
            result = self.api.post(
                path,
                {
                    "vehicle": self.vehicle.pk,
                    "position": "front",
                    "file": SimpleUploadedFile(
                        "photo.jpg", raw.getvalue(), content_type="image/jpeg"
                    ),
                },
                format="multipart",
            )
            self.assertEqual(result.status_code, status, result.data)
        photo = FleetPhoto.objects.get(pk=photo_id)
        self.addCleanup(photo.file.delete, False)
        self.assertEqual(photo.offline_record_id, uuid.UUID(record["id"]))

    def test_out_of_order_handoff_replays_pickup_and_return_automatically(self):
        self.ready()
        old = FleetCustody.objects.create(
            vehicle=self.vehicle,
            user=self.admin,
            start_km=1000,
            start_fuel="full",
            started_at=timezone.now() - timedelta(hours=2),
        )
        pickup = self.capture()
        pickup_media = list(self.media)
        self.assertEqual(self.reconcile(pickup).data["state"], "reconciled")
        returned = self.capture(
            self.data("return", False),
            observed={"pickup_request": pickup["id"]},
            occurred_at=(timezone.now() - timedelta(minutes=5)).isoformat(),
        )
        self.assertEqual(self.reconcile(returned).data["state"], "reconciled")
        self.api.force_authenticate(self.admin)
        result = self.api.post(
            "/api/fleet/operate/", self.data("return", False), format="json"
        )
        self.assertEqual(result.status_code, 201, result.data)
        for record in [pickup, returned]:
            row = FleetOfflineRecord.objects.get(pk=record["id"])
            self.assertEqual(row.state, "applied", row.note)
            self.assertEqual(row.occurred_at.isoformat(), record["occurred_at"])
        self.assertEqual(FleetCustody.objects.filter(ended_at=None).count(), 0)
        self.assertEqual(FleetCustody.objects.count(), 2)
        own = FleetCustody.objects.exclude(pk=old.pk).get()
        self.assertGreaterEqual(own.ended_at, own.started_at)
        trace = FleetOfflineRecord.objects.get(pk=pickup["id"]).result["history"]
        self.assertEqual(trace[0]["state"], "reconciled")
        self.assertEqual(trace[0]["server_snapshot"]["holder"]["user"], self.admin.pk)
        self.assertEqual(
            FleetInspection.objects.get(custody=own).photos.count(), len(pickup_media)
        )

    def test_late_fleet_evidence_supplements_job_without_changing_version(self):
        self.ready()
        self.api.force_authenticate(self.admin)
        obj = self.book()
        job = Appointment.objects.get(pk=obj["id"])
        at = timezone.now() - timedelta(minutes=8)
        Appointment.objects.filter(pk=job.pk).update(
            status="completed",
            work_started_at=at,
            completed_at=at + timedelta(minutes=2),
        )
        self.api.force_authenticate(self.tech)
        record = self.capture()
        response = self.reconcile(record)
        self.assertEqual(response.data["state"], "applied", response.data)
        job.refresh_from_db()
        self.assertEqual(job.version, obj["version"])
        self.assertEqual(job.work_started_at, at)
        leg = FleetLeg.objects.get(appointment=job)
        self.assertEqual(leg.ended_at, job.completed_at)
        from .fleet import history
        self.assertEqual(history(job)[0]['vehicle_name'], f'{self.vehicle.name} · {self.vehicle.plate}')

    def test_late_selected_car_is_presented_without_rewriting_execution_guard(self):
        self.ready()
        self.api.force_authenticate(self.admin)
        obj=self.book()
        job=Appointment.objects.get(pk=obj['id'])
        at=timezone.now()-timedelta(minutes=8)
        Appointment.objects.filter(pk=job.pk).update(status='working',work_started_at=at,fleet_vehicle_choices={str(self.tech.pk):self.vehicle.pk})
        job.refresh_from_db()
        from .offline_sync import execution_guard
        before=execution_guard(job)
        self.api.force_authenticate(self.tech)
        record=self.capture()
        result=self.reconcile(record)
        self.assertEqual(result.data['state'],'applied',result.data)
        job.refresh_from_db()
        self.assertEqual(before,execution_guard(job))
        self.assertEqual(job.version,obj['version'])
        from .serializers import AppointmentSerializer
        detail=AppointmentSerializer(job,context={'request':None}).data
        self.assertIn(self.vehicle.name,detail['vehicle_name'])

    def test_harmless_new_record_does_not_block_other_users_custody(self):
        self.ready()
        FleetCustody.objects.create(
            vehicle=self.vehicle,
            user=self.admin,
            start_km=1000,
            start_fuel="full",
            started_at=timezone.now() - timedelta(hours=2),
        )
        record = self.capture()
        self.assertEqual(self.reconcile(record).data["state"], "reconciled")
        self.api.force_authenticate(self.admin)
        operation = self.data("return", False)
        operation["odometer"] = 2000
        self.assertEqual(
            self.api.post("/api/fleet/operate/", operation, format="json").status_code,
            201,
        )
        row = FleetOfflineRecord.objects.get(pk=record["id"])
        self.assertEqual(row.state, "reconciled")
        self.assertNotIn("retry_after_custody", row.result)
        self.assertEqual(row.payload["operation"]["odometer"], 1000)
        self.assertEqual(row.server_snapshot["odometer"], 2000)
        self.assertFalse(FleetCustody.objects.filter(ended_at=None).exists())
