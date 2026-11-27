from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0078_holiday"),
    ]

    operations = [
        migrations.AddField(
            model_name="companysettings",
            name="block_future_day_starts",
            field=models.BooleanField(db_default=True, default=True),
        ),
    ]
