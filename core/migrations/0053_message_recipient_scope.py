from django.db import migrations, models


def office_scope(apps, schema_editor):
    apps.get_model("core", "TeamMessageReceipt").objects.filter(
        message__to_office=True
    ).update(office_only=True)


class Migration(migrations.Migration):
    dependencies = [("core", "0052_mobile_message_receipts")]
    operations = [
        migrations.AddField(
            model_name="teammessagereceipt",
            name="office_only",
            field=models.BooleanField(default=False, db_default=False),
        ),
        migrations.RunPython(office_scope, migrations.RunPython.noop),
    ]
