from django.db import migrations, models


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0034_monitor_access"),
    ]

    operations = [
        migrations.AddField(
            model_name="service",
            name="checklist_mode",
            field=models.CharField(
                choices=[
                    ("default", "Padrão do sistema"),
                    ("custom", "Personalizado"),
                ],
                default="default",
                max_length=10,
            ),
        ),
        migrations.AddField(
            model_name="service",
            name="completion_checklist",
            field=models.JSONField(blank=True, default=list),
        ),
    ]
