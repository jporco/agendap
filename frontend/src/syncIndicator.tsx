import { CircleAlert } from "lucide-react";
import type { Appointment } from "./types";
import "./syncIndicator.css";

export function SyncIndicator({ item }: { item: Appointment }) {
  const count = item.sync_issues?.length || 0;
  if (!count) return null;
  const label = `${count} pendência(s) de sincronização do celular. Confira o atendimento.`;
  return (
    <span
      className="sync-indicator"
      role="img"
      aria-label={label}
      title={label}
    >
      <CircleAlert size={15} aria-hidden="true" />
    </span>
  );
}
