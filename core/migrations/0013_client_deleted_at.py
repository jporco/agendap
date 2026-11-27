from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0012_appointment_billing_policy_appointment_discount_type_and_more")
    ]
    operations = [
        migrations.AddField(
            model_name="client",
            name="deleted_at",
            field=models.DateTimeField(blank=True, db_index=True, null=True),
        ),
    ]
