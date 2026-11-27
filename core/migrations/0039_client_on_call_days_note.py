from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0038_monitor_credential_binding")]
    operations = [
        migrations.AddField(
            model_name="client",
            name="business_on_call_days",
            field=models.JSONField(blank=True, default=list, db_default=[]),
        ),
        migrations.AddField(
            model_name="client",
            name="business_hours_note",
            field=models.CharField(blank=True, default="", db_default="", max_length=1000),
        ),
    ]
