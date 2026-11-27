from datetime import timedelta
from decimal import Decimal
from tempfile import TemporaryDirectory
from unittest.mock import patch
from uuid import uuid4

from django.test import TestCase, override_settings
from django.utils import timezone

from . import billing, offline_sync
from . import tests as fixtures
from .crew import replace_partners
from .dispatch_geography import distance_meters, job_key
from .models import (
    Appointment,
    Charge,
    Client,
    DispatchAddress,
    Event,
    MobileSession,
    Notification,
    VehicleDistanceRequest,
)


class DispatchAndStatisticsTests(TestCase):
    def test_saturday_counts_as_configured_expedient_in_daily_average(self):
        self.company.agenda_hours={"4":[{"open":"08:00","close":"12:00","on_call":False},
            {"open":"13:00","close":"17:00","on_call":False}],
            "5":[{"open":"08:00","close":"12:00","on_call":False}]}
        self.company.save(update_fields=["agenda_hours"])
        response=self.api.get("/api/technician-statistics/",{"start":"2026-11-13","end":"2026-11-14","technician":self.tech.pk,"series":1})
        self.assertEqual(response.status_code,200,response.data)
        row=response.data["rows"][0]
        self.assertEqual(row["totals"]["available"],720)
        self.assertEqual(row["averages"]["available"],360)
        self.assertEqual(response.data["series"][1]["rows"][0]["totals"]["available"],240)

    def test_absence_metrics_separate_kinds_and_ignore_cancelled_breaks_and_overlaps(self):
        from .models import TechnicianAbsence
        day = timezone.localtime(timezone.now()-timedelta(days=2)).replace(hour=0,minute=0,second=0,microsecond=0)
        at = lambda hour: day+timedelta(hours=hour)
        office=[(at(8),at(12)),(at(13),at(17))]
        for kind,a,b,cancelled in [("leave",9,11,False),("leave",9.5,10,False),
                ("leave",8,9,True),("leave",12,13,False),("vacation",13,20,False)]:
            TechnicianAbsence.objects.create(technician=self.tech,created_by=self.admin,kind=kind,
                starts_at=at(a),ends_at=at(b),cancelled_at=timezone.now() if cancelled else None)
        query={"start":day.date().isoformat(),"end":day.date().isoformat(),"technician":self.tech.pk,"series":1}
        with patch("core.technician_statistics.shift",return_value=office):
            response=self.api.get("/api/technician-statistics/",query)
            self.assertEqual(response.status_code,200,response.data)
            row=response.data["rows"][0]
            self.assertEqual(row["totals"]["leave"],120)
            self.assertEqual(row["totals"]["vacation"],240)
            self.assertEqual(row["totals"]["available"],120)
            self.assertEqual(row["averages"]["leave"],120)
            self.assertEqual(row["averages"]["vacation"],240)
            self.assertEqual(response.data["series"][0]["rows"][0]["totals"]["vacation"],240)
            for chart in ("pie","bars","columns","lines"):
                pdf=self.api.get("/api/technician-statistics/",{**query,"metric":["leave","vacation"],"format_pdf":1,"chart":chart})
                self.assertEqual(pdf.status_code,200)
                self.assertTrue(b"".join(pdf.streaming_content).startswith(b"%PDF"))

    def test_statistics_time_excludes_breaks_absence_and_outside_office_hours(self):
        from datetime import datetime
        from types import SimpleNamespace
        from . import business_hours
        from .technician_statistics import technician_row
        def at(hour, minute=0):
            return datetime(2026, 11, 16, hour, minute, tzinfo=business_hours.ZONE)
        job = SimpleNamespace(status="completed", starts_at=at(6), work_started_at=at(7),
            travel_started_at=None, completed_at=at(18),
            events=SimpleNamespace(all=lambda: [SimpleNamespace(at=at(9),kind="paused"),
                SimpleNamespace(at=at(9,30),kind="working")]))
        tech=SimpleNamespace(pk=1,username="QA",get_full_name=lambda:"QA",is_extra_technician=False)
        office=[(at(8),at(12)),(at(13),at(17))]
        rows=technician_row(tech,[(job,"city",10*3600,False,[(at(7),at(9)),(at(9,30),at(18))],None)],
            [(at(10),at(11))],office,[office],at(0),at(23))
        self.assertEqual(rows["totals"]["available"],420)
        self.assertEqual(rows["totals"]["work"],390)
        self.assertEqual(rows["totals"]["overtime"],180)
        self.assertEqual(rows["totals"]["travel"],0)
        self.assertEqual(rows["totals"]["busy"],390)
        self.assertEqual(rows["totals"]["city_work"],390)
        self.assertEqual(rows["totals"]["unused"],30)
        self.assertEqual(rows["totals"]["late"],0)

    def test_statistics_overtime_counts_working_outside_office_hours_only(self):
        from datetime import datetime
        from types import SimpleNamespace
        from . import business_hours
        from .technician_statistics import technician_row

        def at(hour, minute=0):
            return datetime(2026, 11, 16, hour, minute, tzinfo=business_hours.ZONE)

        overnight = SimpleNamespace(
            status="completed",
            starts_at=at(18),
            work_started_at=at(18, 30),
            travel_started_at=None,
            completed_at=at(20, 30),
            events=SimpleNamespace(all=lambda: []),
        )
        tech = SimpleNamespace(
            pk=1, username="QA", get_full_name=lambda: "QA", is_extra_technician=False
        )
        office = [(at(8), at(12)), (at(13), at(17))]
        rows = technician_row(
            tech,
            [
                (
                    overnight,
                    "city",
                    2 * 3600,
                    False,
                    [(at(18, 30), at(20, 30))],
                    None,
                )
            ],
            [],
            office,
            [office],
            at(0),
            at(23),
        )
        self.assertEqual(rows["totals"]["work"], 0)
        self.assertEqual(rows["totals"]["overtime"], 120)
        self.assertEqual(rows["averages"]["overtime"], 120)
        self.assertEqual(rows["totals"]["travel"], 0)

    def test_statistics_separates_travel_from_work_and_excludes_travel_from_idle(self):
        from datetime import datetime
        from types import SimpleNamespace
        from . import business_hours
        from .technician_statistics import technician_row

        def at(hour, minute=0):
            return datetime(2026, 11, 16, hour, minute, tzinfo=business_hours.ZONE)

        job = SimpleNamespace(
            status="completed",
            starts_at=at(8),
            travel_started_at=at(8),
            work_started_at=at(8, 40),
            completed_at=at(10, 10),
            events=SimpleNamespace(
                all=lambda: [
                    SimpleNamespace(at=at(8), kind="traveling"),
                    SimpleNamespace(at=at(8, 40), kind="working"),
                ]
            ),
        )
        tech = SimpleNamespace(
            pk=1, username="QA", get_full_name=lambda: "QA", is_extra_technician=False
        )
        office = [(at(8), at(12)), (at(13), at(17))]
        occupied = [(at(8), at(10, 10))]
        rows = technician_row(
            tech,
            [(job, "city", 90 * 60, True, occupied, None)],
            [],
            office,
            [office],
            at(0),
            at(23),
        )
        self.assertEqual(rows["totals"]["work"], 90)
        self.assertEqual(rows["totals"]["overtime"], 0)
        self.assertEqual(rows["totals"]["travel"], 40)
        self.assertEqual(rows["totals"]["busy"], 130)
        self.assertEqual(rows["totals"]["available"], 480)
        self.assertEqual(rows["totals"]["unused"], 350)
        self.assertEqual(rows["averages"]["travel"], 40)
        self.assertEqual(rows["averages"]["busy"], 130)

    setUp = fixtures.WorkflowTests.setUp
    payload = fixtures.WorkflowTests.payload
    book = fixtures.WorkflowTests.book

    def location(self, job, distance=0.003):
        DispatchAddress.objects.create(
            client=job.client,
            address_key=job_key(job)[1],
            latitude=-31 + distance,
            longitude=-54,
            city="Bagé",
        )

    def configure(self):
        self.company.dispatch_latitude = -31
        self.company.dispatch_longitude = -54
        self.company.dispatch_city = "Bagé"
        self.company.minimum_vehicle_distance = 800
        self.company.save()

    def fixture_job(self):
        self.configure()
        row = self.book()
        job = Appointment.objects.get(pk=row["id"])
        self.location(job)
        return job

    def vehicle_path(self, job):
        return f"/api/dispatch/appointments/{job.pk}/vehicle/"

    def start_job(self, job, vehicle):
        return self.api.post(
            f"/api/appointments/{job.pk}/transition/",
            {"version": job.version, "status": "working", "vehicle": vehicle},
            format="json",
        )

    def test_map_caches_estimates_without_confirming_coordinates(self):
        row = Appointment.objects.get(pk=self.book()["id"])
        row.service_address = "Av. Brasil, 25 · Bagé, RS · 96400-000"
        row.save(update_fields=["service_address"])
        candidate = {
            "city": "Bagé",
            "street": "Avenida Brasil",
            "number": "25",
            "postcode": "96400-000",
            "countrycode": "BR",
            "state": "Rio Grande do Sul",
            "latitude": -31.33,
            "longitude": -54.1,
        }
        url = "/api/dispatch/map/locate/"
        day = timezone.localdate(row.starts_at).isoformat()
        with TemporaryDirectory() as media, override_settings(MEDIA_ROOT=media):
            with patch(
                "core.dispatch_geography.photon_candidates", return_value=[candidate]
            ) as lookup:
                for _ in range(2):
                    result = self.api.post(url, {"appointment": row.pk}, format="json")
                    self.assertEqual(result.data["state"], "automatic", result.data)
                lookup.assert_called_once_with(row.service_address)
            (entry,) = self.api.get("/api/dispatch/map/", {"date": day}).data[
                "appointments"
            ]
            self.assertEqual(entry["latitude"], -31.33)
            self.assertEqual(entry["location_state"], "automatic")
            self.assertFalse(DispatchAddress.objects.exists())
            self.location(row)
            (entry,) = self.api.get("/api/dispatch/map/", {"date": day}).data[
                "appointments"
            ]
            self.assertEqual(entry["location_state"], "confirmed")
            self.assertNotEqual(entry["latitude"], -31.33)

    def test_map_uses_same_street_when_provider_lacks_the_house_number(self):
        from .dispatch_geocode import match_address, search_text

        address = "AV GENERAL OSORIO, 1254 · CENTRO, Bagé, RS · 96400-100"
        candidate = {
            "city": "Bagé",
            "street": "Avenida General Osório",
            "number": "",
            "postcode": "96400-100",
            "countrycode": "BR",
            "state": "Rio Grande do Sul",
            "latitude": -31.33,
            "longitude": -54.1,
            "osm_key": "highway",
        }
        self.assertEqual(search_text(address), "avenida general osorio 1254 Bagé RS")
        state, coordinates = match_address(
            address,
            [
                {**candidate, "longitude": -54.2, "postcode": "96400-110"},
                {**candidate, "number": "998", "longitude": -54.3},
                candidate,
            ],
        )
        self.assertEqual((state, coordinates["longitude"]), ("street", -54.1))
        self.assertEqual(
            match_address(
                address,
                [
                    {**candidate, "city": "Pelotas"},
                    {**candidate, "street": "Rua Brasil"},
                    {**candidate, "number": "998"},
                ],
            ),
            ("review", None),
        )

    def test_missing_street_prefix_and_postal_only_addresses(self):
        from .dispatch_geocode import match_address

        candidate = {
            "city": "Bagé",
            "street": "Rua General João Teles",
            "number": "",
            "postcode": "96400-030",
            "countrycode": "BR",
            "state": "Rio Grande do Sul",
            "latitude": -31.33,
            "longitude": -54.1,
            "osm_key": "highway",
        }
        self.assertEqual(
            match_address("GENERAL JOAO TELES, 762, CENTRO, Bagé, RS", [candidate])[0],
            "street",
        )
        self.assertEqual(
            match_address(
                "AV. GENERAL JOAO TELES, 1198, CENTRO, Bagé, RS, 96400-030", [candidate]
            )[0],
            "street",
        )
        self.assertEqual(
            match_address(
                "AV. GENERAL JOAO TELES, 1198, CENTRO, Pelotas, RS, 96400-999",
                [candidate],
            ),
            ("review", None),
        )
        postal = {
            **candidate,
            "street": "Rua Manoel Serafim da Silveira",
            "postcode": "96490-000",
            "city": "Piratini",
        }
        self.assertEqual(
            match_address("Rua Manoel Serafim da Silveira, 91 cep:96490-000", [postal])[
                0
            ],
            "street",
        )

    def test_street_variant_is_approximate_and_keeps_the_municipality(self):
        from .dispatch_geocode import match_address
        from .dispatch_geography import photon_candidates

        address = "Rua Fabrício Pillar, 1280 · Centro, Bagé, RS · 96400-150"
        candidate = {
            "city": "Bagé",
            "street": "Rua Fabrício Pilar",
            "number": "",
            "postcode": "96400-120",
            "countrycode": "BR",
            "state": "Rio Grande do Sul",
            "latitude": -31.33,
            "longitude": -54.1,
            "osm_key": "highway",
        }
        wrong_city = {**candidate, "city": "Pelotas"}
        with (
            patch("time.sleep"),
            patch(
                "core.dispatch_geography.search_photon",
                side_effect=[[wrong_city], [candidate]],
            ) as search,
        ):
            rows = photon_candidates(address)
        self.assertTrue(search.call_args.kwargs["street_only"])
        self.assertEqual(match_address(address, rows)[0], "street")
        self.assertEqual(match_address(address, [wrong_city]), ("review", None))
        self.assertEqual(
            match_address(address, [{**candidate, "number": "1280"}]),
            ("review", None),
        )

    def test_nearby_car_requires_approval_and_denial_has_reason(self):
        self.admin.permission_overrides = {"view_dispatch_notices": True}
        self.admin.save(update_fields=["permission_overrides"])
        job = self.fixture_job()
        self.api.force_authenticate(self.tech)
        vehicle = self.vehicle.pk
        response = self.api.get(self.vehicle_path(job), {"vehicle": vehicle})
        self.assertEqual(response.status_code, 200, response.data)
        self.assertLess(response.data["distance"], 800)
        self.assertFalse(response.data["can_use"])
        blocked = self.start_job(job, vehicle)
        self.assertEqual(
            str(blocked.data["code"]), "vehicle_distance_approval_required"
        )
        for action in ("deny", "approve"):
            request = self.api.post(
                self.vehicle_path(job),
                {"vehicle": vehicle, "reason": "Levar equipamento"},
                format="json",
            )
            self.assertEqual(request.data["state"], "pending")
            row = job.distance_requests.latest("pk")
            path = f"/api/dispatch/vehicle-requests/{row.pk}/"
            self.assertEqual(
                self.api.post(path, {"action": action}, format="json").status_code, 403
            )
            self.api.force_authenticate(self.admin)
            if action == "deny":
                self.assertEqual(
                    self.api.post(path, {"action": action}, format="json").status_code,
                    400,
                )
            self.assertEqual(
                self.api.post(
                    path,
                    {"action": action, "reason": "Justificativa registrada"},
                    format="json",
                ).status_code,
                200,
            )
            self.api.force_authenticate(self.tech)
        self.assertEqual(
            Notification.objects.filter(
                user=self.tech, kind="vehicle_distance_decision"
            ).count(),
            2,
        )
        self.assertEqual(self.start_job(job, vehicle).status_code, 200)
        self.assertIsNotNone(job.distance_requests.latest("pk").used_at)
        self.api.force_authenticate(self.admin)
        history = self.api.get("/api/dispatch/vehicle-requests/", {"history": "1"})
        self.assertEqual(history.status_code, 200, history.data)
        self.assertEqual([row["state"] for row in history.data["results"]], ["approved"])
        self.assertEqual([event["state"] for event in history.data["results"][0]["events"]], ["denied", "approved"])
        self.assertEqual(history.data["results"][0]["events"][0]["decision_reason"], "Justificativa registrada")
        self.assertTrue(history.data["results"][0]["decided_by"])

    def test_monitor_request_changes_to_acknowledgement_when_technician_starts_without_car(self):
        job = self.fixture_job()
        monitor = "/api/monitor/dispatch-alerts/"
        params = {"date": timezone.localdate(job.starts_at).isoformat()}
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.api.get(monitor, params).status_code, 403)
        requested = self.api.post(
            self.vehicle_path(job), {"vehicle": self.vehicle.pk, "reason": "Equipamento"},
            format="json",
        )
        self.assertEqual(requested.status_code, 200, requested.data)
        row = job.distance_requests.get()
        path = f"/api/dispatch/vehicle-requests/{row.pk}/"

        self.other.follow_permission_profile = False
        self.other.permission_overrides = {"view_agenda": True, "view_dispatch_notices": True}
        self.other.save(update_fields=["follow_permission_profile", "permission_overrides"])
        self.api.force_authenticate(self.other)
        general_feed = self.api.get(monitor, params)
        self.assertEqual(general_feed.status_code, 200, general_feed.data)
        self.assertEqual(general_feed.data["vehicles"], [])
        history_path = "/api/dispatch/vehicle-requests/"
        self.assertEqual(self.api.get(history_path, {"history": "1"}).status_code, 403)

        self.api.force_authenticate(self.admin)
        self.assertEqual(self.api.get(monitor, params).status_code, 403)
        self.assertEqual(self.api.get(history_path, {"history": "1"}).status_code, 403)
        self.assertEqual(self.api.post(path, {"action": "approve"}, format="json").status_code, 403)
        self.admin.permission_overrides = {"view_dispatch_notices": True}
        self.admin.save(update_fields=["permission_overrides"])
        feed = self.api.get(monitor, params)
        self.assertEqual(feed.status_code, 200, feed.data)
        self.assertEqual(feed.data["vehicles"], self.api.get("/api/dispatch/vehicle-requests/").data)
        self.assertEqual(feed.data["vehicles"][0]["technician"], self.tech.pk)
        self.assertEqual(feed.data["vehicles"][0]["state"], "pending")
        row.acknowledged.add(self.admin)

        self.api.force_authenticate(self.tech)
        started = self.start_job(job, None)
        self.assertEqual(started.status_code, 200, started.data)
        self.api.force_authenticate(self.admin)
        (notice,) = self.api.get(monitor, params).data["vehicles"]
        self.assertEqual(notice["id"], row.pk)
        self.assertEqual(notice["state"], "no_car")
        self.assertEqual(self.api.post(path, {"action": "approve"}, format="json").status_code, 400)
        self.assertEqual(self.api.post(path, {"action": "acknowledge"}, format="json").status_code, 200)
        self.assertEqual(self.api.get(monitor, params).data["vehicles"], [])
        history = self.api.get(history_path, {"history": "1"}).data
        self.assertEqual(history["results"][0]["state"], "no_car")
        self.assertTrue(history["results"][0]["acknowledged"])

    def test_vehicle_acknowledgement_is_shared_and_no_car_expires_after_three_minutes(self):
        from .dispatch_geography import record_start_without_car, vehicle_request_rows
        job = self.fixture_job()
        self.admin.permission_overrides = {"view_dispatch_notices": True}
        self.admin.save()
        self.api.force_authenticate(self.tech)
        self.api.post(self.vehicle_path(job), {"vehicle": self.vehicle.pk, "reason": "Levar equipamento"}, format="json")
        row = job.distance_requests.get()
        self.assertTrue(vehicle_request_rows(self.admin))
        self.assertTrue(vehicle_request_rows(self.other))
        self.api.force_authenticate(self.admin)
        path = f"/api/dispatch/vehicle-requests/{row.pk}/"
        self.assertEqual(self.api.post(path, {"action": "acknowledge"}, format="json").status_code, 200)
        self.assertFalse(vehicle_request_rows(self.other))
        record_start_without_car(job, self.tech, timezone.now())
        row.refresh_from_db()
        self.assertTrue(vehicle_request_rows(self.other))
        VehicleDistanceRequest.objects.filter(pk=row.pk).update(no_car_at=timezone.now() - timedelta(minutes=3,seconds=1))
        self.assertFalse(vehicle_request_rows(self.other))
        history = self.api.get("/api/dispatch/vehicle-requests/", {"history":"1"})
        self.assertEqual(history.data["results"][0]["state"], "no_car")
        self.assertEqual(VehicleDistanceRequest.objects.count(), 1)

    def test_vehicle_request_retry_and_mobile_decision_feed(self):
        from uuid import uuid4
        from .dispatch_geography import own_vehicle_authorizations
        job = self.fixture_job()
        self.admin.permission_overrides = {"view_dispatch_notices": True}
        self.admin.save(update_fields=["permission_overrides"])
        self.api.force_authenticate(self.tech)
        body = {"vehicle": self.vehicle.pk, "reason": "Levar equipamento", "request_id": str(uuid4()),
            "requested_at": (timezone.now()-timedelta(minutes=2)).isoformat(),
            "offline_reason": "Servidor indisponível ao enviar"}
        first = self.api.post(self.vehicle_path(job), body, format="json")
        retry = self.api.post(self.vehicle_path(job), body, format="json")
        self.assertEqual(first.status_code,200,first.data)
        self.assertEqual(first.data["id"],retry.data["id"])
        self.assertEqual(job.distance_requests.count(),1)
        self.assertEqual(own_vehicle_authorizations(self.tech)[0]["state"],"pending")
        self.assertEqual(own_vehicle_authorizations(self.other),[])
        self.api.force_authenticate(self.admin)
        decision=self.api.post(f"/api/dispatch/vehicle-requests/{first.data['id']}/",{"action":"approve"},format="json")
        self.assertEqual(decision.status_code,200,decision.data)
        self.assertTrue(own_vehicle_authorizations(self.tech)[0]["can_use"])
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.start_job(job,self.vehicle.pk).status_code,200)
        self.assertEqual(own_vehicle_authorizations(self.tech),[])

    def test_explicit_vehicle_justification_is_not_approval_and_closes_pending_request(self):
        from .dispatch_geography import vehicle_request_rows
        job=self.fixture_job()
        self.admin.permission_overrides = {"view_dispatch_notices": True}
        self.admin.save(update_fields=["permission_overrides"])
        self.api.force_authenticate(self.tech)
        self.api.post(self.vehicle_path(job),{"vehicle":self.vehicle.pk,"reason":"Equipamento"},format="json")
        pending=job.distance_requests.get()
        path=f"/api/appointments/{job.pk}/transition/"
        body={"version":job.version,"status":"working","vehicle":self.vehicle.pk,
            "vehicle_distance_override":{"reason":""}}
        self.assertEqual(self.api.post(path,body,format="json").status_code,400)
        body["vehicle_distance_override"]["reason"]="Entrega urgente combinada por telefone"
        started=self.api.post(path,body,format="json")
        self.assertEqual(started.status_code,200,started.data)
        pending.refresh_from_db()
        self.assertEqual(pending.state,"withdrawn")
        row=job.distance_requests.get(state="justified")
        self.assertIsNotNone(row.used_at)
        self.assertIsNone(row.decided_by)
        self.assertEqual([r["id"] for r in vehicle_request_rows(self.admin)],[row.pk])
        self.api.force_authenticate(self.admin)
        self.assertEqual(self.api.post(f"/api/dispatch/vehicle-requests/{row.pk}/",{"action":"approve"},format="json").status_code,400)
        self.assertEqual(self.api.post(f"/api/dispatch/vehicle-requests/{row.pk}/",{"action":"acknowledge"},format="json").status_code,200)
        self.assertEqual(vehicle_request_rows(self.other),[])

    def test_company_can_forbid_vehicle_start_without_wait(self):
        from .mobile import policy
        job = self.fixture_job()
        self.company.allow_vehicle_start_without_wait = False
        self.company.save(update_fields=["allow_vehicle_start_without_wait"])
        self.assertFalse(policy(self.company)["allow_vehicle_start_without_wait"])
        self.api.force_authenticate(self.tech)
        asked = self.api.post(
            self.vehicle_path(job),
            {"vehicle": self.vehicle.pk, "reason": "Equipamento"},
            format="json",
        )
        self.assertEqual(asked.status_code, 200, asked.data)
        self.assertFalse(asked.data["allow_start_without_wait"])
        self.assertFalse(asked.data["can_use"])
        blocked = self.api.post(
            f"/api/appointments/{job.pk}/transition/",
            {
                "version": job.version,
                "status": "working",
                "vehicle": self.vehicle.pk,
                "vehicle_distance_override": {
                    "reason": "Urgência combinada por telefone"
                },
            },
            format="json",
        )
        self.assertEqual(blocked.status_code, 400, blocked.data)
        self.assertFalse(job.distance_requests.filter(state="justified").exists())
        without = self.start_job(job, None)
        self.assertEqual(without.status_code, 200, without.data)
        self.api.force_authenticate(self.admin)
        self.company.refresh_from_db()
        saved = self.api.patch(
            "/api/dispatch/config/",
            {
                "address": self.company.address,
                "city": self.company.dispatch_city,
                "latitude": self.company.dispatch_latitude,
                "longitude": self.company.dispatch_longitude,
                "minimum_vehicle_distance": self.company.minimum_vehicle_distance,
                "allow_vehicle_start_without_wait": True,
                "dispatch_proximity": self.company.dispatch_proximity,
            },
            format="json",
        )
        self.assertEqual(saved.status_code, 200, saved.data)
        self.assertTrue(saved.data["allow_vehicle_start_without_wait"])

    def test_queued_request_received_after_offline_start_becomes_no_car_notice(self):
        from .dispatch_geography import record_start_without_car, own_vehicle_authorizations
        job=self.fixture_job()
        at=timezone.now()-timedelta(minutes=15)
        self.api.force_authenticate(self.tech)
        sent=self.api.post(self.vehicle_path(job),{"vehicle":self.vehicle.pk,"reason":"Equipamento", "requested_at":(at-timedelta(minutes=1)).isoformat(),"offline_reason":"Sem sinal"},format="json")
        self.assertEqual(sent.status_code,200,sent.data)
        record_start_without_car(job,self.tech,at)
        row=job.distance_requests.get()
        self.assertEqual(row.state,"no_car")
        self.assertIsNotNone(row.no_car_at)
        self.assertEqual(own_vehicle_authorizations(self.tech),[])

    def test_monitor_lists_overlaps_but_not_adjacent_appointments(self):
        self.admin.permission_overrides = {"view_dispatch_notices": True}
        self.admin.save(update_fields=["permission_overrides"])
        job = self.fixture_job()
        match = self.book(
            technician=self.other.pk,
            starts_at=(self.start + timedelta(minutes=15)).isoformat(),
            ends_at=(self.start + timedelta(hours=1)).isoformat(),
        )
        adjacent = self.book(
            technician=self.other.pk,
            starts_at=(self.start + timedelta(hours=1)).isoformat(),
            ends_at=(self.start + timedelta(hours=2)).isoformat(),
        )
        Appointment.objects.filter(pk__in=[job.pk, match["id"], adjacent["id"]]).update(
            vehicle=self.vehicle, enforce_vehicle_overlap=False
        )
        feed = self.api.get("/api/monitor/dispatch-alerts/", {
            "date": timezone.localdate(self.start).isoformat(),
        })
        self.assertEqual(feed.status_code, 200, feed.data)
        (conflict,) = feed.data["conflicts"]
        self.assertEqual(conflict["resource"], "Veículo")
        self.assertEqual(conflict["key"], f"{job.pk}:{match['id']}")

    def test_below_threshold_without_car_and_long_trip_do_not_request(self):
        job = self.fixture_job()
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.start_job(job, None).status_code, 200)
        self.assertFalse(job.distance_requests.exists())
        self.assertAlmostEqual(
            distance_meters((0, 0), (0.00719457285, 0)), 800, places=2
        )
        job.status = "scheduled"
        job.work_started_at = None
        job.save()
        DispatchAddress.objects.filter(client=job.client).update(latitude=-30.95)
        response = self.api.get(self.vehicle_path(job), {"vehicle": self.vehicle.pk})
        self.assertTrue(response.data["can_use"])

    def test_offline_authorization_is_audited_and_replay_is_idempotent(self):
        job = self.fixture_job()
        # Signed mobile replay is the only path that accepts the exception reasons.
        token = MobileSession(user=self.tech)
        self.api.force_authenticate(self.tech, token=token)
        now = timezone.now()
        body = {
            "id": str(uuid4()),
            "appointment": job.pk,
            "kind": "transition",
            "ticket": offline_sync.ticket(job, self.tech, issued=now.isoformat()),
            "occurred_at": now.isoformat(),
            "payload": {
                "status": "working",
                "vehicle": self.vehicle.pk,
                "vehicle_distance_offline": {
                    "reason": "Levar equipamento",
                    "offline_reason": "Sem sinal",
                },
            },
        }
        path = "/api/mobile/offline-replay/"
        self.assertEqual(
            self.api.post(
                path, body, format="json", HTTP_X_OFFLINE_PROTOCOL="4"
            ).status_code,
            200,
        )
        self.assertTrue(
            self.api.post(path, body, format="json", HTTP_X_OFFLINE_PROTOCOL="4").data[
                "duplicate"
            ]
        )
        row = job.distance_requests.get()
        self.assertEqual(row.state, VehicleDistanceRequest.State.OFFLINE)
        self.assertEqual(row.offline_reason, "Sem sinal")

    def test_duplicate_client_day_preview_guard_and_confirmation(self):
        first = self.book()
        day = timezone.localdate(self.start).isoformat()
        rows = self.api.get(
            "/api/client-day-bookings/", {"client": self.customer.pk, "date": day}
        ).data
        self.assertEqual(rows["total"], 1)
        self.assertEqual(rows["rows"][0]["id"], first["id"])
        payload = self.payload(technician=self.other.pk)
        denied = self.api.post(
            "/api/appointments/",
            payload,
            format="json",
            HTTP_X_AGENDA_CHECK_CLIENT_DAY="1",
        )
        self.assertEqual(denied.status_code, 409, denied.data)
        self.assertEqual(str(denied.data["code"]), "client_day_booking")
        allowed = self.api.post(
            "/api/appointments/",
            payload,
            format="json",
            HTTP_X_AGENDA_CHECK_CLIENT_DAY="1",
            HTTP_X_AGENDA_CONFIRM_CLIENT_DAY=f"{self.customer.pk}:{day}",
        )
        self.assertEqual(allowed.status_code, 201, allowed.data)

    def test_proximity_acknowledgement_is_private_and_keeps_bell_notice(self):
        self.admin.permission_overrides = {"view_dispatch_notices": True}
        self.admin.save(update_fields=["permission_overrides"])
        self.start = self.start.replace(hour=13, minute=0, second=0, microsecond=0)
        job = self.fixture_job()
        nearby = self.book(
            technician=self.other.pk,
            starts_at=(self.start + timedelta(hours=2)).isoformat(),
            ends_at=(self.start + timedelta(hours=3)).isoformat(),
        )
        filters = {"date": timezone.localdate(self.start).isoformat()}
        monitor = "/api/monitor/dispatch-alerts/"
        self.assertEqual(len(self.api.get(monitor, filters).data["suggestions"]), 1)
        path = "/api/dispatch/suggestions/"

        result = self.api.post(path, filters, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        (suggestion,) = result.data["suggestions"]
        self.assertEqual(
            (suggestion["appointment"], suggestion["nearby"]), (job.pk, nearby["id"])
        )
        notice_id = suggestion["notification_id"]
        notice_path = f"{path}{notice_id}/"
        self.assertEqual(
            self.api.post(path, filters, format="json").data["suggestions"],
            [suggestion],
        )
        self.api.post("/api/notifications/", {"ids": [notice_id]}, format="json")
        self.assertEqual(
            self.api.post(path, filters, format="json").data["suggestions"],
            [suggestion],
        )
        self.assertTrue(self.api.get(notice_path).data["active"])
        self.assertEqual(self.api.post(notice_path).status_code, 200)
        self.assertEqual(self.api.get(monitor, filters).data["suggestions"], [])
        self.assertEqual(
            self.api.post(path, filters, format="json").data["suggestions"], []
        )
        notes = self.api.get("/api/notifications/").data
        self.assertTrue(any(note["id"] == notice_id and note["read"] for note in notes))

        self.other.follow_permission_profile = False
        self.other.permission_overrides = {
            "create_appointments": True,
            "view_team": True,
        }
        self.other.save()
        self.api.force_authenticate(self.other)
        self.assertEqual(self.api.get(notice_path).status_code, 404)
        self.assertNotEqual(
            self.api.post(path, filters, format="json").data["suggestions"][0][
                "notification_id"
            ],
            notice_id,
        )

    def test_all_proximity_alerts_are_visible_without_acknowledging_earlier_ones(self):
        self.start = self.start.replace(hour=13, minute=0, second=0, microsecond=0)
        expected = set()
        for index in range(6):
            client = Client.objects.create(local_data={"name": f"Local {index}"})
            start = self.start + timedelta(minutes=index * 45)
            first = self.book(
                client=client.pk,
                starts_at=start.isoformat(),
                ends_at=(start + timedelta(minutes=15)).isoformat(),
            )
            self.location(
                Appointment.objects.get(pk=first["id"]), distance=index * 0.02
            )
            self.book(
                client=client.pk,
                technician=self.other.pk,
                starts_at=(start + timedelta(minutes=15)).isoformat(),
                ends_at=(start + timedelta(minutes=30)).isoformat(),
            )
            expected.add(first["id"])
        path = "/api/dispatch/suggestions/"
        filters = {"date": timezone.localdate(self.start).isoformat()}
        result = self.api.post(path, filters, format="json")
        self.assertEqual(result.status_code, 200, result.data)
        suggestions = result.data["suggestions"]
        self.assertEqual({row["appointment"] for row in suggestions}, expected)
        last = suggestions[-1]
        self.assertEqual(
            self.api.post(f"{path}{last['notification_id']}/").status_code, 200
        )
        self.assertEqual(
            self.api.post(path, filters, format="json").data["suggestions"],
            suggestions[:-1],
        )

    @patch("core.technician_statistics.shift")
    def test_joint_counts_revenue_to_finisher_and_stats_pdf_consultation(self, office_shift):
        self.service.code = 56894
        self.service.billing_mode = "hourly"
        self.service.tolerance_minutes = 5
        self.service.save()
        obj = self.fixture_job()
        self.other.is_extra_technician = True
        self.other.save(update_fields=["is_extra_technician"])
        now = timezone.localtime(timezone.now() - timedelta(days=1)).replace(hour=11,minute=0,second=0,microsecond=0)
        office_shift.return_value = [(now - timedelta(hours=2), now + timedelta(hours=1))]
        obj.starts_at = now - timedelta(minutes=70)
        obj.work_started_at = now - timedelta(minutes=65)
        obj.completed_at = now
        obj.ends_at = now
        obj.execution_mode = "joint"
        obj.status = "completed"
        obj.save()
        replace_partners(obj, [self.other.pk])
        Event.objects.create(appointment=obj, kind="completed", actor=self.other)
        self.assertEqual(billing.summary(obj)["billable_minutes"], 60)
        obj.completed_at += timedelta(seconds=1)
        self.assertEqual(billing.summary(obj)["billable_minutes"], 120)
        obj.completed_at = now
        stats = self.api.get("/api/monitor/month-stats/").data["technicians"]
        self.assertEqual(stats[self.tech.pk]["count"], 1)
        self.assertEqual(Decimal(stats[self.tech.pk]["total"]), Decimal(0))
        self.assertEqual(stats[self.other.pk]["count"], 1)
        self.assertEqual(Decimal(stats[self.other.pk]["total"]), Decimal(180))
        day = timezone.localdate(now).isoformat()
        query = {"start": day, "end": day, "metric": "work", "mode": "average"}
        result = self.api.get("/api/technician-statistics/", query)
        self.assertEqual(result.status_code, 200, result.data)
        by_id = {row["id"]: row for row in result.data["rows"]}
        self.assertEqual(by_id[self.other.pk]["averages"]["work"], 65)
        self.assertEqual(by_id[self.other.pk]["totals"]["city"], 1)
        self.assertTrue(by_id[self.other.pk]["extra"])
        multi_query = {
            **query,
            "start": (timezone.localdate(now) - timedelta(days=1)).isoformat(),
            "technician": [self.tech.pk, self.other.pk],
            "metric": ["completed", "work"],
            "series": 1,
        }
        result = self.api.get("/api/technician-statistics/", multi_query)
        self.assertEqual(result.status_code, 200, result.data)
        self.assertEqual(
            {row["id"] for row in result.data["rows"]}, {self.tech.pk, self.other.pk}
        )
        before, completed = result.data["series"]
        self.assertTrue(all(row["totals"]["completed"] == 0 for row in before["rows"]))
        self.assertEqual(completed["start"], day)
        self.assertTrue(all(row["averages"]["work"] == 65 for row in completed["rows"]))
        pdf = self.api.get(
            "/api/technician-statistics/", {**multi_query, "format_pdf": 1}
        )
        self.assertTrue(b"".join(pdf.streaming_content).startswith(b"%PDF"))
        for chart in ("pie", "columns", "lines"):
            visual = self.api.get("/api/technician-statistics/", {**multi_query,"format_pdf":1,"chart":chart})
            self.assertEqual(visual.status_code,200)
            self.assertTrue(b"".join(visual.streaming_content).startswith(b"%PDF"))
        self.other.follow_permission_profile = False
        self.other.permission_overrides = {
            "view_technician_statistics": True,
            "view_dispatch_map": True,
        }
        self.other.read_only = True
        self.other.save()
        self.api.force_authenticate(self.other)
        self.assertEqual(
            self.api.get("/api/technician-statistics/", query).status_code, 200
        )
        self.assertEqual(
            self.api.get(
                "/api/technician-statistics/", {**query, "format_pdf": 1}
            ).status_code,
            403,
        )
        self.assertEqual(
            self.api.get("/api/dispatch/map/", {"date": day}).status_code, 200
        )
        self.assertEqual(
            self.api.patch(
                f"/api/dispatch/locations/{obj.pk}/", {}, format="json"
            ).status_code,
            403,
        )

    def test_charge_can_be_confirmed_as_not_received_without_marking_paid(self):
        self.company.require_signature = False
        self.company.require_recipient_document = False
        self.company.client_delivery = "none"
        self.company.save()
        obj = Appointment.objects.get(pk=self.book()["id"])
        charge = Charge.objects.create(
            appointment=obj, amount=45, label="Material", created_by=self.admin
        )
        self.api.force_authenticate(self.tech)
        self.assertEqual(self.start_job(obj, None).status_code, 200)
        obj.refresh_from_db()
        payload = {
            "status": "completed",
            "resolution": "Rede testada",
            "recipient_name": "Pessoa QA",
        }
        path = f"/api/appointments/{obj.pk}/transition/"
        self.assertEqual(
            self.api.post(
                path, {**payload, "version": obj.version}, format="json"
            ).status_code,
            400,
        )
        resolved = self.api.post(
            f"/api/appointments/{obj.pk}/charges/",
            {
                "version": obj.version,
                "id": charge.pk,
                "collected": False,
                "not_received": True,
            },
            format="json",
        )
        self.assertEqual(resolved.status_code, 200, resolved.data)
        charge.refresh_from_db()
        self.assertFalse(charge.collected)
        self.assertIsNotNone(charge.not_received_at)
        response = self.api.post(
            path, {**payload, "version": resolved.data["version"]}, format="json"
        )
        self.assertEqual(response.status_code, 200, response.data)
        self.assertEqual(response.data["status"], "completed")
