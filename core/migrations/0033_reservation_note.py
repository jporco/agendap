from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0032_audit_lookup"),
    ]

    operations = [
        migrations.AddField(
            model_name="schedulereservation",
            name="note",
            field=models.CharField(blank=True, default="", max_length=500),
        ),
    ]
