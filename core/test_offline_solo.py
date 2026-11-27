"""Offline choices bind immutable device evidence to the eventual independent O.S."""

import uuid
from datetime import timedelta

from django.core import signing
from django.test import TestCase
from django.utils import timezone

from . import tests as fixtures
from .mobile import digest
from .models import Appointment, Charge, ExecutionBranch, MobileSession, MobileSyncIssue
from .offline_sync import ticket


class OfflineSoloTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    book = fixtures.WorkflowTests.book
    payload = fixtures.WorkflowTests.payload

    def prepare(self):
        self.job = Appointment.objects.get(pk=self.book(partners=[self.other.pk])["id"])
        self.charge = Charge.objects.create(
            appointment=self.job, label="Cabo", amount=10, created_by=self.admin
        )
        self.sessions = {}
        self.leases = {}
        for user in (self.tech, self.other):
            self.sessions[user.pk] = MobileSession.objects.create(
                user=user,
                token_hash=uuid.uuid4().hex,
                key_version=self.company.mobile_key_version,
                password_fingerprint=digest(user.password),
                expires_at=timezone.now() + timedelta(days=30),
                last_seen_at=timezone.now(),
            )
            self.leases[user.pk] = ticket(
                self.job, user, issued=(timezone.now() - timedelta(days=10)).isoformat()
            )

    def choose(self, user, offline=True, mode="solo", key=None, **extra):
        self.api.force_authenticate(user, self.sessions[user.pk])
        body = {
            "request_id": key or str(uuid.uuid4()),
            "mode": mode,
            "version": self.job.version,
            "confirm_independent_orders": True,
        }
        if offline:
            body.update(
                offline_ticket=self.leases[user.pk],
                occurred_at=(timezone.now() - timedelta(days=5)).isoformat(),
            )
        return self.api.post(
            f"/api/appointments/{self.job.pk}/execution-mode/",
            {**body, **extra},
            format="json",
        )

    def replay(self, user, result, kind, body, previous=None):
        self.api.force_authenticate(user, self.sessions[user.pk])
        key = str(uuid.uuid4())
        response = self.api.post(
            "/api/mobile/offline-replay/",
            {
                "id": key,
                "appointment": result["id"],
                "ticket": result["solo_replay_ticket"],
                "kind": kind,
                "payload": body,
                "previous_id": previous,
                "occurred_at": (timezone.now() - timedelta(days=4)).isoformat(),
            },
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        return key

    def test_offline_partner_replays_all_work_on_own_order_and_keeps_capture_lease(
        self,
    ):
        self.prepare()
        reply = self.choose(self.other)
        self.assertEqual(reply.status_code, 200, reply.data)
        data = reply.data
        self.assertNotEqual(data["id"], self.job.pk)
        lease = signing.loads(data["solo_replay_ticket"], salt="mobile-offline-v1")
        old = signing.loads(self.leases[self.other.pk], salt="mobile-offline-v1")
        self.assertEqual(lease["issued"], old["issued"])
        self.assertEqual(lease["appointment"], data["id"])
        first = self.replay(self.other, data, "transition", {"status": "working"})
        charge = data["solo_charge_map"][str(self.charge.pk)]
        second = self.replay(
            self.other, data, "collection", {"id": charge, "collected": True}, first
        )
        third = self.replay(
            self.other,
            data,
            "photo",
            {
                "image": fixtures.signature().split(",", 1)[1],
                "source": "camera",
                "category": "after",
            },
            second,
        )
        self.replay(
            self.other,
            data,
            "transition",
            {
                "status": "completed",
                "resolution": "Concluído sem conexão",
                "recipient_name": "Cliente",
                "recipient_document": "52998224725",
                "document_type": "CPF",
                "signature": fixtures.signature(),
                "checklist_answers": {},
                "report_delivery": "none",
            },
            third,
        )
        own = Appointment.objects.get(pk=data["id"])
        self.assertEqual(own.status, "completed")
        self.assertEqual(own.attachments.count(), 1)
        self.assertTrue(own.signature)
        self.assertTrue(own.charges.get().collected)
        self.job.refresh_from_db()
        self.charge.refresh_from_db()
        self.assertEqual(self.job.status, "scheduled")
        self.assertFalse(self.job.signature)
        self.assertFalse(self.charge.collected)

    def test_both_offline_choices_resolve_distinct_orders_in_either_order(self):
        for first, second in ((self.tech, self.other), (self.other, self.tech)):
            with self.subTest(first=first.pk):
                self.start += timedelta(days=1)
                self.api.force_authenticate(self.admin)
                self.prepare()
                a, b = self.choose(first), self.choose(second)
                self.assertEqual(a.status_code, 200, a.data)
                self.assertEqual(b.status_code, 200, b.data)
                self.assertNotEqual(a.data["id"], b.data["id"])
                self.assertEqual(
                    ExecutionBranch.objects.filter(source=self.job).count(), 2
                )

    def test_peer_already_started_solo_does_not_block_offline_partner(self):
        self.prepare()
        self.assertEqual(self.choose(self.tech, offline=False).status_code, 200)
        self.job.refresh_from_db()
        response = self.api.post(
            f"/api/appointments/{self.job.pk}/transition/",
            {"version": self.job.version, "status": "working"},
            format="json",
        )
        self.assertEqual(response.status_code, 200, response.data)
        response = self.choose(self.other)
        self.assertEqual(response.status_code, 200, response.data)
        self.replay(self.other, response.data, "transition", {"status": "working"})

    def test_lost_response_retry_returns_exact_same_ticket_even_after_execution(self):
        self.prepare()
        key = str(uuid.uuid4())
        result = self.choose(self.other, key=key)
        self.assertEqual(result.status_code, 200, result.data)
        self.replay(self.other, result.data, "transition", {"status": "working"})
        repeated = self.choose(self.other, key=key)
        self.assertEqual(repeated.status_code, 200, repeated.data)
        self.assertEqual(
            result.data["solo_replay_ticket"], repeated.data["solo_replay_ticket"]
        )
        self.assertEqual(Appointment.objects.count(), 2)
        self.assertEqual(
            self.choose(
                self.other, key=key, offline_ticket=self.leases[self.tech.pk]
            ).status_code,
            403,
        )

    def test_joint_allows_a_peer_without_recent_authenticated_contact(self):
        self.prepare()
        MobileSession.objects.filter(user=self.other).update(
            last_seen_at=timezone.now() - timedelta(minutes=5)
        )
        self.api.force_authenticate(self.tech, self.sessions[self.tech.pk])
        options = self.api.get(f"/api/appointments/{self.job.pk}/execution-options/")
        self.assertTrue(options.data["joint_available"])
        self.assertEqual(options.data["unavailable_members"][0]["id"], self.other.pk)
        self.assertEqual(
            self.choose(self.tech, offline=False, mode="joint").status_code, 200
        )
        MobileSession.objects.filter(user=self.other).update(
            last_seen_at=timezone.now()
        )
        self.assertEqual(
            self.choose(self.tech, offline=False, mode="joint").status_code, 200
        )

    def test_invalidated_peer_credentials_are_not_online_presence(self):
        self.prepare()
        MobileSession.objects.filter(user=self.other).update(
            password_fingerprint="revoked"
        )
        self.assertEqual(
            self.choose(self.tech, offline=False, mode="joint").status_code, 200
        )
        self.assertEqual(self.choose(self.tech).status_code, 200)

    def test_changed_commercial_plan_preserves_conflict_without_creating_branches(self):
        self.prepare()
        self.job.price += 1
        self.job.save()
        key = str(uuid.uuid4())
        response = self.choose(self.other, key=key)
        self.assertEqual(response.status_code, 409, response.data)
        self.assertEqual(Appointment.objects.count(), 1)
        self.assertFalse(ExecutionBranch.objects.exists())
        self.assertEqual(
            MobileSyncIssue.objects.get(operation=key).kind, "execution_solo"
        )

    def test_joint_race_never_silently_replaces_shared_execution(self):
        self.prepare()
        self.assertEqual(
            self.choose(self.tech, offline=False, mode="joint").status_code, 200
        )
        conflict = self.choose(self.other)
        self.assertEqual(conflict.status_code, 200, conflict.data)
        self.assertTrue(conflict.data["archive_local"])
        self.job.refresh_from_db()
        self.assertEqual(self.job.execution_mode, "joint")
        self.assertEqual(Appointment.objects.count(), 1)

    def test_changed_branch_and_foreign_ticket_are_rejected(self):
        self.prepare()
        self.assertEqual(self.choose(self.tech, offline=False).status_code, 200)
        branch = ExecutionBranch.objects.get(source=self.job, technician=self.other)
        branch.result.price += 1
        branch.result.save()
        self.assertEqual(self.choose(self.other).status_code, 409)
        self.assertEqual(
            self.choose(
                self.other, offline_ticket=self.leases[self.tech.pk]
            ).status_code,
            403,
        )

    def test_old_cache_needs_refresh_but_current_offline_joint_is_allowed(self):
        self.prepare()
        old = signing.loads(self.leases[self.tech.pk], salt="mobile-offline-v1")
        old.pop("solo_plan")
        self.assertEqual(
            self.choose(
                self.tech, offline_ticket=signing.dumps(old, salt="mobile-offline-v1")
            ).status_code,
            400,
        )
        self.assertEqual(self.choose(self.tech, mode="joint").status_code, 200)

    def test_changed_vehicle_or_receipt_on_existing_branch_requires_review(self):
        for changed in ("vehicle", "receipt"):
            with self.subTest(changed=changed):
                self.start += timedelta(days=1)
                self.api.force_authenticate(self.admin)
                self.prepare()
                self.assertEqual(self.choose(self.tech, offline=False).status_code, 200)
                own = ExecutionBranch.objects.get(
                    source=self.job, technician=self.other
                ).result
                if changed == "vehicle":
                    own.vehicle = self.vehicle
                    own.save()
                else:
                    own.charges.update(
                        collected=True,
                        collected_by=self.admin,
                        collected_at=timezone.now(),
                    )
                self.assertEqual(self.choose(self.other).status_code, 409)
