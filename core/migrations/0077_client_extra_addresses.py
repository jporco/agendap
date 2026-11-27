from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0076_consultation_permissions")]

    operations = [
        migrations.AddField(
            model_name="client",
            name="extra_addresses",
            field=models.JSONField(blank=True, db_default=[], default=list),
        ),
        migrations.AddField(
            model_name="appointment",
            name="service_address",
            field=models.CharField(
                blank=True, db_default="", default="", max_length=500
            ),
        ),
    ]
