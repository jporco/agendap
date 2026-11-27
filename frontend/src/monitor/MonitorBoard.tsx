import { DollarSign, Paperclip } from "lucide-react";
import { MonitorVehicleNotices, type MonitorOperationalFeed } from "./MonitorOperationalAlerts";
import { fitMonitor, monitorColumns } from "./fit";
import { QuotaBadge } from "../serviceQuotas";
import {
  Fragment,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { AppointmentPreview } from "../appointmentPreview";
import { FreeSlotLabel } from "../slotTime";
import { SyncIndicator } from "../syncIndicator";
import { BusinessHoursBadge } from "../businessHours";
import type { Hours } from "../schedule";
import type { Appointment } from "../types";
import type { Absence, Reservation } from "../calendarBlocks";
import {
  headerMood,
  livePhase,
  showStatusDot,
  clientSize,
  nameSize,
  type WallJob,
  type WallTech,
} from "./board";
import { monitorItems } from "./slots";
import { MonitorReservation } from "./MonitorReservation";
import { AbsenceLabel } from "../team/AbsenceLabel";
import { time } from "../api";
import {
  displayInterval,
  hasScheduleShift,
  shiftedEndpoints,
} from "../displayInterval";
import "./bar.css";
import { CardSparks } from "./CardSparks";
import { CompletionTrail } from "./CompletionTrail";
import { MonthBadge } from "./MonthBadge";
import { MonitorCarButton, type MonitorCar } from "./MonitorFleet";
import { DispatchNoticeCard, type NoticeFeed } from "../dispatchNotices";

function MonitorPortrait({ path, name }: { path: string; name: string }) {
  const [src, setSrc] = useState<string>();
  useEffect(() => {
    const request = new AbortController();
    let url: string | undefined;
    void fetch(path, {
      headers: { "X-Agenda-Monitor": "1" },
      credentials: "same-origin",
      signal: request.signal,
    }).then((response) => {
      if (response.ok && response.headers.get("content-type")?.startsWith("image/"))
        return response.blob();
    }).then((image) => {
      if (image && !request.signal.aborted) {
        url = URL.createObjectURL(image);
        setSrc(url);
      }
    }).catch(() => {});
    return () => {
      request.abort();
      if (url) URL.revokeObjectURL(url);
    };
  }, [path]);
  if (!src) return null;
  return (
    <span className="monitor-portrait" tabIndex={0} aria-label={`Foto de ${name}`}>
      <img src={src} alt="" width={96} height={96} decoding="async" />
    </span>
  );
}

export type CheerBurst = {
  technician: number;
  token: number;
  jobId: number;
};
export type StatusBurst = {
  jobId: number;
  technician: number;
  token: number;
  kind: "travel" | "visit";
};
export type MonthStat = { count: number; total: string };

type Row = WallJob & { leaving?: boolean; cancelled?: boolean };

export function MonitorBoard({
  notices,
  operational,
  previewEnabled = true,
  plannedPositions = false,
  day,
  hours,
  technicians,
  jobs,
  appointments,
  reservations,
  absences,
  ghosts,
  changed,
  entering = [],
  now,
  canReserve,
  cheers,
  statusBursts = [],
  monthStats = {},
  monthBump = {},
  onReserve,
  onReservation,
  vehicles = [],
  onVehicle,
}: {
  plannedPositions?: boolean;
  vehicles?: MonitorCar[];
  onVehicle?: (id: number) => void;
  notices?: NoticeFeed;
  operational?: MonitorOperationalFeed;
  previewEnabled?: boolean;
  day: string;
  hours: Hours | null | undefined;
  technicians: WallTech[];
  jobs: WallJob[];
  appointments: Appointment[];
  reservations: Reservation[];
  absences: Absence[];
  ghosts: (WallJob & { cancelled: boolean })[];
  changed: number[];
  entering?: number[];
  now: number;
  canReserve: boolean;
  cheers: CheerBurst[];
  statusBursts?: StatusBurst[];
  monthStats?: Record<number, MonthStat>;
  monthBump?: Record<number, number>;
  onReserve: (at: string, technician: number) => void;
  onReservation: (row: Reservation) => void;
}) {
  const ref = useRef<HTMLDivElement>(null);
  const [box, setBox] = useState({ width: 0, height: 0 });
  const availabilityNow = Math.floor(now / 60000) * 60000;
  const columns = useMemo(
    () =>
      technicians.map((tech) => {
        const rows: Row[] = [
          ...jobs.filter((job) => job.technician === tech.id),
          ...ghosts
            .filter((job) => job.technician === tech.id)
            .map((job) => ({ ...job, leaving: true })),
        ].sort((a, b) => a.starts_at.localeCompare(b.starts_at) || a.id - b.id);
        const items = monitorItems(
          day,
          hours,
          rows.map((row) => ({
            ...row,
            ...displayInterval(
              appointments.find((a) => a.id === row.id) || row,
              plannedPositions,
            ),
          })),
          reservations.filter((row) => row.technician === tech.id),
          absences.filter((row) => row.technician === tech.id),
          availabilityNow,
        );
        return { tech, rows, items };
      }),
    [
      technicians,
      jobs,
      ghosts,
      reservations,
      absences,
      day,
      hours,
      appointments,
      plannedPositions,
      availabilityNow,
    ],
  );
  const perRow = monitorColumns(box.width, columns.length);
  const groups = useMemo(
    () =>
      Array.from({ length: Math.ceil(columns.length / perRow) }, (_, index) =>
        columns.slice(index * perRow, index * perRow + perRow),
      ),
    [columns, perRow],
  );
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    let frame = 0;
    const measure = () => {
      const width = node.clientWidth,
        height = node.clientHeight;
      setBox((current) =>
        current.width === width && current.height === height
          ? current
          : { width, height },
      );
    };
    measure();
    const observer = new ResizeObserver(() => {
      cancelAnimationFrame(frame);
      frame = requestAnimationFrame(measure);
    });
    observer.observe(node);
    return () => {
      cancelAnimationFrame(frame);
      observer.disconnect();
    };
  }, []);
  useLayoutEffect(() => {
    const node = ref.current;
    if (!node) return;
    fitMonitor(node, technicians.length > 5);
    let alive = true;
    if (document.fonts.status !== "loaded")
      void document.fonts.ready.then(() => {
        if (alive) fitMonitor(node, technicians.length > 5);
      });
    return () => {
      alive = false;
    };
  }, [groups, box, notices?.rows, operational?.vehicles, vehicles, technicians.length]);
  if (!technicians.length)
    return (
      <div className="monitor-cols" ref={ref}>
        <p className="monitor-empty">Nenhum técnico neste dia</p>
      </div>
    );
  return (
    <div
      className={`monitor-cols${technicians.length > 5 ? " has-many" : ""}`}
      ref={ref}
    >
      {groups.map((group) => (
        <div
          className="monitor-board-row"
          key={group.map((column) => column.tech.id).join("-")}
          style={
            {
              gridTemplateColumns: `repeat(${group.length},minmax(0,1fr))`,
              "--card-size": "30px",
              "--client-size": `${clientSize(box.width, group.length)}px`,
              "--appointment-size": `${Math.max(10, clientSize(box.width, group.length) - 1)}px`,
              "--name-size": `${nameSize(box.width, group.length)}px`,
            } as CSSProperties
          }
        >
          {group.map(({ tech, rows, items }) => {
            const mood = headerMood(
              rows.filter((job) => !job.leaving),
              now,
            );
            const vehicle = vehicles.find(
              (car) => car.holder?.user === tech.id,
            );
            const pops = cheers.filter((item) => item.technician === tech.id);
            const stat = monthStats[tech.id] || { count: 0, total: "0" };
            return (
              <section className="monitor-col" key={tech.id}>
                {notices && (
                  <div className="monitor-dispatch" aria-live="polite">
                    {notices.rows
                      .filter((row) => row.technician === tech.id)
                      .map((notice) => (
                        <DispatchNoticeCard
                          key={notice.id}
                          notice={notice}
                          feed={notices}
                        />
                      ))}
                  </div>
                )}
                <header
                  className={`monitor-tech is-${mood}${pops.length ? " is-cheer" : ""}`}
                >
                  <span className="monitor-fill" aria-hidden="true">
                    <span className="monitor-fill-glow" />
                  </span>
                  {mood === "idle" && !pops.length && (
                    <span className="monitor-zzz" aria-hidden="true">
                      <i>z</i>
                      <i>z</i>
                      <i>z</i>
                    </span>
                  )}
                  {pops.map((item) => (
                    <Fragment key={item.token}>
                      <span className="monitor-pop">+1</span>
                      <CardSparks
                        token={item.token}
                        kind="done"
                        jobId={item.jobId}
                      />
                      <CompletionTrail token={item.token} jobId={item.jobId} />
                    </Fragment>
                  ))}
                  <span className="monitor-tech-lead">
                    <MonthBadge
                      count={stat.count}
                      total={stat.total}
                      bump={monthBump[tech.id] || 0}
                    />
                  </span>
                  {vehicle && onVehicle && (
                    <MonitorCarButton
                      car={vehicle}
                      technician={tech.name}
                      onOpen={onVehicle}
                    />
                  )}
                  <strong className={vehicle ? "has-vehicle" : ""} title={tech.name} aria-label={tech.name}>
                    <span className="monitor-tech-name">{tech.name}</span>
                    <span className="monitor-tech-initial" aria-hidden="true">
                      {Array.from(tech.name.trim())[0]?.toLocaleUpperCase()}
                    </span>
                  </strong>
                  {tech.avatar_thumb_url && (
                    <MonitorPortrait key={tech.avatar_thumb_url} path={tech.avatar_thumb_url} name={tech.name} />
                  )}
                </header>
                {operational && (
                  <MonitorVehicleNotices rows={operational.vehicles.filter((row) => row.technician === tech.id)} feed={operational} />
                )}
                <div className="monitor-stack">
                  {items.length ? (
                    items.map((item, index) => {
                      if (item.kind === "lunch")
                        return (
                          <hr
                            className="monitor-lunch"
                            key={`lunch-${tech.id}-${index}`}
                          />
                        );
                      if (item.kind === "free")
                        return canReserve ? (
                          <button
                            type="button"
                            className="monitor-free"
                            key={item.at}
                            onClick={() => onReserve(item.at, tech.id)}
                          >
                            <span className="monitor-plus">+</span>
                            <FreeSlotLabel start={item.start} end={item.end} />
                          </button>
                        ) : (
                          <p className="monitor-free" key={item.at}>
                            <FreeSlotLabel start={item.start} end={item.end} />
                          </p>
                        );
                      if (item.kind === "reserved") {
                        const row = reservations.find(
                          (entry) => entry.id === item.id,
                        );
                        if (!row) return null;
                        return (
                          <MonitorReservation
                            key={`hold-${item.id}`}
                            row={row}
                            now={now}
                            onOpen={onReservation}
                          />
                        );
                      }
                      if (item.kind === "absence") {
                        const row = absences.find((a) => a.id === item.id);
                        if (!row) return null;
                        return (
                          <article
                            className={`monitor-absence is-${row.kind === "vacation" ? "vacation" : "leave"}`}
                            key={`absence-${item.id}`}
                          >
                            <AbsenceLabel row={row} />
                          </article>
                        );
                      }
                      const job = rows.find((entry) => entry.id === item.id);
                      if (!job) return null;
                      const phase = job.leaving ? "" : livePhase(job, now);
                      const full = appointments.find(
                        (entry) => entry.id === job.id,
                      );
                      const hasCharge = previewEnabled && Number(full?.billing?.charged_total ?? full?.billing?.total ?? full?.price ?? 0) > 0;
                      const pulses = statusBursts.filter(
                        (burst) => burst.jobId === job.id,
                      );
                      const card = (
                        <article
                          data-job-id={job.id}
                          className={[
                            "monitor-card",
                            "appointment",
                            `status-${job.status}`,
                            phase ? `live live-${phase}` : "",
                            job.leaving ? "is-leaving" : "",
                            job.cancelled ? "is-cancel" : "",
                            job.shared ? "is-shared" : "",
                            full?.sync_issues?.length ? "has-sync-issue" : "",
                            full && hasScheduleShift(full)
                              ? "has-schedule-shift"
                              : "",
                            full?.execution_mode
                              ? `execution-${full.execution_mode}`
                              : "",
                            changed.includes(job.id) ? "is-changed" : "",
                            entering.includes(job.id) ? "is-enter" : "",
                            pulses.length ? "is-pulse" : "",
                          ]
                            .filter(Boolean)
                            .join(" ")}
                        >
                          {pulses.map((burst) => (
                            <CardSparks
                              key={burst.token}
                              token={burst.token}
                              kind={burst.kind}
                              jobId={job.id}
                            />
                          ))}
                          <time>
                            <span
                              className={
                                full && shiftedEndpoints(full).start
                                  ? "time-shift"
                                  : undefined
                              }
                            >
                              {time(job.starts_at)}
                            </span>{" "}
                            ·{" "}
                            <span
                              className={
                                full && shiftedEndpoints(full).end
                                  ? "time-shift"
                                  : undefined
                              }
                            >
                              {time(job.ends_at)}
                            </span>
                            {!!full?.attachment_count && (
                              <span className="attachment-marker" title={`Anexos: ${full.attachment_count}`}>
                                <Paperclip size={12} aria-label="Tem anexos" />
                              </span>
                            )}
                            {hasCharge && (
                              <span className="attachment-marker charge-marker" title="Atendimento com valor cobrado">
                                <DollarSign size={12} aria-label="Tem valor cobrado" />
                              </span>
                            )}
                            {full?.execution_mode === "joint"
                              ? " · Conjunto"
                              : full?.execution_mode === "solo"
                                ? " · Individual"
                                : ""}
                          </time>
                          <p>
                            {full && <SyncIndicator item={full} />}
                            {showStatusDot(job.status, phase) ? <i /> : null}
                            <QuotaBadge quota={full?.quota} />
                            {full?.client_business_hours_enabled ? (
                              <BusinessHoursBadge
                                enabled={previewEnabled}
                                hours={full.client_business_hours}
                                onCallDays={full.client_business_on_call_days}
                                note={full.client_business_hours_note}
                              />
                            ) : null}
                            <span>{job.who}</span>
                          </p>
                        </article>
                      );
                      if (!full || job.leaving)
                        return (
                          <div key={job.leaving ? `out-${job.id}` : job.id}>
                            {card}
                          </div>
                        );
                      return (
                        <AppointmentPreview
                          key={job.id}
                          appointment={full}
                          showChargedTotal
                          enabled={previewEnabled}
                        >
                          {() => card}
                        </AppointmentPreview>
                      );
                    })
                  ) : (
                    <p className="monitor-none">Sem atendimentos ou horários disponíveis</p>
                  )}
                </div>
              </section>
            );
          })}
        </div>
      ))}
    </div>
  );
}
