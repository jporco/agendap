"""Report values keep the service amount separate from itemized extras."""
import copy
from decimal import Decimal
from io import BytesIO
from pathlib import Path
import os

from django.core import mail
from django.core.management import call_command
from django.template.loader import render_to_string
from django.test import TestCase, override_settings
from pypdf import PdfReader

from . import billing, tests as workflow
from .models import Appointment, Charge, EmailJob
from .offline_reports import portable
from .pdf_reports import client_pdf
from .views import report_context


class ReportPricingTests(TestCase):
    setUp = workflow.WorkflowTests.setUp
    payload = workflow.WorkflowTests.payload
    book = workflow.WorkflowTests.book

    def appointment(self, price="180.00", discount="0.00", hourly=False):
        obj = Appointment.objects.get(pk=self.book()["id"])
        obj.status = "completed"
        obj.work_started_at = obj.starts_at
        obj.completed_at = obj.ends_at
        obj.billing_policy = {"mode": "hourly" if hourly else "fixed", "rate": price}
        obj.discount_type = "amount" if Decimal(discount) else "none"
        obj.discount_value = Decimal(discount)
        obj.price = Decimal(price) - Decimal(discount)
        obj.report_snapshot = {"billing": billing.summary(obj, ignore_snapshot=True)}
        obj.save()
        return obj

    def charge(self, obj, amount="10.00", label="Cabo de rede e instalação", collected=False):
        return Charge.objects.create(appointment=obj, amount=amount, label=label, collected=collected, created_by=self.admin)

    def test_fixed_service_extras_and_cashier_value_are_separate_in_both_copies(self):
        obj = self.appointment()
        self.charge(obj)
        self.charge(obj, "20.00", "Material adicional", True)
        snapshot = copy.deepcopy(obj.report_snapshot)
        for internal in [False, True]:
            context = report_context(obj, internal)
            self.assertEqual(context["pricing"]["service"], "180,00")
            self.assertEqual(context["pricing"]["total"], "210,00")
            self.assertEqual(context["pricing"]["subtotal"], "210,00")
            html = render_to_string("report.html", context)
            self.assertIn('<u>Valor do atendimento: R$ 180,00</u>', html)
            self.assertIn('R$ 210,00', html)
            self.assertEqual(html.count('Cabo de rede e instalação'), 1)
            self.assertIn('Recebido', html)
            self.assertIn('Pendente', html)
            self.assertNotIn('Desconto no serviço', html)
        obj.refresh_from_db()
        self.assertEqual(obj.report_snapshot, snapshot)
        self.assertEqual(obj.price, Decimal("180.00"))

    def test_zero_service_hides_empty_charges_but_cashier_value_remains_zero(self):
        obj = self.appointment(price="0.00")
        html = render_to_string("report.html", report_context(obj, True))
        self.assertIn('<u>Valor do atendimento: R$ 0,00</u>', html)
        for label in ['Subtotal', 'Desconto', 'Tarifa:', 'Total dos valores cobrados', 'Composição dos valores']:
            self.assertNotIn(label, html)
        self.charge(obj, "30.00", "Material entregue")
        context = report_context(obj)
        self.assertEqual(context["pricing"]["service"], "0,00")
        self.assertEqual(context["pricing"]["total"], "30,00")

    def test_discount_applies_to_service_once_not_extras(self):
        obj = self.appointment(discount="18.00")
        self.charge(obj)
        pricing = report_context(obj)["pricing"]
        self.assertEqual(pricing["base"], "180,00")
        self.assertEqual(pricing["service"], "162,00")
        self.assertEqual(pricing["subtotal"], "190,00")
        self.assertEqual(pricing["total"], "172,00")
        self.assertEqual(pricing["discount"], "18,00")
        html = render_to_string("report.html", report_context(obj))
        self.assertIn('Desconto no serviço', html)
        self.assertIn('<u>Valor do atendimento: R$ 162,00</u>', html)

    def test_hourly_frozen_rate_and_localized_currency(self):
        obj = self.appointment(price="1234.50", hourly=True)
        self.service.price = Decimal("9999.00")
        self.service.save()
        context = report_context(obj)
        self.assertEqual(context["pricing"]["service"], "1.234,50")
        html = render_to_string("report.html", context)
        self.assertIn('60 min faturados · R$ 1.234,50 / hora', html)
        self.assertNotIn('9.999,00', html)

    @override_settings(EMAIL_HOST="qa.invalid", EMAIL_BACKEND="django.core.mail.backends.locmem.EmailBackend")
    def test_email_uses_same_itemized_values_without_sending_real_mail(self):
        obj = self.appointment()
        self.charge(obj)
        EmailJob.objects.all().delete()
        EmailJob.objects.create(appointment=obj, recipient="qa@example.invalid", kind="internal")
        call_command("process_emails", verbosity=0)
        self.assertEqual(len(mail.outbox), 1)
        html = mail.outbox[0].alternatives[0].content
        self.assertIn('<u>Valor do atendimento: R$ 180,00</u>', html)
        self.assertIn('R$ 190,00', html)
        self.assertIn('Cabo de rede e instalação', html)
        self.assertNotIn('Desconto no serviço', html)

    def test_pdf_and_portable_copies_share_values_and_escape_notes(self):
        obj = self.appointment(hourly=True)
        self.charge(obj, label='Cabo <script>teste</script>')
        html = render_to_string("report.html", report_context(obj))
        self.assertIn('&lt;script&gt;', html)
        self.assertNotIn('<script>', html)
        pdf = client_pdf(obj)
        text = '\n'.join(page.extract_text() for page in PdfReader(BytesIO(pdf)).pages)
        self.assertIn('Valor do atendimento: R$ 180,00', text)
        self.assertIn('Total dos valores cobrados: R$ 190,00', text)
        self.assertNotIn('Desconto no serviço', text)
        document, assets = portable(obj, internal=True)
        self.assertIn('<u>Valor do atendimento: R$ 180,00</u>', document)
        if os.environ.get('AGENDA_REPORT_QA_OUTPUT'):
            out = Path(os.environ['AGENDA_REPORT_QA_OUTPUT']); out.mkdir(exist_ok=True, parents=True)
            (out/'service-order.html').write_text(html)
            (out/'service-order.pdf').write_bytes(pdf)
