from django.db import migrations


def defaults(apps, schema_editor):
    Profile = apps.get_model("core", "PermissionProfile")
    for profile in Profile.objects.all().iterator():
        permissions = dict(profile.permissions)
        builtin = {"admin":"Administrador","manager":"Gerente","monitor":"Técnico monitor","attendant":"Atendente","technician":"Técnico"}
        if profile.version == 1 and profile.name == builtin.get(profile.role):
            permissions["mobile_view_clients"] = True
        if permissions != profile.permissions or "update_client_contacts" not in permissions:
            permissions.setdefault("update_client_contacts", True)
            profile.permissions = permissions
            profile.version += 1
            profile.save(update_fields=["permissions", "version"])


class Migration(migrations.Migration):
    dependencies = [("core", "0062_fleet_previous_readings")]
    operations = [migrations.RunPython(defaults, migrations.RunPython.noop)]
