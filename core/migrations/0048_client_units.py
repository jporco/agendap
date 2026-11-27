from django.db import migrations, models
import django.db.models.deletion
from django.conf import settings


def source_codes(apps, schema_editor):
    Client = apps.get_model("core", "Client")
    Client.objects.filter(external_id__isnull=False).update(source_code=models.F("code"))


class Migration(migrations.Migration):
    dependencies = [("core", "0047_organizational_groups")]
    operations = [
        migrations.AddField("client", "api_reference_id", models.CharField(max_length=100, null=True, blank=True, db_index=True)),
        migrations.AddField("client", "api_check_enabled", models.BooleanField(default=True)),
        migrations.AddField("client", "source_code", models.CharField(max_length=100, blank=True, default="")),
        migrations.AddField("client", "code_override", models.CharField(max_length=100, null=True, blank=True, default=None)),
        migrations.RunPython(source_codes, migrations.RunPython.noop),
        migrations.CreateModel(name="ClientCopyReceipt", fields=[
            ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
            ("request_id", models.UUIDField(unique=True)),
            ("actor", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, to=settings.AUTH_USER_MODEL)),
            ("source", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="copies_requested", to="core.client")),
            ("result", models.ForeignKey(on_delete=django.db.models.deletion.PROTECT, related_name="copy_receipts", to="core.client")),
        ]),
    ]
