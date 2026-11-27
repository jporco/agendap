import { CarSprite } from "./CarSprite";
import {
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type CSSProperties,
} from "react";
import { createPortal } from "react-dom";
import { Car, Clock3, Gauge, UserRound } from "lucide-react";
import { dateTime } from "../api";
import { Panel } from "../components";
import { monitorApi, retainSnapshot } from "./api";
import "./fleet.css";

export type MonitorCar = {
  id: number;
  name: string;
  plate: string;
  active: boolean;
  maintenance: boolean;
  state: string;
  odometer: number | null;
  legacy_use?: unknown;
  holder: null | {
    user: number;
    user_name: string;
    started_at: string;
    start_km: number | null;
    start_fuel: string;
  };
};
const emptyVehicles: MonitorCar[] = [];

export type MonitorFleetFeed = {
  phase: "disabled" | "loading" | "ready" | "error";
  vehicles: MonitorCar[];
};

/** Read-only fleet channel; failure cannot interrupt or mislabel the agenda. */
export function useMonitorFleet(
  user: number | undefined,
  enabled: boolean,
): MonitorFleetFeed {
  const [feed, setFeed] = useState<MonitorFleetFeed>({
    phase: "disabled",
    vehicles: [],
  });
  useEffect(() => {
    if (!user || !enabled) {
      setFeed({ phase: "disabled", vehicles: [] });
      return;
    }
    let stopped = false,
      busy = false;
    let controller: AbortController | null = null;
    setFeed({ phase: "loading", vehicles: [] });
    const load = async () => {
      if (busy || document.hidden || stopped) return;
      busy = true;
      const request = new AbortController();
      controller = request;
      const timeout = window.setTimeout(() => request.abort(), 8000);
      try {
        const data = await monitorApi<{
          enabled: boolean;
          vehicles: MonitorCar[];
        }>("/api/fleet/", { signal: request.signal });
        if (!stopped)
          setFeed((current) =>
            retainSnapshot(current, {
              phase: data.enabled ? "ready" : "disabled",
              vehicles: data.enabled ? data.vehicles : [],
            }),
          );
      } catch {
        if (!stopped) setFeed({ phase: "error", vehicles: [] });
      } finally {
        window.clearTimeout(timeout);
        busy = false;
      }
    };
    void load();
    const timer = window.setInterval(load, 15000);
    const visible = () => void load();
    document.addEventListener("visibilitychange", visible);
    return () => {
      stopped = true;
      controller?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", visible);
    };
  }, [user, enabled]);
  return enabled && user
    ? feed
    : { phase: "disabled", vehicles: emptyVehicles };
}

