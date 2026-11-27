import { useCallback, useEffect, useState } from "react";
import { api, dateTime } from "./api";
import "./dispatchNotices.css";

export type DispatchNotice = {
  id: string;
  appointment: number;
  technician: number;
  technician_name: string;
  message: string;
  created_at: string;
  device_created_at: string;
  context: { identifier: string; client_name: string; starts_at: string };
  state: string;
  handled_at: string | null;
  handled_by: string;
  responses?: {id:string;sender_name:string;body:string;created_at:string;state:string}[];
};
type Fetcher = typeof api;
const emptyNotices: DispatchNotice[] = [];
export function useDispatchNotices(enabled: boolean, fetcher: Fetcher = api) {
  const [rows, setRows] = useState<DispatchNotice[]>([]);
  const [error, setError] = useState("");
  const [busy, setBusy] = useState("");
  useEffect(() => {
    setRows([]);
    setError("");
    if (!enabled) return;
    let alive = true;
    let running = false;
    const controller = new AbortController();
    async function load() {
      if (running) return;
      running = true;
      try {
        const result = await fetcher<DispatchNotice[]>(
          "/api/dispatch-notices/",
          { signal: controller.signal },
        );
        if (alive) {
          setRows((current) => JSON.stringify(current) === JSON.stringify(result) ? current : result);
          setError("");
        }
      } catch (e) {
        if (alive) {
          setError((e as Error).message);
          if (
            /permissão|credenciais|authentication/i.test((e as Error).message)
          )
            setRows([]);
        }
      } finally {
        running = false;
      }
    }
    void load();
    const timer = window.setInterval(() => void load(), 7000);
    return () => {
      alive = false;
      controller.abort();
      clearInterval(timer);
    };
  }, [enabled, fetcher]);
  const respond = useCallback(
    async (notice: DispatchNotice, action: "accepted" | "contact") => {
      if (!enabled || busy) return;
      setBusy(notice.id);
      setError("");
      try {
        await fetcher(`/api/dispatch-notices/${notice.id}/respond/`, {
          method: "POST",
          body: JSON.stringify({ action }),
        });
        setRows((current) => current.filter((row) => row.id !== notice.id));
        window.dispatchEvent(new Event("dispatch-notices-changed"));
      } catch (e) {
        setError((e as Error).message);
      } finally {
        setBusy("");
      }
    },
    [enabled, busy, fetcher],
  );
  return {
    rows: enabled ? rows : emptyNotices,
    error: enabled ? error : "",
    busy,
    respond,
  };
}
export type NoticeFeed = ReturnType<typeof useDispatchNotices>;
export function DispatchNoticeCard({
  notice,
  feed,
  onReply,
  readOnly=false,
}: {
  onReply?: (notice:DispatchNotice)=>void;
  readOnly?:boolean;
  notice: DispatchNotice;
  feed: NoticeFeed;
}) {
  return (
    <article
      className="dispatch-notice"
      aria-label={`Aviso de ${notice.technician_name}`}
    >
      <strong>{notice.message}</strong>
      <p>
        #{notice.context.identifier} · {notice.context.client_name}
      </p>
      <small>Atendimento: {dateTime(notice.context.starts_at)}</small>
      <small>
        Enviado por {notice.technician_name} em{" "}
        {dateTime(notice.device_created_at)}
      </small>
      {Math.abs(
        Date.parse(notice.created_at) - Date.parse(notice.device_created_at),
      ) > 60000 && (
        <small>Recebido no servidor: {dateTime(notice.created_at)}</small>
      )}
      {notice.handled_at && <p className="dispatch-result"><b>{notice.state === "accepted" ? "Aceito" : "Contato solicitado"}</b> · {notice.handled_by} · {dateTime(notice.handled_at)}</p>}
      {notice.responses?.map(response=><div className="dispatch-response" key={response.id}><small>{response.sender_name} · {dateTime(response.created_at)}{response.state==='cancelled'?' · Cancelado':''}</small><p>{response.body}</p></div>)}
      <div className="dispatch-actions">
      {notice.state==='pending' && !readOnly && <>
        <button
          className="button compact"
          disabled={!!feed.busy}
          onClick={() => void feed.respond(notice, "accepted")}
        >
          Aceitar
        </button>
        <button
          className="button secondary compact"
          disabled={!!feed.busy}
          onClick={() => void feed.respond(notice, "contact")}
        >
          Entrar em contato
        </button>
      </>}
      {onReply&&!readOnly&&<button className="button secondary compact" onClick={()=>onReply(notice)}>Responder ao técnico</button>}
      </div>
      {feed.error && (
        <p role="alert" className="dispatch-error">
          {feed.error}
        </p>
      )}
    </article>
  );
}
export function OfficeNoticeStack({ enabled }: { enabled: boolean }) {
  const feed = useDispatchNotices(enabled);
  return <NoticeStack feed={feed} />;
}
export function NoticeStack({ feed }: { feed: NoticeFeed }) {
  const [expanded, setExpanded] = useState(false);
  if (!feed.rows.length) return null;
  return (
    <aside
      className="office-dispatch-notices"
      aria-label="Avisos dos técnicos"
      aria-live="polite"
    >
      {(expanded ? feed.rows : feed.rows.slice(0, 3)).map((notice) => (
        <DispatchNoticeCard key={notice.id} notice={notice} feed={feed} />
      ))}
      {feed.rows.length > 3 && (
        <button
          className="button secondary compact"
          onClick={() => setExpanded((value) => !value)}
        >
          {expanded
            ? "Recolher avisos"
            : `Ver todos os ${feed.rows.length} avisos`}
        </button>
      )}
    </aside>
  );
}

export function DispatchHistory({onReply,readOnly=false}:{onReply:(notice:DispatchNotice)=>void;readOnly?:boolean}){
 const [offset,setOffset]=useState(0),[data,setData]=useState<{results:DispatchNotice[];next:number|null}>({results:[],next:null}),[error,setError]=useState(''),[revision,refresh]=useState(0);
 const feed=useDispatchNotices(true);
 useEffect(()=>{let active=true;const load=()=>api<{results:DispatchNotice[];next:number|null}>(`/api/dispatch-notices/?history=1&recent=1&offset=${offset}`).then(r=>{if(active){setData(r);setError('');}}).catch(e=>{if(active)setError(e.message);});void load();const changed=()=>{void load();};const timer=setInterval(changed,10000);window.addEventListener('dispatch-notices-changed',changed);return()=>{active=false;clearInterval(timer);window.removeEventListener('dispatch-notices-changed',changed);};},[offset,revision]);
 const historyFeed={...feed,respond:async(n:DispatchNotice,a:'accepted'|'contact')=>{await feed.respond(n,a);refresh(r=>r+1);}};
 return <section className="dispatch-history" aria-label="Histórico dos avisos dos atendimentos"><h3>Avisos dos atendimentos</h3><p className="muted">Pendentes e já tratados, do mais recente para o mais antigo.</p>{error&&<p role="alert">{error}</p>}{data.results.map(n=><DispatchNoticeCard key={n.id} notice={n} feed={historyFeed} readOnly={readOnly} onReply={onReply}/>)}{!data.results.length&&!error&&<p className="muted">Nenhum aviso de atendimento registrado.</p>}<div className="dispatch-actions"><button className="button secondary compact" disabled={!offset} onClick={()=>setOffset(v=>Math.max(0,v-25))}>Anterior</button><button className="button secondary compact" disabled={data.next===null} onClick={()=>setOffset(data.next!)}>Próxima</button></div></section>;
}
