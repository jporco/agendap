import { useEffect, useState } from "react";
import { createPortal } from "react-dom";
import {
  Cloud,
  CloudSun,
  CloudMoon,
  CloudRain,
  CloudSnow,
  CloudLightning,
  Haze,
  Sun,
  Moon,
  Wind,
  Droplets,
} from "lucide-react";
import { Panel } from "../components";
import { dateTime } from "../api";
import { monitorApi } from "./api";
import "./weather.css";

type Condition =
  | "clear"
  | "partly_cloudy"
  | "cloudy"
  | "rain"
  | "storm"
  | "snow"
  | "sleet"
  | "fog"
  | "unknown";
type Weather = {
  available: boolean;
  city: string;
  stale?: boolean;
  fetched_at?: string;
  current?: {
    temperature: number;
    kind: Condition;
    description: string;
    night: boolean;
    at: string;
    humidity: number | null;
    wind_kmh: number | null;
  };
  days?: {
    date: string;
    minimum: number | null;
    maximum: number | null;
    kind: Condition;
    description: string;
    rain: boolean | null;
  }[];
};
function WeatherIcon({
  kind,
  night = false,
  size = 20,
}: {
  kind: Condition;
  night?: boolean;
  size?: number;
}) {
  const Icon =
    kind === "clear"
      ? night
        ? Moon
        : Sun
      : kind === "partly_cloudy"
        ? night
          ? CloudMoon
          : CloudSun
        : kind === "rain"
          ? CloudRain
          : kind === "storm"
            ? CloudLightning
            : kind === "snow" || kind === "sleet"
              ? CloudSnow
              : kind === "fog"
                ? Haze
                : Cloud;
  return (
    <Icon
      size={size}
      className={`weather-symbol is-${kind}`}
      aria-hidden="true"
    />
  );
}
const temperature = (value: number | null | undefined) =>
  typeof value === "number" && Number.isFinite(value)
    ? `${Math.round(value)}°`
    : "—";
export function MonitorWeather({ user }: { user: number }) {
  const [weather, setWeather] = useState<Weather | null>(null),
    [open, setOpen] = useState(false);
  useEffect(() => {
    let stopped = false,
      busy = false,
      controller: AbortController | null = null;
    setWeather(null);
    setOpen(false);
    const load = async () => {
      if (stopped || busy || document.hidden) return;
      busy = true;
      const request = new AbortController();
      controller = request;
      const timeout = window.setTimeout(() => request.abort(), 9000);
      try {
        const data = await monitorApi<Weather>("/api/monitor/weather/", {
          signal: request.signal,
        });
        if (!stopped) {
          setWeather(data);
          if (!data.available) setOpen(false);
        }
      } catch {
        if (!stopped) {
          setWeather({ available: false, city: "" });
          setOpen(false);
        }
      } finally {
        window.clearTimeout(timeout);
        busy = false;
      }
    };
    void load();
    const timer = window.setInterval(load, 600000);
    document.addEventListener("visibilitychange", load);
    return () => {
      stopped = true;
      controller?.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", load);
    };
  }, [user]);
  const current = weather?.available ? weather.current : null;
  const title = current
    ? `${weather!.city} · ${current.description} · ${temperature(current.temperature)}C${weather!.stale ? " · última previsão disponível" : ""}`
    : weather
      ? "Clima indisponível no momento"
      : "Consultando clima";
  return (
    <>
      <button
        type="button"
        className={`monitor-weather${weather?.stale ? " is-stale" : ""}`}
        title={title}
        aria-label={
          current
            ? `Previsão do tempo em ${weather!.city}: ${temperature(current.temperature)}C`
            : "Previsão do tempo indisponível"
        }
        disabled={!current}
        onClick={() => setOpen(true)}
      >
        <WeatherIcon kind={current?.kind || "unknown"} night={current?.night} />
        <span>{temperature(current?.temperature)}</span>
      </button>
      {open &&
        current &&
        weather &&
        createPortal(
          <Panel
            title="Previsão do tempo"
            subtitle={weather.city}
            onClose={() => setOpen(false)}
            className="monitor-weather-panel"
          >
            <div className="panel-body weather-content">
              <div className="weather-now">
                <WeatherIcon
                  kind={current.kind}
                  night={current.night}
                  size={42}
                />
                <div>
                  <span className="weather-now-label">Agora</span>
                  <strong>{temperature(current.temperature)}C</strong>
                  <p>{current.description}</p>
                </div>
                <div className="weather-measures">
                  {current.humidity !== null && (
                    <span>
                      <Droplets size={15} />
                      {Math.round(current.humidity)}% de umidade
                    </span>
                  )}
                  {current.wind_kmh !== null && (
                    <span>
                      <Wind size={15} />
                      {Math.round(current.wind_kmh)} km/h
                    </span>
                  )}
                </div>
              </div>
              {weather.stale && (
                <p className="weather-stale" role="status">
                  Exibindo a última previsão disponível. A atualização será
                  tentada novamente.
                </p>
              )}
              <h3>Próximos 7 dias</h3>
              <table className="weather-week">
                <thead>
                  <tr>
                    <th>Dia</th>
                    <th>Máxima / mínima</th>
                    <th>Chuva</th>
                  </tr>
                </thead>
                <tbody>
                  {(weather.days || []).map((day) => (
                    <tr key={day.date}>
                      <td>
                        <div className="weather-day">
                          <WeatherIcon kind={day.kind} size={22} />
                          <span>
                            <strong>
                              {new Intl.DateTimeFormat("pt-BR", {
                                weekday: "short",
                                timeZone: "America/Sao_Paulo",
                              }).format(new Date(`${day.date}T12:00:00-03:00`))}
                            </strong>
                            <small>
                              {new Intl.DateTimeFormat("pt-BR", {
                                day: "2-digit",
                                month: "2-digit",
                                timeZone: "America/Sao_Paulo",
                              }).format(new Date(`${day.date}T12:00:00-03:00`))}
                            </small>
                          </span>
                        </div>
                      </td>
                      <td>
                        <span className="weather-high">
                          {temperature(day.maximum)}
                        </span>
                        <span className="weather-separator"> / </span>
                        <span className="weather-low">
                          {temperature(day.minimum)}
                        </span>
                      </td>
                      <td>
                        <span
                          className={day.rain ? "weather-rain" : "weather-dry"}
                        >
                          {day.rain === null
                            ? "Sem dados"
                            : day.rain
                              ? "Chuva prevista"
                              : "Sem chuva prevista"}
                        </span>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              <footer className="weather-credit">
                <span>Atualizado em {dateTime(weather.fetched_at!)}</span>
                <span>
                  Resumo diário adaptado ·{" "}
                  <a
                    href="https://api.met.no/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    MET Norway
                  </a>{" "}
                  ·{" "}
                  <a
                    href="https://creativecommons.org/licenses/by/4.0/"
                    target="_blank"
                    rel="noreferrer"
                  >
                    CC BY 4.0
                  </a>
                </span>
              </footer>
            </div>
          </Panel>,
          document.body,
        )}
    </>
  );
}
