from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0006_client_store_code"),
    ]

    operations = [
        migrations.AddField(
            model_name="companysettings",
            name="week_start",
            field=models.TimeField(default="08:00"),
        ),
        migrations.AddField(
            model_name="companysettings",
            name="week_end",
            field=models.TimeField(default="19:00"),
        ),
        migrations.AddField(
            model_name="companysettings",
            name="saturday_start",
            field=models.TimeField(blank=True, default="08:00", null=True),
        ),
        migrations.AddField(
            model_name="companysettings",
            name="saturday_end",
            field=models.TimeField(blank=True, default="12:00", null=True),
        ),
        migrations.AddField(
            model_name="companysettings",
            name="sunday_start",
            field=models.TimeField(blank=True, null=True),
        ),
        migrations.AddField(
            model_name="companysettings",
            name="sunday_end",
            field=models.TimeField(blank=True, null=True),
        ),
    ]
