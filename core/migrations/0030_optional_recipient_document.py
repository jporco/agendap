from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0029_administrative_sync_resolution")]

    operations = [
        migrations.AddField(
            model_name="companysettings",
            name="require_recipient_document",
            field=models.BooleanField(default=False, db_default=False),
        ),
    ]
