import { MessageThread } from "./messageThread";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  MessageSquare,
  Plus,
  Send,
  ArrowLeft,
  CheckCheck,
  Clock,
  Reply,
  Trash2,
  Ban,
  Users,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  Inbox,
} from "lucide-react";
import { api, dateTime, send } from "./api";
import { ErrorBox, Field, Panel } from "./components";
import { DispatchHistory, useDispatchNotices, type DispatchNotice } from "./dispatchNotices";
import type { User } from "./types";
import { VehicleRequestHistory } from "./vehicleRequestHistory";
import "./messagesPage.css";

type Receipt = {
  user: number;
  name: string;
  delivered_at: string | null;
  delivery_confirmed_at: string | null;
  viewed_at: string | null;
  view_confirmed_at: string | null;
  delivered_via: string;
  viewed_via: string;
  mobile_delivered_at: string | null;
  mobile_delivery_confirmed_at: string | null;
  mobile_viewed_at: string | null;
  mobile_view_confirmed_at: string | null;
  last_contact: string | null;
  last_contact_at_send: string | null;
};
type Message = {
  id: string;
  sender: number;
  sender_name: string;
  subject: string;
  body: string;
  kind: string;
  created_at: string;
  server_received_at: string;
  parent: string | null;
  absence_technician?: number | null;
  dispatch_source?: DispatchNotice;
  to_office: boolean;
  can_reply: boolean;
  viewed: boolean;
  receipts: Receipt[];
  replies: number;
  state: string;
  version: number;
  closed_at: string | null;
  closed_by: string;
  can_manage: boolean;
};
type Page = { results: Message[]; next: number | null };

function messageStatus(message: Message, user: User) {
  if(message.dispatch_source && message.id===message.dispatch_source.id)return message.dispatch_source.state==="accepted"?"Aceito":message.dispatch_source.state==="contact"?"Contato solicitado":"Aguardando resposta";
  if (message.state === "cancelled") return "Cancelado";
  if (message.closed_at) return "Fechado";
  if (message.sender !== user.id)
    return message.viewed ? "Visualizado" : "Não visualizado";
  if (message.receipts.some((receipt) => receipt.viewed_at))
    return "Visualizado";
  return message.receipts.some((receipt) => receipt.delivered_at)
    ? "Recebido"
    : "Enviado";
}

function recipients(message: Message, user: User) {
  if (message.to_office) return "Administração";
  const names = message.receipts.map((receipt) => receipt.name).filter(Boolean);
  if (names.length) return names.join(", ");
  if (message.sender !== user.id && !message.absence_technician) return "Você";
  return "Destinatários do aviso";
}

function replyDestination(message:Message,user:User){return message.dispatch_source?(message.dispatch_source.technician===user.id?'Administração':message.dispatch_source.technician_name):message.sender_name;}

