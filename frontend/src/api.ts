let csrf = "";
let authEpoch = 0;
export function advanceAuthEpoch() {
  authEpoch++;
}
export const AUTH_EXPIRED = "agenda-auth-expired";
export const NETWORK_ERROR = "network_error";
export const NETWORK_MESSAGE =
  "Sem conexão com o servidor. Tente de novo em instantes.";

export function setCsrf(token: string) {
  csrf = token;
}

export function isNetworkError(error: unknown): boolean {
  return (
    !!error &&
    typeof error === "object" &&
    (error as { code?: string }).code === NETWORK_ERROR
  );
}

function networkFailure() {
  return Object.assign(new Error(NETWORK_MESSAGE), { code: NETWORK_ERROR });
}

async function fetchOnce(path: string, request: RequestInit): Promise<Response> {
  try {
    return await fetch(path, request);
  } catch (error) {
    if (error instanceof DOMException && error.name === "AbortError") throw error;
    if ((error as { name?: string })?.name === "AbortError") throw error;
    throw networkFailure();
  }
}

/** Retries only transport failures; aborted requests are not retried. */
async function fetchWithRetry(
  path: string,
  request: RequestInit,
  attempts = 3,
): Promise<Response> {
  let last: unknown;
  for (let attempt = 0; attempt < attempts; attempt++) {
    try {
      return await fetchOnce(path, request);
    } catch (error) {
      last = error;
      if (
        (error instanceof DOMException && error.name === "AbortError") ||
        (error as { name?: string })?.name === "AbortError" ||
        !isNetworkError(error) ||
        attempt === attempts - 1
      )
        throw error;
      await new Promise((resolve) =>
        setTimeout(resolve, 400 * 2 ** attempt),
      );
    }
  }
  throw last instanceof Error ? last : networkFailure();
}

export async function api<T = any>(
  path: string,
  options: RequestInit = {},
): Promise<T> {
  const epoch = authEpoch;
  const cookie = document.cookie
    .split("; ")
    .find((v) => v.startsWith("csrftoken="))
    ?.split("=")[1];
  const headers: Record<string, string> = {
    "X-CSRFToken": cookie || csrf,
    ...(options.body instanceof FormData
      ? {}
      : { "Content-Type": "application/json" }),
    ...(options.headers as Record<string, string>),
  };
  const request: RequestInit = {
    ...options,
    credentials: "same-origin",
    headers,
  };
  const response = await fetchWithRetry(path, request);
  if (response.status === 204) return undefined as T;
  // Proxy/gateway HTML (502/503/504) is a transient outage — same handling as offline.
  if (response.status === 502 || response.status === 503 || response.status === 504)
    throw networkFailure();
  let result: any;
  try {
    result = await response.json();
  } catch {
    if (!response.ok) throw networkFailure();
    throw Object.assign(new Error("Falha de comunicação com o servidor."), {
      status: response.status,
    });
  }
  if (!response.ok) {
    if (response.status === 423 && epoch === authEpoch)
      window.dispatchEvent(new Event("agenda-lock-changed"));
    if (
      epoch === authEpoch &&
      !headers["X-Agenda-Monitor"] &&
      (response.status === 401 || result.code === "authentication_required")
    )
      window.dispatchEvent(new Event(AUTH_EXPIRED));
    const message =
      typeof result.detail === "string"
        ? result.detail
        : Array.isArray(result.detail)
          ? result.detail.map(String).join(" ")
          : Array.isArray(result)
            ? result.map(String).join(" ")
            : Object.entries(result)
                .map(
                  ([k, v]) =>
                    `${k === "non_field_errors" ? "" : k + ": "}${Array.isArray(v) ? v.join(" ") : v}`,
                )
                .join(" ");
    throw Object.assign(
      new Error(message || "Não foi possível concluir a operação."),
      { status: response.status, code: result.code, payload: result },
    );
  }
  return result;
}
export const send = <T = any>(path: string, data: unknown, method = "POST") =>
  api<T>(path, { method, body: JSON.stringify(data) });
export const money = (value: string | number) =>
  Number(value).toLocaleString("pt-BR", { style: "currency", currency: "BRL" });
export const dateKey = (value: Date) =>
  `${value.getFullYear()}-${String(value.getMonth() + 1).padStart(2, "0")}-${String(value.getDate()).padStart(2, "0")}`;
export const dateTime = (value: string) =>
  new Date(value).toLocaleString("pt-BR", {
    dateStyle: "short",
    timeStyle: "short",
  });
export const time = (value: string) =>
  new Date(value).toLocaleTimeString("pt-BR", {
    hour: "2-digit",
    minute: "2-digit",
  });
export const initials = (name: string) =>
  name
    .split(" ")
    .filter(Boolean)
    .slice(0, 2)
    .map((v) => v[0])
    .join("");
export const statusLabels: Record<string, string> = {
  participation_end: "Participação encerrada",
  joint_reconciled: "Sincronização conjunta conciliada",
  mobile_delivered: "Recebido no aplicativo",
  mobile_notice_delivered: "Aviso de agendamento recebido no aplicativo",
  mobile_confirmed: "Recebimento confirmado no aplicativo",
  service_changed: "Tipo de serviço alterado",
  scheduled: "Agendado",
  execution_solo: "Execução individual definida",
  execution_joint: "Execução em conjunto definida",
  joint_draft: "Preenchimento compartilhado atualizado",
  traveling: "Em deslocamento",
  working: "Em atendimento",
  paused: "Pausado",
  completed: "Concluído",
  cancelled: "Cancelado",
  available: "Disponível",
  rescheduled: "Reagendado",
  updated: "Atualizado",
  corrected: "Ordem de Serviço corrigida",
  sync_resolution: "Decisão de sincronização",
  start_reverted: "Início desfeito",
  vehicle: "Veículo selecionado",
  vehicle_release: "Entrega de veículo",
};
export const specialties: Record<string, string> = {
  external: "Externo",
  internal: "Interno",
  printer: "Impressoras",
  administrative: "Administrativo",
};
export const roles: Record<string, string> = {
  admin: "Administrador",
  manager: "Gerente",
  monitor: "Técnico monitor",
  attendant: "Atendente",
  technician: "Técnico",
};
