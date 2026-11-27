import { api, send } from "./api";

export type VehiclePreflight = {
  can_use: boolean;
  state: string;
  distance: number | null;
  limit: number;
  allow_start_without_wait?: boolean;
  reason: string;
};
export const preflight = (id: number, vehicle: number) =>
  api<VehiclePreflight>(
    `/api/dispatch/appointments/${id}/vehicle/?vehicle=${vehicle}`,
  );
export const requestTrip = (id: number, vehicle: number, reason: string) =>
  send<VehiclePreflight>(`/api/dispatch/appointments/${id}/vehicle/`, {
    vehicle,
    reason,
  });
