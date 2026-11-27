import { useEffect, useState } from "react";
import { api, dateKey, dateTime } from "./api";
import { Panel, Field, ErrorBox } from "./components";
type Point = {
  id: number;
  appointment_id: number;
  appointment_identifier: string;
  latitude: number;
  longitude: number;
  accuracy: number;
  captured_at: string;
  address: string;
  map_url: string;
};
export function LocationHistoryButton({
  id,
  name,
}: {
  id: number;
  name: string;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button className="button secondary" onClick={() => setOpen(true)}>
        Histórico de localização
      </button>
      {open && <History id={id} name={name} onClose={() => setOpen(false)} />}
    </>
  );
}
function History({
  id,
  name,
  onClose,
}: {
  id: number;
  name: string;
  onClose: () => void;
}) {
  const [start, setStart] = useState(dateKey(new Date())),
    [end, setEnd] = useState(dateKey(new Date())),
    [rows, setRows] = useState<Point[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const url = `/api/team/${id}/locations/?start=${start}&end=${end}`;
  useEffect(() => {
    let alive = true;
    setBusy(true);
    setError("");
    api<{ results: Point[] }>(url)
      .then((data) => {
        if (alive) setRows(data.results);
      })
      .catch((e) => {
        if (alive) {
          setRows([]);
          setError(e.message);
        }
      })
      .finally(() => {
        if (alive) setBusy(false);
      });
    return () => {
      alive = false;
    };
  }, [url]);
  return (
    <Panel title={`Histórico de localização · ${name}`} onClose={onClose} wide>
      <div className="panel-body">
        <p className="muted">
          Últimas 72 horas, no horário de Brasília. Os registros de cada etapa
          continuam preservados no atendimento.
        </p>
        <div className="form-grid">
          <Field label="De">
            <input
              type="date"
              value={start}
              onChange={(e) => setStart(e.target.value)}
            />
          </Field>
          <Field label="Até">
            <input
              type="date"
              value={end}
              onChange={(e) => setEnd(e.target.value)}
            />
          </Field>
        </div>
        <ErrorBox message={error} />
        {!error && (
          <a className="button secondary" href={`${url}&export=1`}>
            Exportar para consulta / impressão
          </a>
        )}
        {busy ? (
          <p>Carregando posições…</p>
        ) : (
          <table className="data-table">
            <thead>
              <tr>
                <th>Data e hora</th>
                <th>Endereço / posição</th>
                <th>Mapa</th>
              </tr>
            </thead>
            <tbody>
              {rows.map((p) => (
                <tr key={p.id}>
                  <td>
                    {dateTime(p.captured_at)}
                    {p.appointment_identifier && <small>Atendimento #{p.appointment_identifier}</small>}
                  </td>
                  <td>
                    {p.address || "Endereço não disponível"}
                    <small>
                      {p.latitude.toFixed(6)}, {p.longitude.toFixed(6)} · ±
                      {Math.round(p.accuracy)} m
                    </small>
                  </td>
                  <td>
                    <a href={p.map_url} target="_blank" rel="noreferrer">
                      Abrir mapa
                    </a>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
        {!busy && !rows.length && <p>Sem posições no período selecionado.</p>}
        <small className="muted">
          Endereços aproximados ·{" "}
          <a
            href="https://www.openstreetmap.org/copyright"
            target="_blank"
            rel="noreferrer"
          >
            OpenStreetMap
          </a>
          . A posição do mapa usa as coordenadas registradas.
        </small>
      </div>
    </Panel>
  );
}
