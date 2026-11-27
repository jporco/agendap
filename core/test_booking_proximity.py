"""Booking proximity tips for route-friendly scheduling."""

from datetime import datetime, time, timedelta

from django.test import TestCase
from django.utils import timezone

from . import tests as fixtures
from .dispatch_geography import job_key, normalized
from .models import Appointment, Client, DispatchAddress


class BookingProximityTests(TestCase):
    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def configure(self, day):
        self.company.dispatch_latitude = -31
        self.company.dispatch_longitude = -54
        self.company.dispatch_city = "Bagé"
        self.company.dispatch_proximity = 500
        self.company.agenda_hours = {
            str(day.weekday()): [
                {"open": "08:00", "close": "12:00", "on_call": False},
                {"open": "13:00", "close": "18:00", "on_call": False},
            ]
        }
        self.company.save()

    def pin(self, client, address, latitude, longitude):
        client.local_data = {**client.local_data, "address": address}
        client.save(update_fields=["local_data"])
        DispatchAddress.objects.update_or_create(
            client=client,
            address_key=normalized(address),
            defaults={
                "latitude": latitude,
                "longitude": longitude,
                "city": "Bagé",
            },
        )

    def locate_job(self, job, latitude, longitude):
        DispatchAddress.objects.update_or_create(
            client=job.client,
            address_key=job_key(job)[1],
            defaults={
                "latitude": latitude,
                "longitude": longitude,
                "city": "Bagé",
            },
        )

    def at(self, day, hour, minute=0):
        return timezone.make_aware(datetime.combine(day, time(hour, minute)))

    def test_tip_when_neighbor_has_free_slot_near_target(self):
        day = timezone.localdate(self.start)
        self.configure(day)
        self.pin(self.customer, "Rua B, 12 · Bagé, RS", -31.001, -54)
        neighbor = Client.objects.create(
            local_data={"name": "Vizinho", "address": "Rua A, 10 · Bagé, RS"}
        )
        start = self.at(day, 10)
        row = self.book(
            client=neighbor.pk,
            technician=self.other.pk,
            starts_at=start.isoformat(),
            ends_at=(start + timedelta(hours=1)).isoformat(),
            service_address="Rua A, 10 · Bagé, RS",
        )
        job = Appointment.objects.get(pk=row["id"])
        self.locate_job(job, -31.0, -54.0)
        response = self.api.get(
            "/api/booking-proximity/",
            {
                "client": self.customer.pk,
                "date": day.isoformat(),
                "address": "Rua B, 12 · Bagé, RS",
                "duration": 60,
            },
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["status"], "ok")
        tip = response.data["tips"][0]
        self.assertEqual(tip["technician"], self.other.pk)
        self.assertEqual(tip["nearby_id"], job.pk)
        self.assertLessEqual(tip["distance"], 500)
        self.assertTrue(tip["free_start"])

    def test_no_tip_without_coordinates(self):
        day = timezone.localdate(self.start)
        self.configure(day)
        response = self.api.get(
            "/api/booking-proximity/",
            {"client": self.customer.pk, "date": day.isoformat(), "duration": 60},
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["status"], "no_coordinates")
        self.assertEqual(response.data["tips"], [])

    def test_no_tip_when_technician_fully_busy(self):
        day = timezone.localdate(self.start)
        self.configure(day)
        self.pin(self.customer, "Rua D, 2 · Bagé, RS", -31.001, -54)
        neighbor = Client.objects.create(
            local_data={"name": "Cheio", "address": "Rua C, 1 · Bagé, RS"}
        )
        morning = self.book(
            client=neighbor.pk,
            technician=self.other.pk,
            starts_at=self.at(day, 8).isoformat(),
            ends_at=self.at(day, 12).isoformat(),
            service_address="Rua C, 1 · Bagé, RS",
        )
        afternoon = self.book(
            client=neighbor.pk,
            technician=self.other.pk,
            starts_at=self.at(day, 13).isoformat(),
            ends_at=self.at(day, 18).isoformat(),
            service_address="Rua C, 1 · Bagé, RS",
        )
        for row in (morning, afternoon):
            job = Appointment.objects.get(pk=row["id"])
            self.locate_job(job, -31.0, -54.0)
        response = self.api.get(
            "/api/booking-proximity/",
            {
                "client": self.customer.pk,
                "date": day.isoformat(),
                "address": "Rua D, 2 · Bagé, RS",
                "duration": 60,
            },
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["status"], "none")
        self.assertEqual(response.data["tips"], [])
