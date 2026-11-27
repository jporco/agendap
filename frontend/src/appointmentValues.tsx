import { useState } from "react";
import { PenLine } from "lucide-react";
import type { Appointment, User } from "./types";
import { money } from "./api";
import { Charges } from "./charges";
import { Discount } from "./discount";

function canEditValues(item: Appointment, user: User, finished: boolean) {
  const closed = ["completed", "cancelled"].includes(item.status);
  const canCorrect =
    item.status === "completed" &&
    !!user.capabilities.edit_completed_appointments;
  const canCharges =
    (!closed &&
      (!!user.capabilities.add_charges ||
        !!user.capabilities.edit_charges ||
        !!user.capabilities.confirm_collection)) ||
    canCorrect;
  const canDiscount =
    (!!user.capabilities.apply_discounts && !finished) || canCorrect;
  return canCharges || canDiscount;
}

function hasChargedValues(item: Appointment) {
  const charges = item.charges || [];
  const discount = Number(item.billing?.discount || 0);
  const service = Number(item.billing?.total ?? item.price ?? 0);
  const subtotal = Number(item.billing?.subtotal || 0);
  return service > 0 || subtotal > 0 || discount > 0 || charges.length > 0;
}

function ValuesSummary({ item }: { item: Appointment }) {
  if (!hasChargedValues(item)) {
    return <p className="muted values-empty">Sem valores cobrados</p>;
  }
  const billing = item.billing;
  const service = Number(billing?.total ?? item.price ?? 0);
  const discount = Number(billing?.discount || 0);
  const charges = item.charges || [];
  const extras = charges.reduce((sum, c) => sum + Number(c.amount), 0);
  const total = service + extras;
  return (
    <dl className="values-summary">
      <div>
        <dt>Serviço</dt>
        <dd>
          <span className="money-figure">{money(service)}</span>
          {billing?.mode === "hourly" && billing.billable_minutes
            ? ` · ${billing.billable_minutes} min`
            : ""}
          {billing?.estimated ? " · estimado" : ""}
        </dd>
      </div>
      {discount > 0 && (
        <div>
          <dt>Desconto</dt>
          <dd>
            − <span className="money-figure">{money(discount)}</span>
          </dd>
        </div>
      )}
      {charges.map((c) => (
        <div key={c.id}>
          <dt>{c.label}</dt>
          <dd>
            <span className="money-figure">{money(c.amount)}</span> ·{" "}
            {c.collected ? "Recebido" : "A cobrar"}
          </dd>
        </div>
      ))}
      <div className="values-summary-total">
        <dt>Total</dt>
        <dd>
          <span className="money-figure">{money(total)}</span>
        </dd>
      </div>
    </dl>
  );
}

export function AppointmentValues({
  item,
  user,
  finished,
  onChanged,
}: {
  item: Appointment;
  user: User;
  finished: boolean;
  onChanged: (item: Appointment) => void;
}) {
  const [editing, setEditing] = useState(false);
  const allowEdit = canEditValues(item, user, finished);
  const showDiscount =
    (!!user.capabilities.apply_discounts && !finished) ||
    (item.status === "completed" &&
      !!user.capabilities.edit_completed_appointments);

  if (!editing) {
    return (
      <section className="appointment-values">
        <ValuesSummary item={item} />
        {allowEdit && (
          <button
            type="button"
            className="button secondary compact"
            onClick={() => setEditing(true)}
          >
            <PenLine size={14} />
            Editar
          </button>
        )}
      </section>
    );
  }

  return (
    <section className="appointment-values editing">
      <div className="values-edit-bar">
        <button
          type="button"
          className="text-button"
          onClick={() => setEditing(false)}
        >
          Voltar
        </button>
      </div>
      <Charges item={item} user={user} onChanged={onChanged} />
      {showDiscount && (
        <Discount
          key={item.id + "-" + item.version}
          item={item}
          onChange={onChanged}
        />
      )}
    </section>
  );
}
