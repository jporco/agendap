import { MonitorAccount } from "./MonitorAccount";
import { EasterEgg } from "../arcade/EasterEgg";
import { usePositionPreference } from "../positionPreference";
import { CalendarDays } from "lucide-react";
import { MonitorCalendar } from "./MonitorCalendar";
import { canUse } from "../viewOnly";
import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { Moon, Sun, Users, Volume1, Volume2, VolumeX } from "lucide-react";
import { dateKey, setCsrf, time } from "../api";
import { holidayOnDay } from "../holidays";
import "../team/holidays.css";
import { monitorEmptyDay } from "./emptyDay";
import { readPreference, writePreference } from "../preferences";
import {
  fullDayAbsent,
  ReservationDialog,
  ReserveDialog,
  type CalendarBlocks,
  type Reservation,
} from "../calendarBlocks";
import { arrowChangesDay, dayFromArrow } from "../dayKeys";
import type { Appointment, Boot, User } from "../types";
import { MonitorAuthError, monitorApi, retainSnapshot } from "./api";
import {
  clientLine,
  clockRange,
  jobText,
  shownJobs,
  followToday,
  moodCues,
  wallHeading,
  wallTechnicians,
  type HeaderMood,
  type WallJob,
} from "./board";
import {
  changedIds,
  freshCompletions,
  freshEntrants,
  freshStatusHits,
  splitLeaving,
} from "./changes";
import type { CheerBurst, MonthStat, StatusBurst } from "./MonitorBoard";
import {
  applyVolume,
  nextVolume,
  playCue,
  readVolume,
  resumeAudio,
  volumeLabel,
  bindVolume,
  type VolumeStep,
} from "./sound";
import { MonitorBoard } from "./MonitorBoard";
import { MonitorAlertPanel } from "./MonitorAlertPanel";
import { MonitorOperationsRail, useMonitorOperationalAlerts } from "./MonitorOperationalAlerts";
import { MonitorLogin } from "./MonitorLogin";
import { MonitorHolidayChip } from "./MonitorHolidayChip";
import { MonitorWeather } from "./MonitorWeather";
import {
  AvailableMonitorCars,
  MonitorCarDetail,
  useMonitorFleet,
} from "./MonitorFleet";
import "./monitor.css";
import { NoticeStack, useDispatchNotices } from "../dispatchNotices";
import { TeamMessageAlerts } from "../teamMessageAlerts";
import { MonitorActivity, type AgendaActivity } from "./MonitorActivity";
import type { BookingDraft } from "../operations";
import { displayInterval } from "../displayInterval";
import {
  useAgendaLock,
  AgendaLockBanner,
  AgendaLockDialogs,
} from "../agendaLock";

const legend = [
  ["#ee962c", "Em deslocamento"],
  ["#38bdf8", "Em atendimento"],
  ["#ef5350", "Atrasado"],
  ["#9caab9", "Concluído"],
];

function wallClock(now: number) {
  return new Intl.DateTimeFormat("en-GB", {
    timeZone: "America/Sao_Paulo",
    hour: "2-digit",
    minute: "2-digit",
    hourCycle: "h23",
  }).format(new Date(now));
}

function toJob(row: Appointment, planned = false): WallJob[] {
  const shown = displayInterval(row, planned);
  const who = clientLine(row.client_code, row.client_name);
  const ids = [row.technician, ...(row.partner_ids || [])].filter(
    (id, index, all) => all.indexOf(id) === index,
  );
  return ids.map((technician) => ({
    id: row.id,
    technician,
    status: row.status,
    starts_at: shown.starts_at,
    ends_at: shown.ends_at,
    work_started_at: row.work_started_at,
    completed_at: row.completed_at,
    paused_from: row.paused_from,
    who,
    when: clockRange(time(shown.starts_at), time(shown.ends_at)),
    text: jobText(time(row.starts_at), row.client_code, row.client_name),
    shared: ids.length > 1,
  }));
}

