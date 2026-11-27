import { createRoot } from "react-dom/client";
import { useState } from "react";
import { AppointmentPhotoGallery } from "../../src/appointmentPhotoGallery";
import { ExecutionPhotos } from "../../src/executionPhotos";
import { Panel } from "../../src/components";
import { photoAppointment, photoRows } from "./photos136-data";
import "../../src/styles.css";

const params = new URLSearchParams(location.search);
document.documentElement.dataset.theme = params.get("theme") || "light";
function Fixture() {
  const [rows, setRows] = useState(
    params.has("single")
      ? [{ ...photoRows[0], description: "" }]
      : params.has("readonly")
        ? photoRows.map((row) => ({
            ...row,
            can_edit: false,
            can_remove: false,
          }))
        : photoRows,
  );
  const [open, setOpen] = useState(true);
  const [busy, setBusy] = useState(false);
  const [pending, setPending] = useState(false);
  const [count, setCount] = useState(-1);
  const [submits, setSubmits] = useState(0);
  return (
    <>
      <button type="button" onClick={() => setOpen(true)}>
        Abrir atendimento
      </button>
      <output aria-label="Envios de formulário">{submits}</output>
      {open && (
        <Panel title="Atendimento de teste" onClose={() => setOpen(false)} wide>
          <form
            className="panel-body"
            onSubmit={(event) => {
              event.preventDefault();
              setSubmits((value) => value + 1);
            }}
          >
            {params.has("offscreen") && (
              <div style={{ height: 6000 }} aria-hidden="true" />
            )}
            {params.has("execution") ? (
              <>
                <ExecutionPhotos
                  item={photoAppointment}
                  onUpdated={() => {}}
                  onPending={setPending}
                  onCount={setCount}
                />
                <output aria-label="Contagem de evidências">{count}</output>
                <output aria-label="Pendências de fotos">
                  {String(pending)}
                </output>
              </>
            ) : (
              <AppointmentPhotoGallery
                appointmentId={136}
                attachments={rows}
                onAttachmentsChange={setRows}
                onChanged={() => {}}
                busy={busy}
                onBusyChange={setBusy}
              />
            )}
            <button type="submit" className="button primary">
              Salvar atendimento
            </button>
          </form>
        </Panel>
      )}
    </>
  );
}
createRoot(document.getElementById("root")!).render(<Fixture />);
