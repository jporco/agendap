import { useEffect, useId, useRef, useState } from "react";
import { ChevronDown } from "lucide-react";

export const durationPresets = [
  10, 30, 60, 120, 180, 240, 300, 360, 420, 480, 540, 600, 660, 720,
];
export function parseDuration(text: string): number | null {
  const match = /^(\d{1,2}):(\d{2})$/.exec(text.trim());
  if (!match || Number(match[2]) > 59) return null;
  const minutes = Number(match[1]) * 60 + Number(match[2]);
  return minutes >= 1 && minutes <= 720 ? minutes : null;
}
export function durationLabel(minutes: number) {
  if (minutes === 60) return "1 hora";
  if (minutes < 60) return `${minutes} minutos`;
  if (minutes % 60 === 0) return `${minutes / 60} horas`;
  return `${String(Math.floor(minutes / 60)).padStart(2, "0")}:${String(minutes % 60).padStart(2, "0")}`;
}

export function DurationPicker({
  value,
  onChange,
  disabled,
}: {
  value: number;
  onChange: (value: number) => void;
  disabled: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const ownValue = useRef(value);
  const [text, setText] = useState(durationLabel(value));
  const [open, setOpen] = useState(false);
  const [index, setIndex] = useState(-1);
  useEffect(() => {
    if (ownValue.current === value) return;
    ownValue.current = value;
    setText(durationLabel(value));
    input.current?.setCustomValidity("");
  }, [value]);
  function choose(minutes: number) {
    ownValue.current = minutes;
    onChange(minutes);
    setText(durationLabel(minutes));
    input.current?.setCustomValidity("");
    setOpen(false);
    setIndex(-1);
  }
  return (
    <div
      className="service-picker duration-picker"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
      }}
    >
      <div className="service-picker-input">
        <input
          ref={input}
          aria-label="Duração prevista"
          role="combobox"
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="none"
          aria-activedescendant={
            open && index >= 0 ? `${id}-${index}` : undefined
          }
          required
          disabled={disabled}
          value={text}
          placeholder="HH:MM"
          inputMode="text"
          autoComplete="off"
          maxLength={20}
          onFocus={(event) => event.currentTarget.select()}
          onChange={(event) => {
            const next = event.target.value;
            setText(next);
            setOpen(false);
            const parsed = parseDuration(next);
            event.currentTarget.setCustomValidity(
              parsed === null
                ? "Informe HH:MM, entre 00:01 e 12:00, ou escolha uma duração."
                : "",
            );
            if (parsed !== null) {
              ownValue.current = parsed;
              onChange(parsed);
            }
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              if (open) setOpen(false);
              else choose(value);
            }
            if (["ArrowDown", "ArrowUp"].includes(event.key)) {
              event.preventDefault();
              setOpen(true);
              setIndex((current) =>
                Math.max(
                  0,
                  Math.min(
                    durationPresets.length - 1,
                    current + (event.key === "ArrowDown" ? 1 : -1),
                  ),
                ),
              );
            }
            if (event.key === "Enter" && open) {
              event.preventDefault();
              choose(durationPresets[Math.max(0, index)]);
            }
          }}
        />
        <button
          type="button"
          disabled={disabled}
          aria-label="Mostrar durações predefinidas"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            input.current?.focus();
            setOpen(!open);
            setIndex(-1);
          }}
        >
          <ChevronDown size={15} />
        </button>
      </div>
      {open && !disabled && (
        <div
          className="service-picker-list"
          id={`${id}-list`}
          role="listbox"
          aria-label="Durações predefinidas"
        >
          {durationPresets.map((minutes, position) => (
            <button
              type="button"
              tabIndex={-1}
              id={`${id}-${position}`}
              key={minutes}
              role="option"
              aria-selected={minutes === value}
              className={position === index ? "active" : ""}
              ref={(element) => {
                if (position === index)
                  element?.scrollIntoView({ block: "nearest" });
              }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(minutes)}
            >
              {minutes === 90 ? "1,5 horas" : durationLabel(minutes)}
            </button>
          ))}
        </div>
      )}
    </div>
  );
}
