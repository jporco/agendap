from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0089_companysettings_allow_vehicle_start_without_wait"),
    ]

    operations = [
        migrations.AddField(
            model_name="companysettings",
            name="fleet_pass_checklist_required",
            field=models.BooleanField(default=False),
        ),
    ]
