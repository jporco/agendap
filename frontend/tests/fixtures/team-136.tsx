import { createRoot } from "react-dom/client";
import { TeamPage } from "../../src/team/TeamPage";
import { MonitorBoard } from "../../src/monitor/MonitorBoard";
import { AbsenceLabel } from "../../src/team/AbsenceLabel";
import type { Absence, Reservation } from "../../src/calendarBlocks";
import type { Company, Team } from "../../src/types";
import type { WallTech } from "../../src/monitor/board";
import "../../src/styles.css";
import "../../src/agenda.css";
import "../../src/monitor/monitor.css";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") || "light";
const company = {
  week_start: "08:00",
  week_end: "18:00",
  agenda_hours: {
    "0": [
      { open: "08:30", close: "12:00", on_call: false },
      { open: "13:30", close: "18:00", on_call: false },
    ],
  },
} as Company;
const team: Team[] = [
  {
    id: 1,
    name: "Álvaro Técnico",
    color: "#1464d8",
    role: "technician",
    specialty: "external",
    is_technician: true,
    is_extra_technician: false,
    mobile_available: true,
    presence: {
      online: true,
      last_seen_at: "2030-05-20T09:00:00-03:00",
      online_since: "2030-05-20T08:30:00-03:00",
      last_delivery_at: "2030-05-20T09:00:00-03:00",
    },
    status: "working",
    appointment: 12,
    client: "Cliente atual",
    vehicle: "Carro A",
    next: {
      id: 13,
      client: "Próximo cliente",
      starts_at: "2030-05-20T14:00:00-03:00",
      vehicle: "Carro A",
    },
    location: {
      latitude: -23.5,
      longitude: -46.6,
      accuracy: 12,
      at: "2030-05-20T09:00:00-03:00",
      stale: true,
      address: "Rua Exemplo",
    },
    avatar_thumb_url:
      "data:image/svg+xml,%3Csvg xmlns='http://www.w3.org/2000/svg' width='48' height='48'%3E%3Crect width='48' height='48' fill='%231464d8'/%3E%3C/svg%3E",
  },
  {
    id: 2,
    name: "Bia Impressoras",
    color: "#e57820",
    role: "technician",
    specialty: "printer",
    is_technician: true,
    is_extra_technician: false,
    mobile_available: false,
    presence: {
      online: false,
      last_seen_at: null,
      online_since: null,
      last_delivery_at: null,
    },
    status: "available",
    appointment: null,
    client: "",
    vehicle: "",
    next: null,
    location: null,
  },
];
const reservation: Reservation = {
  id: 136,
  version: 1,
  technician: 1,
  technician_name: "Álvaro Técnico",
  created_by: 3,
  creator_name: "Maria Criadora",
  created_at: "2030-05-20T08:05:00-03:00",
  starts_at: "2030-05-20T09:00:00-03:00",
  ends_at: "2030-05-20T10:00:00-03:00",
  note: "Descrição completa da reserva que deve permanecer no preview",
};
const absence: Absence = {
  id: 42,
  version: 2,
  technician: 1,
  technician_name: "Álvaro Técnico",
  creator_name: "Maria Criadora",
  kind: "leave",
  starts_at: "2030-05-20T10:00:00-03:00",
  ends_at: "2030-05-20T11:00:00-03:00",
  note: "Consulta médica",
};
const vacation: Absence = {
  ...absence,
  id: 43,
  technician: 2,
  kind: "vacation",
  starts_at: "2030-05-20T00:00:00-03:00",
  ends_at: "2030-05-23T00:00:00-03:00",
  note: "Observação privada do cadastro",
};
const readonly = params.has("readonly");
const canEditAbsences = params.has("edit");
createRoot(document.getElementById("root")!).render(
  params.has("monitor") ? (
    <div className="monitor-wall" style={{ height: "100vh" }}>
      <MonitorBoard
        day="2030-05-20"
        hours={company}
        technicians={team as unknown as WallTech[]}
        jobs={[]}
        appointments={[]}
        reservations={[reservation]}
        absences={[absence, vacation]}
        ghosts={[]}
        changed={[]}
        now={Date.parse("2030-05-20T08:17:00-03:00")}
        canReserve={!readonly}
        cheers={[]}
        onReserve={() => {}}
        onReservation={() => {
          document.body.dataset.opened = "reservation";
        }}
      />
      <div className="absence-slot" data-testid="agenda-absence">
        <AbsenceLabel row={absence} />
      </div>
    </div>
  ) : (
    <div style={{ padding: "20px", maxWidth: "1200px", margin: "auto" }}>
      <TeamPage
        team={team}
        directory={team}
        company={company}
        canManageAbsences={!readonly}
        canEditAbsences={canEditAbsences}
        canViewLocationHistory={!readonly}
        onChanged={() => {
          document.body.dataset.changed = "true";
        }}
        onOpenAppointment={(id) => {
          document.body.dataset.opened = String(id);
        }}
      />
    </div>
  ),
);
