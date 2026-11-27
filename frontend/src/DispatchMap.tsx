import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  divIcon,
  featureGroup,
  map,
  latLngBounds,
  marker,
  polyline,
  tileLayer,
  type LeafletMouseEvent,
  type Map as LeafletMap,
  type Marker,
} from "leaflet";
import {
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  MapPin,
  Pencil,
  Scan,
  Columns2,
  Ruler,
  PanelsTopLeft,
} from "lucide-react";
import { api, dateKey, send, statusLabels, time } from "./api";
import { ErrorBox, Field } from "./components";
import { arrowChangesDay, dayFromArrow } from "./dayKeys";
import { agendaStatusDot } from "./cardAppearance";
import { readCookie, writeCookie } from "./preferences";
import { PageHeading } from "./App";
import type { Suggestion } from "./dispatchGeography";
import "leaflet/dist/leaflet.css";
import "./dispatchMap.css";

type Pin = {
  id: number;
  starts_at: string;
  client: string;
  client_id?: number;
  technician: string;
  avatar_thumb_url?: string | null;
  status: string;
  work_started_at?: string | null;
  address: string;
  address_id?: string;
  coordinate_address?: string;
  latitude: number | null;
  longitude: number | null;
  city: string;
  location_state?: string;
};
type Board = {
  base: [number, number] | null;
  base_address: string;
  appointments: Pin[];
  suggestions: Suggestion[];
};
type Candidate = {
  label?: string;
  latitude: number;
  longitude: number;
  city?: string;
};
type Edit = {
  id: number;
  clientId: number;
  addressId: string;
  address: string;
  latitude: string;
  longitude: string;
  city: string;
};

function MapLoading({ text = "Carregando mapa…" }: { text?: string }) {
  return (
    <div className="dispatch-map-loading" role="status">
      <span>{text}</span>
      <progress aria-label={text} />
    </div>
  );
}

function MapDescription({ id }: { id: number }) {
  const [description, setDescription] = useState<string>();
  const [error, setError] = useState("");
  useEffect(() => {
    const request = new AbortController();
    api<{ description: string }>(`/api/dispatch/map/appointments/${id}/`, {
      signal: request.signal,
    })
      .then((data) => {
        if (!request.signal.aborted) setDescription(data.description);
      })
      .catch(() => {
        if (!request.signal.aborted)
          setError("Não foi possível carregar a descrição.");
      });
    return () => request.abort();
  }, [id]);
  if (error) return <ErrorBox message={error} />;
  return (
    <p className="dispatch-map-description">
      {description ?? "Carregando descrição…"}
      {description === "" && "Sem descrição."}
    </p>
  );
}

