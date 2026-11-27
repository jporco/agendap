PERMISSIONS = {
    "view_client_coordinates": "Clientes: somente consultar coordenadas dos endereços",
    "edit_client_coordinates": "Clientes: buscar e alterar coordenadas dos endereços",
    "view_technician_statistics": "Estatísticas: somente consultar indicadores dos técnicos",
    "export_technician_statistics": "Estatísticas: exportar indicadores em PDF",
    "view_dispatch_map": "Mapa: somente consultar atendimentos localizados",
    "edit_dispatch_coordinates": "Mapa: editar coordenadas dos endereços",
    "view_vehicle_distance_policy": "Frota: somente consultar a política de distância",
    "manage_vehicle_distance": "Frota: configurar distância mínima para uso do carro",
    "view_vehicle_distance_requests": "Frota: somente consultar solicitações de carro por distância",
    "ack_vehicle_distance_requests": "Frota: confirmar ciência de solicitações de carro por distância",
    "decide_vehicle_distance_requests": "Frota: autorizar ou negar solicitações de carro por distância",

    "view_extra_technicians": "Somente consultar técnicos extras na agenda",
    "view_dispatch_notices": "Somente consultar avisos dos técnicos para a administração",
    "fleet_ack_issues": "Frota: confirmar ciência de problemas",
    "view_agenda": "Somente consultar a grade da agenda",
    "view_appointments": "Somente consultar os detalhes, histórico e anexos dos atendimentos",
    "view_team_status": "Somente consultar o menu Equipe e a localização da equipe",
    "view_users": "Somente consultar usuários, grupos e perfis de permissões",
    "view_settings": "Somente consultar configurações da empresa",
    "view_audit": "Configurações: consultar auditoria",
    "view_version_notes": "Configurações: consultar notas da versão",
    "fleet_view_maintenance": "Frota: somente consultar manutenções",
    "fleet_view_costs": "Frota: somente consultar custos de manutenção",
    "view_team_messages": "Avisos: consultar conversas e avisos destinados ao usuário",
    "view_clients": "Consultar clientes e contratos no site",
    "view_services": "Consultar serviços no site",
    "generate_reports": "Gerar relatórios e exportar PDF / CSV",
    "update_client_contacts": "Atualizar telefone, e-mail, endereço e pessoa de contato dos clientes",
    "view_legacy_orders": "Consultar a aba Sistema antigo e seus arquivos",
    "fleet_view_issues": "Frota: somente consultar problemas e alertas",
    "fleet_edit_issues": "Frota: corrigir observações e resoluções e reabrir problemas (auditado)",
    "edit_absences": "Editar indisponibilidades e férias",
    "fleet_resolve_issues": "Frota: resolver problemas e registrar a resolução",
    "fleet_force_return": "Frota: liberar carro em uso para a garagem",
    "manage_agenda_lock": "Bloquear e liberar agenda; alterar atendimentos durante o bloqueio",
    "multiple_traveling": "Permitir mais de um deslocamento em andamento",
    "multiple_working": "Permitir mais de um atendimento iniciado ao mesmo tempo",
    "mobile_view_clients": "Consultar clientes pelo aplicativo",
    "fleet_view": "Frota: consultar carros e responsáveis",
    "fleet_use": "Frota: retirar, inspecionar, devolver e solicitar carro",
    "fleet_vehicles": "Frota: cadastrar e editar veículos",
    "fleet_maintenance": "Frota: registrar e acompanhar manutenções",
    "fleet_reports": "Frota: consultar histórico, fotos e relatórios da equipe",
    "fleet_costs": "Frota: consultar e registrar custos de manutenção",
    "fleet_manage": "Frota: administrar operação e disponibilidade",
    "receive_dispatch_notices": "Receber e responder avisos dos técnicos",
    "send_team_messages": "Avisos: gerenciar envios, cancelar e apagar",
    "view_team": "Consultar a agenda de toda a equipe",
    "create_appointments": "Criar atendimentos",
    "reserve_slots": "Reservar horários e liberar reservas da agenda",
    "schedule_extra_technicians": "Ver e agendar para técnicos extras",
    "edit_appointments": "Editar dados de atendimentos",
    "edit_completed_appointments": "Editar atendimentos concluídos: dados, valores, descontos e anexos",
    "undo_start": "Desfazer início incorreto e voltar a agendado",
    "gallery_photos": "Importar fotos da galeria do celular (antes/depois)",
    "change_service": "Trocar tipo de serviço pela tarifa cadastrada",
    "reschedule_appointments": "Reagendar e trocar técnico",
    "cancel_appointments": "Cancelar / retirar da agenda",
    "permanently_delete_appointments": "Apagar definitivamente atendimentos e seus registros",
    "close_appointments": "Fechar atendimentos",
    "change_prices": "Alterar valores dos atendimentos",
    "apply_discounts": "Aplicar desconto no serviço (sem alterar tarifa)",
    "add_charges": "Adicionar valores extras a cobrar",
    "edit_charges": "Editar valores extras ainda não cobrados",
    "confirm_collection": "Confirmar recebimento de valores extras",
    "execute_appointments": "Executar os próprios atendimentos",
    "select_vehicles": "Selecionar veículos e solicitar entrega de carro",
    "add_attachments": "Adicionar anexos e fotos",
    "remove_attachments": "Retirar anexos e fotos",
    "edit_attachments": "Editar descrição de anexos de qualquer autor",
    "manage_own_attachments": "Editar descrição e retirar os próprios anexos",
    "manage_clients": "Cadastrar e editar clientes",
    "manage_catalog": "Gerenciar serviços, contratos e veículos",
    "view_reports": "Consultar ordens de serviço internas e financeiros",
    "resend_reports": "Reenviar ordens de serviço por e-mail ou WhatsApp",
    "resolve_mobile_sync": "Analisar e resolver pendências de sincronização do celular",
    "manage_users": "Gerenciar usuários e permissões",
    "manage_settings": "Gerenciar configurações da empresa",
}
ROLE_DEFAULTS = {
    "admin": set(PERMISSIONS)
    - {"manage_agenda_lock", "gallery_photos", "schedule_extra_technicians", "reserve_slots", "receive_dispatch_notices"},
    "manager": set(PERMISSIONS)
    - {
        "manage_agenda_lock",
        "receive_dispatch_notices",
        "gallery_photos",
        "schedule_extra_technicians",
        "reserve_slots",
        "close_appointments",
        "permanently_delete_appointments",
    },
    "monitor": set(PERMISSIONS)
    - {
        "manage_agenda_lock",
        "receive_dispatch_notices",
        "manage_users",
        "manage_settings",
        "gallery_photos",
        "edit_completed_appointments",
        "undo_start",
        "resend_reports",
        "schedule_extra_technicians",
        "resolve_mobile_sync",
        "reserve_slots",
        "close_appointments",
        "permanently_delete_appointments",
    },
    "attendant": {
        "select_vehicles",
        "view_team",
        "create_appointments",
        "edit_appointments",
        "reschedule_appointments",
        "manage_clients",
        "add_attachments",
    },
    "technician": {
        "change_service",
        "manage_own_attachments",
        "select_vehicles",
        "apply_discounts",
        "create_appointments",
        "execute_appointments",
        "add_attachments",
        "confirm_collection",
    },
}

