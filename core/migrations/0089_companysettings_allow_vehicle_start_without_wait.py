from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0088_client_catalog_delta_index"),
    ]

    operations = [
        migrations.AddField(
            model_name="companysettings",
            name="allow_vehicle_start_without_wait",
            field=models.BooleanField(db_default=True, default=True),
        ),
    ]