function AddressMap({
  data,
  selected,
  showAll,
  centerRevision,
  measured,
  preferenceKey,
  onPick,
  onCoordinate,
}: {
  data: Board;
  selected: number;
  showAll: boolean;
  centerRevision: number;
  measured: number[];
  preferenceKey: string;
  onPick: (id: number) => void;
  onCoordinate?: (latitude: number, longitude: number) => void;
}) {
  const root = useRef<HTMLDivElement>(null);
  const instance = useRef<LeafletMap | null>(null);
  const pins = useRef(new Map<number, Marker>());
  const previews = useRef(new Map<Marker, () => HTMLElement>());
  const manuallyMoved = useRef(false);
  const lastSelection = useRef<string | null>(null);
  const wrapper = useRef<HTMLDivElement>(null);
  const [tileFailed, setTileFailed] = useState(false);
  useEffect(() => {
    if (!root.current) return;
    const board = map(root.current, {
      zoomControl: true,
      zoomAnimation: false,
      maxZoom: 19,
      scrollWheelZoom: true,
      keyboard: false,
    });
    instance.current = board;
    const preserveView = () => {
      manuallyMoved.current = true;
    };
    root.current.addEventListener("pointerdown", preserveView, {
      capture: true,
    });
    root.current.addEventListener("keydown", preserveView);
    root.current.addEventListener("wheel", preserveView, { passive: true });
    const container = root.current;
    const tiles = tileLayer("https://tile.openstreetmap.org/{z}/{x}/{y}.png", {
      maxZoom: 19,
      attribution:
        '&copy; <a href="https://www.openstreetmap.org/copyright">OpenStreetMap</a>',
      referrerPolicy: "origin",
    });
    tiles.on("tileerror", () => setTileFailed(true));
    tiles.on("tileload", () => setTileFailed(false));
    tiles.addTo(board);
    const resize = new ResizeObserver(() => {
      board.invalidateSize({ pan: false });
      if (!manuallyMoved.current) {
        const bounds = latLngBounds([]);
        for (const pin of new Set(pins.current.values()))
          bounds.extend(pin.getLatLng());
        if (bounds.isValid())
          board.fitBounds(bounds, {
            maxZoom: 16,
            padding: [40, 40],
            animate: false,
          });
      }
    });
    resize.observe(root.current);
    return () => {
      resize.disconnect();
      container.removeEventListener("pointerdown", preserveView, {
        capture: true,
      });
      container.removeEventListener("keydown", preserveView);
      container.removeEventListener("wheel", preserveView);
      board.remove();
      instance.current = null;
    };
  }, []);
  useEffect(() => {
    const board = instance.current;
    if (!board) return;
    const layer = featureGroup().addTo(board);
    const grouped = new Map<string, Pin[]>();
    const pinBounds = latLngBounds([]);
    for (const entry of data.appointments) {
      if (entry.latitude == null || entry.longitude == null) continue;
      const key = `${entry.latitude.toFixed(6)},${entry.longitude.toFixed(6)}`;
      const group = grouped.get(key);
      if (group) group.push(entry);
      else grouped.set(key, [entry]);
    }
    for (const rows of grouped.values()) {
      const entry = rows[0];
      const label =
        rows.length === 1
          ? entry.client
          : `${rows.length} atendimentos neste local`;
      const state =
        rows.length > 1
          ? "group"
          : entry.status === "completed"
            ? "done"
            : "active";
      const icon = divIcon({
        className: `dispatch-pin dispatch-pin-${state}`,
        html: `<span><b>${rows.length > 1 ? rows.length : "•"}</b></span>`,
        iconSize: [30, 30],
        iconAnchor: [15, 28],
        popupAnchor: [0, -27],
      });
      const pin = marker([entry.latitude!, entry.longitude!], {
        icon,
        title: label,
        alt: label,
      }).addTo(layer);
      pinBounds.extend(pin.getLatLng());
      previews.current.set(pin, () => {
        const card = document.createElement("div");
        card.className = "dispatch-marker-preview";
        for (const row of rows.slice(0, 4)) {
          const line = document.createElement("div");
          const avatar = document.createElement("span");
          avatar.className = "dispatch-preview-avatar";
          avatar.textContent = row.technician
            .split(/\s+/)
            .slice(0, 2)
            .map((word) => word[0])
            .join("");
          if (row.avatar_thumb_url) {
            const photo = document.createElement("img");
            photo.src = row.avatar_thumb_url;
            photo.alt = "";
            photo.loading = "lazy";
            photo.decoding = "async";
            photo.addEventListener("error", () => photo.remove(), {
              once: true,
            });
            avatar.append(photo);
          }
          const name = document.createElement("span");
          const client = document.createElement("strong");
          client.textContent = row.client;
          const technician = document.createElement("small");
          technician.textContent = `${time(row.starts_at)} · ${row.technician}`;
          name.append(client, technician);
          line.append(avatar, name);
          card.append(line);
        }
        if (rows.length > 4) {
          const additional = document.createElement("small");
          additional.textContent = `+${rows.length - 4} atendimentos neste ponto`;
          card.append(additional);
        }
        return card;
      });
      pin.bindPopup(
        () => {
          const list = document.createElement("div");
          list.className = "dispatch-pin-popup";
          for (const row of rows) {
            const choice = document.createElement("button");
            choice.type = "button";
            const name = document.createElement("strong");
            name.textContent = row.client;
            const detail = document.createElement("small");
            detail.textContent = `${time(row.starts_at)} · ${row.technician} · ${statusLabels[row.status] ?? ""}`;
            choice.append(name, detail);
            choice.addEventListener("click", () => {
              onPick(row.id);
              pin.closePopup();
            });
            list.append(choice);
          }
          return list;
        },
        { maxHeight: 230 },
      );
      if (rows.length === 1) pin.on("click", () => onPick(entry.id));
      for (const row of rows) pins.current.set(row.id, pin);
    }
    if (data.base) {
      const icon = divIcon({
        className: "dispatch-pin dispatch-base",
        html: "<span><b>⌂</b></span>",
        iconSize: [30, 30],
        iconAnchor: [15, 28],
      });
      const label = document.createElement("span");
      label.textContent = data.base_address || "Empresa";
      marker(data.base, { icon, title: label.textContent })
        .bindTooltip(label)
        .addTo(layer);
    }
    const bounds = pinBounds.isValid() ? pinBounds : layer.getBounds();
    if (!bounds.isValid() && board.getZoom() === undefined)
      board.setView([-30.4, -53.4], 6);
    if (!manuallyMoved.current && bounds.isValid())
      board.fitBounds(bounds, {
        maxZoom: 16,
        padding: [40, 40],
        animate: false,
      });
    return () => {
      layer.remove();
      pins.current.clear();
      previews.current.clear();
    };
  }, [data, onPick]);
  useEffect(() => {
    const cleanup: (() => void)[] = [];
    for (const [pin, content] of previews.current) {
      pin.unbindTooltip();
      pin.bindTooltip(content, {
        permanent: showAll,
        interactive: true,
        direction: "top",
        offset: [0, -26],
        className: "dispatch-marker-tooltip",
        opacity: 1,
      });
      const raise = () => {
        pin.getTooltip()?.bringToFront();
        pin.setZIndexOffset(1000);
      };
      const lower = () =>
        pin.setZIndexOffset(pin.getElement()?.classList.contains("dispatch-pin-selected") ? 1500 : 0);
      pin.on("mouseover focus", raise);
      pin.on("mouseout blur", lower);
      pin.on("tooltipopen", raise);
      const element = pin.getElement();
      element?.addEventListener("focus", raise);
      element?.addEventListener("blur", lower);
      cleanup.push(() => {
        pin.off("mouseover focus", raise);
        pin.off("mouseout blur", lower);
        pin.off("tooltipopen", raise);
        element?.removeEventListener("focus", raise);
        element?.removeEventListener("blur", lower);
        pin.unbindTooltip();
      });
    }
    return () => cleanup.forEach((remove) => remove());
  }, [data, showAll]);
  useEffect(() => {
    const groups = new Map<Marker, Pin[]>();
    for (const row of data.appointments) {
      const pin = pins.current.get(row.id);
      if (pin) {
        const group = groups.get(pin);
        if (group) group.push(row);
        else groups.set(pin, [row]);
      }
    }
    const paint = () => {
      for (const [pin, rows] of groups) {
        const phases = rows.map((row) => agendaStatusDot(row));
        const phase =
          (["red", "sky", "orange", "purple", "gray"] as const).find((color) =>
            phases.includes(color),
          ) ?? "";
        const element = pin.getElement();
        if (!element) continue;
        element.dataset.phase = phase;
        element.classList.toggle(
          "dispatch-pin-live",
          ["red", "sky", "orange", "purple"].includes(phase),
        );
      }
    };
    paint();
    const timer = window.setInterval(paint, 30_000);
    return () => window.clearInterval(timer);
  }, [data]);
  useEffect(() => {
    if (!centerRevision) return;
    const board = instance.current;
    if (!board) return;
    const fit = () => {
      const bounds = latLngBounds([]);
      for (const pin of new Set(pins.current.values()))
        bounds.extend(pin.getLatLng());
      if (bounds.isValid()) {
        manuallyMoved.current = false;
        board.stop();
        board.fitBounds(bounds, {
          maxZoom: 16,
          padding: [40, 40],
          animate: false,
        });
      }
    };
    // Finish any wheel zoom already queued by Leaflet before fitting bounds.
    const settle = () => {
      if (board.getContainer().classList.contains("leaflet-zoom-anim"))
        board.once("zoomend", fit);
      else fit();
    };
    const timer = window.setTimeout(settle, 80);
    return () => {
      window.clearTimeout(timer);
      board.off("zoomend", fit);
    };
  }, [centerRevision]);

  useEffect(() => {
    const pin = pins.current.get(selected);
    if (!pin) {
      lastSelection.current = null;
      return;
    }
    const board = instance.current;
    const position = pin.getLatLng();
    const key = `${selected}:${position.lat},${position.lng}`;
    if (board && lastSelection.current !== key) {
      lastSelection.current = key;
      manuallyMoved.current = true;
      board.stop();
      board.panTo(pin.getLatLng(), {
        animate: !window.matchMedia("(prefers-reduced-motion: reduce)").matches,
        duration: 0.3,
      });
    }
    const element = pin.getElement();
    element?.classList.add("dispatch-pin-selected");
    pin.getTooltip()?.bringToFront();
    pin.setZIndexOffset(1500);
    return () => {
      element?.classList.remove("dispatch-pin-selected");
      pin.setZIndexOffset(0);
    };
  }, [selected, data]);
  useEffect(() => {
    const board = instance.current;
    if (!board || !onCoordinate) return;
    const pick = (e: LeafletMouseEvent) =>
      onCoordinate(e.latlng.lat, e.latlng.lng);
    board.on("click", pick);
    return () => {
      board.off("click", pick);
    };
  }, [onCoordinate]);
  useEffect(() => {
    const node = wrapper.current;
    if (!node) return;
    node.style.removeProperty("height");
    node.style.removeProperty("width");
    try {
      const saved = JSON.parse(readCookie(preferenceKey) || "null");
      const height = typeof saved === "number" ? saved : saved?.height;
      if (Number.isFinite(height) && height >= 240 && height <= 1600)
        node.style.height = `${height}px`;
      if (Number.isFinite(saved?.width) && saved.width >= 240)
        node.style.width = `${saved.width}px`;
    } catch {
      // Invalid or expired display preferences use the responsive default.
    }
    let pointerDown = false;
    const start = () => {
      pointerDown = true;
    };
    const end = () => {
      if (pointerDown)
        writeCookie(
          preferenceKey,
          JSON.stringify({
            height: node.offsetHeight,
            width: node.offsetWidth,
          }),
        );
      pointerDown = false;
    };
    node.addEventListener("pointerdown", start);
    window.addEventListener("pointerup", end);
    return () => {
      node.removeEventListener("pointerdown", start);
      window.removeEventListener("pointerup", end);
    };
  }, [preferenceKey]);
  useEffect(() => {
    const board = instance.current;
    if (!board) return;
    const layer = featureGroup().addTo(board);
    const points = measured
      .map((id) => data.appointments.find((row) => row.id === id))
      .filter(
        (row): row is Pin =>
          !!row && row.latitude != null && row.longitude != null,
      );
    for (let index = 1; index < points.length; index++) {
      const a = points[index - 1],
        b = points[index];
      const start: [number, number] = [a.latitude!, a.longitude!];
      const end: [number, number] = [b.latitude!, b.longitude!];
      const distance = Math.round(board.distance(start, end));
      const label = document.createElement("span");
      label.textContent = `${distance.toLocaleString("pt-BR")} m · linha reta`;
      polyline([start, end], {
        color: "#2370d6",
        weight: 3,
        dashArray: "6 8",
        interactive: false,
      })
        .bindTooltip(label, {
          permanent: true,
          direction: "center",
          className: "dispatch-distance-label",
        })
        .addTo(layer);
    }
    return () => {
      layer.remove();
    };
  }, [data, measured]);
  return (
    <div className="dispatch-map-wrap" ref={wrapper}>
      <div
        className="dispatch-map-canvas"
        ref={root}
        role="region"
        aria-label="Mapa de atendimentos"
      />
      {tileFailed && (
        <span className="dispatch-map-offline" role="status">
          Mapa-base temporariamente indisponível
        </span>
      )}
    </div>
  );
}

