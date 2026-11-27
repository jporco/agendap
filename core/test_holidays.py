from datetime import date

from django.test import TestCase

from .holidays_catalog import SEED, merge_suggestions
from .models import Holiday, User


class HolidayCatalogTests(TestCase):
    def test_seed_covers_bage_and_years(self):
        years = {date.fromisoformat(day).year for day, _, _ in SEED}
        self.assertEqual(years, {2026, 2027})
        self.assertTrue(any(source == "bage" and "Bagé" in name for _, name, source in SEED))

    def test_merge_keeps_municipal(self):
        rows = merge_suggestions(
            [{"date": "2026-09-07", "name": "Independência do Brasil", "type": "national"}],
            2026,
        )
        by_date = {row["date"]: row for row in rows}
        self.assertIn("2026-07-05", by_date)
        self.assertEqual(by_date["2026-07-05"]["source"], "bage")


class HolidayApiTests(TestCase):
    def setUp(self):
        self.admin = User.objects.create_user(
            username="holiday-admin",
            password="x",
            is_staff=True,
            is_superuser=True,
        )
        self.client.force_login(self.admin)

    def test_list_and_manual_create(self):
        listed = self.client.get("/api/holidays/?start=2026-01-01&end=2027-01-01")
        self.assertEqual(listed.status_code, 200)
        self.assertTrue(any(row["date"] == "2026-07-05" for row in listed.json()))
        created = self.client.post(
            "/api/holidays/",
            {"date": "2026-12-31", "name": "Recesso municipal", "source": "manual"},
            content_type="application/json",
        )
        self.assertEqual(created.status_code, 201)
        self.assertTrue(Holiday.objects.filter(date="2026-12-31", enabled=True).exists())
