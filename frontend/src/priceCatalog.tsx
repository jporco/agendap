import { useEffect, useState, type FormEvent } from "react";
import { Search, Star, StickyNote } from "lucide-react";
import { api, send, dateTime, money } from "./api";
import { ErrorBox, Panel } from "./components";
import "./priceCatalog.css";

type Item = {
  id: number;
  name: string;
  description: string;
  code: string;
  category: string;
  unit: string;
  price: string;
  favorite: boolean;
  note: string;
  note_version: number;
};
type Catalog = {
  items: Item[];
  page: number;
  next_page: number | null;
  total: number;
  available: boolean;
  stale: boolean;
  updated_at: string | null;
};
export function PriceCatalog({
  source = "general",
  readOnly = false,
}: {
  source?: "general" | "agenda";
  readOnly?: boolean;
}) {
  const [query, setQuery] = useState(""),
    [page, setPage] = useState(1),
    [data, setData] = useState<Catalog | null>(null),
    [revision, setRevision] = useState(0);
  const [error, setError] = useState(""),
    [loading, setLoading] = useState(false),
    [busy, setBusy] = useState(0);
  const [edit, setEdit] = useState<Item | null>(null),
    [note, setNote] = useState(""),
    [noteError, setNoteError] = useState(""),
    [other, setOther] = useState<{ note: string; note_version: number } | null>(
      null,
    );
  useEffect(() => {
    let active = true;
    const controller = new AbortController();
    const timer = window.setTimeout(() => {
      setLoading(true);
      setError("");
      const timeout = window.setTimeout(() => controller.abort(), 10000);
      api<Catalog>(
        `/api/price-catalog/?source=${source}&page=${page}&q=${encodeURIComponent(query)}`,
        { signal: controller.signal },
      )
        .then((value) => {
          if (active) setData(value);
        })
        .catch((failure) => {
          if (active)
            setError(
              controller.signal.aborted
                ? "Consulta demorou. Tente novamente."
                : failure.message,
            );
        })
        .finally(() => {
          clearTimeout(timeout);
          if (active) setLoading(false);
        });
    }, 250);
    return () => {
      active = false;
      clearTimeout(timer);
      controller.abort();
    };
  }, [source, query, page, revision]);
  async function favorite(item: Item) {
    setBusy(item.id);
    setError("");
    try {
      await send(
        "/api/price-catalog/favorites/",
        { source, id: item.id, favorite: !item.favorite },
        "PUT",
      );
      setPage(1);
      setRevision((value) => value + 1);
    } catch (failure) {
      setError((failure as Error).message);
    } finally {
      setBusy(0);
    }
  }
  async function saveNote(event: FormEvent) {
    event.preventDefault();
    if (!edit) return;
    setBusy(edit.id);
    setNoteError("");
    try {
      await send(
        "/api/price-catalog/favorites/",
        { source, id: edit.id, note, note_version: edit.note_version },
        "PUT",
      );
      setEdit(null);
      setRevision((value) => value + 1);
    } catch (failure) {
      setNoteError((failure as Error).message);
      if ((failure as { status?: number }).status === 409) {
        try {
          const mine = await api<
            {
              source: string;
              item_id: number;
              note: string;
              note_version: number;
            }[]
          >("/api/price-catalog/favorites/");
          setOther(
            mine.find(
              (row) => row.source === source && row.item_id === edit.id,
            ) || null,
          );
        } catch {
          setNoteError(
            "Sua nota foi preservada. Não foi possível consultar a versão atual; tente salvar novamente quando a conexão voltar.",
          );
        }
      }
    } finally {
      setBusy(0);
    }
  }
  return (
    <>
      <section className="price-catalog" aria-label="Consulta de valores">
        <div className="price-catalog-tools">
          <label className="price-catalog-search">
            <Search size={17} />
            <input
              aria-label="Pesquisar valores"
              placeholder="Pesquisar em todos os itens, inclusive favoritos"
              value={query}
              maxLength={120}
              onChange={(event) => {
                setQuery(event.target.value);
                setPage(1);
              }}
            />
          </label>
          <span className="muted" role="status">
            {loading ? "Consultando…" : `${data?.total ?? 0} itens`}
          </span>
        </div>
        <ErrorBox message={error} />
        {data?.updated_at && (
          <p className="price-catalog-updated muted">
            {data.stale ? "Última cópia disponível" : "Atualizado"}:{" "}
            {dateTime(data.updated_at)}
          </p>
        )}
        {data && !data.available && (
          <p className="muted">O catálogo da loja ainda não está disponível.</p>
        )}
        <div className="table-surface">
          <div className="table-scroll">
            <table className="price-catalog-table">
              <thead>
                <tr>
                  <th>Serviço / produto</th>
                  <th>Valor</th>
                  <th>Preferências pessoais</th>
                </tr>
              </thead>
              <tbody>
                {data?.items.map((item) => (
                  <tr
                    key={item.id}
                    className={item.favorite ? "is-favorite" : ""}
                  >
                    <td>
                      <strong>{item.name}</strong>
                      {item.description && (
                        <p className="price-description">{item.description}</p>
                      )}
                      {item.note && (
                        <p className="price-personal-note">
                          <StickyNote size={13} />
                          <span>{item.note}</span>
                        </p>
                      )}
                      <small className="muted">
                        {item.code && `Cód. ${item.code} · `}
                        {item.category}
                      </small>
                    </td>
                    <td>
                      <strong className="price-amount">
                        {money(item.price)}
                      </strong>
                      {item.unit && (
                        <small className="muted">por {item.unit}</small>
                      )}
                    </td>
                    <td>
                      <div className="price-row-actions">
                        <button
                          type="button"
                          className="button secondary compact"
                          aria-label={`${item.favorite ? "Retirar favorito de" : "Favoritar"} ${item.name}`}
                          disabled={!!busy || readOnly}
                          onClick={() => favorite(item)}
                        >
                          <Star
                            size={15}
                            fill={item.favorite ? "currentColor" : "none"}
                          />
                          {item.favorite ? "Favorito" : "Favoritar"}
                        </button>
                        <button
                          type="button"
                          className="button secondary compact"
                          disabled={!!busy || readOnly}
                          onClick={() => {
                            setEdit(item);
                            setNote(item.note);
                            setNoteError("");
                            setOther(null);
                          }}
                        >
                          <StickyNote size={15} />
                          Minha nota
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
                {data?.available && data.items.length === 0 && (
                  <tr>
                    <td colSpan={3}>Nenhum item encontrado.</td>
                  </tr>
                )}
              </tbody>
            </table>
          </div>
        </div>
        {data && data.total > 30 && (
          <div className="store-pagination">
            <button
              className="button secondary compact"
              disabled={page === 1 || loading}
              onClick={() => setPage((value) => value - 1)}
            >
              Anterior
            </button>
            <span>
              Página {page} de {Math.ceil(data.total / 30)}
            </span>
            <button
              className="button secondary compact"
              disabled={!data.next_page || loading}
              onClick={() => setPage((value) => value + 1)}
            >
              Próxima
            </button>
          </div>
        )}
      </section>
      {edit && (
        <Panel
          title="Minha nota"
          subtitle={edit.name}
          onClose={() => !busy && setEdit(null)}
        >
          <form className="panel-body" onSubmit={saveNote}>
            <ErrorBox message={noteError} />
            <label className="field full">
              <span>Anotação pessoal</span>
              <textarea
                value={note}
                rows={5}
                maxLength={2000}
                disabled={!!busy || readOnly}
                onChange={(event) => setNote(event.target.value)}
              />
            </label>
            <p className="muted">
              Visível somente para sua conta. A descrição e o preço da loja não
              são alterados.
            </p>
            {other && (
              <div className="price-note-conflict">
                <p>Nota atual em outro dispositivo:</p>
                <p>{other.note || "Sem nota"}</p>
                <button
                  className="button secondary"
                  type="button"
                  onClick={() => {
                    setNote([other.note, note].filter(Boolean).join("\n\n"));
                    setEdit({ ...edit, note_version: other.note_version });
                    setOther(null);
                  }}
                >
                  Juntar as duas notas
                </button>
              </div>
            )}
            <div className="form-actions client-contact-actions">
              <button
                className="button secondary"
                type="button"
                disabled={!!busy || readOnly}
                onClick={() => setEdit(null)}
              >
                Cancelar
              </button>
              <button className="button primary" disabled={!!busy || !!other}>
                {busy ? "Salvando…" : "Salvar nota"}
              </button>
            </div>
          </form>
        </Panel>
      )}
    </>
  );
}