export default function DispatchMap({
  initialDate,
  userId,
  canEdit,
  onOpen,
}: {
  initialDate: string;
  userId: number;
  canEdit: boolean;
  onOpen?: (id: number) => void;
}) {
  const [day, setDay] = useState(initialDate);
  const [sideBySide, setSideBySide] = useState(
    () => readCookie(`agenda-map-layout-${userId}`) !== "stack",
  );
  const [measureMode, setMeasureMode] = useState(false);
  const [measured, setMeasured] = useState<number[]>([]);
  const [board, setBoard] = useState<{ day: string; data: Board }>();
  const [selected, setSelected] = useState(0);
  const [showAll, setShowAll] = useState(false);
  const [centerRevision, setCenterRevision] = useState(0);
  const [edit, setEdit] = useState<Edit>();
  const [error, setError] = useState("");
  const [busy, setBusy] = useState(false);
  const [lookup, setLookup] = useState(false);
  const lookupRequest = useRef<AbortController | null>(null);
  const [candidates, setCandidates] = useState<Candidate[]>();
  useEffect(() => () => lookupRequest.current?.abort(), []);
  function startEdit(row: Pin, search = false) {
    if (!row.client_id || !row.address_id) {
      setError("Sem coordenadas — ajuste no cadastro do cliente.");
      return;
    }
    setEdit({
      id: row.id,
      clientId: row.client_id,
      addressId: row.address_id,
      address: row.coordinate_address || row.address,
      latitude: String(row.latitude ?? ""),
      longitude: String(row.longitude ?? ""),
      city: row.city,
    });
    setError("");
    setCandidates(undefined);
    if (search) void locateClient(row.client_id, row.address_id, row.coordinate_address || row.address);
  }
  const cancelEdit = useCallback(() => {
    lookupRequest.current?.abort();
    setLookup(false);
    setEdit(undefined);
    setCandidates(undefined);
  }, []);
  const selectFromMap = useCallback((id: number) => {
    cancelEdit();
    setSelected(id);
  }, [cancelEdit]);
  const chooseDay = useCallback(
    (next: string) => {
      setDay(next);
      setMeasured([]);
      setSelected(0);
      cancelEdit();
    },
    [cancelEdit],
  );
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (!arrowChangesDay(event)) return;
      event.preventDefault();
      chooseDay(dayFromArrow(event.key, day || dateKey(new Date())));
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [day, chooseDay]);
  async function locateClient(clientId: number, addressId: string, address: string) {
    lookupRequest.current?.abort();
    const request = new AbortController();
    lookupRequest.current = request;
    setLookup(true);
    setError("");
    setCandidates(undefined);
    try {
      const result = await send<{
        point?: Candidate;
        state: string;
        candidates?: Candidate[];
      }>(`/api/clients/${clientId}/coordinates/`, { address_id: addressId, address });
      if (request.signal.aborted) return;
      if (result.point) {
        setEdit((current) =>
          current
            ? {
                ...current,
                latitude: String(result.point!.latitude),
                longitude: String(result.point!.longitude),
                city: result.point!.city || current.city,
              }
            : current,
        );
        setCandidates(result.candidates?.length ? result.candidates : undefined);
      } else {
        setCandidates(result.candidates || []);
      }
    } catch (err) {
      if (!request.signal.aborted) setError((err as Error).message);
    } finally {
      if (!request.signal.aborted) setLookup(false);
    }
  }
  const [revision, setRevision] = useState(0);
  const [locatingDay, setLocatingDay] = useState(false);
  const [lookupUnavailable, setLookupUnavailable] = useState(false);
  const editingCoordinates = useRef(false);
  useEffect(() => {
    editingCoordinates.current = !!edit;
  }, [edit]);
  useEffect(() => {
    if (!day) return;
    const request = new AbortController();
    const { signal } = request;
    setError("");
    setLookupUnavailable(false);
    setLocatingDay(false);
    let inFlight = false;
    let retryLookupAt = 0;
    async function locatePending(data: Board) {
      const groups = new Map<string, number>();
      for (const row of data.appointments)
        if (row.location_state === "pending" && !groups.has(row.address))
          groups.set(row.address, row.id);
      if (!groups.size) {
        setLookupUnavailable(false);
        return;
      }
      if (Date.now() < retryLookupAt) return;
      setLocatingDay(true);
      const batch = new Map<string, Partial<Pin>>();
      let hasPoints = data.appointments.some((row) => row.latitude != null);
      const flush = () => {
        if (!batch.size || signal.aborted) return;
        const updates = new Map(batch);
        batch.clear();
        setBoard((current) =>
          current?.day === day
            ? {
                day,
                data: {
                  ...current.data,
                  appointments: current.data.appointments.map((row) => {
                    const update = updates.get(row.address);
                    return update && row.location_state === "pending"
                      ? { ...row, ...update }
                      : row;
                  }),
                },
              }
            : current,
        );
      };
      const wait = () =>
        new Promise((resolve) => window.setTimeout(resolve, 1100));
      try {
        for (const [address, id] of groups) {
          if (signal.aborted) return;
          let result;
          for (let retry = 0; retry < 4; retry++) {
            if (signal.aborted) return;
            result = await api<{
              state: string;
              point?: Pick<Pin, "latitude" | "longitude" | "city">;
            }>("/api/dispatch/map/locate/", {
              method: "POST",
              body: JSON.stringify({ appointment: id }),
              signal,
            });
            if (result.state !== "retry") break;
            await wait();
          }
          if (signal.aborted) return;
          if (!result || ["retry", "unavailable"].includes(result.state)) {
            retryLookupAt = Date.now() + 60_000;
            setLookupUnavailable(true);
            break;
          }
          if (result.state === "confirmed") continue;
          batch.set(address, { location_state: result.state, ...result.point });
          if (batch.size >= 4 || (!hasPoints && result.point)) flush();
          hasPoints ||= !!result.point;
          await wait();
        }
      } catch {
        if (!signal.aborted) {
          retryLookupAt = Date.now() + 60_000;
          setLookupUnavailable(true);
        }
      } finally {
        flush();
        if (!signal.aborted) setLocatingDay(false);
      }
    }
    async function loadDay(initial = false) {
      if (signal.aborted || inFlight) return;
      if (!initial && (document.hidden || editingCoordinates.current)) return;
      inFlight = true;
      try {
        const next = await api<Board>(`/api/dispatch/map/?date=${day}`, {
          signal,
        });
        if (signal.aborted) return;
        if (initial) setError("");
        setBoard((current) =>
          current?.day === day && JSON.stringify(current.data) === JSON.stringify(next)
            ? current
            : { day, data: next },
        );
        if (Date.now() >= retryLookupAt) setLookupUnavailable(false);
        await locatePending(next);
      } catch (err) {
        if (initial && !signal.aborted) setError((err as Error).message);
      } finally {
        inFlight = false;
      }
    }
    void loadDay(true);
    const refresh = () => void loadDay();
    const timer = window.setInterval(refresh, 5000);
    document.addEventListener("visibilitychange", refresh);
    return () => {
      request.abort();
      window.clearInterval(timer);
      document.removeEventListener("visibilitychange", refresh);
    };
  }, [day, revision]);
  const data = board?.day === day ? board.data : undefined;
  const item = data?.appointments.find((row) => row.id === selected);
  const missing = useMemo(
    () => data?.appointments.filter((row) => row.latitude == null).length ?? 0,
    [data],
  );
  const mapped = (data?.appointments.length ?? 0) - missing;
  const isUnmapped = (row: Pin) =>
    row.latitude == null &&
    (row.location_state !== "pending" || lookupUnavailable);
  return (
    <div className={`dispatch-map-page${sideBySide ? " is-side-by-side" : ""}`}>
      <PageHeading
        eyebrow="OPERAÇÃO"
        title="Mapa"
        text="Localização dos atendimentos e oportunidades de reagendamento."
      >
        <div className="dispatch-map-toolbar">
          <button
            type="button"
            className="button secondary"
            title="Centralizar todos os atendimentos do dia"
            aria-label="Centralizar"
            disabled={!mapped}
            onClick={() => setCenterRevision((value) => value + 1)}
          >
            <Scan size={16} />
          </button>
          <button
            type="button"
            className="button secondary"
            aria-pressed={sideBySide}
            aria-label="Alternar disposição do mapa"
            title={
              sideBySide
                ? "Mapa acima da lista"
                : "Mapa à esquerda e clientes à direita"
            }
            onClick={() =>
              setSideBySide((current) => {
                writeCookie(
                  `agenda-map-layout-${userId}`,
                  current ? "stack" : "side",
                );
                return !current;
              })
            }
          >
            {sideBySide ? <PanelsTopLeft size={16} /> : <Columns2 size={16} />}
          </button>
          <button
            type="button"
            className="button secondary"
            aria-pressed={measureMode}
            aria-label="Medir distância entre atendimentos"
            title="Marque atendimentos para medir a distância em linha reta"
            onClick={() => {
              setMeasureMode((current) => !current);
              setMeasured([]);
            }}
          >
            <Ruler size={16} />
          </button>
          <button
            type="button"
            className="button secondary"
            aria-label="Dia anterior"
            onClick={() =>
              chooseDay(dayFromArrow("ArrowLeft", day || dateKey(new Date())))
            }
          >
            <ChevronLeft size={16} />
          </button>
          <label className="dispatch-map-date">
            Data{" "}
            <input
              type="date"
              value={day}
              onChange={(event) => chooseDay(event.target.value)}
            />
          </label>
          <button
            type="button"
            className="button secondary"
            aria-label="Próximo dia"
            onClick={() =>
              chooseDay(dayFromArrow("ArrowRight", day || dateKey(new Date())))
            }
          >
            <ChevronRight size={16} />
          </button>
          <button
            type="button"
            className="button secondary"
            aria-pressed={showAll}
            aria-label={
              showAll ? "Ocultar todos os cartões" : "Mostrar todos os cartões"
            }
            title={
              showAll ? "Ocultar todos os cartões" : "Mostrar todos os cartões"
            }
            onClick={() => setShowAll((value) => !value)}
          >
            <MapPin size={16} />
          </button>
          <button
            type="button"
            className="button secondary"
            onClick={() => chooseDay(dateKey(new Date()))}
          >
            Hoje
          </button>
        </div>
      </PageHeading>
      <ErrorBox message={error} />
      {!data &&
        !error &&
        (day ? <MapLoading /> : <p className="muted">Selecione uma data.</p>)}
      {data && (
        <>
          {locatingDay && (
            <MapLoading text="Localizando os endereços do dia…" />
          )}
          {lookupUnavailable && (
            <div className="dispatch-map-retry" role="status">
              <span>Busca de endereços temporariamente indisponível.</span>
              <button
                type="button"
                className="button secondary compact"
                onClick={() => setRevision((value) => value + 1)}
              >
                Tentar novamente
              </button>
            </div>
          )}
          {mapped ||
          data.base ||
          edit ||
          data.appointments.length > 0 ? (
            <AddressMap
              key={day}
              data={data}
              showAll={showAll}
              centerRevision={centerRevision}
              measured={measured}
              preferenceKey={`agenda-map-height-${userId}-${sideBySide ? "side" : "stack"}`}
              selected={selected}
              onPick={selectFromMap}
              onCoordinate={
                edit
                  ? (lat, lng) =>
                      setEdit({
                        ...edit,
                        latitude: lat.toFixed(6),
                        longitude: lng.toFixed(6),
                      })
                  : undefined
              }
            />
          ) : (
            <div className="dispatch-map-empty">
              <MapPin size={20} aria-hidden="true" />
              <strong>
                {locatingDay
                  ? "Buscando pontos no mapa"
                  : "Nenhum ponto localizado nesta data"}
              </strong>
              <span className="muted">
                {missing
                  ? "Os atendimentos do dia aparecem abaixo."
                  : "Selecione outra data para consultar os atendimentos."}
              </span>
            </div>
          )}
          <section className="dispatch-map-list">
            <h2>
              Atendimentos{" "}
              <span className="muted">
                · {mapped} no mapa · {missing} sem coordenadas
              </span>
            </h2>
            {!data.appointments.length && (
              <p className="muted">Nenhum atendimento no dia.</p>
            )}
            {!!data.appointments.length && (
              <div className="dispatch-map-table-head" aria-hidden="true">
                <span>Horário</span>
                <span>Técnico</span>
                <span>Cliente</span>
                <span>Endereço</span>
              </div>
            )}
            {data.appointments.map((row) => (
              <div className="dispatch-map-entry" key={row.id}>
                {measureMode && (
                  <label
                    className="dispatch-distance-choice"
                    title={
                      row.latitude == null
                        ? "Localização indisponível"
                        : "Medir distância deste atendimento"
                    }
                  >
                    <input
                      type="checkbox"
                      aria-label={`Medir distância: ${row.client}`}
                      disabled={row.latitude == null || row.longitude == null}
                      checked={measured.includes(row.id)}
                      onChange={(event) =>
                        setMeasured((current) =>
                          event.target.checked
                            ? [...current, row.id]
                            : current.filter((id) => id !== row.id),
                        )
                      }
                    />
                  </label>
                )}
                <button
                  className={`dispatch-map-row${isUnmapped(row) ? " is-unmapped" : ""}`}
                  title={isUnmapped(row) ? "Localização indisponível no mapa" : undefined}
                  aria-expanded={selected === row.id}
                  aria-controls={
                    selected === row.id
                      ? `dispatch-map-detail-${row.id}`
                      : undefined
                  }
                  onClick={() => {
                    setSelected((current) => (current === row.id ? 0 : row.id));
                    cancelEdit();
                  }}
                  type="button"
                >
                  <MapPin
                    size={16}
                    className={row.latitude == null ? "muted" : ""}
                    aria-hidden="true"
                  />
                  <span>{time(row.starts_at)}</span>
                  <span>{row.technician}</span>
                  <strong>{row.client}</strong>
                  <small>{row.address || "Endereço não informado"}</small>
                  <ChevronDown
                    size={16}
                    className="dispatch-map-expand"
                    aria-hidden="true"
                  />
                </button>
                {selected === row.id && (
                  <div id={`dispatch-map-detail-${row.id}`}>
                    {item && !edit && (
                      <div className="dispatch-map-selected">
                        <div>
                          {sideBySide && (
                            <p className="dispatch-compact-facts">
                              {time(row.starts_at)} · {row.technician}
                              <br />
                              {row.address}
                            </p>
                          )}
                          {onOpen && (
                            <MapDescription key={item.id} id={item.id} />
                          )}
                          {item.location_state === "automatic" && (
                            <small className="muted">
                              Localização estimada pelo endereço
                            </small>
                          )}
                          {item.location_state === "street" && (
                            <small className="muted">
                              Ponto aproximado na rua cadastrada
                            </small>
                          )}
                        </div>
                        {onOpen && (
                          <button
                            className="button secondary compact"
                            onClick={() => onOpen(item.id)}
                          >
                            Abrir atendimento
                          </button>
                        )}
                        {canEdit && !!item.address && (
                          <button
                            className="button secondary compact"
                            onClick={() =>
                              startEdit(item, item.latitude == null)
                            }
                          >
                            <Pencil size={14} />{" "}
                            {item.latitude == null
                              ? "Localizar endereço"
                              : "Editar coordenadas"}
                          </button>
                        )}
                        {item.latitude == null && !canEdit && (
                          <small className="muted">
                            Sem coordenadas — ajuste no cadastro do cliente.
                          </small>
                        )}
                      </div>
                    )}
                    {edit && (
                      <form
                        className="dispatch-coordinate"
                        onSubmit={async (event) => {
                          event.preventDefault();
                          setBusy(true);
                          setError("");
                          try {
                            await send(
                              `/api/clients/${edit.clientId}/coordinates/`,
                              {
                                address_id: edit.addressId,
                                address: edit.address,
                                latitude:
                                  edit.latitude === ""
                                    ? null
                                    : Number(edit.latitude),
                                longitude:
                                  edit.longitude === ""
                                    ? null
                                    : Number(edit.longitude),
                                city: edit.city,
                              },
                              "PATCH",
                            );
                            setEdit(undefined);
                            setRevision((n) => n + 1);
                          } catch (err) {
                            setError((err as Error).message);
                          } finally {
                            setBusy(false);
                          }
                        }}
                      >
                        <h3>
                          Localização de{" "}
                          {
                            data.appointments.find((row) => row.id === edit.id)
                              ?.client
                          }
                        </h3>
                        <p className="muted">
                          Clique no mapa, informe as coordenadas ou busque o
                          endereço. A gravação atualiza o cadastro do cliente.
                        </p>
                        <button
                          type="button"
                          className="button secondary compact"
                          disabled={lookup}
                          onClick={() =>
                            void locateClient(
                              edit.clientId,
                              edit.addressId,
                              edit.address,
                            )
                          }
                        >
                          {lookup ? "Buscando…" : "Buscar endereço"}
                        </button>
                        {candidates && (
                          <div className="dispatch-candidates">
                            {!candidates.length && (
                              <p className="muted">
                                Nenhuma correspondência encontrada.
                              </p>
                            )}
                            {candidates.map((row) => (
                              <button
                                type="button"
                                className="button secondary compact"
                                key={`${row.latitude},${row.longitude}`}
                                onClick={() => {
                                  setEdit({
                                    ...edit,
                                    latitude: String(row.latitude),
                                    longitude: String(row.longitude),
                                    city: row.city || edit.city,
                                  });
                                  setCandidates(undefined);
                                }}
                              >
                                {row.label ||
                                  `${row.latitude}, ${row.longitude}`}
                              </button>
                            ))}
                          </div>
                        )}
                        <div className="form-grid">
                          <Field label="Latitude">
                            <input
                              type="number"
                              min={-90}
                              max={90}
                              step="any"
                              value={edit.latitude}
                              onChange={(event) =>
                                setEdit({
                                  ...edit,
                                  latitude: event.target.value,
                                })
                              }
                            />
                          </Field>
                          <Field label="Longitude">
                            <input
                              type="number"
                              min={-180}
                              max={180}
                              step="any"
                              value={edit.longitude}
                              onChange={(event) =>
                                setEdit({
                                  ...edit,
                                  longitude: event.target.value,
                                })
                              }
                            />
                          </Field>
                          <Field label="Município" full>
                            <input
                              value={edit.city}
                              maxLength={120}
                              onChange={(event) =>
                                setEdit({ ...edit, city: event.target.value })
                              }
                            />
                          </Field>
                        </div>
                        <div className="detail-actions">
                          <button
                            type="button"
                            className="button secondary"
                            onClick={cancelEdit}
                          >
                            Cancelar
                          </button>
                          <button
                            className="button primary"
                            disabled={busy || lookup || !edit.latitude || !edit.longitude}
                          >
                            Salvar coordenadas
                          </button>
                        </div>
                      </form>
                    )}
                  </div>
                )}
              </div>
            ))}
          </section>
          {!!data.suggestions.length && (
            <section className="dispatch-map-list">
              <h2>Sugestões de proximidade</h2>
              {data.suggestions.map((row) => (
                <div className="dispatch-map-hint" key={row.appointment}>
                  <span>
                    {row.client} ↔ {row.nearby_client} · {row.distance} m ·{" "}
                    {row.suggested}
                  </span>
                  {onOpen && (
                    <button
                      className="button secondary compact"
                      onClick={() => onOpen(row.appointment)}
                    >
                      Ver atendimento
                    </button>
                  )}
                </div>
              ))}
            </section>
          )}
        </>
      )}
    </div>
  );
}
