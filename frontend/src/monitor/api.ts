import { api } from "../api";

export class MonitorAuthError extends Error {
  constructor() {
    super("auth");
  }
}

export function monitorApi<T>(path: string, options: RequestInit = {}) {
  const headers = {
    "X-Agenda-Monitor": "1",
    ...(options.headers as Record<string, string> | undefined),
  };
  return api<T>(path, { ...options, headers }).catch(
    (error: Error & { status?: number }) => {
      if (
        error.status === 401 ||
        /credenciais de autenticação|authentication credentials/i.test(
          error.message,
        )
      )
        throw new MonitorAuthError();
      throw error;
    },
  );
}

// These snapshots are plain JSON from the monitor endpoints.
export function retainSnapshot<T>(current: T, next: T): T {
  return JSON.stringify(current) === JSON.stringify(next) ? current : next;
}