# Supervisão de agenda não concede automaticamente administração da frota.
FLEET_ADMIN = {"fleet_vehicles", "fleet_maintenance", "fleet_reports", "fleet_costs", "fleet_manage"}
ROLE_DEFAULTS["monitor"] -= FLEET_ADMIN | {
    "export_technician_statistics", "edit_dispatch_coordinates", "manage_vehicle_distance",
    "ack_vehicle_distance_requests", "decide_vehicle_distance_requests",
}
ROLE_DEFAULTS["attendant"].add("fleet_view")
ROLE_DEFAULTS["technician"].update({"fleet_view", "fleet_use"})
for defaults in ROLE_DEFAULTS.values():
    defaults.update({"view_clients", "view_services", "view_agenda", "view_appointments"})
    defaults.discard("generate_reports")
    defaults.discard("view_legacy_orders")
    defaults.discard("fleet_view_issues")
    defaults.discard("fleet_resolve_issues")
    defaults.discard("fleet_force_return")
    defaults.discard("fleet_edit_issues")
    defaults.discard("edit_absences")
    defaults.update({"mobile_view_clients", "update_client_contacts"})
    defaults.update({"multiple_traveling", "multiple_working"})
    if "fleet_view" in defaults and defaults & {"fleet_manage","fleet_maintenance","fleet_reports"}:defaults.add("fleet_view_issues")


ROLE_DEFAULTS["technician"].add("view_team_messages")
for defaults in ROLE_DEFAULTS.values():
    defaults.difference_update({"view_extra_technicians", "view_dispatch_notices", "fleet_ack_issues"})
ROLE_DEFAULTS["monitor"] -= {"view_users", "view_settings", "fleet_view_maintenance", "fleet_view_costs"}

