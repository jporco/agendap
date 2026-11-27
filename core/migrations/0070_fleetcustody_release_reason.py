from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0069_profile_account_defaults")]

    operations = [
        migrations.AddField(
            model_name="fleetcustody",
            name="release_reason",
            field=models.CharField(blank=True, db_default="", default="", max_length=24),
        ),
    ]