export default function MonitorPage() {
  const [user, setUser] = useState<User | null>(null);
  const positionPreference = usePositionPreference(user?.id ?? null);
  const plannedRef = useRef(positionPreference.planned);
  plannedRef.current = positionPreference.planned;
  const agendaLock = useAgendaLock(user, monitorApi);
  const notices = useDispatchNotices(
    !!user?.capabilities?.receive_dispatch_notices && !user?.read_only,
    monitorApi,
  );
  const [ready, setReady] = useState(false);
  const [boot, setBoot] = useState<Boot | null>(null);
  const [activity, setActivity] = useState<AgendaActivity[]>([]);
  const [drafts, setDrafts] = useState<BookingDraft[]>([]);
  const [jobs, setJobs] = useState<WallJob[]>([]);
  const [rows, setRows] = useState<Appointment[]>([]);
  const [blocks, setBlocks] = useState<CalendarBlocks>({
    reservations: [],
    absences: [],
    holidays: [],
  });
  const fleet = useMonitorFleet(
    user?.id,
    !!user?.capabilities.fleet_view && !!boot?.company.fleet_enabled,
  );
  const [vehicleId, setVehicleId] = useState<number | null>(null);
  const selectedVehicle =
    fleet.phase === "ready"
      ? fleet.vehicles.find((car) => car.id === vehicleId)
      : undefined;
  useEffect(() => {
    if (
      fleet.phase === "disabled" ||
      fleet.phase === "error" ||
      (fleet.phase === "ready" &&
        !fleet.vehicles.some((car) => car.id === vehicleId))
    )
      setVehicleId(null);
  }, [fleet, vehicleId]);
  const initial = dateKey(new Date());
  const dayRef = useRef(initial);
  const [day, setDay] = useState(initial);
  const canViewOperationalAlerts = canUse(user, "view_agenda") && canUse(user, "view_dispatch_notices");
  const operational = useMonitorOperationalAlerts(canViewOperationalAlerts ? user?.id : undefined, day);
  const alert = operational.selection;
  const [alertFeedback, setAlertFeedback] = useState("");
  useEffect(() => {
    if (!alertFeedback) return;
    const timer = window.setTimeout(() => setAlertFeedback(""), 4500);
    return () => window.clearTimeout(timer);
  }, [alertFeedback]);
  const [draft, setDraft] = useState(initial);
  const [editing, setEditing] = useState(false);
  const [calendarOpen, setCalendarOpen] = useState(false);
  const [ghosts, setGhosts] = useState<(WallJob & { cancelled: boolean })[]>(
    [],
  );
  const [changed, setChanged] = useState<number[]>([]);
  const [entering, setEntering] = useState<number[]>([]);
  const [now, setNow] = useState(Date.now());
  const [stale, setStale] = useState(false);
  const [reserve, setReserve] = useState<{
    technician: number;
    date: string;
  } | null>(null);
  const [held, setHeld] = useState<Reservation | null>(null);
  const storedTheme = readPreference("agenda-monitor-theme");
  const [theme, setTheme] = useState<"dark" | "light">(
    storedTheme === "light" ? "light" : "dark",
  );
  const [showExtras, setShowExtras] = useState(false);
  const [volume, setVolume] = useState<VolumeStep>(() => {
    const step = readVolume();
    bindVolume(step);
    return step;
  });
  const [cheers, setCheers] = useState<CheerBurst[]>([]);
  const [statusBursts, setStatusBursts] = useState<StatusBurst[]>([]);
  const [monthStats, setMonthStats] = useState<Record<number, MonthStat>>({});
  const [monthBump, setMonthBump] = useState<Record<number, number>>({});
  const previous = useRef<WallJob[]>([]);
  const calendarSnapshot = useRef<{
    rows: Appointment[];
    jobs: WallJob[];
    planned: boolean;
  }>(null);
  const monthRequest = useRef<number | null>(null);
  const dayRevision = useRef(0);
  const hasBaseline = useRef(false);
  const moods = useRef<Map<number, HeaderMood> | null>(null);
  const todayRef = useRef(initial);
  const choose = useCallback((next: string) => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(next) || next === dayRef.current) return;
    dayRef.current = next;
    dayRevision.current += 1;
    previous.current = [];
    hasBaseline.current = false;
    moods.current = null;
    setJobs([]);
    setRows([]);
    setBlocks({ reservations: [], absences: [], holidays: [] });
    setGhosts([]);
    setChanged([]);
    setEntering([]);
    setCheers([]);
    setStatusBursts([]);
    setDay(next);
    setDraft(next);
  }, []);
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
    document.title = ".Com Informática · Monitor";
  }, [theme]);
  useEffect(() => {
    const next = dateKey(new Date(now));
    const viewing = followToday(dayRef.current, todayRef.current, next);
    todayRef.current = next;
    if (viewing !== dayRef.current) choose(viewing);
  }, [now, choose]);
  function pickTheme(next: "dark" | "light") {
    setTheme(next);
    writePreference("agenda-monitor-theme", next);
  }
  useEffect(() => {
    monitorApi<{ csrf: string; user: User | null }>("/api/session/")
      .then(async (session) => {
        setCsrf(session.csrf);
        setUser(session.user);
        if (session.user)
          await monitorApi("/api/monitor/stay/", { method: "POST" }).catch(
            () => {},
          );
      })
      .catch(() => setUser(null))
      .finally(() => setReady(true));
  }, []);
  const load = useCallback(async (signal?: AbortSignal) => {
    const current = dayRef.current;
    const revision = dayRevision.current;
    const planned = plannedRef.current;
    const start = new Date(`${current}T00:00:00`);
    const end = new Date(start);
    end.setDate(end.getDate() + 1);
    const query = `start=${dateKey(start)}&end=${dateKey(end)}${planned ? "" : "&layout=actual"}`;
    const [nextBoot, rows, nextBlocks, nextActivity, nextDrafts] =
      await Promise.all([
        monitorApi<Boot>("/api/bootstrap/", { signal }),
        monitorApi<Appointment[]>(
          `/api/appointments/?${query}&presentation=calendar`,
          { signal },
        ),
        monitorApi<CalendarBlocks>(`/api/calendar-blocks/?${query}`, {
          signal,
        }),
        monitorApi<AgendaActivity[]>("/api/agenda-activity/", { signal }).catch(
          () => null,
        ),
        monitorApi<BookingDraft[]>("/api/booking-drafts/", { signal }).catch(
          () => null,
        ),
      ]);
    if (
      signal?.aborted ||
      dayRevision.current !== revision ||
      plannedRef.current !== planned
    )
      return;
    const old = calendarSnapshot.current;
    const stableRows = old ? retainSnapshot(old.rows, rows) : rows;
    const incoming =
      old && old.rows === stableRows && old.planned === planned
        ? old.jobs
        : stableRows.flatMap((row) => toJob(row, planned));
    calendarSnapshot.current = { rows: stableRows, jobs: incoming, planned };
    const techIds = nextBoot.directory
      .filter((tech) => tech.is_technician)
      .map((tech) => tech.id);
    const shift = moodCues(moods.current, incoming, techIds, Date.now());
    if (moods.current)
      shift.cues.forEach((cue, index) => {
        if (cue === "idle") return;
        window.setTimeout(() => playCue(cue), index * 90);
      });
    moods.current = shift.next;
    const hits = freshStatusHits(previous.current, incoming, [
      "traveling",
      "working",
    ]);
    if (hits.length) {
      const token = Date.now();
      const burst: StatusBurst[] = hits.map((row, index) => ({
        jobId: row.id,
        technician: row.technician,
        token: token + index,
        kind: row.status === "traveling" ? "travel" : "visit",
      }));
      setStatusBursts((list) => [...list, ...burst]);
      window.setTimeout(() => {
        const tokens = new Set(burst.map((item) => item.token));
        setStatusBursts((list) =>
          list.filter((item) => !tokens.has(item.token)),
        );
      }, 1600);
    }
    const done = freshCompletions(previous.current, incoming);
    if (done.length) {
      const token = Date.now();
      const burst: CheerBurst[] = done.map((row, index) => ({
        technician: row.technician,
        jobId: row.id,
        token: token + index,
      }));
      setCheers((list) => [...list, ...burst]);
      setMonthBump((current) => {
        const next = { ...current };
        for (const row of done) {
          next[row.technician] = (next[row.technician] || 0) + 1;
        }
        return next;
      });
      burst.forEach((item, index) => {
        window.setTimeout(() => playCue("done"), index * 90);
      });
      window.setTimeout(() => {
        const tokens = new Set(burst.map((item) => item.token));
        setCheers((list) => list.filter((item) => !tokens.has(item.token)));
      }, 2300);
    }
    const motion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    if (!motion && previous.current.length) {
      const leaving = splitLeaving(previous.current, incoming);
      const extras = [
        ...leaving.cancelled.map((row) => ({ ...row, cancelled: true })),
        ...leaving.gone.map((row) => ({ ...row, cancelled: false })),
      ];
      if (extras.length) {
        const ids = new Set(extras.map((row) => row.id));
        setGhosts((list) => [
          ...list.filter((row) => !ids.has(row.id)),
          ...extras,
        ]);
        window.setTimeout(
          () => setGhosts((list) => list.filter((row) => !ids.has(row.id))),
          700,
        );
      }
      const changes = changedIds(previous.current, incoming);
      if (changes.length) setChanged(changes);
    }
    if (hasBaseline.current) {
      const entrants = freshEntrants(previous.current, incoming, true);
      if (entrants.length) setEntering(entrants);
    }
    hasBaseline.current = true;
    previous.current = incoming.filter((row) => row.status !== "cancelled");
    setBoot((current) => retainSnapshot(current, nextBoot));
    setUser((current) => retainSnapshot(current, nextBoot.user));
    setJobs(incoming);
    setRows(stableRows);
    setBlocks((current) => retainSnapshot(current, nextBlocks));
    if (nextActivity)
      setActivity((current) => retainSnapshot(current, nextActivity));
    if (nextDrafts) setDrafts((current) => retainSnapshot(current, nextDrafts));
    setNow(Date.now());
    setStale(false);
    const requestedAt = Date.now();
    if (
      done.length ||
      monthRequest.current === null ||
      requestedAt - monthRequest.current >= 60_000
    ) {
      monthRequest.current = requestedAt;
      void monitorApi<{ technicians: Record<number, MonthStat> }>(
        "/api/monitor/month-stats/",
        { signal },
      )
        .then(({ technicians }) => {
          if (signal?.aborted || monthRequest.current !== requestedAt) return;
          const mapped = Object.fromEntries(
            Object.entries(technicians || {}).map(([id, row]) => [
              id,
              { count: row.count, total: String(row.total ?? "0") },
            ]),
          );
          setMonthStats((current) => retainSnapshot(current, mapped));
        })
        .catch(() => {
          if (monthRequest.current === requestedAt) monthRequest.current = null;
        });
    }
  }, []);
  useEffect(() => {
    if (!user?.capabilities.view_agenda) return;
    moods.current = null;
    const request = new AbortController();
    let busy = false;
    const tick = () => {
      if (busy || document.hidden) return;
      busy = true;
      load(request.signal)
        .catch((error) => {
          if (request.signal.aborted) return;
          if (error instanceof MonitorAuthError) setUser(null);
          else setStale(true);
        })
        .finally(() => {
          busy = false;
        });
    };
    tick();
    const poll = window.setInterval(tick, 6500);
    const clock = window.setInterval(() => setNow(Date.now()), 30_000);
    document.addEventListener("visibilitychange", tick);
    return () => {
      request.abort();
      document.removeEventListener("visibilitychange", tick);
      window.clearInterval(poll);
      window.clearInterval(clock);
    };
  }, [user?.id, day, load, positionPreference.planned]);
  useEffect(() => {
    const unlock = () => resumeAudio();
    window.addEventListener("pointerdown", unlock);
    window.addEventListener("keydown", unlock);
    return () => {
      window.removeEventListener("pointerdown", unlock);
      window.removeEventListener("keydown", unlock);
    };
  }, []);
  useEffect(() => {
    if (!user) return;
    const onKey = (event: KeyboardEvent) => {
      if (!arrowChangesDay(event)) return;
      event.preventDefault();
      choose(dayFromArrow(event.key, dayRef.current));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [user, choose]);
  useEffect(() => {
    if (!changed.length) return;
    const timer = window.setTimeout(() => setChanged([]), 1000);
    return () => window.clearTimeout(timer);
  }, [changed]);
  useEffect(() => {
    if (!entering.length) return;
    const timer = window.setTimeout(() => setEntering([]), 1250);
    return () => window.clearTimeout(timer);
  }, [entering]);
  async function leave() {
    try {
      await monitorApi("/api/monitor/logout/", { method: "POST" });
    } catch {
      /* cookie clear is server-side; local screen still returns to login */
    }
    setUser(null);
    setBoot(null);
    setJobs([]);
    setRows([]);
    setActivity([]);
    setDrafts([]);
  }
  const can = (key: string) => canUse(user, key);
  const availabilityNow = Math.floor(now / 60_000) * 60_000;
  const technicians = useMemo(
    () =>
      wallTechnicians(
        boot?.directory || [],
        jobs,
        blocks.reservations,
        () => false,
        can("view_extra_technicians"),
        can("view_team"),
        user?.id || 0,
        showExtras,
        availabilityNow,
      ),
    [
      boot?.directory,
      jobs,
      blocks.reservations,
      user,
      showExtras,
      availabilityNow,
    ],
  );
  const visible = useMemo(
    () => shownJobs(jobs, technicians),
    [jobs, technicians],
  );
  const visibleGhosts = useMemo(
    () =>
      ghosts.filter((row) =>
        technicians.some((tech) => tech.id === row.technician),
      ),
    [ghosts, technicians],
  );
  const today = dateKey(new Date(now));
  const clockText = wallClock(now);
  return (
    <main className="monitor-wall">
      {user && <EasterEgg key={user.id} monitor readOnly={user.read_only} />}
      {!ready ? null : !user ? (
        <MonitorLogin onEnter={setUser} />
      ) : !can("view_agenda") ? (
        <section className="settings-form">
          <p>Esta conta não tem acesso à agenda.</p>
          <MonitorAccount onLeave={leave} />
        </section>
      ) : (
        <>
          {calendarOpen && (
            <MonitorCalendar
              day={day}
              user={user.id}
              onClose={() => setCalendarOpen(false)}
              onSelect={(date) => {
                choose(date);
                setCalendarOpen(false);
              }}
            />
          )}
          <header className="monitor-top">
            <div className="monitor-heading">
              <MonitorWeather user={user.id} />
              <div className="monitor-day-block">
                <h1>{wallHeading(day, today)}</h1>
                {(() => {
                  const tip = holidayOnDay(blocks.holidays, day);
                  const busy = jobs.some(
                    (job) =>
                      job.status !== "cancelled" &&
                      dateKey(new Date(job.starts_at)) === day,
                  );
                  if (!tip || !busy) return null;
                  return <MonitorHolidayChip name={tip.name} />;
                })()}
              </div>
              <AvailableMonitorCars feed={fleet} onOpen={setVehicleId} />
            </div>
            <div className="monitor-tools">
              <button
                type="button"
                aria-label="Dia anterior"
                onClick={() => choose(dayFromArrow("ArrowLeft", day))}
              >
                ‹
              </button>
              <button
                type="button"
                className={`position-toggle${!positionPreference.planned ? " is-on" : ""}`}
                aria-label="Manter posições originalmente agendadas"
                aria-pressed={positionPreference.planned}
                title={
                  positionPreference.planned
                    ? "E desligado · posições originalmente agendadas"
                    : "E ligado · posições conforme execução"
                }
                onClick={() => {
                  previous.current = [];
                  hasBaseline.current = false;
                  setGhosts([]);
                  setEntering([]);
                  positionPreference.toggle();
                }}
              >
                E
              </button>
              <button
                type="button"
                aria-label="Abrir calendário de disponibilidade"
                title="Calendário e horários livres"
                onClick={() => setCalendarOpen(true)}
              >
                <CalendarDays size={16} />
              </button>
              <input
                aria-label="Data"
                value={editing ? draft : day.split("-").reverse().join("/")}
                inputMode="numeric"
                placeholder="dd/mm/aaaa"
                maxLength={10}
                onFocus={() => {
                  setDraft(day.split("-").reverse().join("/"));
                  setEditing(true);
                }}
                onChange={(event) => setDraft(event.target.value)}
                onBlur={(event) => {
                  setEditing(false);
                  const value = event.currentTarget.value;
                  if (/^\d{2}\/\d{2}\/\d{4}$/.test(value)) {
                    const next = value.split("/").reverse().join("-");
                    const parsed = new Date(next + "T12:00:00");
                    if (
                      !Number.isNaN(parsed.getTime()) &&
                      dateKey(parsed) === next
                    )
                      choose(next);
                  }
                }}
                onKeyDown={(event) => {
                  if (event.key === "Enter") {
                    event.currentTarget.blur();
                  }
                }}
              />
              <button
                type="button"
                aria-label="Próximo dia"
                onClick={() => choose(dayFromArrow("ArrowRight", day))}
              >
                ›
              </button>
              {day !== today && (
                <button
                  type="button"
                  className="monitor-today"
                  onClick={() => choose(today)}
                >
                  Hoje
                </button>
              )}
            </div>
            <time className="monitor-clock" dateTime={clockText}>
              {clockText}
            </time>
            <div className="monitor-corner">
              {can("view_extra_technicians") && (
                <button
                  type="button"
                  className={showExtras ? "is-on" : ""}
                  aria-label={
                    showExtras
                      ? "Ocultar técnicos extras"
                      : "Ver técnicos extras"
                  }
                  aria-pressed={showExtras}
                  onClick={() => setShowExtras((open) => !open)}
                >
                  <Users size={14} />
                </button>
              )}
              <button
                type="button"
                aria-label={volumeLabel[volume]}
                onClick={() => {
                  const next = nextVolume(volume);
                  setVolume(next);
                  applyVolume(next);
                }}
              >
                {volume === "off" ? (
                  <VolumeX size={14} />
                ) : volume === "low" ? (
                  <Volume1 size={14} />
                ) : (
                  <Volume2 size={14} />
                )}
              </button>
              <button
                type="button"
                aria-label={theme === "dark" ? "Tema claro" : "Tema escuro"}
                onClick={() => pickTheme(theme === "dark" ? "light" : "dark")}
              >
                {theme === "dark" ? <Moon size={14} /> : <Sun size={14} />}
              </button>
              <MonitorAccount onLeave={leave} />
            </div>
          </header>
          <AgendaLockBanner lock={agendaLock} />
          {(() => {
            const tip = holidayOnDay(blocks.holidays, day);
            const dayBusy = jobs.some(
              (job) => job.status !== "cancelled" && dateKey(new Date(job.starts_at)) === day,
            );
            const empty = monitorEmptyDay(day, tip?.name, dayBusy, [
              ...rows.filter((row) => row.status !== "cancelled"),
              ...blocks.reservations, ...blocks.absences,
            ]);
            const onBoard = (technician: number) =>
              !empty && technicians.some((tech) => tech.id === technician);
            const otherNotices = notices.rows.filter((row) => !onBoard(row.technician));
            const otherVehicles = operational.vehicles.filter((row) => !onBoard(row.technician));
            return (
              <div className="monitor-workspace">
                {empty ? (
                  <div className="monitor-holiday-empty">
                    <p className="holiday-banner" role="status">
                      <strong className="holiday-glow">{empty === "holiday" ? `Feriado · ${tip?.name}` : "Domingo"}</strong>
                      <span className="muted"> · sem expediente</span>
                    </p>
                  </div>
                ) : (
                  <MonitorBoard
                    notices={notices}
                    operational={operational}
                    day={day}
                    hours={boot?.company}
                    technicians={technicians}
                    jobs={visible}
                    plannedPositions={positionPreference.planned}
                    appointments={rows}
                    previewEnabled={can("view_appointments")}
                    reservations={blocks.reservations}
                    absences={blocks.absences}
                    ghosts={visibleGhosts}
                    changed={changed}
                    entering={entering}
                    now={now}
                    canReserve={
                      can("reserve_slots") && !agendaLock.blocked(`${day}T00:00:00`)
                    }
                    cheers={cheers}
                    statusBursts={statusBursts}
                    monthStats={monthStats}
                    monthBump={monthBump}
                    vehicles={fleet.vehicles}
                    onVehicle={setVehicleId}
                    onReserve={(at, technician) =>
                      setReserve({ date: at, technician })
                    }
                    onReservation={setHeld}
                  />
                )}
                <MonitorOperationsRail feed={operational} vehicles={otherVehicles} extraCount={otherNotices.length}>
                  {otherNotices.length > 0 && <NoticeStack feed={{ ...notices, rows: otherNotices }} />}
                </MonitorOperationsRail>
              </div>
            );
          })()}
          <TeamMessageAlerts
            key={user?.id}
            enabled={can("receive_dispatch_notices")}
            monitor
            fetcher={monitorApi}
          />
          <footer className="monitor-legend">
            {legend.map(([color, label]) => (
              <span key={label}>
                <i style={{ background: color }} />
                {label}
              </span>
            ))}
            {stale && <span className="monitor-stale">atualização: falha</span>}
            <MonitorActivity rows={activity} drafts={drafts} now={now} />
          </footer>
          {selectedVehicle && (
            <MonitorCarDetail
              car={selectedVehicle}
              onClose={() => setVehicleId(null)}
            />
          )}
          {reserve &&
            boot?.directory.find((tech) => tech.id === reserve.technician) && (
              <ReserveDialog
                seed={{
                  date: reserve.date,
                  technician: boot.directory.find(
                    (tech) => tech.id === reserve.technician,
                  )!,
                }}
                hours={boot.company}
                onClose={() => setReserve(null)}
                onSaved={() => {
                  setReserve(null);
                  void load();
                }}
              />
            )}
          {held && (
            <ReservationDialog
              row={held}
              canCreate={false}
              canReserve={
                can("reserve_slots") &&
                !agendaLock.blocked(held.starts_at, held.ends_at)
              }
              onBook={() => setHeld(null)}
              onClose={() => setHeld(null)}
              onReleased={() => {
                setHeld(null);
                void load();
              }}
            />
          )}
          {alert && (
            <MonitorAlertPanel
              key={alert.kind === "vehicle" ? alert.id : alert.kind === "vehicles" ? "vehicles" : alert.key}
              feed={operational}
              selection={alert}
              canDecide={can("decide_vehicle_distance_requests")}
              canAck={can("ack_vehicle_distance_requests")}
              canOpen={can("view_appointments")}
              canSuggest={can("create_appointments")}
              onFeedback={setAlertFeedback}
            />
          )}
          {alertFeedback && <p className="monitor-alert-toast" role="status">{alertFeedback}</p>}
          <AgendaLockDialogs lock={agendaLock} />
        </>
      )}
    </main>
  );
}
