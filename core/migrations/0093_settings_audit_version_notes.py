from django.db import migrations


def enable_settings_consult(apps, schema_editor):
    Profile = apps.get_model("core", "PermissionProfile")
    User = apps.get_model("core", "User")
    db = schema_editor.connection.alias
    for profile in Profile.objects.using(db).iterator():
        permissions = dict(profile.permissions)
        permissions.setdefault("view_audit", True)
        permissions.setdefault("view_version_notes", True)
        if permissions != profile.permissions:
            profile.permissions = permissions
            profile.version += 1
            profile.save(using=db, update_fields=["permissions", "version"])
    for user in User.objects.using(db).filter(follow_permission_profile__isnull=False).iterator():
        overrides = dict(user.permission_overrides)
        overrides.setdefault("view_audit", True)
        overrides.setdefault("view_version_notes", True)
        if overrides != user.permission_overrides:
            user.permission_overrides = overrides
            user.save(using=db, update_fields=["permission_overrides"])


class Migration(migrations.Migration):
    dependencies = [("core", "0092_print_os_and_report_meta")]
    operations = [migrations.RunPython(enable_settings_consult, migrations.RunPython.noop)]
