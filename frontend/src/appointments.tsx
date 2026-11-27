import { PhotoDrop } from "./photoDrop";
import { QuotaBadge } from "./serviceQuotas";
import { ExecutionPhotos } from "./executionPhotos";
import { AppointmentPhotoGallery } from "./appointmentPhotoGallery";
import { JointParticipation } from "./jointParticipation";
import { CrewPicker } from "./crewPicker";
import { AddressLink, PhoneLink } from "./contactLinks";
import { untilNextLabel } from "./untilNext";
import { AppointmentHistory } from "./appointmentHistory";
import { ClockPicker } from "./clockPicker";
import {
  absentDuring,
  type Absence,
  type HolidayBlock,
  type Reservation,
} from "./calendarBlocks";
import { holidayOnDay, holidayWarnText } from "./holidays";
import { ReportResend } from "./reportResend";
import { SyncIssues } from "./syncIssues";
import { draftToken, type BookingDraft } from "./operations";
import { useBookingPresence } from "./bookingPresence";
import {
  FUTURE_DAY_BLOCK,
  FUTURE_DAY_CONFIRM,
  futureDayStartGate,
} from "./futureDayStart";
import { useEffect, useId, useRef, useState } from "react";
import {
  Car,
  Clock3,
  MapPin,
  Paperclip,
  FileText,
  Camera,
  Plus,
  Trash2,
  UserRound,
  Navigation,
  Play,
  CheckCircle2,
  PenLine,
  CalendarDays,
  ArrowUpRight,
  ShieldCheck,
  RotateCcw,
  ChevronUp,
  Send,
} from "lucide-react";
import "./appointmentDetail.css";
import type {
  Appointment,
  Attachment,
  Client,
  Service,
  Vehicle,
  Tech,
  User,
} from "./types";
import { preflight, requestTrip, type VehiclePreflight } from "./dispatchVehicleApi";
import { api, send, money, dateKey, dateTime, time, statusLabels } from "./api";
import { AddressCheck } from "./clientComparison";
import {
  ServiceAddressPicker,
  defaultServiceAddress,
  serviceAddressOptions,
} from "./serviceAddressPicker";
import { ClientPicker } from "./clientPicker";
import { ServicePicker } from "./servicePicker";
import { DurationPicker } from "./duration";
import { DayShiftButtons, EndClock, useShiftSelection } from "./dayShift";
import { BusinessHoursBadge } from "./businessHours";
import { clientHoursWarning } from "./clientHoursWarning";
import { CloseAppointment } from "./closeAppointment";
import { conclusionMissing } from "./conclusionGap";
import {
  outsideWorkHours,
  outsideWorkHoursMessage,
  type Hours,
} from "./schedule";
import { AppointmentValues } from "./appointmentValues";
import {
  BookingExtras,
  existingExtras,
  extraChanges,
  type DraftExtra,
} from "./bookingExtras";
import {
  bookingAttendanceTotal,
  bookingEstimateDetail,
  bookingServiceNet,
  sumExtraAmounts,
} from "./bookingEstimate";
import {
  BookingProximityTips,
  proximityClock,
  useBookingProximityTips,
} from "./bookingProximityTip";
import {
  Panel,
  Field,
  ErrorBox,
  Submit,
  Badge,
  Avatar,
  Signature,
  Empty,
} from "./components";

type ClientDayWarning = {
  total: number;
  rows: { id: number; starts_at: string; description: string; technician: string; creator: string }[];
};

