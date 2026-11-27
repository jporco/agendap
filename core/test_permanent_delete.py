import tempfile
import uuid
from datetime import timedelta
from pathlib import Path
from unittest.mock import patch

from django.core.files.base import ContentFile
from django.db import transaction
from django.test import TestCase, override_settings
from django.utils import timezone

from . import test_version170 as offline_fixtures
from . import tests as workflow_fixtures
from .appointment_deletion import process_file_deletions
from .models import (
    Appointment,
    Attachment,
    Audit,
    Charge,
    Client,
    ClientEmailChange,
    DispatchNotice,
    EmailJob,
    Event,
    FleetLeg,
    ExecutionChoice,
    ExecutionBranch,
    Location,
    MobileDelivery,
    MobileOperation,
    JointDeparture,
    MobileSyncIssue,
    Notification,
    PendingAttachment,
    PendingAttachmentDeletion,
    ScheduleReservation,
    User,
    PermissionProfile,
    Vehicle,
    VehicleDistanceRequest,
    VehicleRequest,
    VehicleUse,
)


class PermanentDeletionTests(TestCase):
    setUp = workflow_fixtures.WorkflowTests.setUp
    payload = workflow_fixtures.WorkflowTests.payload
    book = workflow_fixtures.WorkflowTests.book

    def erase(self, job, **overrides):
        return self.api.post(
            f"/api/appointments/{job.pk}/permanent-delete/",
            {"version": job.version, **overrides},
            format="json",
        )

    def photo(self, job, name="evidence.jpg", removed=False):
        return Attachment.objects.create(
            appointment=job,
            uploaded_by=self.tech,
            file=ContentFile(b"test evidence", name=name),
            name=name,
            size=13,
            category="before",
            content_type="image/jpeg",
            removed=removed,
        )

    def test_only_admin_and_superuser_can_delete_even_with_overrides(self):
        job = Appointment.objects.get(pk=self.book()["id"])
        for role in ["manager", "monitor", "attendant", "technician"]:
            user = User.objects.create_user(
                username=role,
                role=role,
                permission_overrides={
                    "cancel_appointments": True,
                    "delete_appointments": True,
                },
            )
            self.api.force_authenticate(user)
            self.assertEqual(self.erase(job).status_code, 403)
            self.assertTrue(Appointment.objects.filter(pk=job.pk).exists())
        self.admin.is_superuser = False
        self.admin.save()
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.erase(job).status_code, 204)

    def test_delegated_permission_individual_profile_and_read_only(self):
        user = User.objects.create_user(
            username="delegated-delete", role="attendant", follow_permission_profile=False,
            permission_overrides={"permanently_delete_appointments": True},
        )
        job = Appointment.objects.get(pk=self.book()["id"])
        self.api.force_authenticate(user)
        self.assertEqual(self.erase(job).status_code, 204)
        self.api.force_authenticate(self.admin)
        job = Appointment.objects.get(pk=self.book()["id"])
        profile = PermissionProfile.objects.create(
            name="Excluir autorizados", permissions={"permanently_delete_appointments": True}
        )
        user.follow_permission_profile, user.permission_profile = True, profile
        user.permission_overrides = {}
        user.read_only = True
        user.save()
        self.api.force_authenticate(user)
        self.assertEqual(self.erase(job).status_code, 403)
        user.read_only = False
        user.save()
        self.assertEqual(self.erase(job).status_code, 204)

    def test_version_and_missing_target(self):
        job = Appointment.objects.get(pk=self.book()["id"])
        self.assertEqual(self.erase(job, version=job.version + 1).status_code, 409)
        self.assertTrue(Appointment.objects.filter(pk=job.pk).exists())
        self.assertEqual(self.erase(job).status_code, 204)
        self.assertEqual(self.erase(job).status_code, 404)
        self.assertEqual(
            self.api.post(
                "/api/appointments/not-a-number/permanent-delete/", {}, format="json"
            ).status_code,
            404,
        )

    def test_all_statuses_can_be_erased_and_cancellation_is_unchanged(self):
        for index, (status, _) in enumerate(Appointment.STATUS):
            job = Appointment.objects.get(
                pk=self.book(
                    starts_at=(self.start + timedelta(days=index)).isoformat(),
                    ends_at=(self.start + timedelta(days=index, hours=1)).isoformat(),
                )["id"]
            )
            job.status = status
            job.save()
            pk = job.pk
            self.assertEqual(self.erase(job).status_code, 204)
            self.assertFalse(Appointment.objects.filter(pk=pk).exists())
        job = Appointment.objects.get(pk=self.book()["id"])
        response = self.api.delete(
            f"/api/appointments/{job.pk}/",
            {"version": job.version, "reason": "Cancelamento de teste"},
            format="json",
        )
        self.assertEqual(response.status_code, 204)
        job.refresh_from_db()
        self.assertEqual(job.status, "cancelled")
        self.assertTrue(job.events.filter(kind="cancelled").exists())

    def test_related_records_files_reports_and_resource_are_removed(self):
        with tempfile.TemporaryDirectory() as root, override_settings(MEDIA_ROOT=root):
            job = Appointment.objects.get(pk=self.book(vehicle=self.vehicle.pk)["id"])
            other = Appointment.objects.get(
                pk=self.book(technician=self.other.pk, vehicle=None)["id"]
            )
            pk = job.pk
            files = [self.photo(job), self.photo(job, "hidden.jpg", removed=True)]
            paths = [Path(item.file.path) for item in files]
            charge = Charge.objects.create(
                appointment=job, created_by=self.tech, label="Extra", amount=15
            )
            point = Location.objects.create(
                appointment=job,
                technician=self.tech,
                latitude=-31,
                longitude=-54,
                accuracy=5,
                captured_at=timezone.now(),
            )
            EmailJob.objects.create(appointment=job, recipient="qa@example.invalid")
            Notification.objects.create(appointment=job, user=self.tech, message="QA")
            suggestion = Notification.objects.create(
                appointment=other,
                user=self.admin,
                kind="dispatch_suggestion",
                message="Sugestão de proximidade",
                context={"suggestion": {"nearby": pk}},
            )
            distance_request = VehicleDistanceRequest.objects.create(
                appointment=job,
                requester=self.tech,
                vehicle=self.vehicle,
                reason="Levar ferramentas",
                limit=800,
                booking_date=timezone.localdate(job.starts_at),
            )
            MobileDelivery.objects.create(
                appointment=job,
                technician=self.tech,
                received_at=timezone.now(),
                downloaded_version=job.version,
            )
            DispatchNotice.objects.create(
                id=uuid.uuid4(),
                appointment=job,
                technician=self.tech,
                device_created_at=timezone.now(),
                message="Aviso de teste",
            )
            MobileOperation.objects.create(
                id=uuid.uuid4(),
                appointment=job,
                user=self.tech,
                fingerprint="a" * 64,
                occurred_at=timezone.now(),
                result_version=1,
            )
            use = VehicleUse.objects.create(appointment=job, vehicle=self.vehicle)
            request = VehicleRequest.objects.create(
                appointment=other,
                holder_appointment=job,
                vehicle=self.vehicle,
                needed_at=timezone.now(),
            )
            for model, row in [
                (Attachment, files[0]),
                (Charge, charge),
                (Location, point),
                (VehicleUse, use),
                (VehicleDistanceRequest, distance_request),
                (VehicleRequest, request),
            ]:
                Audit.objects.create(
                    actor=self.admin,
                    action="update",
                    entity=model.__name__,
                    entity_id=row.pk,
                    details={"private": "content"},
                )
            job.status = "completed"
            job.signature = "signature-content"
            job.report_number = 7
            job.report_snapshot = {"private": "report content"}
            job.save()
            number = self.company.next_report_number
            with self.captureOnCommitCallbacks(execute=True):
                self.assertEqual(self.erase(job).status_code, 204)
            self.assertTrue(all(not path.exists() for path in paths))
            self.assertFalse(PendingAttachmentDeletion.objects.exists())
            for model in [
                Attachment,
                Charge,
                Event,
                Location,
                EmailJob,
                Notification,
                MobileOperation,
                JointDeparture,
                MobileDelivery,
                DispatchNotice,
                VehicleUse,
                VehicleDistanceRequest,
            ]:
                self.assertFalse(
                    model.objects.filter(appointment_id=pk).exists(), model.__name__
                )
            self.assertFalse(VehicleRequest.objects.exists())
            self.assertFalse(Notification.objects.filter(pk=suggestion.pk).exists())
            self.assertFalse(
                Audit.objects.filter(entity="Appointment", entity_id=pk).exists()
            )
            self.assertFalse(Audit.objects.filter(details__has_key="private").exists())
            self.assertEqual(
                Audit.objects.filter(
                    entity="AppointmentDeletion",
                    entity_id=pk,
                    action="permanent_delete",
                ).count(),
                1,
            )
            for url in [
                f"/api/appointments/{pk}/",
                f"/reports/{pk}/",
                f"/reports/{pk}/?internal=1",
                f"/api/attachments/{files[0].pk}/file/",
            ]:
                self.assertEqual(self.api.get(url).status_code, 404, url)
            self.assertTrue(Appointment.objects.filter(pk=other.pk).exists())
            self.assertTrue(Client.objects.filter(pk=self.customer.pk).exists())
            self.assertTrue(User.objects.filter(pk=self.tech.pk).exists())
            self.assertTrue(Vehicle.objects.filter(pk=self.vehicle.pk).exists())
            self.company.refresh_from_db()
            self.assertEqual(self.company.next_report_number, number)
            self.assertIn(pk, self.company.mobile_purged_ids)
            self.assertEqual(self.company.mobile_data_epoch, 2)
            self.assertEqual(
                self.api.get(f"/api/appointments/{other.pk}/").status_code, 200
            )

    def test_shared_file_is_preserved(self):
        with tempfile.TemporaryDirectory() as root, override_settings(MEDIA_ROOT=root):
            job = Appointment.objects.get(pk=self.book()["id"])
            other = Appointment.objects.get(
                pk=self.book(technician=self.other.pk)["id"]
            )
            photo = self.photo(job)
            shared = Attachment.objects.create(
                appointment=other,
                uploaded_by=self.tech,
                file=photo.file.name,
                name="shared",
                size=13,
                content_type="image/jpeg",
                category="before",
            )
            with self.captureOnCommitCallbacks(execute=True):
                self.assertEqual(self.erase(job).status_code, 204)
            self.assertTrue(Path(shared.file.path).exists())
            self.assertTrue(Attachment.objects.filter(pk=shared.pk).exists())

    def test_failed_cleanup_is_durable_and_retry_removes_file(self):
        with tempfile.TemporaryDirectory() as root, override_settings(MEDIA_ROOT=root):
            job = Appointment.objects.get(pk=self.book()["id"])
            photo = self.photo(job)
            path = Path(photo.file.path)
            storage = Attachment._meta.get_field("file").storage
            with (
                patch.object(storage, "delete", side_effect=OSError("unavailable")),
                self.assertLogs("core.appointment_deletion", level="ERROR"),
                self.captureOnCommitCallbacks(execute=True),
            ):
                self.assertEqual(self.erase(job).status_code, 204)
            self.assertTrue(path.exists())
            self.assertEqual(PendingAttachmentDeletion.objects.count(), 1)
            process_file_deletions()
            self.assertFalse(path.exists())
            self.assertFalse(PendingAttachmentDeletion.objects.exists())

    def test_rollback_preserves_file_and_appointment(self):
        with tempfile.TemporaryDirectory() as root, override_settings(MEDIA_ROOT=root):
            job = Appointment.objects.get(pk=self.book()["id"])
            photo = self.photo(job)
            with self.captureOnCommitCallbacks(execute=True):
                with transaction.atomic():
                    self.assertEqual(self.erase(job).status_code, 204)
                    transaction.set_rollback(True)
            self.assertTrue(Appointment.objects.filter(pk=job.pk).exists())
            self.assertTrue(Path(photo.file.path).exists())
            self.assertFalse(PendingAttachmentDeletion.objects.exists())
            self.company.refresh_from_db()
            self.assertEqual(self.company.mobile_data_epoch, 1)

    def test_invalid_path_aborts_without_touching_data(self):
        job = Appointment.objects.get(pk=self.book()["id"])
        Attachment.objects.create(
            appointment=job,
            uploaded_by=self.tech,
            file="../outside.jpg",
            name="bad",
            size=1,
            category="before",
            content_type="image/jpeg",
        )
        self.assertEqual(self.erase(job).status_code, 400)
        self.assertTrue(Appointment.objects.filter(pk=job.pk).exists())
        self.assertEqual(job.attachments.count(), 1)
        self.assertFalse(PendingAttachmentDeletion.objects.exists())

    def test_related_model_coverage(self):
        from .models import TechnicianBooking

        self.assertEqual(
            {relation.related_model for relation in Appointment._meta.related_objects},
            {
                Attachment,
                Charge,
                DispatchNotice,
                EmailJob,
                Event,
                Location,
                MobileDelivery,
                MobileOperation,
                JointDeparture,
                MobileSyncIssue,
                Notification,
                PendingAttachment,
                ScheduleReservation,
                ExecutionChoice,
                ExecutionBranch,
                TechnicianBooking,
                VehicleUse,
                VehicleRequest,
                VehicleDistanceRequest,
                FleetLeg,
                ClientEmailChange,
            },
        )