export function AvailableMonitorCars({
  feed,
  onOpen,
}: {
  feed: MonitorFleetFeed;
  onOpen?: (id: number) => void;
}) {
  const cars = feed.vehicles.filter(
    (car) =>
      car.active &&
      !car.maintenance &&
      car.state === "available" &&
      !car.holder &&
      !car.legacy_use,
  );
  const message =
    feed.phase === "error"
      ? "Frota sem atualização"
      : feed.phase === "loading"
        ? "Consultando frota…"
        : cars.length
          ? cars.map((car) => car.name).join("   •   ")
          : "Nenhum veículo disponível";
  const viewport = useRef<HTMLDivElement>(null),
    segment = useRef<HTMLSpanElement>(null);
  const [metrics, setMetrics] = useState({ overflow: false, width: 0 });
  useLayoutEffect(() => {
    const box = viewport.current,
      part = segment.current;
    if (!box || !part) return;
    const measure = () => {
      const width = Math.ceil(part.offsetWidth);
      setMetrics((old) =>
        old.width === width && old.overflow === width > box.clientWidth + 1
          ? old
          : { width, overflow: width > box.clientWidth + 1 },
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(box);
    observer.observe(part);
    let active = true;
    void document.fonts.ready.then(() => {
      if (active) measure();
    });
    return () => {
      active = false;
      observer.disconnect();
    };
  }, [message, feed.phase]);
  if (feed.phase === "disabled") return null;
  return (
    <section
      className={`monitor-fleet-strip${metrics.overflow ? " is-scrolling" : ""}${feed.phase === "error" ? " is-unavailable" : ""}`}
      aria-label={`Veículos disponíveis: ${message}`}
      tabIndex={0}
      title={message}
    >
      <Car size={17} aria-hidden="true" />
      <span className="monitor-fleet-label">Livres</span>
      <div className="monitor-fleet-viewport" ref={viewport}>
        <div
          className="monitor-fleet-track"
          style={
            {
              "--fleet-distance": `${metrics.width + 32}px`,
              "--fleet-seconds": `${Math.max(14, (metrics.width + 32) / 28)}s`,
            } as CSSProperties
          }
        >
          {[false, ...(metrics.overflow ? [true] : [])].map(
            (duplicate, index) => (
              <span
                className="monitor-fleet-names"
                key={index}
                ref={index === 0 ? segment : undefined}
                aria-hidden={duplicate || undefined}
              >
                {feed.phase === "ready" && cars.length
                  ? cars.map((car, i) => (
                      <span key={car.id}>
                        {i > 0 && <span aria-hidden="true"> • </span>}
                        <button
                          type="button"
                          tabIndex={duplicate ? -1 : 0}
                          aria-label={`Ver detalhes de ${car.name}`}
                          onClick={() => onOpen?.(car.id)}
                        >
                          {car.name}
                        </button>
                      </span>
                    ))
                  : message}
              </span>
            ),
          )}
        </div>
      </div>
    </section>
  );
}

export function MonitorCarButton({
  car,
  technician,
  onOpen,
}: {
  car: MonitorCar;
  technician: string;
  onOpen: (id: number) => void;
}) {
  const track = useRef<HTMLDivElement>(null),
    speech = useRef<HTMLSpanElement>(null);
  const [scene, setScene] = useState({
    left: 0,
    top: 0,
    width: 0,
    distance: 0,
    bubbleWidth: 80,
    leftward: false,
  });
  const [hovered, setHovered] = useState(false);
  useLayoutEffect(() => {
    const node = track.current,
      label = speech.current,
      header = node?.closest("header");
    if (!node || !label || !header) return;
    const measure = () => {
      const rect = node.getBoundingClientRect(),
        width = label.offsetWidth || 80;
      const leftward =
        rect.left > width + 12 && innerWidth - rect.right < width + 40;
      const distance = Math.max(
        0,
        Math.min(
          node.clientWidth - 48,
          leftward ? Infinity : innerWidth - 8 - rect.left - 38 - width,
        ),
      );
      const next = {
        left: rect.left + 2,
        top: rect.bottom + 7,
        width: node.clientWidth,
        distance,
        bubbleWidth: width,
        leftward,
      };
      setScene((old) =>
        JSON.stringify(old) === JSON.stringify(next) ? old : next,
      );
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(node);
    observer.observe(label);
    window.addEventListener("resize", measure);
    window.addEventListener("scroll", measure, true);
    return () => {
      observer.disconnect();
      window.removeEventListener("resize", measure);
      window.removeEventListener("scroll", measure, true);
    };
  }, [car.name]);
  const motion = {
    "--car-distance": `${scene.distance}px`,
    "--car-seconds": `${Math.max(24, (scene.distance / 13) * 2)}s`,
    animationPlayState: hovered ? "paused" : "running",
  } as CSSProperties;
  return (
    <>
      <div className="monitor-car-lane" ref={track} style={motion}>
        <button
          className="monitor-car-button"
          type="button"
          aria-label={`Ver veículo de ${technician}`}
          title={`${car.name} · ${car.plate} · retirado em ${dateTime(car.holder?.started_at || "")}`}
          onClick={() => onOpen(car.id)}
          onPointerEnter={() => setHovered(true)}
          onPointerLeave={() => setHovered(false)}
          style={motion}
        >
          <span
            className="monitor-car-body"
            aria-hidden="true"
            style={{ animationPlayState: motion.animationPlayState }}
          >
            <CarSprite />
            <span className="monitor-car-dust">
              <i />
              <i />
              <i />
            </span>
          </span>
        </button>
      </div>
      {createPortal(
        <div
          className="monitor-car-bubble-lane"
          aria-hidden="true"
          style={{
            ...motion,
            left: scene.left,
            top: scene.top,
            width: scene.width,
            visibility: scene.width ? "visible" : "hidden",
          }}
        >
          <span className="monitor-car-bubble-motion" style={motion}>
            <span
              className={`monitor-car-bubble${scene.leftward ? " is-left" : ""}`}
              ref={speech}
              style={{ left: scene.leftward ? 24 - scene.bubbleWidth : 36 }}
            >
              {car.name}
            </span>
          </span>
        </div>,
        document.body,
      )}
    </>
  );
}

const fuels: Record<string, string> = {
  full: "Cheio",
  three_quarters: "3/4",
  half: "1/2",
  quarter: "1/4",
  reserve: "Reserva",
};
const km = (value: number | null | undefined) =>
  typeof value === "number"
    ? `${value.toLocaleString("pt-BR")} km`
    : "Não registrada";
export function MonitorCarDetail({
  car,
  onClose,
}: {
  car: MonitorCar;
  onClose: () => void;
}) {
  const [detail, setDetail] = useState<{
    maintenance: boolean;
    notes: string;
    last_custody: null | {
      user_name: string;
      started_at: string;
      ended_at: string | null;
      release_reason?: string;
      start_km: number | null;
      end_km: number | null;
    };
    issues: null | { id: number; description: string; created_at: string }[];
  } | null>(null);
  const [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timeout = window.setTimeout(() => controller.abort(), 8000);
    setDetail(null);
    setError("");
    void monitorApi<NonNullable<typeof detail>>(
      `/api/fleet/vehicles/${car.id}/summary/`,
      { signal: controller.signal },
    )
      .then((value) => {
        if (active) setDetail(value);
      })
      .catch(() => {
        if (!active) return;
        if (!controller.signal.aborted)
          setError("Não foi possível consultar o último uso.");
        else setError("Consulta demorou. Feche e abra novamente para tentar.");
      })
      .finally(() => window.clearTimeout(timeout));
    return () => {
      active = false;
      controller.abort();
      window.clearTimeout(timeout);
    };
  }, [car.id]);
  return (
    <Panel
      title={`Veículo · ${car.name}`}
      subtitle={car.plate}
      onClose={onClose}
    >
      <div className="panel-body monitor-car-detail">
        <dl>
          <div>
            <dt>
              <UserRound size={15} />
              Responsável atual
            </dt>
            <dd>{car.holder?.user_name || "Sem responsável"}</dd>
          </div>
          <div>
            <dt>
              <Clock3 size={15} />
              Retirada
            </dt>
            <dd>
              {car.holder
                ? dateTime(car.holder.started_at)
                : "Veículo devolvido"}
            </dd>
          </div>
          <div>
            <dt>
              <Gauge size={15} />
              Quilometragem na retirada
            </dt>
            <dd>{km(car.holder?.start_km)}</dd>
          </div>
          <div>
            <dt>
              <Gauge size={15} />
              Última leitura registrada
            </dt>
            <dd>{km(car.odometer)}</dd>
          </div>
          <div>
            <dt>Combustível na retirada</dt>
            <dd>
              {car.holder
                ? fuels[car.holder.start_fuel] || "Não informado"
                : "—"}
            </dd>
          </div>
          <div>
            <dt>Situação atual</dt>
            <dd>
              {car.maintenance
                ? "Em manutenção"
                : car.holder
                  ? "Em uso"
                  : car.state === "available"
                    ? "Disponível"
                    : "Indisponível"}
            </dd>
          </div>
          {detail?.last_custody && !car.holder && (
            <>
              <div>
                <dt>Último responsável</dt>
                <dd>{detail.last_custody.user_name}</dd>
              </div>
              <div>
                <dt>Última retirada</dt>
                <dd>{dateTime(detail.last_custody.started_at)}</dd>
              </div>
              <div>
                <dt>
                  {detail.last_custody.release_reason === "automatic_midnight"
                    ? "Liberação automática"
                    : "Devolução"}
                </dt>
                <dd>
                  {detail.last_custody.ended_at
                    ? dateTime(detail.last_custody.ended_at)
                    : "Ainda não registrada"}
                  {detail.last_custody.release_reason ===
                    "automatic_midnight" &&
                    " · devolução não registrada pelo técnico"}
                </dd>
              </div>
              <div>
                <dt>Leituras do último uso</dt>
                <dd>
                  {km(detail.last_custody.start_km)} →{" "}
                  {km(detail.last_custody.end_km)}
                </dd>
              </div>
            </>
          )}
        </dl>
        {error && (
          <p role="status" className="muted">
            {error}
          </p>
        )}
        {!detail && !error && (
          <p className="muted" role="status">
            Consultando último uso e situação…
          </p>
        )}
        {detail && (
          <section className="monitor-car-condition">
            <h3>Condição do veículo</h3>
            <p>
              {detail.maintenance ? "Em manutenção" : "Não está em manutenção"}
            </p>
            {detail.issues === null ? (
              <p className="muted">
                Consulta de problemas depende da permissão da frota.
              </p>
            ) : detail.issues.length ? (
              <ul>
                {detail.issues.map((issue) => (
                  <li key={issue.id}>
                    {issue.description}{" "}
                    <small>· {dateTime(issue.created_at)}</small>
                  </li>
                ))}
              </ul>
            ) : (
              <p>Sem problemas pendentes registrados.</p>
            )}
            {detail.notes && <p>{detail.notes}</p>}
            {!detail.last_custody && (
              <p className="muted">Sem retirada registrada.</p>
            )}
          </section>
        )}
        <div className="form-actions">
          <button className="button secondary" onClick={onClose}>
            Fechar
          </button>
        </div>
      </div>
    </Panel>
  );
}
