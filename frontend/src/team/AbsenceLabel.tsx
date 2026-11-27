import type { Absence } from "../calendarBlocks";
import { absencePeriod } from "./absencePeriod";

export function AbsenceLabel({ row }: { row: Absence }) {
  const kind = row.kind === "vacation" ? "vacation" : "leave";
  return (
    <>
      <strong className="absence-kind" data-kind={kind}>
        {kind === "vacation" ? "Férias" : "Indisponível"}
      </strong>
      {" · "}
      <span>{absencePeriod(row)}</span>
      {row.kind !== "vacation" && row.note?.trim() && (
        <>
          {" "}
          · <span>{row.note.trim()}</span>
        </>
      )}
    </>
  );
}
