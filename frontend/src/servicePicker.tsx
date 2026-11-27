import { searchText as normalize } from "./searchText";
import { useEffect, useId, useRef, useState, type CSSProperties } from "react";
import { ChevronDown } from "lucide-react";
import type { Service } from "./types";

const serviceLabel = (service: Service) =>
  service.code ? `${service.code} · ${service.name}` : service.name;

export function ServicePicker({
  services,
  value,
  onChange,
  disabled = false,
  required = true,
  label = "Tipo de serviço",
  animateOverflow = false,
}: {
  services: Service[];
  value: number;
  onChange: (value: number) => void;
  disabled?: boolean;
  required?: boolean;
  label?: string;
  animateOverflow?: boolean;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(-1);
  const selected = services.find((service) => service.id === value);
  const display = useRef<HTMLSpanElement>(null);
  const text = useRef<HTMLSpanElement>(null);
  const [overflow, setOverflow] = useState(0);
  useEffect(() => {
    if (!animateOverflow || open || !display.current || !text.current) return;
    const measure = () =>
      setOverflow(
        Math.max(
          0,
          (text.current?.scrollWidth || 0) -
            (display.current?.clientWidth || 0),
        ),
      );
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(display.current);
    observer.observe(text.current);
    return () => observer.disconnect();
  }, [animateOverflow, open, (selected && serviceLabel(selected))]);
  const filtered = services.filter(
    (service) =>
      (service.active || service.id === value) &&
      normalize(serviceLabel(service)).includes(normalize(query)),
  );
  function choose(service: Service) {
    onChange(service.id);
    setOpen(false);
    setQuery("");
    setIndex(-1);
  }
  return (
    <div
      className="service-picker"
      onBlur={(event) => {
        if (!event.currentTarget.contains(event.relatedTarget)) {
          setOpen(false);
          setQuery("");
          setIndex(-1);
        }
      }}
    >
      <div className="service-picker-input">
        <input
          ref={input}
          className={
            animateOverflow && !open && selected
              ? "service-has-display"
              : undefined
          }
          title={(selected && serviceLabel(selected))}
          role="combobox"
          aria-label={label}
          aria-expanded={open}
          aria-controls={`${id}-list`}
          aria-autocomplete="list"
          aria-required={required}
          autoComplete="off"
          disabled={disabled}
          aria-activedescendant={
            open && index >= 0 && filtered[index]
              ? `${id}-${filtered[index].id}`
              : undefined
          }
          required={required}
          value={open ? query : (selected && serviceLabel(selected)) || ""}
          placeholder="Selecione ou digite para buscar"
          onFocus={(event) => {
            setOpen(true);
            setQuery((selected && serviceLabel(selected)) || "");
            event.currentTarget.select();
          }}
          onClick={() => {
            if (!open) {
              setQuery("");
              setOpen(true);
            }
          }}
          onChange={(event) => {
            setQuery(event.target.value);
            setIndex(-1);
            setOpen(true);
          }}
          onKeyDown={(event) => {
            if (event.key === "Escape") {
              event.stopPropagation();
              setOpen(false);
              setQuery("");
              setIndex(-1);
            }
            if (event.key === "ArrowDown" || event.key === "ArrowUp") {
              event.preventDefault();
              if (!open) {
                setQuery("");
                setOpen(true);
              }
              setIndex((current) =>
                event.key === "ArrowDown"
                  ? Math.min(current + 1, filtered.length - 1)
                  : Math.max(current - 1, 0),
              );
            }
            if (event.key === "Enter" && open) {
              event.preventDefault();
              if (filtered[index >= 0 ? index : 0])
                choose(filtered[index >= 0 ? index : 0]);
            }
          }}
        />
        {animateOverflow && !open && selected && (
          <span
            ref={display}
            className="service-selected-display"
            aria-hidden="true"
            data-overflow={overflow > 0}
            style={
              {
                "--service-pan": `-${overflow}px`,
                "--service-pan-time": `${Math.max(6, overflow / 30 + 4)}s`,
              } as CSSProperties
            }
          >
            <span ref={text}>{serviceLabel(selected)}</span>
          </span>
        )}
        <button
          type="button"
          tabIndex={-1}
          disabled={disabled}
          aria-label="Mostrar serviços"
          onMouseDown={(event) => event.preventDefault()}
          onClick={() => {
            input.current?.focus();
            setQuery("");
            setIndex(-1);
            setOpen(!open);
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
          aria-label="Serviços disponíveis"
        >
          {filtered.map((service, position) => (
            <button
              type="button"
              tabIndex={-1}
              key={service.id}
              id={`${id}-${service.id}`}
              role="option"
              aria-selected={position === index}
              className={position === index ? "active" : ""}
              ref={(element) => {
                if (position === index)
                  element?.scrollIntoView({ block: "nearest" });
              }}
              onMouseDown={(event) => event.preventDefault()}
              onClick={() => choose(service)}
            >
              {serviceLabel(service)}
              {!service.active && " (inativo)"}
            </button>
          ))}
          {!filtered.length && <p>Nenhum serviço encontrado.</p>}
        </div>
      )}
    </div>
  );
}
