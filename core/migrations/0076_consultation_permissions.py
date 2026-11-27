from django.db import migrations


def preserve_consultation(apps, schema_editor):
    def grants(values):
        return {
            "view_agenda": True,
            "view_appointments": True,
            "fleet_ack_issues": values.get("fleet_view_issues") is True,
            "view_team_status": values.get("view_team") is True,
            **values,
        }

    Profile = apps.get_model("core", "PermissionProfile")
    User = apps.get_model("core", "User")
    db = schema_editor.connection.alias
    for profile in Profile.objects.using(db).iterator():
        profile.permissions = grants(profile.permissions)
        profile.version += 1
        profile.save(using=db, update_fields=["permissions", "version"])
    for user in User.objects.using(db).filter(follow_permission_profile__isnull=False).iterator():
        user.permission_overrides = grants(user.permission_overrides)
        user.save(using=db, update_fields=["permission_overrides"])


class Migration(migrations.Migration):
    dependencies = [("core", "0075_user_permission_source")]
    operations = [migrations.RunPython(preserve_consultation, migrations.RunPython.noop)]
