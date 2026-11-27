from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0091_mobileschedulereceipt"),
    ]

    operations = [
        migrations.AddField(
            model_name="companysettings",
            name="auto_print_email",
            field=models.BooleanField(db_default=False, default=False),
        ),
        migrations.AddField(
            model_name="companysettings",
            name="print_report_options",
            field=models.JSONField(blank=True, default=dict),
        ),
        migrations.AddField(
            model_name="companysettings",
            name="print_report_recipients",
            field=models.JSONField(blank=True, default=list),
        ),
        migrations.AddField(
            model_name="service",
            name="print_report_options",
            field=models.JSONField(blank=True, default=dict),
        ),
    ]
