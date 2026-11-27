from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0027_explicit_report_resend")]

    operations = [
        migrations.AddField(
            model_name="user",
            name="is_extra_technician",
            field=models.BooleanField(default=False),
        ),
        migrations.AddConstraint(
            model_name="user",
            constraint=models.CheckConstraint(
                condition=models.Q(is_extra_technician=False)
                | models.Q(is_technician=True),
                name="extra_user_is_technician",
            ),
        ),
    ]