APPOINTMENT_ACTIONS = {
    "edit_appointments", "edit_completed_appointments", "undo_start", "change_service",
    "reschedule_appointments", "cancel_appointments", "close_appointments", "change_prices",
    "apply_discounts", "add_charges", "edit_charges", "confirm_collection",
    "execute_appointments", "select_vehicles", "add_attachments", "remove_attachments",
    "edit_attachments", "manage_own_attachments", "resolve_mobile_sync", "resend_reports",
    "permanently_delete_appointments",
}
READ_IMPLIED_BY = {
    "view_client_coordinates": {"edit_client_coordinates"},
    "view_vehicle_distance_policy": {"manage_vehicle_distance"},
    "view_technician_statistics": {"export_technician_statistics"},
    "view_dispatch_map": {"edit_dispatch_coordinates"},
    "view_vehicle_distance_requests": {"ack_vehicle_distance_requests", "decide_vehicle_distance_requests"},

    "view_agenda": APPOINTMENT_ACTIONS | {"create_appointments", "reserve_slots", "manage_agenda_lock"},
    "view_appointments": APPOINTMENT_ACTIONS,
    "view_extra_technicians": {"schedule_extra_technicians"},
    "view_dispatch_notices": {"receive_dispatch_notices"},
    "fleet_view_issues": {"fleet_ack_issues", "fleet_resolve_issues", "fleet_edit_issues"},
    "view_users": {"manage_users"},
    "view_settings": {"manage_settings", "manage_vehicle_distance", "view_vehicle_distance_policy"},
    "view_clients": {"manage_clients", "update_client_contacts"},
    "view_services": {"manage_catalog"},
    "view_team_messages": {"send_team_messages", "receive_dispatch_notices", "view_dispatch_notices"},
    "view_reports": {"resend_reports"},
    "fleet_view": {"fleet_use", "fleet_manage", "fleet_vehicles", "fleet_reports",
                   "fleet_view_issues", "fleet_resolve_issues", "fleet_force_return", "fleet_edit_issues",
                   "fleet_maintenance", "fleet_view_maintenance", "fleet_costs", "fleet_view_costs"},
    "fleet_view_maintenance": {"fleet_maintenance", "fleet_costs", "fleet_view_costs"},
    "fleet_view_costs": {"fleet_costs"},
}


def consultation_grants(result):
    for key, actions in READ_IMPLIED_BY.items():
        result[key] = result[key] or any(result[action] for action in actions)
    return result


def capabilities(user):
    if user.follow_permission_profile is not None:
        if user.follow_permission_profile:
            profile = user.permission_profile
            grants = profile.permissions if profile and profile.active else {}
        else:
            grants = user.permission_overrides
        return consultation_grants({key: grants.get(key) is True for key in PERMISSIONS})

    if user.is_superuser:
        result = {
            key: user.permission_overrides.get(key, False)
            if key in {"manage_agenda_lock", "schedule_extra_technicians", "reserve_slots", "receive_dispatch_notices", "view_legacy_orders"}
            else True
            for key in PERMISSIONS
        }
    else:
        defaults = ROLE_DEFAULTS.get(user.role, set())
        result = {key: user.permission_overrides.get(key, key in defaults) for key in PERMISSIONS}
    for key in ("mobile_view_clients", "update_client_contacts"):
        result[key] = user.permission_overrides.get(key, True)
    # Preserve the old split for existing accounts until explicitly configured.
    result["fleet_view_issues"] = user.permission_overrides.get("fleet_view_issues", result["fleet_view"] and any(result[k] for k in ("fleet_manage", "fleet_maintenance", "fleet_reports")))
    result["fleet_resolve_issues"] = user.permission_overrides.get("fleet_resolve_issues", False)
    result["fleet_force_return"] = user.permission_overrides.get("fleet_force_return") is True
    result["fleet_edit_issues"] = user.permission_overrides.get("fleet_edit_issues", False)
    # Explicit opt-in, including administrators and superusers.
    result["edit_absences"] = user.permission_overrides.get("edit_absences") is True
    result["generate_reports"] = user.permission_overrides.get("generate_reports") is True
    if "fleet_ack_issues" not in user.permission_overrides:
        result["fleet_ack_issues"] = result["fleet_view_issues"]
    for key in ("view_extra_technicians", "view_dispatch_notices", "view_users", "view_settings", "fleet_view_maintenance", "fleet_view_costs"):
        result[key] = user.permission_overrides.get(key, False)
    if "view_team_status" not in user.permission_overrides:
        result["view_team_status"] = result["view_team"]
    result = consultation_grants(result)
    if user.permission_overrides.get("fleet_view") is False:
        result["fleet_view"] = False
    return result


def allowed(user, permission):
    return (
        user.is_authenticated
        and user.is_active
        and capabilities(user).get(permission, False)
    )


def require(user, permission):
    from rest_framework.exceptions import PermissionDenied

    if not allowed(user, permission):
        raise PermissionDenied("Seu usuário não tem permissão para esta ação.")


def require_extra_scheduling(user, technician):
    from rest_framework.exceptions import PermissionDenied

    if technician.is_extra_technician and not allowed(
        user, "schedule_extra_technicians"
    ):
        raise PermissionDenied(
            "Seu usuário não tem permissão para agendar para técnicos extras."
        )