export default function MessagesPage({
  user,
  initialId,
}: {
  user: User;
  initialId?: string | null;
}) {
  const [focused, setFocused] = useState<Message | null>(null);
  const [rows, setRows] = useState<Message[]>([]),
    [next, setNext] = useState<number | null>(null),
    [offset, setOffset] = useState(0);
  const [tab, setTab] = useState("all"),
    [selected, setSelected] = useState<string | null>(null),
    [compose, setCompose] = useState(false),
    [reply, setReply] = useState<Message | null>(null);
  const canViewVehicleHistory = !!user.capabilities.view_dispatch_notices && !!user.capabilities.view_vehicle_distance_requests;
  const vehicleHistory = tab === "vehicle-requests" && canViewVehicleHistory;
  const [subject, setSubject] = useState(""),
    [body, setBody] = useState(""),
    [kind, setKind] = useState("information"),
    [office, setOffice] = useState(!user.capabilities.send_team_messages),
    [targets, setTargets] = useState<number[]>([]);
  const [contacts, setContacts] = useState<{ id: number; name: string }[]>([]),
    [error, setError] = useState(""),
    [busy, setBusy] = useState(false);
  const [confirmation, setConfirmation] = useState<{
    message: Message;
    action: "cancel" | "delete";
  } | null>(null);
  const [actionError, setActionError] = useState("");
  const newButton = useRef<HTMLButtonElement>(null);
  const confirmationOrigin = useRef<HTMLButtonElement | null>(null);
  const returnFocus = useRef<HTMLButtonElement | null>(null);
  const safeAction = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    if (confirmation) safeAction.current?.focus();
  }, [confirmation]);
  useEffect(() => {
    if (!confirmation && !busy && returnFocus.current) {
      returnFocus.current.focus();
      returnFocus.current = null;
    }
  }, [confirmation, busy]);
  const pending = useRef(
      new Map<
        string,
        { id: string; delivered_at: string; viewed_at?: string }
      >(),
    ),
    delivered = useRef(new Set<string>()),
    generation = useRef(0);
  const requestId = useRef(crypto.randomUUID()),
    receiptBusy = useRef(false);
  const submitted = useRef<Record<string, unknown> | null>(null);
  const dispatchFeed=useDispatchNotices(!!user.capabilities.receive_dispatch_notices);
  const [dispatchSource,setDispatchSource]=useState<DispatchNotice|null>(null);
  const flushReceipts = useCallback(async () => {
    if (user.read_only || receiptBusy.current || !pending.current.size) return;
    receiptBusy.current = true;
    const sent = [...pending.current.values()].slice(0, 100);
    try {
      await send("/api/team-messages/receipts/", { receipts: sent });
      for (const row of sent) {
        delivered.current.add(row.id);
        if (pending.current.get(row.id) === row) pending.current.delete(row.id);
      }
    } finally {
      receiptBusy.current = false;
    }
  }, [user.read_only]);
  const load = useCallback(async () => {
    if (tab === "vehicle-requests" && !selected) return;
    const current = ++generation.current;
    const data = await api<Page>(`/api/team-messages/?offset=${offset}&box=${tab}`);
    let detail = selected
      ? data.results.find((row) => row.id === selected)
      : null;
    if (selected && !detail) {
      const response = await api<Page>(
        `/api/team-messages/?id=${encodeURIComponent(selected)}`,
      );
      detail = response.results[0] || null;
    }
    if (current !== generation.current) return;
    setFocused(detail || null);
    if (selected && !detail) setSelected(null);
    setRows(data.results);
    setNext(data.next);
    for (const row of data.results)
      if (
        row.sender !== user.id &&
        !delivered.current.has(row.id) &&
        !pending.current.has(row.id)
      )
        pending.current.set(row.id, {
          id: row.id,
          delivered_at: new Date().toISOString(),
        });
    await flushReceipts();
  }, [offset, selected, tab, user.id, flushReceipts]);
  useEffect(() => {
    let active = true;
    const update = () => {
      if (active && !document.hidden)
        load().catch((err) => active && setError(err.message));
    };
    update();
    const timer = setInterval(update, 10000);
    window.addEventListener("team-messages-changed", update);
    return () => {
      active = false;
      ++generation.current;
      clearInterval(timer);
      window.removeEventListener("team-messages-changed", update);
    };
  }, [load]);
  useEffect(() => {
    if (!user.capabilities.send_team_messages) return;
    let active = true;
    api<{ id: number; name: string }[]>("/api/team-messages/contacts/")
      .then((value) => active && setContacts(value))
      .catch((err) => active && setError(err.message));
    return () => {
      active = false;
    };
  }, [user.capabilities.send_team_messages]);
  useEffect(() => {
    if (!initialId) return;
    setCompose(false);
    setTab("all");
    setSelected(initialId);
  }, [initialId]);
  const item =
    rows.find((row) => row.id === selected) ||
    (focused?.id === selected ? focused : undefined);
  useEffect(() => {
    if (!item || item.sender === user.id) return;
    const mark = () => {
      if (document.hidden) return;
      const at = new Date().toISOString();
      const previous = pending.current.get(item.id);
      pending.current.set(item.id, {
        id: item.id,
        delivered_at: previous?.delivered_at || at,
        viewed_at: previous?.viewed_at || at,
      });
      flushReceipts().catch((err) => setError(err.message));
    };
    mark();
    document.addEventListener("visibilitychange", mark);
    return () => document.removeEventListener("visibilitychange", mark);
  }, [item?.id, user.id, flushReceipts]);
  function start(parent: Message | null = null) {
    if(user.read_only)return;
    submitted.current = null;
    setReply(parent);
    setDispatchSource(null);
    setSubject(parent ? `Re: ${parent.subject}`.slice(0, 100) : "");
    setBody("");
    setKind("information");
    setOffice(!parent && !user.capabilities.send_team_messages);
    setTargets([]);
    requestId.current = crypto.randomUUID();
    setCompose(true);
  }
  function closeConfirmation() {
    returnFocus.current = confirmationOrigin.current;
    setConfirmation(null);
  }
  const visible = rows;
  const absenceGroups = new Map<number, Message[]>();
  for (const row of visible) {
    if (row.absence_technician && !row.to_office) {
      const group = absenceGroups.get(row.absence_technician) ?? [];
      group.push(row);
      absenceGroups.set(row.absence_technician, group);
    }
  }
  async function manage(message: Message, action: "cancel" | "delete") {
    if (busy) return;
    setBusy(true);
    setActionError("");
    try {
      const result = await send<Message>(
        `/api/team-messages/${message.id}/action/`,
        { action, version: message.version },
      );
      setFocused(result);
      if (action === "delete") setSelected(null);
      closeConfirmation();
      if (action === "delete") returnFocus.current = newButton.current;
      await load().catch((e: Error) => setError(e.message));
      window.dispatchEvent(new Event("team-messages-changed"));
    } catch (e) {
      setActionError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }
  return (
    <section
      className="messages-page"
      onKeyDownCapture={(event) => {
        if (!confirmation || event.key !== "Tab") return;
        const dialog = (event.target as HTMLElement).closest("dialog");
        if (!dialog) return;
        const buttons = [
          ...dialog.querySelectorAll<HTMLButtonElement>(
            "button:not(:disabled)",
          ),
        ];
        const first = buttons[0],
          last = buttons.at(-1);
        if (event.shiftKey && document.activeElement === first) {
          event.preventDefault();
          last?.focus();
        } else if (!event.shiftKey && document.activeElement === last) {
          event.preventDefault();
          first?.focus();
        }
      }}
    >
      <header className="page-header">
        <div>
          <p className="eyebrow">COMUNICAÇÃO DA EQUIPE</p>
          <h1>Avisos</h1>
          <p>Comunicados, pedidos e confirmações de recebimento.</p>
        </div>
        <button
          ref={newButton}
          className="button primary"
          disabled={busy || compose || !!user.read_only}
          onClick={() => start()}
        >
          <Plus size={17} />
          Novo aviso
        </button>
      </header>
      <ErrorBox message={error} />
      <nav className="page-tabs" aria-label="Seções de avisos">
        {[
          ["all", "Todos os avisos"],
          ["inbox", "Recebidos"],
          ["sent", "Enviados"],
          ...(user.capabilities.view_dispatch_notices
            ? [["appointments", "Avisos dos atendimentos"]]
            : []),
          ["previous", "Avisos anteriores"],
          ...(canViewVehicleHistory ? [["vehicle-requests", "Solicitações de carro"]] : []),
        ].map(([id, label]) => (
          <button
            key={id}
            className={tab === id ? "active" : ""}
            onClick={() => {
              setTab(id);
              setError("");
              setSelected(null);
              setCompose(false);
              setOffset(0);
            }}
          >
            {label}
          </button>
        ))}
      </nav>
      {compose && (
        <form
          className="message-compose"
          onSubmit={async (event) => {
            event.preventDefault();
            if (busy) return;
            setBusy(true);
            setError("");
            try {
              if (!submitted.current)
                submitted.current = {
                  id: requestId.current,
                  subject,
                  body,
                  kind,
                  created_at: new Date().toISOString(),
                  recipients: reply ? [] : targets,
                  to_office: reply ? false : office,
                  ...(reply ? { parent: reply.id } : {}),
                  ...(dispatchSource ? {dispatch_notice:dispatchSource.id} : {}),
                };
              await send("/api/team-messages/", submitted.current);
              submitted.current = null;
              setCompose(false);
              setTab("sent");
              await load();
            } catch (err) {
              setError((err as Error).message);
              const status = (err as Error & { status?: number }).status;
              if (status && status < 500) submitted.current = null;
            } finally {
              setBusy(false);
            }
          }}
        >
          <div className="message-section-heading">
            <span className="message-symbol">
              <Send size={20} />
            </span>
            <div>
              <h2>{reply ? "Responder aviso" : "Novo aviso"}</h2>
              <p>
                {reply
                  ? `Resposta para ${replyDestination(reply,user)}`
                  : "Escolha o destino e escreva a mensagem para a equipe."}
              </p>
            </div>
          </div>
          {dispatchSource && <blockquote className="message-reply-context"><strong>{dispatchSource.technician_name} · #{dispatchSource.context.identifier}</strong><p>{dispatchSource.message}</p></blockquote>}
          {reply && (
            <blockquote className="message-reply-context">
              <strong>{reply.subject}</strong>
              <p>
                {reply.body.slice(0, 320)}
                {reply.body.length > 320 ? "…" : ""}
              </p>
            </blockquote>
          )}
          <fieldset
            className="message-fields"
            disabled={busy || !!submitted.current}
          >
            <div className="form-grid message-compose-heading">
              <Field label="Tipo">
                <select
                  value={kind}
                  onChange={(event) => setKind(event.target.value)}
                >
                  <option value="information">Informação / aviso</option>
                  <option value="request">Pedido / solicitação</option>
                </select>
              </Field>
              <Field label="Assunto">
                <input
                  required
                  maxLength={100}
                  placeholder="Resumo do aviso"
                  value={subject}
                  onChange={(event) => setSubject(event.target.value)}
                />
              </Field>
            </div>
            {dispatchSource ? (<p className="message-destination"><Reply size={16}/> Para {dispatchSource.technician_name}</p>) : reply ? (
              <p className="message-destination">
                <Reply size={16} /> Para {replyDestination(reply,user)}
              </p>
            ) : (
              <>
                {user.capabilities.send_team_messages ? (
                  <label className="message-office-option">
                    <input
                      type="checkbox"
                      checked={office}
                      onChange={(event) => {
                        setOffice(event.target.checked);
                        if (event.target.checked) setTargets([]);
                      }}
                    />
                    Administração habilitada para receber avisos
                  </label>
                ) : (
                  <p className="muted">
                    Para: administração habilitada para receber avisos
                  </p>
                )}
                {user.capabilities.send_team_messages && (
                  <fieldset className="message-targets">
                    <legend>
                      <Users size={16} /> Destinatários{" "}
                      <span>{targets.length} selecionado(s)</span>
                    </legend>
                    {contacts
                      .filter((person) => person.id !== user.id)
                      .map((person) => (
                        <label
                          key={person.id}
                          className={
                            targets.includes(person.id) ? "selected" : ""
                          }
                        >
                          <input
                            type="checkbox"
                            checked={targets.includes(person.id)}
                            onChange={(event) => {
                              setOffice(false);
                              setTargets((old) =>
                                event.target.checked
                                  ? [...old, person.id]
                                  : old.filter((id) => id !== person.id),
                              );
                            }}
                          />
                          {person.name}
                        </label>
                      ))}
                  </fieldset>
                )}
              </>
            )}
            <Field label="Mensagem">
              <textarea
                required
                rows={4}
                maxLength={3000}
                placeholder="Descreva a informação ou solicitação…"
                value={body}
                onChange={(event) => setBody(event.target.value)}
              />
            </Field>
          </fieldset>
          {submitted.current && !busy && (
            <p className="muted">
              Envio ainda não confirmado. Tente enviar novamente para consultar
              a mesma mensagem sem duplicá-la.
            </p>
          )}
          <div className="message-form-footer">
            <small className="muted">{body.length} / 3.000 caracteres</small>
            <div className="message-actions">
              <button
                type="button"
                className="button secondary"
                disabled={busy}
                onClick={() => setCompose(false)}
              >
                Cancelar
              </button>
              <button
                className="button primary"
                disabled={busy || (!dispatchSource && !reply && !office && !targets.length)}
              >
                <Send size={16} />
                {busy
                  ? "Enviando…"
                  : submitted.current
                    ? "Tentar novamente"
                    : "Enviar"}
              </button>
            </div>
          </div>
        </form>
      )}
      {!compose && !item && tab === "appointments" && user.capabilities.view_dispatch_notices && <DispatchHistory readOnly={!!user.read_only || !user.capabilities.receive_dispatch_notices} onReply={notice=>{start();setDispatchSource(notice);setOffice(false);setTargets([]);setSubject(`Re: #${notice.context.identifier} · ${notice.context.client_name}`.slice(0,100));}}/>}
      {!compose && !item && vehicleHistory && <VehicleRequestHistory />}
      {!compose && (tab === "appointments" || (vehicleHistory && !item)) ? null : !compose && item ? (
        <section className="message-detail">
          {item.dispatch_source && item.id===item.dispatch_source.id && <div className="dispatch-result"><p>Atendimento #{item.dispatch_source.context.identifier} · {item.dispatch_source.context.client_name}</p>{item.dispatch_source.handled_at&&<p>{item.dispatch_source.state==='accepted'?'Aceito':'Contato solicitado'} por {item.dispatch_source.handled_by} · {dateTime(item.dispatch_source.handled_at)}</p>}{item.dispatch_source.state==='pending'&&user.capabilities.receive_dispatch_notices&&!user.read_only&&<div className="dispatch-actions"><button className="button secondary" disabled={!!dispatchFeed.busy} onClick={async()=>{await dispatchFeed.respond(item.dispatch_source!,'accepted');await load();}}>Aceitar</button><button className="button secondary" disabled={!!dispatchFeed.busy} onClick={async()=>{await dispatchFeed.respond(item.dispatch_source!,'contact');await load();}}>Entrar em contato</button></div>}</div>}
          {item.dispatch_source&&item.id!==item.dispatch_source.id&&<blockquote className="message-reply-context"><strong>{item.dispatch_source.technician_name} · #{item.dispatch_source.context.identifier}</strong><p>{item.dispatch_source.message}</p></blockquote>}
          <div className="message-detail-toolbar">
            <button
              className="button secondary"
              onClick={() => setSelected(null)}
            >
              <ArrowLeft size={16} />
              Voltar
            </button>
            <span className="message-state" data-state={item.state}>
              {messageStatus(item, user)}
            </span>
          </div>
          <header className="message-detail-heading">
            <span className="message-symbol">
              <MessageSquare size={22} />
            </span>
            <div>
              <p className="message-kind">
                {item.kind === "request"
                  ? "Pedido / solicitação"
                  : "Informação / aviso"}
              </p>
              <h2>{item.subject}</h2>
            </div>
          </header>
          {item.state === "cancelled" && (
            <p className="message-lifecycle" role="status">
              Aviso cancelado. O histórico de envio e recebimento foi
              preservado.
            </p>
          )}
          {item.closed_at && !(item.dispatch_source && item.id===item.dispatch_source.id) && (
            <p className="muted">
              Fechado por {item.closed_by} · {dateTime(item.closed_at)}
            </p>
          )}
          <div className="message-envelope">
            <div>
              <span>De</span>
              <strong>{item.sender_name}</strong>
            </div>
            <div>
              <span>Para</span>
              <strong>{recipients(item, user)}</strong>
            </div>
            <div>
              <span>Enviado em</span>
              <time>{dateTime(item.created_at)}</time>
            </div>
          </div>
          <p className="message-body">{item.body}</p>
          <MessageThread id={item.id} sourceId={item.dispatch_source?.id} user={user} onReply={row=>start(row as Message)}/>
          <div className="message-content-footer">
            <span>
              <CheckCheck size={15} /> Confirmado no servidor:{" "}
              {dateTime(item.server_received_at)}
            </span>
          </div>
          <div className="message-detail-actions">
            {!user.read_only && item.can_reply && (
              <button className="button primary" onClick={() => start(item)}>
                <Reply size={16} /> Responder
              </button>
            )}
            {!user.read_only && item.can_manage && (
              <div className="message-actions">
                {item.state === "active" && (
                  <button
                    className="button secondary"
                    disabled={busy}
                    onClick={(event) => {
                      confirmationOrigin.current = event.currentTarget;
                      setActionError("");
                      setConfirmation({ message: item, action: "cancel" });
                    }}
                  >
                    <Ban size={16} /> Cancelar envio
                  </button>
                )}
                <button
                  className="button danger-ghost"
                  disabled={busy}
                  onClick={(event) => {
                    confirmationOrigin.current = event.currentTarget;
                    setActionError("");
                    setConfirmation({ message: item, action: "delete" });
                  }}
                >
                  <Trash2 size={16} /> Apagar aviso
                </button>
              </div>
            )}
          </div>
          {item.receipts.length > 0 && (
            <>
              <div className="message-receipts-heading">
                <h3>Entrega e visualização</h3>
                <span>{item.receipts.length} destinatário(s)</span>
              </div>
              <div className="table-scroll">
                <table>
                  <thead>
                    <tr>
                      <th>Destinatário</th>
                      <th>No celular</th>
                      <th>Recebimento</th>
                      <th>Visualização</th>
                      <th>Última comunicação do aplicativo</th>
                    </tr>
                  </thead>
                  <tbody>
                    {item.receipts.map((receipt) => (
                      <tr key={receipt.user}>
                        <td data-label="Destinatário">{receipt.name}</td>
                        <td data-label="No celular">
                          {receipt.mobile_delivered_at ? (
                            <>
                              Recebido: {dateTime(receipt.mobile_delivered_at)}
                              <small>
                                Confirmado:{" "}
                                {dateTime(
                                  receipt.mobile_delivery_confirmed_at!,
                                )}
                              </small>
                            </>
                          ) : (
                            "Aguardando confirmação do APK"
                          )}
                          <small>
                            {receipt.mobile_viewed_at
                              ? `Visualizado: ${dateTime(receipt.mobile_viewed_at)}`
                              : "Ainda não visualizado no APK"}
                          </small>
                        </td>
                        <td data-label="Recebimento">
                          {receipt.delivered_at ? (
                            <>
                              <CheckCheck size={14} />{" "}
                              {dateTime(receipt.delivered_at)} ·{" "}
                              {receipt.delivered_via === "apk"
                                ? "celular"
                                : "web"}
                              <small>
                                Confirmação:{" "}
                                {dateTime(receipt.delivery_confirmed_at!)}
                              </small>
                            </>
                          ) : (
                            <>
                              <Clock size={14} /> Aguardando confirmação
                            </>
                          )}
                        </td>
                        <td data-label="Visualização">
                          {receipt.viewed_at ? (
                            <>
                              {dateTime(receipt.viewed_at)} ·{" "}
                              {receipt.viewed_via === "apk" ? "celular" : "web"}
                              <small>
                                Confirmação:{" "}
                                {dateTime(receipt.view_confirmed_at!)}
                              </small>
                            </>
                          ) : (
                            "Ainda não confirmada"
                          )}
                        </td>
                        <td data-label="Última comunicação do aplicativo">
                          {receipt.last_contact
                            ? dateTime(receipt.last_contact)
                            : "Sem comunicação registrada"}
                          <small>
                            Ao enviar:{" "}
                            {receipt.last_contact_at_send
                              ? dateTime(receipt.last_contact_at_send)
                              : "não registrada"}
                          </small>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
              <p className="form-note">
                Recebimento confirma que o conteúdo chegou ao aplicativo ou web.
                Visualização confirma a abertura da mensagem, não garante
                compreensão. Última comunicação é estimativa de presença, não
                prova conexão contínua.
              </p>
            </>
          )}

        </section>
      ) : (
        !compose &&
        tab !== "appointments" && (
          <>
            <div className="message-list">
              {(() => {
                const renderMessage = (row: Message) => (
                <button
                  key={row.id}
                  className={`message-list-row ${row.sender !== user.id && !row.viewed && row.state === "active" && !row.closed_at ? "unread" : ""}`}
                  onClick={() => setSelected(row.id)}
                >
                  <span className="message-symbol">
                    <MessageSquare size={20} />
                  </span>
                  <span className="message-list-content">
                    <strong>{row.subject}</strong>
                    <small>
                      {row.sender_name} → {recipients(row, user)}
                    </small>
                    <span className="message-preview">
                      {row.body.slice(0, 150)}
                    </span>
                  </span>
                  <span className="message-list-trailing">
                    <time>{dateTime(row.created_at)}</time>
                    <span className="message-state" data-state={row.state}>
                      {messageStatus(row, user)}
                    </span>
                  </span>
                  <ChevronRight className="message-row-chevron" size={17} />
                </button>
                );
                return visible.map((row) => {
                  const group = row.absence_technician && !row.to_office
                    ? absenceGroups.get(row.absence_technician)
                    : undefined;
                  if (!group || group.length < 2) return renderMessage(row);
                  if (group[0] !== row) return null;
                  const technician = row.receipts.find((receipt) => receipt.user === row.absence_technician);
                  return (
                    <details className="message-group" key={`absence-${row.absence_technician}`}>
                      <summary className="message-list-row message-group-toggle">
                        <span className="message-symbol"><MessageSquare size={20} /></span>
                        <span className="message-list-content">
                          <strong>{technician?.name || recipients(row, user)}</strong>
                          <small>Folgas e indisponibilidades</small>
                        </span>
                        <span className="message-state">{group.length} avisos</span>
                        <ChevronDown className="message-group-chevron" size={17} aria-hidden="true" />
                      </summary>
                      <div className="message-group-items">{group.map(renderMessage)}</div>
                    </details>
                  );
                });
              })()}
            </div>
            {!visible.length && !(tab === "inbox" && user.capabilities.receive_dispatch_notices) && (
              <div className="message-empty">
                <Inbox size={30} />
                <h2>Nenhum aviso nesta página</h2>
                <p>
                  {tab === "sent"
                    ? "Os avisos enviados por você aparecerão aqui."
                    : tab === "previous"
                      ? "Avisos com 48 horas ou mais aparecem aqui."
                      : "Os avisos recentes desta seção aparecerão aqui."}
                </p>
              </div>
            )}
            <footer className="message-pagination">
              <small>{visible.length} aviso(s) nesta página</small>
              <div className="message-actions">
                <button
                  className="button secondary"
                  disabled={!offset}
                  onClick={() => setOffset(Math.max(0, offset - 50))}
                >
                  <ChevronLeft size={16} /> Anterior
                </button>
                <button
                  className="button secondary"
                  disabled={next === null}
                  onClick={() => setOffset(next!)}
                >
                  Próxima <ChevronRight size={16} />
                </button>
              </div>
            </footer>
          </>
        )
      )}
      {confirmation && (
        <Panel
          title={
            confirmation.action === "delete"
              ? "Apagar aviso?"
              : "Cancelar envio?"
          }
          onClose={() => {
            if (!busy) closeConfirmation();
          }}
        >
          <div className="panel-body message-confirmation" aria-busy={busy}>
            <p className="message-confirmation-subject">
              {confirmation.message.subject}
            </p>
            <p>
              {confirmation.action === "delete"
                ? "O aviso será retirado das listas. O conteúdo, os recibos e o histórico serão preservados no sistema."
                : "O aviso será cancelado e não aceitará novas respostas. Notificações e conteúdo já recebidos não podem ser desfeitos."}
            </p>
            <ErrorBox message={actionError} />
            <div className="message-actions">
              <button
                className="button secondary"
                ref={safeAction}
                autoFocus
                disabled={busy}
                onClick={closeConfirmation}
              >
                Voltar
              </button>
              <button
                className="button danger"
                disabled={busy}
                onClick={() =>
                  void manage(confirmation.message, confirmation.action)
                }
              >
                {busy
                  ? "Aguarde…"
                  : confirmation.action === "delete"
                    ? "Apagar aviso"
                    : "Cancelar envio"}
              </button>
            </div>
          </div>
        </Panel>
      )}
    </section>
  );
}
