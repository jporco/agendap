from django.db import migrations


def preserve_preferences(apps, schema_editor):
    companies = apps.get_model("core", "CompanySettings").objects.using(
        schema_editor.connection.alias
    )
    services = apps.get_model("core", "Service").objects.using(
        schema_editor.connection.alias
    )
    companies.filter(client_delivery="email", auto_email=False).update(
        client_delivery="ask"
    )
    services.filter(client_delivery="default", email_client=False).update(
        client_delivery="ask"
    )
    services.filter(client_delivery="default", email_client=True).update(
        client_delivery="email"
    )


class Migration(migrations.Migration):
    dependencies = [("core", "0016_companysettings_client_delivery_and_more")]
    operations = [migrations.RunPython(preserve_preferences, migrations.RunPython.noop)]
