import { useId } from "react";

const levels: Record<string, number> = {
  full: 1,
  three_quarters: 0.75,
  half: 0.5,
  quarter: 0.25,
  reserve: 0.08,
};

export function FuelTank({ value }: { value: string }) {
  const id = useId();
  const level = levels[value] ?? 0;
  return (
    <svg
      className={`fuel-tank fuel-tank-${value}`}
      viewBox="0 0 52 56"
      aria-hidden="true"
      focusable="false"
    >
      <defs>
        <clipPath id={id}>
          <rect x="9" y="13" width="30" height="37" rx="6" />
        </clipPath>
      </defs>
      <rect
        x="19"
        y="5"
        width="11"
        height="7"
        rx="2"
        fill="currentColor"
        opacity=".65"
      />
      <rect
        x="8"
        y="12"
        width="32"
        height="39"
        rx="7"
        fill="currentColor"
        opacity=".08"
      />
      <g clipPath={`url(#${id})`}>
        <rect
          className="fuel-liquid"
          x="9"
          y={50 - 37 * level}
          width="30"
          height={37 * level}
          rx="1"
        />
        <path
          d={`M9 ${50 - 37 * level} Q17 ${47 - 37 * level} 24 ${50 - 37 * level} T39 ${50 - 37 * level}`}
          fill="none"
          stroke="currentColor"
          strokeWidth="1.4"
          opacity=".5"
        />
      </g>
      <rect
        x="8"
        y="12"
        width="32"
        height="39"
        rx="7"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.8"
      />
      <path
        d="M40 20h4a3 3 0 0 1 3 3v14a3 3 0 0 1-6 0v-6M16 21h4m-4 9h4m-4 10h4"
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        strokeLinecap="round"
      />
    </svg>
  );
}

export function FuelPicker({
  value,
  onChange,
  labels,
}: {
  value: string;
  onChange: (value: string) => void;
  labels: Record<string, string>;
}) {
  const name = useId();
  return (
    <fieldset className="fuel-picker">
      <legend>Combustível</legend>
      <div className="fuel-options">
        {Object.entries(labels).map(([key, label]) => (
          <label
            key={key}
            className={`fuel-option${value === key ? " selected" : ""}`}
          >
            <input
              type="radio"
              name={name}
              value={key}
              checked={value === key}
              onChange={() => onChange(key)}
              required
            />
            <FuelTank value={key} />
            <span>{label}</span>
          </label>
        ))}
      </div>
    </fieldset>
  );
}
