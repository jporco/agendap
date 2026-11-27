from django.db import migrations, models
from django.utils.crypto import salted_hmac


def bind_existing_sessions(apps, schema_editor):
    access = apps.get_model("core", "MonitorAccess")
    # Match AbstractBaseUser.get_session_auth_hash(), without storing a password.
    # Existing valid monitor screens keep working through deployment.
    for row in access.objects.using(schema_editor.connection.alias).select_related("user").iterator():
        auth_hash = salted_hmac(
            "django.contrib.auth.models.AbstractBaseUser.get_session_auth_hash",
            row.user.password,
            algorithm="sha256",
        ).hexdigest()
        access.objects.using(schema_editor.connection.alias).filter(pk=row.pk).update(session_auth_hash=auth_hash)


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0037_technician_booking"),
    ]
    operations = [
        migrations.AddField(
            model_name="monitoraccess",
            name="session_auth_hash",
            field=models.CharField(max_length=64, default="", db_default="", blank=True),
        ),
        migrations.RunPython(bind_existing_sessions, migrations.RunPython.noop),
    ]