class OfflinePermanentDeletionTests(TestCase):
    setUp = offline_fixtures.OfflineTests.setUp
    payload = offline_fixtures.OfflineTests.payload
    book = offline_fixtures.OfflineTests.book
    login_mobile = offline_fixtures.OfflineTests.login_mobile
    prepare = offline_fixtures.OfflineTests.prepare
    operation = offline_fixtures.OfflineTests.operation

    def test_manifest_and_offline_retry_cannot_restore_deleted_work(self):
        self.prepare()
        op = self.operation("transition", {"status": "working"})
        pk = self.job.pk
        result = self.api.post(
            f"/api/appointments/{pk}/permanent-delete/",
            {"version": self.job.version},
            format="json",
        )
        self.assertEqual(result.status_code, 204)
        changes = self.mobile.post(
            "/api/mobile/changes/", {"known": {str(pk): "old"}}, format="json"
        )
        self.assertEqual(changes.status_code, 200, changes.data)
        self.assertIn(pk, changes.data["purged_ids"])
        self.assertNotIn(str(pk), changes.data["manifest"])
        replay = self.mobile.post(
            "/api/mobile/offline-replay/",
            op,
            format="json",
            HTTP_X_OFFLINE_PROTOCOL="2",
        )
        self.assertEqual(replay.status_code, 409)
        self.assertFalse(Appointment.objects.filter(pk=pk).exists())
        self.assertFalse(MobileOperation.objects.filter(appointment_id=pk).exists())
