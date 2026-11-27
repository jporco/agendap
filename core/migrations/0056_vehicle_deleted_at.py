from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0055_fleet_policy_alerts_and_choice")]
    operations = [migrations.AddField(model_name="vehicle", name="deleted_at", field=models.DateTimeField(blank=True, null=True))]
