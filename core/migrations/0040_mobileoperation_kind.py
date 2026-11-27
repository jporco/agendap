from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [("core", "0039_client_on_call_days_note")]
    operations = [migrations.AddField(
        model_name="mobileoperation", name="kind",
        field=models.CharField(max_length=20, blank=True, default="", db_default=""),
    )]
