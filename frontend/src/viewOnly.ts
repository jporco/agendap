import type { User } from "./types";
const READ = new Set([
  "view_agenda",
  "view_technician_statistics",
  "view_dispatch_map",
  "view_vehicle_distance_requests",
  "view_vehicle_distance_policy",
  "view_appointments",
  "view_team_status",
  "view_users",
  "view_extra_technicians",
  "view_dispatch_notices",
  "view_settings",
  "fleet_view_maintenance",
  "fleet_view_costs",
  "view_team",
  "view_team_messages",
  "view_clients",
  "view_services",
  "receive_dispatch_notices",
  "view_reports",
  "view_legacy_orders",
  "mobile_view_clients",
  "fleet_view",
  "fleet_reports",
  "fleet_view_issues",
]);
export function canUse(user: User | null, permission: string) {
  return (
    !!user?.capabilities[permission] &&
    (!user.read_only || READ.has(permission))
  );
}
