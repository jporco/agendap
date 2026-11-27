from datetime import time
from types import SimpleNamespace

from django.test import SimpleTestCase

from .business_hours import company_agenda


class CompanyAgendaTests(SimpleTestCase):
    def test_legacy_week_and_closed_sunday(self):
        company = SimpleNamespace(
            agenda_hours={},
            week_start=time(8, 0),
            week_end=time(19, 0),
            saturday_start=time(8, 0),
            saturday_end=time(12, 0),
            sunday_start=None,
            sunday_end=None,
        )
        hours = company_agenda(company)
        self.assertEqual(
            hours["0"], [{"open": "08:00", "close": "19:00", "on_call": False}]
        )
        self.assertEqual(
            hours["5"], [{"open": "08:00", "close": "12:00", "on_call": False}]
        )
        self.assertEqual(hours["6"], [])

    def test_saved_lunch_periods_are_kept(self):
        raw = {
            "0": [
                {"open": "08:00", "close": "12:00", "on_call": False},
                {"open": "13:30", "close": "18:00", "on_call": False},
            ]
        }
        self.assertIs(company_agenda(SimpleNamespace(agenda_hours=raw)), raw)
