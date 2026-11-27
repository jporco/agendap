from django.db import migrations

# Frozen permission definitions for reproducible fresh installations.
PERMISSION_KEYS = ["add_attachments","add_charges","apply_discounts","cancel_appointments","change_prices","change_service","close_appointments","confirm_collection","create_appointments","edit_appointments","edit_attachments","edit_charges","edit_completed_appointments","execute_appointments","fleet_costs","fleet_maintenance","fleet_manage","fleet_reports","fleet_use","fleet_vehicles","fleet_view","gallery_photos","manage_catalog","manage_clients","manage_own_attachments","manage_settings","manage_users","mobile_view_clients","multiple_traveling","multiple_working","receive_dispatch_notices","remove_attachments","reschedule_appointments","resend_reports","reserve_slots","resolve_mobile_sync","schedule_extra_technicians","select_vehicles","send_team_messages","undo_start","view_reports","view_team"]
TEMPLATE_DEFAULTS = {"admin":["add_attachments","add_charges","apply_discounts","cancel_appointments","change_prices","change_service","close_appointments","confirm_collection","create_appointments","edit_appointments","edit_attachments","edit_charges","edit_completed_appointments","execute_appointments","fleet_costs","fleet_maintenance","fleet_manage","fleet_reports","fleet_use","fleet_vehicles","fleet_view","manage_catalog","manage_clients","manage_own_attachments","manage_settings","manage_users","multiple_traveling","multiple_working","remove_attachments","reschedule_appointments","resend_reports","resolve_mobile_sync","select_vehicles","send_team_messages","undo_start","view_reports","view_team"],"manager":["add_attachments","add_charges","apply_discounts","cancel_appointments","change_prices","change_service","confirm_collection","create_appointments","edit_appointments","edit_attachments","edit_charges","edit_completed_appointments","execute_appointments","fleet_costs","fleet_maintenance","fleet_manage","fleet_reports","fleet_use","fleet_vehicles","fleet_view","manage_catalog","manage_clients","manage_own_attachments","manage_settings","manage_users","multiple_traveling","multiple_working","remove_attachments","reschedule_appointments","resend_reports","resolve_mobile_sync","select_vehicles","send_team_messages","undo_start","view_reports","view_team"],"monitor":["add_attachments","add_charges","apply_discounts","cancel_appointments","change_prices","change_service","confirm_collection","create_appointments","edit_appointments","edit_attachments","edit_charges","execute_appointments","fleet_use","fleet_view","manage_catalog","manage_clients","manage_own_attachments","multiple_traveling","multiple_working","remove_attachments","reschedule_appointments","select_vehicles","send_team_messages","view_reports","view_team"],"attendant":["add_attachments","create_appointments","edit_appointments","fleet_view","manage_clients","multiple_traveling","multiple_working","reschedule_appointments","select_vehicles","view_team"],"technician":["add_attachments","apply_discounts","change_service","confirm_collection","create_appointments","execute_appointments","fleet_use","fleet_view","manage_own_attachments","multiple_traveling","multiple_working","select_vehicles"]}


def seed(apps, schema_editor):
    from core.fleet_issues import record_occurrences
    Profile = apps.get_model("core", "PermissionProfile")
    # Initial templates only: never attach or rewrite existing user permissions.
    technician = {"mobile_view_clients", "fleet_view", "fleet_use", "create_appointments",
                  "gallery_photos", "change_service", "confirm_collection", "execute_appointments",
                  "select_vehicles", "add_attachments", "manage_own_attachments", "resolve_mobile_sync",
                  "multiple_traveling", "multiple_working"}
    labels = {"admin": "Administrador", "manager": "Gerente", "monitor": "Técnico monitor",
              "attendant": "Atendente", "technician": "Técnico"}
    for role, label in labels.items():
        permitted = technician if role == "technician" else TEMPLATE_DEFAULTS[role]
        Profile.objects.get_or_create(name=label, defaults={
            "role": role, "permissions": {key: key in permitted for key in PERMISSION_KEYS},
        })
    Inspection = apps.get_model("core", "FleetInspection")
    Offline = apps.get_model("core", "FleetOfflineRecord")
    for inspection in Inspection.objects.select_related("custody__vehicle", "actor").order_by("created_at", "pk").iterator():
        record_occurrences(inspection=inspection, registry=apps)
    for offline in Offline.objects.select_related("vehicle", "actor").order_by("occurred_at", "pk").iterator():
        inspection = Inspection.objects.filter(pk=offline.result.get("inspection")).select_related("custody__vehicle", "actor").first()
        record_occurrences(inspection=inspection, offline=offline, registry=apps)


class Migration(migrations.Migration):
    dependencies = [("core", "0057_profiles_avatars_issue_occurrences")]
    operations = [migrations.RunPython(seed, migrations.RunPython.noop)]
