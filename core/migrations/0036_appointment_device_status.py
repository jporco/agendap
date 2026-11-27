from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0035_service_checklist"),
    ]

    operations = [
        migrations.AddField(
            model_name="appointment",
            name="device_status",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
