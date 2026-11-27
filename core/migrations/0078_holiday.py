from django.conf import settings
from django.db import migrations, models
import django.db.models.deletion


def seed_holidays(apps, schema_editor):
    from datetime import date as date_cls

    Holiday = apps.get_model("core", "Holiday")
    from core.holidays_catalog import SEED

    for day, name, source in SEED:
        Holiday.objects.get_or_create(
            date=date_cls.fromisoformat(day),
            defaults={"name": name, "source": source, "enabled": True},
        )


def unseed(apps, schema_editor):
    from datetime import date as date_cls

    Holiday = apps.get_model("core", "Holiday")
    from core.holidays_catalog import SEED

    Holiday.objects.filter(
        date__in=[date_cls.fromisoformat(day) for day, _, _ in SEED]
    ).delete()


class Migration(migrations.Migration):
    dependencies = [
        ("core", "0077_client_extra_addresses"),
        migrations.swappable_dependency(settings.AUTH_USER_MODEL),
    ]

    operations = [
        migrations.CreateModel(
            name="Holiday",
            fields=[
                ("id", models.BigAutoField(auto_created=True, primary_key=True, serialize=False, verbose_name="ID")),
                ("date", models.DateField(db_index=True, unique=True)),
                ("name", models.CharField(max_length=120)),
                (
                    "source",
                    models.CharField(
                        choices=[
                            ("manual", "Manual"),
                            ("brasilapi", "BrasilAPI"),
                            ("bage", "Bagé/RS"),
                        ],
                        default="manual",
                        max_length=16,
                    ),
                ),
                ("enabled", models.BooleanField(default=True)),
                ("created_at", models.DateTimeField(auto_now_add=True)),
                (
                    "created_by",
                    models.ForeignKey(
                        blank=True,
                        null=True,
                        on_delete=django.db.models.deletion.SET_NULL,
                        related_name="created_holidays",
                        to=settings.AUTH_USER_MODEL,
                    ),
                ),
            ],
            options={"ordering": ["date", "pk"]},
        ),
        migrations.RunPython(seed_holidays, unseed),
    ]
