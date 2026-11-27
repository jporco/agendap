import { useState } from "react";
import { createRoot } from "react-dom/client";
import { AppointmentForm } from "../../src/appointments";
import type { Appointment, Client, Service, User } from "../../src/types";
import "../../src/styles.css";
import "../../src/agenda.css";

const params = new URLSearchParams(location.search);
const scenario = params.get("scenario") || "lunch";
document.documentElement.dataset.theme = params.get("theme") || "light";
const client = {
  id: 1, code: "TESTE", active: true, default_service: 1, differences: {}, contracts: [], match_status: "unlinked",
  data: { name: "Cliente de teste", document: "", email: "", phone: "", address: "", contact: "" },
  business_hours_enabled: scenario !== "disabled",
  business_hours: scenario === "unknown" ? undefined : {
    "0": [{ open: "08:00", close: "12:00", on_call: false }, { open: "13:00", close: "18:00", on_call: false }],
  },
  business_on_call_days: scenario === "on-call" ? [0] : [],
} as Client;
const service = { id: 1, name: "Serviço fixo de teste", active: true, billing_mode: "fixed", price: "0.00", duration: 60 } as Service;
const user = { id: 1, name: "Técnico de teste", capabilities: { create_appointments: true, edit_appointments: true, reschedule_appointments: true, view_team: true } } as User;
const source = {
  id: 999, version: 1, client: 1, service: 1, technician: 1, partner_ids: [],
  client_name: "Cliente de teste", price: "0.00", description: "Verificação isolada de funcionamento",
  starts_at: "2026-11-02T11:30:00-03:00", ends_at: "2026-11-02T12:30:00-03:00",
  status: "scheduled", priority: "normal", discount_type: "none", discount_value: "0",
} as Appointment;
function Fixture() {
  const [saved, setSaved] = useState(false);
  return saved ? <p role="status">Agendamento de teste salvo</p> : <AppointmentForm
    {...(scenario === "edit" ? { item: source } : { copy: { item: source, all: true } })}
    date={`2026-11-02T${scenario === "inside" ? "09:00" : scenario === "on-call" ? "19:00" : "11:30"}`}
    tech={1} clients={[client]} services={[service]} vehicles={[]}
    technicians={[{ id: 1, name: "Técnico de teste", color: "#145ed7", role: "technician", specialty: "external", is_technician: true, is_extra_technician: false }]}
    user={user} workHours={{ agenda_hours: { "0": [{ open: "00:00", close: "24:00", on_call: false }] } }}
    onClientsChanged={async () => {}} onClose={() => {}} onSaved={() => setSaved(true)}
  />;
}
createRoot(document.getElementById("root")!).render(<Fixture />);