export function AppointmentForm({
  item,
  copy,
  priorityEnabled = false,
  workHours,
  date,
  tech,
  reservation,
  absences = [],
  holidays = [],
  appointments = [],
  minimized = false,
  suspended = false,
  dockTarget,
  isBlocked = () => false,
  onMinimize,
  onRestore,
  clients,
  services,
  vehicles,
  technicians,
  user,
  storeApiActive = true,
  onClientsChanged,
  onExisting,
  onClose,
  onSaved,
}: {
  item?: Appointment;
  copy?: { item: Appointment; all: boolean };
  priorityEnabled?: boolean;
  workHours?: Hours | null;
  date?: string;
  tech?: number;
  reservation?: Reservation;
  absences?: Absence[];
  holidays?: HolidayBlock[];
  appointments?: Appointment[];
  minimized?: boolean;
  suspended?: boolean;
  dockTarget?: HTMLElement | null;
  isBlocked?: (start: string, end?: string) => boolean;
  onMinimize?: () => void;
  onRestore?: () => void;
  clients: Client[];
  services: Service[];
  vehicles: Vehicle[];
  technicians: Tech[];
  user: User;
  storeApiActive?: boolean;
  onClientsChanged: () => Promise<void>;
  onExisting?: (id: number) => void;
  onClose: () => void;
  onSaved: (id: number, technician: number) => void;
}) {
  const closedCorrection =
    item?.status === "completed" &&
    !!user.capabilities.edit_completed_appointments;
  const [fileCategory, setFileCategory] = useState("reference");
  const [fileCategories, setFileCategories] = useState<Map<File, string>>(
    new Map(),
  );
  const [correctionReason, setCorrectionReason] = useState("");
  const [correctedResolution, setCorrectedResolution] = useState(
    item?.resolution || "",
  );
  const [correctedNotes, setCorrectedNotes] = useState(
    item?.internal_notes || "",
  );
  const seed = item || (copy?.all ? copy.item : undefined);
  const dateValue = item
    ? dateKey(new Date(item.starts_at))
    : (date || dateKey(new Date())).slice(0, 10);
  const clientInitial =
    item || copy
      ? clients.find((c) => c.id === (item || copy?.item)?.client)
      : undefined;
  const serviceInitial = services.find(
    (s) =>
      s.id === (seed?.service || clientInitial?.default_service) &&
      (s.active || !!item),
  );
  const [availableClients, setAvailableClients] = useState(clients);
  const [data, setData] = useState({
    client: item?.client || copy?.item.client || 0,
    service: item?.service || serviceInitial?.id || 0,
    technician:
      item?.technician ||
      (technicians.some((t) => t.id === (seed?.technician || tech))
        ? seed?.technician || tech || 0
        : 0),
    partners: item?.partner_ids || [],
    vehicle: seed?.vehicle || "",
    date: dateValue,
    time: item
      ? time(item.starts_at)
      : date?.includes("T")
        ? date.slice(11, 16)
        : "09:00",
    duration: item
      ? Math.round(
          (new Date(item.ends_at).getTime() -
            new Date(item.starts_at).getTime()) /
            60000,
        )
      : seed
        ? Math.round(
            (new Date(seed.ends_at).getTime() -
              new Date(seed.starts_at).getTime()) /
              60000,
          )
        : reservation
          ? Math.round(
              (Date.parse(reservation.ends_at) -
                Date.parse(reservation.starts_at)) /
                60000,
            )
          : serviceInitial?.duration || 60,
    description: seed?.description || "",
    priority: seed?.priority || "normal",
    discount_type: seed?.discount_type || "none",
    discount_value: seed?.discount_value || "0",
    price: item
      ? item.billing_policy?.rate || item.price
      : String(serviceInitial?.price || 0),
    service_address:
      item?.service_address ||
      item?.client_address ||
      defaultServiceAddress(clientInitial),
  });
  const shift = useShiftSelection(
    data.date,
    { start: data.time, duration: data.duration },
    workHours,
    (nextStart, minutes) => {
      setData((current) => ({
        ...current,
        time: nextStart,
        duration: minutes,
      }));
    },
  );
  const intervalStart = `${data.date}T${data.time}:00`;
  const intervalEnd = new Date(
    Date.parse(intervalStart) + Number(data.duration) * 60000,
  );
  const untilNext = untilNextLabel(
    appointments,
    Number(data.technician) || 0,
    data.date,
    data.time,
    item?.id,
  );
  const readOnly =
    isBlocked(
      intervalStart,
      Number.isFinite(+intervalEnd) ? intervalEnd.toISOString() : undefined,
    ) || !!(item && isBlocked(item.starts_at, item.ends_at));
  useEffect(
    () =>
      setAvailableClients((current) => {
        const selected = current.find(
          (candidate) => candidate.id === data.client,
        );
        return selected &&
          !clients.some((candidate) => candidate.id === selected.id)
          ? [...clients, selected]
          : clients;
      }),
    [clients, data.client],
  );
  const [busy, setBusy] = useState(false),
    [error, setError] = useState(""),
    [files, setFiles] = useState<File[]>([]),
    [createdId, setCreatedId] = useState<number | null>(null);
  const [confirmOutsideHours, setConfirmOutsideHours] = useState(false);
  const [confirmHoliday, setConfirmHoliday] = useState(false);
  const [holidayConfirmed, setHolidayConfirmed] = useState(false);
  const [availabilityWarning, setAvailabilityWarning] = useState(false);
  const [journeyWarning, setJourneyWarning] = useState(false);
  const [clientWarning, setClientWarning] = useState("");
  const [extraCharges, setExtraCharges] = useState<DraftExtra[]>(() =>
    existingExtras(item),
  );
  const [discountOpen, setDiscountOpen] = useState(
    data.discount_type !== "none",
  );
  const discountFieldsId = useId();
  const editingToken = useRef(draftToken());
  const { rows: otherDrafts, error: presenceError } = useBookingPresence(
    editingToken.current,
    !minimized && !suspended && !readOnly && !item && !createdId,
    data,
  );
  useEffect(() => {
    const source = item || copy?.item;
    if (source && !clients.some((candidate) => candidate.id === source.client))
      api<Client>(`/api/clients/${source.client}/`)
        .then((selected) =>
          setAvailableClients((current) => [
            ...current.filter((candidate) => candidate.id !== selected.id),
            selected,
          ]),
        )
        .catch((failure) => setError(failure.message));
  }, [item?.client, copy?.item.client, clients]);
  const completedUploads = useRef<Set<File>>(new Set());
  const [captions, setCaptions] = useState<Map<File, string>>(new Map());
  const client = availableClients.find((c) => c.id === data.client),
    service = services.find((s) => s.id === data.service);
  const quantity = service?.billing_mode === "quantity" && service.quota_clients?.includes(data.client);
  const [quotaEstimate, setQuotaEstimate] = useState<import("./serviceQuotas").QuotaInfo | null>(null);
  const [quotaEstimateError, setQuotaEstimateError] = useState("");
  useEffect(() => {
    setQuotaEstimate(null); setQuotaEstimateError("");
    if(!quantity || closedCorrection) return;
    const start = new Date(`${data.date}T${data.time}:00`);
    if(!Number.isFinite(+start)) return;
    const controller = new AbortController();
    const timer = setTimeout(() => {
      api<{quota: import("./serviceQuotas").QuotaInfo | null}>(`/api/service-quotas/estimate/?${new URLSearchParams({client:String(data.client),service:String(data.service),start:start.toISOString(),...(item?{appointment:String(item.id)}:{})})}`, {signal:controller.signal})
        .then(result=>{if(!controller.signal.aborted)setQuotaEstimate(result.quota);})
        .catch(f=>{if(!controller.signal.aborted)setQuotaEstimateError(f.message);});
    },200);
    return ()=>{controller.abort();clearTimeout(timer);};
  },[quantity,data.client,data.service,data.date,data.time,item?.id,closedCorrection]);
  const pricingRule =
    item?.service === data.service
      ? {
          ...item.billing_policy,
          mode: item.billing_policy?.mode || item.billing?.mode || "fixed",
        }
      : {
          mode: service?.billing_mode,
          interval: service?.billing_interval,
          minimum: service?.minimum_minutes,
          tolerance: service?.tolerance_minutes,
        };
  const billedMinutes =
    Math.ceil(
      Math.max(
        pricingRule.minimum || 60,
        (closedCorrection
          ? (item?.billing?.active_seconds || 0) / 60
          : Number(data.duration)) - (pricingRule.tolerance || 0),
      ) / (pricingRule.interval || 60),
    ) * (pricingRule.interval || 60);
  const subtotal =
    Number(data.price) *
    (pricingRule.mode === "hourly" ? billedMinutes / 60 : 1);
  const discount =
    data.discount_type === "percent"
      ? (subtotal * Number(data.discount_value)) / 100
      : data.discount_type === "amount"
        ? Number(data.discount_value)
        : 0;
  const serviceNet = bookingServiceNet(subtotal, discount);
  const extrasTotal = sumExtraAmounts(extraCharges);
  const attendanceTotal = bookingAttendanceTotal(serviceNet, extrasTotal);
  const canPrice = closedCorrection || !!user.capabilities.change_prices,
    canEdit =
      closedCorrection || !item || !!user.capabilities.edit_appointments,
    canSchedule =
      closedCorrection || !item || !!user.capabilities.reschedule_appointments;
  const canAddExtras = closedCorrection || !!user.capabilities.add_charges;
  const canEditExtras = closedCorrection || !!user.capabilities.edit_charges;
  function selection(
    key: "client" | "service" | "date",
    value: number | string,
  ) {
    const next = { ...data, [key]: value };
    if (key === "date" && item) {
      setData(next);
      return;
    }
    const c = availableClients.find((c) => c.id === Number(next.client)),
      s = services.find((s) => s.id === Number(next.service));
    const duration = data.duration;
    setData({
      ...next,
      price: String(s?.price || 0),
      duration,
    });
  }
  function chooseClient(selected: Client) {
    setAvailableClients((current) => [
      ...current.filter((candidate) => candidate.id !== selected.id),
      selected,
    ]);
    setData((current) => {
      const preferred =
        !item &&
        services.find(
          (service) =>
            service.active && service.id === selected.default_service && (service.billing_mode !== "quantity" || service.quota_clients?.includes(selected.id)),
        );
      const previous = availableClients.find(
        (client) => client.id === current.client,
      );
      const clearPreviousDefault =
        !item &&
        previous?.default_service &&
        current.service === previous.default_service;
      const next = {
        ...current,
        client: selected.id,
        service_address: defaultServiceAddress(selected),
        ...(preferred
          ? {
              service: preferred.id,
              price: String(preferred.price),
              duration: current.duration,
            }
          : clearPreviousDefault
            ? { service: 0, price: "0" }
            : {}),
      };
      if (next.duration !== current.duration)
        shift.disarm(current.time, next.duration);
      return next;
    });
  }
  const duplicateKey = data.client && data.date && (!item || data.client !== item.client || data.date !== dateValue)
    ? `${data.client}:${data.date}` : "";
  const [duplicate, setDuplicate] = useState<{ key: string; value: ClientDayWarning }>();
  const [duplicateConfirmation, setDuplicateConfirmation] = useState<{ outside: boolean; holiday: boolean }>();
  const duplicateRows = duplicate?.key === duplicateKey ? duplicate.value : undefined;
  useEffect(() => {
    if (!duplicateKey || minimized || suspended || closedCorrection) return;
    const controller = new AbortController();
    const query = new URLSearchParams({ client: String(data.client), date: data.date, exclude: String(item?.id ?? 0) });
    api<ClientDayWarning>(`/api/client-day-bookings/?${query}`, { signal: controller.signal })
      .then((value) => { if (!controller.signal.aborted) setDuplicate({ key: duplicateKey, value }); })
      .catch(() => {});
    return () => controller.abort();
  }, [duplicateKey, data.client, data.date, item?.id, minimized, suspended, closedCorrection]);
  const proximityTips = useBookingProximityTips({
    client: data.client,
    date: data.date,
    address: data.service_address,
    duration: Number(data.duration) || 60,
    exclude: item?.id,
    enabled: !minimized && !suspended && !closedCorrection && !item && !!data.client,
  });

  async function save(
    e?: React.FormEvent,
    outsideConfirmed = false,
    holidayOk = holidayConfirmed,
    duplicateOk = false,
  ) {
    e?.preventDefault();
    if (busy || readOnly) return;
    setBusy(true);
    setError("");
    try {
      if (!data.service) throw new Error("Selecione um tipo de serviço.");
      if (
        serviceAddressOptions(client).length > 1 &&
        !data.service_address.trim()
      )
        throw new Error("Selecione o endereço do atendimento.");
      const start = new Date(`${data.date}T${data.time}:00`),
        end = new Date(start.getTime() + Number(data.duration) * 60000);
      const changedTime =
        !item ||
        start.getTime() !== new Date(item.starts_at).getTime() ||
        end.getTime() !== new Date(item.ends_at).getTime();
      const changedTechnician =
        !item ||
        Number(data.technician) !== item.technician ||
        data.partners.join(",") !== (item.partner_ids || []).join(",");
      const absence =
        (changedTime || changedTechnician) &&
        [Number(data.technician), ...data.partners].some(
          (id) => absentDuring(absences, id, start, end).length > 0,
        );
      const outside = changedTime && outsideWorkHours(start, end, workHours);
      const clientOutside =
        changedTime || data.client !== item?.client
          ? clientHoursWarning(client, start, end)
          : "";
      const holiday = !item ? holidayOnDay(holidays, data.date) : undefined;
      if (!createdId && holiday && !holidayOk && !outsideConfirmed) {
        setConfirmHoliday(true);
        setBusy(false);
        return;
      }
      if (!createdId && !outsideConfirmed && (outside || absence || clientOutside)) {
        setConfirmOutsideHours(true);
        setAvailabilityWarning(absence);
        setJourneyWarning(outside);
        setClientWarning(clientOutside);
        setBusy(false);
        return;
      }
      if (!createdId && !duplicateOk && duplicateRows?.total) {
        setDuplicateConfirmation({ outside: outsideConfirmed, holiday: holidayOk });
        setConfirmOutsideHours(false);
        return;
      }
      const payload: Record<string, unknown> = {
        ...(reservation && !item ? { reservation_id: reservation.id } : {}),
        ...(absence && outsideConfirmed ? { availability_override: true } : {}),
        client: data.client,
        service: data.service,
        technician: Number(data.technician),
        partners: data.partners,
        vehicle: data.vehicle ? Number(data.vehicle) : null,
        starts_at: start.toISOString(),
        ends_at: end.toISOString(),
        description: data.description,
        priority: data.priority,
        price: data.price,
        service_address:
          data.service_address.trim() ||
          defaultServiceAddress(client),
        ...(!item && extraCharges.length
          ? {
              initial_charges: extraCharges.map(({ label, amount }) => ({
                label: label.trim(),
                amount,
              })),
            }
          : {}),
        ...(closedCorrection || user.capabilities.apply_discounts
          ? {
              discount_type: data.discount_type,
              discount_value:
                data.discount_type === "none" ? "0" : data.discount_value,
            }
          : {}),
      };
      if (item) {
        for (const key of Object.keys(payload)) {
          const original =
            key === "price"
              ? item.billing_policy?.rate || item.price
              : key === "partners"
                ? item.partner_ids || []
                : item[key as keyof Appointment];
          if (key === "starts_at" || key === "ends_at") {
            if (
              new Date(String(payload[key])).getTime() ===
              new Date(String(original)).getTime()
            )
              delete payload[key];
          } else if (
            (["price", "discount_value"].includes(key) &&
              Number(payload[key]) === Number(original)) ||
            String(payload[key]) === String(original)
          )
            delete payload[key];
        }
        payload.version = item.version;
        const changes = extraChanges(extraCharges, item);
        if (changes.length) payload.charge_changes = changes;
      }
      if (closedCorrection) {
        payload.reason = correctionReason;
        if (correctedResolution !== item?.resolution)
          payload.resolution = correctedResolution;
        if (correctedNotes !== item?.internal_notes)
          payload.internal_notes = correctedNotes;
      }
      const path = closedCorrection
        ? `/api/appointments/${item!.id}/correct/`
        : item ? `/api/appointments/${item.id}/` : "/api/appointments/";
      const saved = createdId ? { id: createdId } : await api<Appointment>(path, {
        method: item && !closedCorrection ? "PATCH" : "POST",
        body: JSON.stringify(payload),
        headers: {
          "X-Agenda-Check-Client-Day": "1",
          ...(duplicateOk ? { "X-Agenda-Confirm-Client-Day": duplicateKey } : {}),
        },
      });
      setCreatedId(saved.id);
      for (const file of files) {
        if (completedUploads.current.has(file)) continue;
        const form = new FormData();
        form.append("file", file);
        form.append(
          "category",
          item ? fileCategories.get(file) || "reference" : "reference",
        );
        form.append("description", captions.get(file) || "");
        await api(`/api/appointments/${saved.id}/attachments/`, {
          method: "POST",
          body: form,
        });
        completedUploads.current.add(file);
      }
      onSaved(saved.id, Number(data.technician));
    } catch (err) {
      if ((err as { code?: string }).code === "client_day_booking") {
        setConfirmOutsideHours(false);
        setDuplicateConfirmation({ outside: outsideConfirmed, holiday: holidayOk });
        return;
      }
      setError((err as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <Panel
      title={
        item
          ? `Editar atendimento #${item.identifier || item.id}`
          : "Novo atendimento"
      }
      subtitle="Cliente, serviço e horário em um único lugar."
      onClose={onClose}
      minimized={minimized}
      suspended={suspended}
      dockTarget={dockTarget}
      onMinimize={onMinimize}
      onRestore={onRestore}
      dockSubtitle={`${client?.data.name || "Cliente não selecionado"} · ${data.date} ${data.time}`}
      fit
    >
      {confirmHoliday && (
        <section className="panel-body">
          <p className="notice" role="alert">
            {holidayOnDay(holidays, data.date)
              ? holidayWarnText(holidayOnDay(holidays, data.date)!)
              : "Este dia é feriado e não terá expediente."}
          </p>
          <ErrorBox message={error} />
          <div className="detail-actions">
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              autoFocus
              onClick={() => setConfirmHoliday(false)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() => {
                setHolidayConfirmed(true);
                setConfirmHoliday(false);
                void save(undefined, false, true);
              }}
            >
              Marcar mesmo assim
            </button>
          </div>
        </section>
      )}
      {confirmOutsideHours && (
        <section className="panel-body">
          <p className="notice" role="alert">
            {journeyWarning && outsideWorkHoursMessage}
            {clientWarning && <span> {clientWarning}</span>}
            {availabilityWarning && (
              <span>
                {" "}
                Este técnico não estará disponível nesse horário (folga/férias).
                Deseja marcar mesmo assim?
              </span>
            )}
          </p>
          <p>
            {client?.data.name} · {data.date.split("-").reverse().join("/")} ·{" "}
            {data.time} · {data.duration} minutos
          </p>
          <ErrorBox message={error} />
          <div className="detail-actions">
            <button
              type="button"
              className="button secondary"
              disabled={busy}
              autoFocus
              onClick={() => setConfirmOutsideHours(false)}
            >
              Cancelar
            </button>
            <button
              type="button"
              className="button primary"
              disabled={busy}
              onClick={() => void save(undefined, true)}
            >
              {busy ? "Salvando…" : "Confirmar agendamento"}
            </button>
          </div>
        </section>
      )}
      {duplicateConfirmation && (
        <section className="panel-body">
          <p className="notice" role="alert">Já existe atendimento aberto para este cliente neste dia. Deseja marcar mesmo assim?</p>
          <div className="detail-actions">
            <button type="button" className="button secondary" autoFocus onClick={() => setDuplicateConfirmation(undefined)}>Cancelar</button>
            <button type="button" className="button primary" onClick={() => {
              const { outside, holiday } = duplicateConfirmation;
              setDuplicateConfirmation(undefined);
              void save(undefined, outside, holiday, true);
            }}>Marcar mesmo assim</button>
          </div>
        </section>
      )}
      <form
        hidden={confirmOutsideHours || confirmHoliday || !!duplicateConfirmation}
        onSubmit={save}
        className={`panel-body appointment-form${closedCorrection ? " is-correction" : ""}${item ? " is-edit" : ""}`}
      >
        {closedCorrection && (
          <p className="notice">
            Correção de atendimento concluído. A ordem de serviço será revisada
            sem reabrir o atendimento ou reenviar e-mails. Assinatura e
            registros originais permanecem no histórico. Valores extras podem
            ser ajustados na aba Valores.
          </p>
        )}
        {readOnly && (
          <p className="warning" role="status">
            A agenda deste período está bloqueada pela gerência. O preenchimento
            foi preservado.
          </p>
        )}
        {!!duplicateRows?.total && (
          <div className="notice same-day-bookings" role="status">
            <strong>{duplicateRows.total === 1 ? "Já existe um atendimento aberto neste dia" : `${duplicateRows.total} atendimentos abertos neste dia`}</strong>
            {duplicateRows.rows.map((row) => (
              <div key={row.id}>
                <span>{time(row.starts_at)} · {row.technician} · Agendado por {row.creator}</span>
                {onExisting ? <button type="button" className="text-button" onClick={() => onExisting(row.id)}>{row.description || "Abrir atendimento"}</button>
                  : <span>{row.description}</span>}
              </div>
            ))}
          </div>
        )}
        <BookingProximityTips
          tips={proximityTips}
          onApply={
            canSchedule
              ? (tip) => {
                  const start = proximityClock(tip.free_start);
                  if (!start) return;
                  setData((current) => ({
                    ...current,
                    technician: tip.technician,
                    partners: [],
                  }));
                  shift.manual(start, Number(data.duration) || 60);
                }
              : undefined
          }
        />
        <fieldset
          className="appointment-sections"
          disabled={!!createdId || readOnly}
        >
          <section>
            <div className="form-section-title">
              <span>01</span>
              <h3>Cliente e serviço</h3>
            </div>
            <div className="form-grid">
              <Field label="Cliente / empresa / unidade" full>
                <ClientPicker
                  client={client || null}
                  disabled={!canEdit || (!canPrice && !!item)}
                  storeApiActive={storeApiActive}
                  onSelect={(selected) => {
                    chooseClient(selected);
                    void onClientsChanged();
                  }}
                />
              </Field>
              {client && (
                <div className="client-summary full">
                  <div className="client-summary-lead">
                    <AddressCheck
                      client={client}
                      disabled={!canEdit || (!canPrice && !!item)}
                      onUpdated={(selected) => {
                        chooseClient(selected);
                        void onClientsChanged();
                      }}
                    />
                    <ServiceAddressPicker
                      client={client}
                      value={data.service_address}
                      disabled={!canEdit || (!canPrice && !!item)}
                      onChange={(address) =>
                        setData((current) => ({
                          ...current,
                          service_address: address,
                        }))
                      }
                    />
                  </div>
                  <div className="client-summary-details">
                    <strong>
                      {data.service_address ||
                        client.data.address ||
                        "Endereço não informado"}
                    </strong>
                    <small>
                      {client.code
                        ? `Código da loja: ${client.code}`
                        : "Cliente sem código da loja"}
                    </small>
                    <small>
                      {client.data.contact || "Contato não informado"}
                      {client.data.phone && ` · ${client.data.phone}`}
                    </small>
                    {(client.contract_types ?? client.external_types)?.length >
                      0 && (
                      <small>
                        Contratos:{" "}
                        {(client.contract_types ?? client.external_types)
                          .map(
                            (kind) =>
                              ({
                                prestacao: "prestação de serviços",
                                impressoras: "locação de impressoras",
                                computadores: "aluguel de computadores",
                                equipamentos: "locação de equipamentos",
                              })[
                                kind as
                                  | "prestacao"
                                  | "impressoras"
                                  | "computadores"
                                  | "equipamentos"
                              ] || kind,
                          )
                          .join(", ")}
                        .
                      </small>
                    )}
                    {Object.keys(client.differences).length > 0 && (
                      <span className="difference-label">
                        Cadastro com alterações locais
                      </span>
                    )}
                  </div>
                </div>
              )}
              <Field label="Tipo de serviço" full>
                <ServicePicker
                  services={services}
                  value={data.service}
                  onChange={(value) => selection("service", value)}
                  disabled={!canEdit || (!canPrice && !!item)}
                  animateOverflow
                />
              </Field>
              {(!quantity || closedCorrection) && <Field
                full
                label={
                  pricingRule.mode === "hourly"
                    ? "Tarifa por hora (R$)"
                    : "Valor do atendimento (R$)"
                }
              >
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  required
                  value={data.price}
                  disabled={!canPrice || !canEdit}
                  onChange={(e) => setData({ ...data, price: e.target.value })}
                />
              </Field>}
              <div className="booking-finance-actions full">
                {(closedCorrection || user.capabilities.apply_discounts) && (
                  <button
                    type="button"
                    className="text-button booking-discount-toggle"
                    disabled={!canEdit || !!createdId}
                    aria-expanded={
                      discountOpen || data.discount_type !== "none"
                    }
                    aria-controls={
                      discountOpen || data.discount_type !== "none"
                        ? discountFieldsId
                        : undefined
                    }
                    onClick={() => {
                      if (discountOpen || data.discount_type !== "none") {
                        setData({
                          ...data,
                          discount_type: "none",
                          discount_value: "0",
                        });
                        setDiscountOpen(false);
                      } else setDiscountOpen(true);
                    }}
                  >
                    {discountOpen || data.discount_type !== "none" ? (
                      <Trash2 size={15} />
                    ) : (
                      <Plus size={15} />
                    )}
                    {discountOpen || data.discount_type !== "none"
                      ? "Remover desconto"
                      : "Adicionar desconto"}
                  </button>
                )}
                {canAddExtras && (
                  <button
                    type="button"
                    className="text-button"
                    disabled={
                      !!createdId ||
                      extraCharges.filter((charge) => !charge.id).length >= 40
                    }
                    onClick={() =>
                      setExtraCharges((current) => [
                        ...current,
                        { key: draftToken(), label: "", amount: "" },
                      ])
                    }
                  >
                    <Plus size={15} />
                    Adicionar valor extra
                  </button>
                )}
              </div>
              {(closedCorrection || user.capabilities.apply_discounts) &&
                (discountOpen || data.discount_type !== "none") && (
                  <div
                    className="booking-discount-fields full"
                    id={discountFieldsId}
                  >
                    <Field label="Desconto">
                      <select
                        aria-label="Desconto"
                        value={data.discount_type}
                        disabled={!canEdit}
                        onChange={(e) =>
                          setData({ ...data, discount_type: e.target.value })
                        }
                      >
                        <option value="none">Sem desconto</option>
                        <option value="amount">Valor em reais</option>
                        <option value="percent">Porcentagem</option>
                      </select>
                    </Field>
                    {data.discount_type !== "none" && (
                      <Field
                        label={
                          data.discount_type === "percent"
                            ? "Desconto (%)"
                            : "Desconto (R$)"
                        }
                      >
                        <input
                          type="number"
                          min="0"
                          max={
                            data.discount_type === "percent" ? 100 : undefined
                          }
                          step="0.01"
                          value={data.discount_value}
                          disabled={!canEdit}
                          onChange={(e) =>
                            setData({ ...data, discount_value: e.target.value })
                          }
                        />
                      </Field>
                    )}
                  </div>
                )}
              {service?.billing_mode === "hourly" && (
                <p className="muted full">
                  Cobrança pelo tempo efetivo, sem pausas, em blocos de{" "}
                  {service.billing_interval} min. O valor final é calculado ao
                  concluir.
                </p>
              )}
              {extraCharges.length > 0 && (
                <BookingExtras
                  rows={extraCharges}
                  onChange={setExtraCharges}
                  canAdd={canAddExtras}
                  canEdit={canEditExtras}
                  closed={closedCorrection}
                  frozen={!!createdId}
                />
              )}
              {quantity && !closedCorrection ? (
                <p className="muted full booking-estimate">
                  {quotaEstimate ? (
                    <>
                      <QuotaBadge quota={quotaEstimate} />{" "}
                      {quotaEstimate.position}º de {quotaEstimate.limit}{" "}
                      atendimentos por{" "}
                      {quotaEstimate.period === "year" ? "ano" : "mês"}.{" "}
                      {quotaEstimate.excess
                        ? `Excedente previsto: ${money(quotaEstimate.excess_price)}.`
                        : "Incluído na cota."}{" "}
                      A cobrança considera os atendimentos concluídos no
                      período.
                    </>
                  ) : (
                    quotaEstimateError || "Conferindo cota do cliente…"
                  )}
                </p>
              ) : (
                <p className="muted full booking-estimate">
                  Valor total no atendimento:{" "}
                  <strong>{money(attendanceTotal)}</strong>
                  {pricingRule.mode === "hourly"
                    ? ` · ${billedMinutes} min faturados pela duração ${closedCorrection ? "efetiva" : "prevista"}`
                    : ""}
                  . {bookingEstimateDetail(extrasTotal)}
                </p>
              )}
              {priorityEnabled && (
                <Field label="Prioridade">
                  <select
                    value={data.priority}
                    disabled={!canEdit}
                    onChange={(e) =>
                      setData({ ...data, priority: e.target.value })
                    }
                  >
                    <option value="normal">Normal</option>
                    <option value="high">Alta</option>
                    <option value="urgent">Urgente</option>
                  </select>
                </Field>
              )}
            </div>
          </section>
          <section>
            <div className="form-section-title">
              <span>02</span>
              <h3>Agenda e deslocamento</h3>
            </div>
            <div className="form-grid">
              <label className="field full">
                <CrewPicker
                  technicians={technicians}
                  lead={Number(data.technician) || 0}
                  partners={data.partners}
                  disabled={!canSchedule || (!!item && ["traveling", "working", "paused"].includes(item.status))}
                  onChange={(technician, partners) =>
                    setData({ ...data, technician, partners })
                  }
                />
              </label>
              <Field label="Data">
                <input
                  type="date"
                  value={data.date}
                  disabled={!canSchedule}
                  required
                  onChange={(e) => selection("date", e.target.value)}
                />
              </Field>
              <Field label="Horário de início">
                <ClockPicker
                  value={data.time}
                  disabled={readOnly || !canSchedule}
                  onChange={(value) => shift.manual(value, data.duration)}
                />
                {untilNext && <small className="until-next">{untilNext}</small>}
              </Field>
              <Field label="Duração prevista">
                <DurationPicker
                  value={data.duration}
                  disabled={!canSchedule}
                  onChange={(duration) => shift.manual(data.time, duration)}
                />
                <EndClock
                  date={data.date}
                  start={data.time}
                  duration={data.duration}
                />
                <DayShiftButtons
                  morning={shift.morning}
                  afternoon={shift.afternoon}
                  morningAvailable={shift.morningAvailable}
                  afternoonAvailable={shift.afternoonAvailable}
                  disabled={!canSchedule}
                  onToggle={shift.toggle}
                />
                {shift.error && <p className="warning">{shift.error}</p>}
              </Field>
              <Field label="Veículo">
                <select
                  value={data.vehicle}
                  disabled={!canEdit}
                  onChange={(e) =>
                    setData({ ...data, vehicle: e.target.value })
                  }
                >
                  <option value="">Sem veículo da empresa</option>
                  {vehicles
                    .filter((v) => v.active || v.id === Number(data.vehicle))
                    .map((v) => (
                      <option key={v.id} value={v.id}>
                        {v.name} · {v.plate}
                        {v.notes ? ` — ${v.notes}` : ""}
                      </option>
                    ))}
                </select>
                {vehicles.find((v) => v.id === Number(data.vehicle))?.notes && (
                  <small className="vehicle-notes">
                    {vehicles.find((v) => v.id === Number(data.vehicle))?.notes}
                  </small>
                )}
              </Field>
            </div>
          </section>
          <section>
            <div className="form-section-title">
              <span>03</span>
              <h3>Solicitação do cliente e fotos</h3>
            </div>
            <Field label="O que deve ser feito" full>
              <textarea
                rows={4}
                value={data.description}
                disabled={!canEdit}
                required
                maxLength={10000}
                onChange={(e) =>
                  setData({ ...data, description: e.target.value })
                }
                placeholder="Descreva o problema, o equipamento e o serviço solicitado…"
              />
            </Field>
            {(closedCorrection || user.capabilities.add_attachments) && (
              <div className="booking-photo-upload">
                {item && (
                  <Field label="Tipo da foto na edição">
                    <select
                      value={fileCategory}
                      onChange={(event) => setFileCategory(event.target.value)}
                    >
                      <option value="reference">
                        Agendamento / referência
                      </option>
                      <option value="before">Antes do atendimento</option>
                      <option value="during">Durante o atendimento</option>
                      <option value="after">Depois do atendimento</option>
                    </select>
                  </Field>
                )}
                <PhotoDrop
                  busy={busy}
                  label={
                    item ? "Adicionar fotos" : "Anexar fotos de referência"
                  }
                  onError={setError}
                  onFiles={(selected) => {
                    setFiles((current) => [...current, ...selected]);
                    setFileCategories((current) => {
                      const next = new Map(current);
                      for (const file of selected)
                        next.set(file, item ? fileCategory : "reference");
                      return next;
                    });
                  }}
                />
              </div>
            )}
            {files.map((f, i) => (
              <div className="pending-file" key={i}>
                <FileText size={16} />
                <PendingPhoto
                  file={f}
                  index={i}
                  caption={captions.get(f) || ""}
                  onCaption={(value) =>
                    setCaptions(new Map(captions).set(f, value))
                  }
                />
                <button
                  type="button"
                  className="icon-button"
                  aria-label={`Remover anexo ${i + 1}`}
                  onClick={() => setFiles(files.filter((_, j) => j !== i))}
                >
                  <XIcon />
                </button>
              </div>
            ))}
          </section>
        </fieldset>
        {closedCorrection && (
          <section className="booking-correction" aria-label="Correção">
            <div className="form-section-title">
              <span>04</span>
              <h3>Correção do atendimento</h3>
            </div>
            <div className="booking-correction-grid">
              <Field label="Serviço realizado">
                <textarea
                  required
                  minLength={5}
                  maxLength={10000}
                  rows={3}
                  value={correctedResolution}
                  onChange={(e) => setCorrectedResolution(e.target.value)}
                />
              </Field>
              <Field label="Observações internas">
                <textarea
                  maxLength={10000}
                  rows={3}
                  value={correctedNotes}
                  onChange={(e) => setCorrectedNotes(e.target.value)}
                />
              </Field>
              <Field label="Motivo da correção" full>
                <input
                  required
                  minLength={5}
                  maxLength={1000}
                  value={correctionReason}
                  onChange={(e) => setCorrectionReason(e.target.value)}
                />
              </Field>
            </div>
          </section>
        )}
        {otherDrafts.map((row) => (
          <p className="warning" role="status" key={row.token}>
            {row.name} está agendando para este técnico entre{" "}
            {time(row.starts_at)} e {time(row.ends_at)}. Combine o horário antes
            de salvar.
          </p>
        ))}
        {presenceError && (
          <p role="status" className="muted">
            {presenceError}
          </p>
        )}
        <ErrorBox message={error} />
        {createdId && error && (
          <p className="warning">
            O atendimento #{createdId} foi salvo. Tente reenviar os anexos
            pendentes; ele não será duplicado.
          </p>
        )}
        <div className="form-footer">
          <span>
            <ShieldCheck size={15} /> Horários conferidos ao salvar
          </span>
          <button type="button" className="button secondary" onClick={onClose}>
            Fechar
          </button>
          <Submit busy={busy} disabled={readOnly}>
            {createdId && error
              ? "Reenviar anexos"
              : item
                ? "Salvar alterações"
                : "Agendar atendimento"}
          </Submit>
        </div>
      </form>
    </Panel>
  );
}
function XIcon() {
  return <span>×</span>;
}

function PendingPhoto({
  file,
  index,
  caption,
  onCaption,
}: {
  file: File;
  index: number;
  caption: string;
  onCaption: (value: string) => void;
}) {
  const [url, setUrl] = useState("");
  const [expanded, setExpanded] = useState(false);
  useEffect(() => {
    if (!file.type.startsWith("image/")) return;
    const preview = URL.createObjectURL(file);
    setUrl(preview);
    return () => URL.revokeObjectURL(preview);
  }, [file]);
  return (
    <div className="pending-photo-caption">
      {url && (
        <button
          type="button"
          className="pending-photo-open"
          onClick={() => setExpanded(!expanded)}
          aria-label={`Ampliar prévia da foto ${index + 1}`}
        >
          <img
            className={expanded ? "expanded" : ""}
            src={url}
            alt={`Prévia da foto ${index + 1}`}
          />
          <span>{expanded ? "Reduzir prévia" : "Ampliar prévia"}</span>
        </button>
      )}
      <Field
        label={`${file.type.startsWith("image/") ? "Foto" : "Anexo"} ${index + 1} · Descrição (opcional)`}
      >
        <input
          maxLength={500}
          value={caption}
          onChange={(event) => onCaption(event.target.value)}
          placeholder="Descreva o conteúdo"
        />
      </Field>
    </div>
  );
}

function AppointmentCorrection({
  item,
  user,
  undo,
  onClose,
  onSaved,
}: {
  item: Appointment;
  user: User;
  undo: boolean;
  onClose: () => void;
  onSaved: (item: Appointment) => void;
}) {
  const [description, setDescription] = useState(item.description),
    [resolution, setResolution] = useState(item.resolution || ""),
    [notes, setNotes] = useState(item.internal_notes || ""),
    [reason, setReason] = useState(""),
    [busy, setBusy] = useState(false),
    [error, setError] = useState("");
  const closed = item.status === "completed";
  const [extras, setExtras] = useState<DraftExtra[]>(() =>
    existingExtras(item),
  );
  return (
    <Panel
      title={`${undo ? "Desfazer início" : closed ? "Corrigir atendimento concluído" : "Editar atendimento em andamento"} #${item.identifier || item.id}`}
      onClose={onClose}
      wide
    >
      <form
        className="panel-body"
        onSubmit={async (e) => {
          e.preventDefault();
          setBusy(true);
          setError("");
          try {
            const updated = await send<Appointment>(
              `/api/appointments/${item.id}/${undo ? "undo_start" : "correct"}/`,
              {
                version: item.version,
                reason,
                ...(!undo
                  ? {
                      description,
                      internal_notes: notes,
                      ...(extraChanges(extras, item).length
                        ? { charge_changes: extraChanges(extras, item) }
                        : {}),
                      ...(closed ? { resolution } : {}),
                    }
                  : {}),
              },
            );
            onSaved(updated);
          } catch (failure) {
            setError((failure as Error).message);
          } finally {
            setBusy(false);
          }
        }}
      >
        <p className="muted">
          {undo
            ? "Volta a Agendado e libera o veículo em uso. O início incorreto permanece no histórico, com o motivo da correção."
            : closed
              ? "Corrige o texto com registro de revisão. Horários, assinatura, valores e evidências originais são preservados. Não reenvia ordens de serviço já enviadas."
              : "Atualiza as instruções sem interromper a execução. O técnico receberá uma notificação."}
        </p>
        <ErrorBox message={error} />
        {!undo && (
          <>
            <Field label="O que deve ser feito">
              <textarea
                required
                minLength={5}
                maxLength={10000}
                rows={4}
                value={description}
                onChange={(e) => setDescription(e.target.value)}
              />
            </Field>
            {closed && (
              <Field label="Serviço realizado">
                <textarea
                  required
                  minLength={5}
                  maxLength={10000}
                  rows={4}
                  value={resolution}
                  onChange={(e) => setResolution(e.target.value)}
                />
              </Field>
            )}
            <Field label="Observações internas">
              <textarea
                maxLength={10000}
                rows={3}
                value={notes}
                onChange={(e) => setNotes(e.target.value)}
              />
            </Field>
            <BookingExtras
              rows={extras}
              onChange={setExtras}
              canAdd={closed || !!user.capabilities.add_charges}
              canEdit={closed || !!user.capabilities.edit_charges}
              closed={closed}
              frozen={busy}
              showAdd
            />
          </>
        )}
        <Field label="Motivo da alteração">
          <textarea
            required
            minLength={5}
            maxLength={1000}
            rows={2}
            value={reason}
            onChange={(e) => setReason(e.target.value)}
          />
        </Field>
        <div className="form-footer">
          <button type="button" className="button secondary" onClick={onClose}>
            Voltar
          </button>
          <button disabled={busy} className="button primary">
            {busy
              ? "Salvando…"
              : undo
                ? "Confirmar retorno a agendado"
                : "Salvar correção"}
          </button>
        </div>
      </form>
    </Panel>
  );
}

function actualScheduleSuffix(item: Appointment) {
  const actual = [item.work_started_at, item.completed_at].filter(
    (value): value is string => !!value,
  );
  if (!actual.length) return "";
  const scheduledDay = dateKey(new Date(item.starts_at));
  const showDates = actual.some(
    (value) => dateKey(new Date(value)) !== scheduledDay,
  );
  const interval = actual
    .map((value) => {
      if (!showDates) return time(value);
      const day = new Date(value).toLocaleDateString("pt-BR", {
        day: "2-digit",
        month: "2-digit",
      });
      return `${day} . ${time(value)}`;
    })
    .join(showDates ? " - " : "-");
  return ` ( ${interval} )`;
}

export function AppointmentDetail({
  initialTab = "details",
  priorityEnabled = false,
  blockFutureDayStarts = true,
  fleetEnabled = false,
  item,
  user,
  vehicles,
  onClose,
  onEdit,
  onCopy,
  onChanged,
  onDeleted,
}: {
  initialTab?: string;
  priorityEnabled?: boolean;
  blockFutureDayStarts?: boolean;
  fleetEnabled?: boolean;
  item: Appointment;
  user: User;
  vehicles: Vehicle[];
  onClose: () => void;
  onEdit: () => void;
  onCopy: (all: boolean) => void;
  onChanged: (a: Appointment) => void;
  onDeleted: () => void;
}) {
  const [correction, setCorrection] = useState<"edit" | "undo" | null>(null);
  const [closeScreen, setCloseScreen] = useState(false);
  const [permanentDelete, setPermanentDelete] = useState(false);
  const [deleteReason, setDeleteReason] = useState("");
  const [tab, setTab] = useState(initialTab),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false),
    [cancel, setCancel] = useState(false),
    [reason, setReason] = useState(""),
    [closing, setClosing] = useState(false),
    [attachments, setAttachments] = useState<Attachment[]>([]);
  const [photosPending, setPhotosPending] = useState(false);
  const [resolution, setResolution] = useState(""),
    [internalNotes, setInternalNotes] = useState(""),
    [recipient, setRecipient] = useState(""),
    [docType, setDocType] = useState("CPF"),
    [document, setDocument] = useState(""),
    [signature, setSignature] = useState(""),
    [checklistAnswers, setChecklistAnswers] = useState<Record<string, boolean>>(
      {},
    ),
    [gps, setGps] = useState<GeolocationPosition | null>(null),
    [gpsMessage, setGpsMessage] = useState(""),
    [tracking, setTracking] = useState(false);
  const watcher = useRef<number | null>(null),
    lastSent = useRef(0);
  const [pendingFiles, setPendingFiles] = useState<File[]>([]);
  const [captions, setCaptions] = useState<Map<File, string>>(new Map());
  const [serviceChoices, setServiceChoices] = useState<Service[] | null>(null),
    [newService, setNewService] = useState(0);
  const [tripPrompt, setTripPrompt] = useState<{ vehicle: number; status: VehiclePreflight; target?: string }>();
  const [tripReason, setTripReason] = useState("");
  const [moreOpen, setMoreOpen] = useState(false);
  const [resendKind, setResendKind] = useState<"client" | "internal" | null>(
    null,
  );
  const moreRef = useRef<HTMLDivElement>(null);
  const own = item.technician === user.id,
    active = ["traveling", "working", "paused"].includes(item.status),
    finished = ["completed", "cancelled"].includes(item.status);
  const canChangeService =
    !finished &&
    user.capabilities.change_service &&
    (own || user.capabilities.edit_appointments);
  const canPrimaryEdit =
    !finished &&
    (user.capabilities.edit_appointments ||
      user.capabilities.reschedule_appointments ||
      user.capabilities.add_charges ||
      user.capabilities.edit_charges);
  const canCorrectCompleted =
    item.status === "completed" &&
    user.capabilities.edit_completed_appointments;
  useEffect(() => {
    if (!moreOpen) return;
    function onDoc(event: MouseEvent) {
      if (!moreRef.current?.contains(event.target as Node)) setMoreOpen(false);
    }
    window.document.addEventListener("mousedown", onDoc);
    return () => window.document.removeEventListener("mousedown", onDoc);
  }, [moreOpen]);
  useEffect(() => {
    api<Attachment[]>(`/api/appointments/${item.id}/attachments/`)
      .then(setAttachments)
      .catch((e) => setError(e.message));
  }, [item.id]);
  useEffect(
    () => () => {
      if (watcher.current !== null)
        navigator.geolocation.clearWatch(watcher.current);
    },
    [],
  );
  useEffect(() => {
    if (!active && watcher.current !== null) {
      navigator.geolocation.clearWatch(watcher.current);
      watcher.current = null;
      setTracking(false);
    }
  }, [active]);
  function locate() {
    if (!navigator.geolocation) {
      setGpsMessage("Localização indisponível neste dispositivo.");
      return;
    }
    setGpsMessage("Obtendo localização…");
    navigator.geolocation.getCurrentPosition(
      (p) => {
        setGps(p);
        setGpsMessage(
          `Posição capturada · precisão ${Math.round(p.coords.accuracy)} m`,
        );
        if (active && watcher.current === null) {
          setTracking(true);
          watcher.current = navigator.geolocation.watchPosition(
            async (p) => {
              setGps(p);
              if (Date.now() - lastSent.current < 20000) return;
              lastSent.current = Date.now();
              try {
                await send(
                  `/api/appointments/${item.id}/location/`,
                  position(p),
                );
              } catch (e) {
                setGpsMessage((e as Error).message);
              }
            },
            () => setGpsMessage("Não foi possível atualizar a posição."),
            { enableHighAccuracy: true, maximumAge: 10000, timeout: 20000 },
          );
        }
      },
      () =>
        setGpsMessage(
          "GPS não autorizado ou indisponível. Nenhuma posição foi inventada.",
        ),
      { enableHighAccuracy: true, maximumAge: 0, timeout: 15000 },
    );
  }
  function position(p: GeolocationPosition) {
    return {
      latitude: p.coords.latitude,
      longitude: p.coords.longitude,
      accuracy: p.coords.accuracy,
      captured_at: new Date(p.timestamp).toISOString(),
    };
  }
  async function transition(target: string, noCar = false) {
    if (target === "completed") {
      const checks = item.completion_requirements?.checklist || [];
      for (const check of checks) {
        if (
          !(check.id in checklistAnswers) ||
          (check.required && checklistAnswers[check.id] !== true)
        ) {
          setError(`Checklist pendente: ${check.label}`);
          return;
        }
      }
    }
    if (
      item.status === "scheduled" &&
      (target === "traveling" || target === "working")
    ) {
      const gate = futureDayStartGate(item.starts_at, blockFutureDayStarts);
      if (gate === "block") {
        setError(FUTURE_DAY_BLOCK);
        return;
      }
      if (gate === "warn" && !window.confirm(FUTURE_DAY_CONFIRM)) return;
    }
    setBusy(true);
    setError("");
    try {
      const location =
        gps && Date.now() - gps.timestamp < 600000 ? position(gps) : undefined;
      const result = await send<Appointment>(
        `/api/appointments/${item.id}/transition/`,
        {
          version: item.version,
          status: target,
          ...(noCar ? { vehicle: null } : {}),
          location,
          resolution,
          internal_notes: internalNotes,
          recipient_name: recipient,
          document_type: docType,
          recipient_document: document,
          signature,
          checklist_answers: checklistAnswers,
        },
      );
      setClosing(false);
      onChanged(result);
    } catch (e) {
      const failure = e as { code?: string; payload?: { vehicle?: number }; message: string };
      if (failure.code === "vehicle_distance_approval_required" && Number(failure.payload?.vehicle)) {
        try {
          const vehicle = Number(failure.payload?.vehicle);
          setTripPrompt({ vehicle, status: await preflight(item.id, vehicle), target });
          setTripReason("");
        } catch (err) { setError((err as Error).message); }
      } else setError(failure.message);
    } finally {
      setBusy(false);
    }
  }
  async function upload(files: File[]) {
    if (!files.length) return;
    setBusy(true);
    setError("");
    try {
      for (const file of Array.from(files)) {
        const data = new FormData();
        data.append("file", file);
        data.append("category", "reference");
        data.append("description", captions.get(file) || "");
        setAttachments(
          await api(`/api/appointments/${item.id}/attachments/`, {
            method: "POST",
            body: data,
          }),
        );
        setPendingFiles((current) =>
          current.filter((pending) => pending !== file),
        );
      }
      onChanged(await api<Appointment>(`/api/appointments/${item.id}/`));
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  if (correction)
    return (
      <AppointmentCorrection
        item={item}
        user={user}
        undo={correction === "undo"}
        onClose={() => setCorrection(null)}
        onSaved={(updated) => {
          onChanged(updated);
          setCorrection(null);
        }}
      />
    );
  if (closeScreen)
    return (
      <CloseAppointment
        item={item}
        imageCount={
          attachments.filter(
            (file) =>
              file.content_type.startsWith("image/") &&
              file.category !== "reference",
          ).length
        }
        onClose={() => setCloseScreen(false)}
        onSaved={(updated) => {
          onChanged(updated);
          setCloseScreen(false);
        }}
      />
    );
  return (
    <Panel
      title={`Atendimento #${item.identifier || String(item.id).padStart(5, "0")}`}
      subtitle={`${item.client_name} · ${dateTime(item.starts_at)}`}
      onClose={onClose}
      wide
      className="appointment-detail"
      headAside={
        <Badge
          status={item.status}
          className="detail-status-badge"
          title={
            item.status === "completed" && item.completed_at
              ? `Concluído em ${dateTime(item.completed_at)}`
              : undefined
          }
        />
      }
    >
      <div className="panel-body">
        {!!item.pending_attachment_count && (
          <p role="status" className="form-note">
            {item.status === "completed"
              ? "Atendimento concluído"
              : "Anexos pendentes"}{" "}
            · {item.pending_attachment_count} foto(s) aguardando envio do
            celular.
          </p>
        )}
        {conclusionMissing(item.status, item.ends_at) && (
          <p role="status" className="form-note">
            Conclusão não recebida do celular.
          </p>
        )}
        {item.device_status?.gps && (
          <p role="status" className="form-note">
            Aguardando envio do GPS
          </p>
        )}
        {item.device_status?.attachment && (
          <p role="status" className="form-note">
            Aguardando envio do anexo
          </p>
        )}
        <SyncIssues
          item={item}
          user={user}
          vehicles={vehicles}
          onChanged={onChanged}
        />
        <div className="detail-toolbar">
          {priorityEnabled && (
            <span className={`priority priority-${item.priority}`}>
              {item.priority === "urgent"
                ? "Urgente"
                : item.priority === "high"
                  ? "Prioridade alta"
                  : "Prioridade normal"}
            </span>
          )}
          <div className="detail-tabs">
            {[
              ["details", "Atendimento", FileText],
              ["attachments", `Anexos (${attachments.length})`, Paperclip],
              ["values", "Valores", FileText],
              ["status", "Status", MapPin],
              ["history", "Histórico", Clock3],
            ].map(([id, label, Icon]) => {
              const Component = Icon as typeof FileText;
              return (
                <button
                  key={String(id)}
                  className={tab === id ? "active" : ""}
                  onClick={() => setTab(String(id))}
                >
                  <Component size={16} />
                  {String(label)}
                </button>
              );
            })}
          </div>
          <strong className="money-figure">
            {money(
              Number(item.price) +
                (item.charges || []).reduce(
                  (sum, c) => sum + Number(c.amount),
                  0,
                ),
            )}
          </strong>
        </div>
        {tab === "values" && (
          <AppointmentValues
            item={item}
            user={user}
            finished={finished}
            onChanged={onChanged}
          />
        )}
        <ErrorBox message={error} />
        {tab === "details" && (
          <>
            <h3 className="detail-client client-name-line">
              <BusinessHoursBadge
                enabled={item.client_business_hours_enabled}
                hours={item.client_business_hours}
                onCallDays={item.client_business_on_call_days}
                note={item.client_business_hours_note}
              />
              <span>{item.client_name}</span>
              <QuotaBadge quota={item.quota} />
            </h3>
            {item.client_code && (
              <p className="muted">Código do cliente: {item.client_code}</p>
            )}
            <AddressLink address={item.client_address} />
            <PhoneLink phone={item.client_phone} />
            <JointParticipation item={item} user={user} onChanged={onChanged} />
            <div className="detail-facts">
              <div>
                <CalendarDays />
                <span className="detail-fact-copy">
                  <span className="detail-fact-label">Agendamento</span>
                  <strong>
                    {dateTime(item.starts_at)} — {time(item.ends_at)}
                    {actualScheduleSuffix(item)}
                  </strong>
                </span>
              </div>
              <div>
                <UserRound />
                <span className="detail-fact-copy">
                  <span className="detail-fact-label">Técnico responsável</span>
                  <strong>
                    {item.technician_name}
                    {item.partner_names?.length
                      ? ` · ${item.partner_names.join(", ")}`
                      : ""}
                  </strong>
                </span>
              </div>
              <div>
                <Car />
                <span className="detail-fact-copy">
                  <span className="detail-fact-label">Veículo</span>
                  <strong>
                    {item.vehicle_name || "Sem veículo da empresa"}
                  </strong>
                </span>
              </div>
              <div>
                <FileText />
                <span className="detail-fact-copy">
                  <span className="detail-fact-label">Serviço</span>
                  <strong className="service-name-row">
                    {item.service_name}
                    {canChangeService && serviceChoices === null && (
                      <button
                        type="button"
                        className="icon-button service-type-edit"
                        title="Alterar tipo"
                        aria-label="Alterar tipo de serviço"
                        disabled={busy}
                        onClick={async () => {
                          setError("");
                          setBusy(true);
                          try {
                            setServiceChoices(
                              (await api<Service[]>("/api/services/")).filter(
                                (service) =>
                                  service.active &&
                                  service.id !== item.service,
                              ),
                            );
                          } catch (failure) {
                            setError((failure as Error).message);
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <PenLine size={13} />
                      </button>
                    )}
                  </strong>
                </span>
              </div>
            </div>
            {canChangeService && serviceChoices !== null && (
              <div className="service-change-inline">
                <Field label="Novo tipo de serviço">
                  <select
                    value={newService}
                    onChange={(event) =>
                      setNewService(Number(event.target.value))
                    }
                  >
                    <option value={0}>Selecione um serviço</option>
                    {serviceChoices.map((service) => (
                      <option key={service.id} value={service.id}>
                        {service.name} · {money(service.price)}
                        {service.billing_mode === "hourly" ? "/hora" : ""}
                      </option>
                    ))}
                  </select>
                </Field>
                <p className="muted">
                  Aplica a tarifa e as regras do cadastro. Preserva horários,
                  descontos autorizados e valores extras. Desconto incompatível
                  impede a troca.
                </p>
                <div className="button-row">
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={() => {
                      setServiceChoices(null);
                      setNewService(0);
                    }}
                  >
                    Cancelar
                  </button>
                  <button
                    className="button primary"
                    disabled={busy || !newService}
                    onClick={async () => {
                      setBusy(true);
                      setError("");
                      try {
                        onChanged(
                          await send<Appointment>(
                            `/api/appointments/${item.id}/change_service/`,
                            { version: item.version, service: newService },
                          ),
                        );
                        setServiceChoices(null);
                        setNewService(0);
                      } catch (failure) {
                        setError((failure as Error).message);
                      } finally {
                        setBusy(false);
                      }
                    }}
                  >
                    Confirmar troca de serviço
                  </button>
                </div>
              </div>
            )}
            <section className="detail-narrative requested-work">
              <h4>
                <FileText size={15} /> O que deve ser feito
              </h4>
              <p className="description-text">
                {item.description || "Sem instruções adicionais."}
              </p>
            </section>
            {item.resolution && (
              <section className="detail-narrative completed-work">
                <h4>
                  <CheckCircle2 size={15} /> Serviço realizado
                </h4>
                <p className="description-text">{item.resolution}</p>
              </section>
            )}
            {item.internal_notes && (
              <section className="detail-narrative internal-work">
                <h4>Observações internas</h4>
                <p className="description-text">{item.internal_notes}</p>
              </section>
            )}
            {item.cancel_reason && (
              <div className="warning">Cancelado: {item.cancel_reason}</div>
            )}
            {item.status === "completed" && (
              <p className="completion-meta muted">
                Recebido por {item.recipient_name}
                {item.recipient_document
                  ? ` · ${item.document_type} ${item.recipient_document}`
                  : ""}
                . Assinatura na ordem de serviço.
              </p>
            )}
            <div className="detail-actions detail-actions-bar">
              <div className="detail-actions-start">
                <a
                  className="button secondary compact client-os"
                  href={`/reports/${item.id}/`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <FileText size={14} />
                  O.S. do cliente
                </a>
                {user.capabilities.view_reports && (
                  <a
                    className="button secondary compact"
                    href={`/reports/${item.id}/?internal=1`}
                    target="_blank"
                    rel="noreferrer"
                  >
                    <FileText size={14} />
                    O.S. interna
                  </a>
                )}
                <a
                  className="button secondary compact"
                  href={`/reports/${item.id}/?print=1`}
                  target="_blank"
                  rel="noreferrer"
                >
                  <FileText size={14} />
                  O.S. impressão
                </a>
              </div>
              <div className="detail-actions-end">
                <div className="detail-more" ref={moreRef}>
                  <button
                    type="button"
                    className="icon-button"
                    aria-label="Mais ações"
                    title="Mais ações"
                    aria-expanded={moreOpen}
                    onClick={() => setMoreOpen((open) => !open)}
                  >
                    {moreOpen ? <ChevronUp size={15} /> : <Plus size={15} />}
                  </button>
                  {moreOpen && (
                    <div className="detail-more-menu" role="menu">
                      {item.status === "completed" &&
                        user.capabilities.resend_reports && (
                          <>
                            <button
                              type="button"
                              role="menuitem"
                              className="client-os"
                              onClick={() => {
                                setMoreOpen(false);
                                setResendKind("client");
                              }}
                            >
                              <Send size={14} />
                              Reenviar O.S. do cliente
                            </button>
                            {user.capabilities.view_reports && (
                              <button
                                type="button"
                                role="menuitem"
                                onClick={() => {
                                  setMoreOpen(false);
                                  setResendKind("internal");
                                }}
                              >
                                <Send size={14} />
                                Reenviar O.S. interna
                              </button>
                            )}
                          </>
                        )}
                      {user.capabilities.create_appointments && (
                        <>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoreOpen(false);
                              onCopy(false);
                            }}
                          >
                            <Plus size={14} />
                            Agendar para este cliente
                          </button>
                          <button
                            type="button"
                            role="menuitem"
                            onClick={() => {
                              setMoreOpen(false);
                              onCopy(true);
                            }}
                          >
                            <FileText size={14} />
                            Copiar agendamento
                          </button>
                        </>
                      )}
                      {active && user.capabilities.edit_appointments && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMoreOpen(false);
                            setCorrection("edit");
                          }}
                        >
                          <PenLine size={14} />
                          Instruções e observações
                        </button>
                      )}
                      {canCorrectCompleted && !canPrimaryEdit && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMoreOpen(false);
                            onEdit();
                          }}
                        >
                          <PenLine size={14} />
                          Corrigir concluído
                        </button>
                      )}
                      {active && user.capabilities.undo_start && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMoreOpen(false);
                            setCorrection("undo");
                          }}
                        >
                          <RotateCcw size={14} />
                          Desfazer início
                        </button>
                      )}
                      {user.capabilities.close_appointments && !finished && (
                        <button
                          type="button"
                          role="menuitem"
                          onClick={() => {
                            setMoreOpen(false);
                            setCancel(false);
                            setPermanentDelete(false);
                            setCloseScreen(true);
                          }}
                        >
                          <CheckCircle2 size={14} />
                          Fechar atendimento
                        </button>
                      )}
                      {user.capabilities.cancel_appointments && !finished && (
                        <button
                          type="button"
                          role="menuitem"
                          className="is-danger"
                          onClick={() => {
                            setMoreOpen(false);
                            setPermanentDelete(false);
                            setCancel(true);
                          }}
                        >
                          <Trash2 size={14} />
                          Cancelar atendimento
                        </button>
                      )}
                      {user.capabilities.permanently_delete_appointments && (
                        <button
                          type="button"
                          role="menuitem"
                          className="is-danger"
                          disabled={busy}
                          onClick={() => {
                            setMoreOpen(false);
                            setCancel(false);
                            setPermanentDelete(true);
                          }}
                        >
                          <Trash2 size={14} />
                          Apagar definitivamente
                        </button>
                      )}
                    </div>
                  )}
                </div>
                {(canPrimaryEdit || canCorrectCompleted) && (
                  <button
                    type="button"
                    className="button secondary compact"
                    onClick={onEdit}
                  >
                    <PenLine size={14} />
                    Editar
                  </button>
                )}
              </div>
            </div>
            {permanentDelete && (
              <form
                className="cancel-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  if (busy) return;
                  setError("");
                  setBusy(true);
                  try {
                    await send(
                      `/api/appointments/${item.id}/permanent-delete/`,
                      {
                        version: item.version,
                        reason: deleteReason,
                      },
                    );
                    onDeleted();
                  } catch (err) {
                    setError((err as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <h3>
                  Apagar atendimento #{item.identifier || item.id}{" "}
                  definitivamente?
                </h3>
                <p>
                  Serão removidos o atendimento, as ordens de serviço, anexos,
                  valores extras, histórico, localizações e notificações
                  relacionados. O cadastro do cliente será mantido.
                </p>
                <p>
                  Esta ação não pode ser desfeita. E-mails já enviados e cópias
                  baixadas não podem ser recolhidos.
                </p>
                <Field label="Motivo da exclusão (opcional)">
                  <input
                    maxLength={1000}
                    value={deleteReason}
                    onChange={(e) => setDeleteReason(e.target.value)}
                    disabled={busy}
                  />
                </Field>
                <div className="form-actions">
                  <button
                    type="button"
                    className="button secondary"
                    disabled={busy}
                    onClick={() => setPermanentDelete(false)}
                  >
                    Voltar sem apagar
                  </button>
                  <button className="button danger" disabled={busy}>
                    {busy ? "Apagando…" : "Confirmar exclusão definitiva"}
                  </button>
                </div>
              </form>
            )}
            {cancel && (
              <form
                className="cancel-form"
                onSubmit={async (e) => {
                  e.preventDefault();
                  setBusy(true);
                  try {
                    await send(
                      `/api/appointments/${item.id}/`,
                      { version: item.version, reason },
                      "DELETE",
                    );
                    onDeleted();
                  } catch (err) {
                    setError((err as Error).message);
                  } finally {
                    setBusy(false);
                  }
                }}
              >
                <Field label="Motivo do cancelamento">
                  <textarea
                    required
                    minLength={5}
                    value={reason}
                    onChange={(e) => setReason(e.target.value)}
                  />
                </Field>
                <p>O horário será liberado. O registro ficará no histórico.</p>
                <button className="button danger" disabled={busy}>
                  Confirmar cancelamento
                </button>
              </form>
            )}
            {item.status === "completed" &&
              user.capabilities.resend_reports && (
                <ReportResend
                  item={item}
                  allowInternal={user.capabilities.view_reports}
                  requestKind={resendKind}
                  onRequestHandled={() => setResendKind(null)}
                />
              )}
          </>
        )}
        {tab === "status" && (
          <>
            {own && user.capabilities.execute_appointments && !finished && (
              <section className="execution">
                <h3>Execução do atendimento</h3>
                {item.status === "scheduled" && !fleetEnabled && user.capabilities.select_vehicles && (
                  <Field label="Veículo para este atendimento">
                    <select
                      value={item.vehicle || ""}
                      disabled={busy}
                      onChange={async (e) => {
                        const vehicle = Number(e.target.value) || null;
                        setBusy(true);
                        setError("");
                        setTripPrompt(undefined);
                        try {
                          if (vehicle) {
                            const status = await preflight(item.id, vehicle);
                            if (!status.can_use) {
                              setTripPrompt({ vehicle, status });
                              setTripReason("");
                              return;
                            }
                          }
                          onChanged(
                            await send(
                              `/api/appointments/${item.id}/use_vehicle/`,
                              {
                                version: item.version,
                                vehicle,
                              },
                            ),
                          );
                        } catch (err) {
                          setError((err as Error).message);
                        } finally {
                          setBusy(false);
                        }
                      }}
                    >
                      <option value="">Sem veículo da empresa</option>
                      {vehicles
                        .filter((v) => v.active)
                        .map((v) => (
                          <option key={v.id} value={v.id}>
                            {v.name} · {v.plate}
                            {v.notes ? ` — ${v.notes}` : ""}
                          </option>
                        ))}
                    </select>
                  </Field>
                )}
                {tripPrompt && <section className="notice" aria-label="Autorização de carro">
                  <strong>Autorização de carro</strong>
                  <p>{tripPrompt.status.distance == null ? "A distância ainda não foi confirmada." : `O endereço fica a ${tripPrompt.status.distance} m da empresa.`}</p>
                  {tripPrompt.status.state === "pending" ? <p>Aguardando a decisão da gerência.</p> : <>
                    {tripPrompt.status.state === "denied" && <p>Motivo da negativa: {tripPrompt.status.reason}</p>}
                    <Field label="Motivo para usar o carro"><textarea rows={2} value={tripReason} maxLength={1000} onChange={(e) => setTripReason(e.target.value)} /></Field>
                  </>}
                  <div className="detail-actions">
                    <button type="button" className="button secondary compact" onClick={() => setTripPrompt(undefined)}>Voltar</button>
                    {tripPrompt.target && <button type="button" className="button secondary compact" disabled={busy} onClick={() => {
                      const target = tripPrompt.target;
                      setTripPrompt(undefined);
                      if (target) void transition(target, true);
                    }}>Iniciar sem carro</button>}
                    {tripPrompt.status.state !== "pending" && <button type="button" className="button primary compact" disabled={busy || !tripReason.trim()}
                      onClick={async () => {
                        setBusy(true);
                        setError("");
                        try {
                          const status = await requestTrip(item.id, tripPrompt.vehicle, tripReason);
                          setTripPrompt({ ...tripPrompt, status });
                        } catch (err) { setError((err as Error).message); }
                        finally { setBusy(false); }
                      }}>Solicitar carro</button>}
                  </div>
                </section>}
                <div className="execution-steps">
                  <span className={item.travel_started_at ? "done" : ""}>
                    1 · Deslocamento
                  </span>
                  <span className={item.work_started_at ? "done" : ""}>
                    2 · Atendimento
                  </span>
                  <span>3 · Conclusão</span>
                </div>
                <button className="text-button" onClick={locate}>
                  <MapPin size={16} />
                  {tracking
                    ? "Atualizar localização"
                    : "Compartilhar localização"}
                </button>
                <p className="muted">
                  {gpsMessage ||
                    "Nenhuma posição capturada. O GPS depende da autorização do dispositivo."}
                </p>
                <div className="detail-actions">
                  {["traveling", "working"].includes(item.status) && (
                    <button
                      className="button secondary"
                      disabled={busy}
                      onClick={() => transition("paused")}
                    >
                      Pausar
                    </button>
                  )}
                  {item.status === "paused" && (
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() => transition(item.paused_from)}
                    >
                      Retomar
                    </button>
                  )}
                  {item.status === "scheduled" && (
                    <button
                      className="button secondary"
                      disabled={busy}
                      onClick={() => transition("traveling")}
                    >
                      <Navigation size={16} />
                      Iniciar deslocamento
                    </button>
                  )}
                  {["scheduled", "traveling"].includes(item.status) && (
                    <button
                      className="button primary"
                      disabled={busy}
                      onClick={() => transition("working")}
                    >
                      <Play size={16} />
                      Iniciar atendimento
                    </button>
                  )}
                  {item.status === "working" && (
                    <button
                      className="button primary"
                      onClick={() => setClosing(!closing)}
                    >
                      <CheckCircle2 size={17} />
                      Concluir atendimento
                    </button>
                  )}
                </div>
                {closing && (
                  <form
                    onSubmit={(e) => {
                      e.preventDefault();
                      transition("completed");
                    }}
                    className="closure-form"
                  >
                    <ExecutionPhotos
                      item={item}
                      onUpdated={onChanged}
                      onPending={setPhotosPending}
                    />
                    <Field label="Serviço realizado">
                      <textarea
                        required
                        minLength={5}
                        rows={4}
                        value={resolution}
                        onChange={(e) => setResolution(e.target.value)}
                      />
                    </Field>
                    <Field
                      label="Observações internas / problemas / atrasos"
                      hint="Não aparecem na ordem de serviço do cliente."
                    >
                      <textarea
                        rows={3}
                        value={internalNotes}
                        onChange={(e) => setInternalNotes(e.target.value)}
                      />
                    </Field>
                    <Field label="Nome de quem recebeu o serviço">
                      <input
                        required
                        value={recipient}
                        onChange={(e) => setRecipient(e.target.value)}
                        placeholder="Pode ser outra pessoa, não precisa ser o titular"
                      />
                    </Field>
                    <div className="form-grid">
                      <Field label="Tipo de documento">
                        <select
                          value={docType}
                          onChange={(e) => setDocType(e.target.value)}
                        >
                          <option>CPF</option>
                          <option>RG</option>
                          <option>CNPJ</option>
                        </select>
                      </Field>
                      <Field
                        label="Documento do recebedor"
                        hint={
                          item.completion_requirements
                            ?.require_recipient_document === false
                            ? "Opcional"
                            : "Obrigatório"
                        }
                      >
                        <input
                          required={
                            item.completion_requirements
                              ?.require_recipient_document ?? true
                          }
                          value={document}
                          onChange={(e) => setDocument(e.target.value)}
                        />
                      </Field>
                    </div>
                    <p className="muted">
                      Fotos necessárias:{" "}
                      {item.completion_requirements?.minimum_photos ?? 1}.
                      Adicione-as na aba Anexos antes de concluir.
                      {item.completion_requirements?.require_before_photo &&
                        " É necessária pelo menos uma foto de antes e uma de depois; fotos do agendamento não substituem essas evidências."}
                    </p>
                    {(item.completion_requirements?.checklist || []).map(
                      (check) => (
                        <Field
                          label={
                            check.label +
                            (check.required ? " (obrigatório)" : "")
                          }
                          key={check.id}
                        >
                          <select
                            required
                            value={
                              check.id in checklistAnswers
                                ? String(checklistAnswers[check.id])
                                : ""
                            }
                            onChange={(e) =>
                              setChecklistAnswers({
                                ...checklistAnswers,
                                [check.id]: e.target.value === "true",
                              })
                            }
                          >
                            <option value="">Selecione</option>
                            <option value="true">Sim</option>
                            <option value="false">Não</option>
                          </select>
                        </Field>
                      ),
                    )}
                    <Signature onChange={setSignature} />
                    <p className="muted">
                      A conclusão preserva a assinatura, os horários e as
                      evidências.
                    </p>
                    <button
                      className="button primary"
                      disabled={busy || photosPending}
                    >
                      {busy ? "Salvando…" : "Confirmar conclusão"}
                    </button>
                  </form>
                )}
              </section>
            )}
            {!(own && user.capabilities.execute_appointments && !finished) && <p className="muted">Situação atual · {statusLabels[item.status] || item.status}</p>}
          </>
        )}
        {tab === "attachments" && (
          <>
            {!!item.pending_attachment_count && (
              <p role="status" className="form-note">
                {item.pending_attachment_count} foto(s) guardada(s) no celular
                do técnico, aguardando envio. As ordens de serviço do cliente e
                interna por e-mail aguardam todas as fotos.
              </p>
            )}
            {((user.capabilities.add_attachments && !finished) ||
              (item.status === "completed" &&
                user.capabilities.edit_completed_appointments)) && (
              <div className="attachments-upload">
                <p className="muted">Fotos do agendamento / referência</p>
                <PhotoDrop
                  busy={busy}
                  label="Adicionar fotos de referência"
                  onError={setError}
                  onFiles={(selected) =>
                    setPendingFiles((current) => [...current, ...selected])
                  }
                />
              </div>
            )}
            {pendingFiles.map((file, index) => (
              <div className="pending-file" key={index}>
                <PendingPhoto
                  file={file}
                  index={index}
                  caption={captions.get(file) || ""}
                  onCaption={(value) =>
                    setCaptions(new Map(captions).set(file, value))
                  }
                />
                <button
                  className="icon-button"
                  disabled={busy}
                  aria-label={`Cancelar envio ${index + 1}`}
                  onClick={() =>
                    setPendingFiles((current) =>
                      current.filter((pending) => pending !== file),
                    )
                  }
                >
                  <Trash2 size={16} />
                </button>
              </div>
            ))}
            {!!pendingFiles.length && (
              <button
                className="button primary"
                disabled={busy}
                onClick={() => void upload(pendingFiles)}
              >
                {busy ? "Enviando…" : "Enviar anexos selecionados"}
              </button>
            )}
            <AppointmentPhotoGallery
              key={item.id}
              appointmentId={item.id}
              attachments={attachments}
              onAttachmentsChange={setAttachments}
              onChanged={onChanged}
              busy={busy}
              onBusyChange={setBusy}
            />
          </>
        )}
        {tab === "history" && (
          <AppointmentHistory
            key={`${item.id}:${item.version}`}
            item={item}
            canAudit={!!user.capabilities.view_reports}
          />
        )}
      </div>
    </Panel>
  );
}
