import { useEffect, useState } from "react";
import { api, dateTime } from "./api";
import { ErrorBox } from "./components";
type Storage = {
  collecting: boolean;
  measured_at?: string;
  disk?: { total: number; used: number; free: number } | null;
  database_bytes?: number | null;
  project_bytes?: number;
  complete?: boolean;
  skipped?: number;
};
function bytes(value?: number | null) {
  if (value === undefined || value === null) return "Indisponível";
  const gib = value / 1024 ** 3;
  return gib >= 1
    ? `${gib.toLocaleString("pt-BR", { maximumFractionDigits: 2 })} GiB`
    : `${(value / 1024 ** 2).toLocaleString("pt-BR", { maximumFractionDigits: 1 })} MiB`;
}
export function StorageStatus() {
  const [data, setData] = useState<Storage | null>(null),
    [error, setError] = useState("");
  useEffect(() => {
    let gone = false;
    let timer: ReturnType<typeof setTimeout>;
    let attempts = 0;
    async function load() {
      try {
        const result = await api<Storage>("/api/system/storage/");
        if (gone) return;
        setData(result);
        setError("");
        if (result.collecting && ++attempts < 20)
          timer = setTimeout(load, 2500);
      } catch (e) {
        if (!gone) setError((e as Error).message);
      }
    }
    void load();
    return () => {
      gone = true;
      clearTimeout(timer);
    };
  }, []);
  return (
    <section className="settings-form" aria-label="Armazenamento do sistema">
      <h3>Armazenamento do sistema</h3>
      <ErrorBox message={error} />
      {!data?.measured_at ? (
        <p role="status">Calculando utilização em segundo plano…</p>
      ) : (
        <>
          <dl className="storage-values">
            <div>
              <dt>Volume total</dt>
              <dd>{bytes(data.disk?.total)}</dd>
            </div>
            <div>
              <dt>Utilizado no volume</dt>
              <dd>{bytes(data.disk?.used)}</dd>
            </div>
            <div>
              <dt>Livre no volume</dt>
              <dd>{bytes(data.disk?.free)}</dd>
            </div>
            <div>
              <dt>Arquivos do projeto</dt>
              <dd>
                {bytes(data.project_bytes)}
                {!data.complete && " (parcial)"}
              </dd>
            </div>
            <div>
              <dt>Banco de dados</dt>
              <dd>{bytes(data.database_bytes)}</dd>
            </div>
          </dl>
          {data.disk && (
            <progress
              className="storage-progress"
              aria-label="Utilização do volume"
              max={data.disk.total}
              value={data.disk.used}
            />
          )}
          <p className="muted">
            Arquivos incluem anexos, PDFs antigos, dependências e backups
            acessíveis. O banco indica tamanho lógico. Essas medidas podem se
            sobrepor e não devem ser somadas.
          </p>
          <small className="muted">
            Medição: {dateTime(data.measured_at)}
            {data.collecting ? " · Atualizando…" : ""}
            {!data.complete
              ? " · Alguns arquivos não foram contabilizados nesta medição."
              : ""}
          </small>
        </>
      )}
    </section>
  );
}
