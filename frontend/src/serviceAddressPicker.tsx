import type { Client } from "./types";
import {
  defaultServiceAddress,
  serviceAddressOptions,
} from "./serviceAddressOptions";

export { defaultServiceAddress, serviceAddressOptions };

export function ServiceAddressPicker({
  client,
  value,
  disabled,
  onChange,
}: {
  client?: Client | null;
  value: string;
  disabled?: boolean;
  onChange: (address: string) => void;
}) {
  const options = serviceAddressOptions(client);
  if (options.length <= 1) return null;
  return (
    <div className="service-address-picker">
      <label className="field">
        <span>Endereço do atendimento</span>
        <select
          required
          disabled={disabled}
          value={value}
          onChange={(e) => onChange(e.target.value)}
        >
          <option value="">Selecione o endereço</option>
          {options.map((row) => (
            <option key={row.id} value={row.address}>
              {row.label}: {row.address}
            </option>
          ))}
        </select>
      </label>
    </div>
  );
}
