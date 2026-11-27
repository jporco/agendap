import { useEffect, useState } from "react";
import { api, dateTime } from "./api";
import { ErrorBox } from "./components";

type RecordRow = {
  id: string;
  actor: string;
  vehicle_name: string;
  occurred_at: string;
  received_at: string;
  reconciled_at: string | null;
  state: string;
  effective_at: string | null;
  reconciliation_history: { at: string; state: string; note: string }[];
  note: string;
  action: string;
  odometer: number;
  fuel: string;
  notes: string;
  observed: {
    vehicle?: { odometer?: number; holder?: { user_name?: string } | null };
  };
  server_snapshot: { odometer?: number; holder?: { name?: string } | null };
  answers: Record<string, boolean> | null;
  items: Record<string, string>;
  photos: { position: string; url: string }[];
};
const actions: Record<string, string> = {
  pickup: "Retirada",
  daily: "Inspeção",
  return: "Devolução",
};

export function FleetOfflineRecords() {
  const [rows, setRows] = useState<RecordRow[]>([]),
    [next, setNext] = useState<number | null>(null),
    [offset, setOffset] = useState(0),
    [error, setError] = useState("");
  useEffect(() => {
    let active = true;
    const load = () =>
      api<{ results: RecordRow[]; next: number | null }>(
        `/api/fleet/offline/?offset=${offset}`,
      )
        .then((data) => {
          if (active) {
            setRows(data.results);
            setNext(data.next);
            setError("");
          }
        })
        .catch((err) => active && setError(err.message));
    void load();
    const timer = setInterval(() => {
      if (!document.hidden) void load();
    }, 15000);
    return () => {
      active = false;
      clearInterval(timer);
    };
  }, [offset]);
  return (
    <section
      style={{ paddingBlock: 20 }}
      aria-label="Registros da frota no celular"
    >
      <h2>Registros do celular</h2>
      <p className="muted">
        Horário original, recebimento e conciliação automática. Divergências
        preservam o relato do celular e a situação encontrada no servidor, sem
        exigir liberação manual.
      </p>
      <ErrorBox message={error} />
      <div className="table-scroll">
        <table>
          <thead>
            <tr>
              <th>Veículo / técnico</th>
              <th>Registro no celular</th>
              <th>Recebimento no servidor</th>
              <th>Conciliação</th>
            </tr>
          </thead>
          <tbody>
            {rows.map((row) => (
              <tr key={row.id}>
                <td>
                  <strong>{row.vehicle_name}</strong>
                  <small>
                    {row.actor} · {actions[row.action] || row.action}
                  </small>
                </td>
                <td>
                  {dateTime(row.occurred_at)}
                  <small>{row.odometer} km</small>
                  {row.effective_at && row.effective_at !== row.occurred_at && (
                    <small>Ordem efetiva: {dateTime(row.effective_at)}</small>
                  )}
                </td>
                <td>{dateTime(row.received_at)}</td>
                <td>
                  <strong>
                    {row.state === "applied"
                      ? "Aplicado automaticamente"
                      : row.reconciled_at
                        ? "Conciliado com divergência"
                        : "Evidências em envio"}
                  </strong>
                  <p>{row.note}</p>
                  <details>
                    <summary>Registro e situação do servidor</summary>
                    <dl>
                      <dt>Hodômetro informado no celular</dt>
                      <dd>{row.odometer} km</dd>
                      <dt>Hodômetro no servidor ao conciliar</dt>
                      <dd>
                        {row.server_snapshot.odometer ?? "Não informado"} km
                      </dd>
                      <dt>Responsável observado no celular</dt>
                      <dd>
                        {row.observed.vehicle?.holder?.user_name ||
                          "Sem responsável na consulta armazenada"}
                      </dd>
                      <dt>Responsável no servidor ao conciliar</dt>
                      <dd>
                        {row.server_snapshot.holder?.name || "Sem responsável"}
                      </dd>
                    </dl>
                    {(row.reconciliation_history||[]).map((step, index) => (
                      <p key={index}>
                        {dateTime(step.at)} · {step.note}
                      </p>
                    ))}
                    {row.notes && <p>{row.notes}</p>}
                    {row.answers && (
                      <dl>
                        {Object.entries(row.answers).map(([key, ok]) => (
                          <div key={key}>
                            <dt>{row.items[key] || key}</dt>
                            <dd>{ok ? "Normal" : "Problema"}</dd>
                          </div>
                        ))}
                      </dl>
                    )}
                    <div className="fleet-photo-history">
                      {row.photos.map((photo) => (
                        <a
                          key={photo.url}
                          href={photo.url}
                          target="_blank"
                          rel="noreferrer"
                        >
                          <img
                            loading="lazy"
                            src={photo.url}
                            alt={`Foto: ${photo.position}`}
                          />
                        </a>
                      ))}
                    </div>
                  </details>
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {!rows.length && (
        <p className="muted">Nenhum registro do celular recebido.</p>
      )}
      <div className="fleet-actions">
        <button
          className="button secondary"
          disabled={offset === 0}
          onClick={() => setOffset(Math.max(0, offset - 50))}
        >
          Anterior
        </button>
        <button
          className="button secondary"
          disabled={next === null}
          onClick={() => setOffset(next!)}
        >
          Próxima
        </button>
      </div>
    </section>
  );
}
