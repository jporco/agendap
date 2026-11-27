import { searchText as normalize } from "./searchText";
import { useEffect, useId, useRef, useState } from "react";
import { Check, ChevronDown, Plus } from "lucide-react";
import "./crewPicker.css";

type Tech = { id: number; name: string; is_extra_technician?: boolean };

export function CrewPicker({
  technicians,
  lead,
  partners,
  disabled,
  onChange,
}: {
  technicians: Tech[];
  lead: number;
  partners: number[];
  disabled?: boolean;
  onChange: (lead: number, partners: number[]) => void;
}) {
  const id = useId();
  const input = useRef<HTMLInputElement>(null);
  const [open, setOpen] = useState(false);
  const [query, setQuery] = useState("");
  const [index, setIndex] = useState(-1);
  const [multi, setMulti] = useState(partners.length > 0);
  const picked = [lead, ...partners].filter((value, at, all) => value > 0 && all.indexOf(value) === at);
  const names = picked
    .map((value) => technicians.find((tech) => tech.id === value)?.name)
    .filter((name): name is string => !!name);
  const filtered = technicians.filter((tech) =>
    normalize(tech.name).includes(normalize(query)),
  );

  useEffect(() => {
    if (partners.length > 0) setMulti(true);
  }, [partners]);

  function close() {
    setOpen(false);
    setQuery("");
    setIndex(-1);
  }

  function apply(ids: number[], chief: number) {
    const next = ids.filter((value, at, all) => all.indexOf(value) === at);
    const responsible = next.includes(chief) ? chief : next[0] || 0;
    onChange(
      responsible,
      next.filter((value) => value !== responsible),
    );
  }

  function choose(tech: Tech) {
    if (!multi) {
      apply([tech.id], tech.id);
      close();
      return;
    }
    const ids = picked.includes(tech.id)
      ? picked.filter((value) => value !== tech.id)
      : [...picked, tech.id];
    apply(ids, lead || tech.id);
  }

  function toggleMulti() {
    if (multi) apply(lead ? [lead] : [], lead);
    setMulti(!multi);
  }

  return (
    <>
      <span className="crew-label">
        Técnico responsável
        <button
          type="button"
          className={multi ? "is-on" : ""}
          disabled={disabled}
          aria-pressed={multi}
          title="Mais de um técnico"
          aria-label="Mais de um técnico"
          onMouseDown={(event) => event.preventDefault()}
          onClick={toggleMulti}
        >
          <Plus size={12} />
        </button>
      </span>
      <div
        className="crew-picker"
        onBlur={(event) => {
          if (!event.currentTarget.contains(event.relatedTarget)) close();
        }}
      >
        <div className="crew-picker-input">
          <input
            ref={input}
            role="combobox"
            aria-label="Técnico responsável"
            aria-expanded={open}
            aria-controls={`${id}-list`}
            aria-autocomplete="list"
            autoComplete="off"
            disabled={disabled}
            required={!lead}
            placeholder="Selecione ou digite para buscar"
            value={open ? query : names.join(", ")}
            onFocus={() => {
              setQuery("");
              setOpen(true);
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
                close();
              }
              if (event.key === "ArrowDown" || event.key === "ArrowUp") {
                event.preventDefault();
                setOpen(true);
                setIndex((current) =>
                  event.key === "ArrowDown"
                    ? Math.min(current + 1, filtered.length - 1)
                    : Math.max(current - 1, 0),
                );
              }
              if (event.key === "Enter" && open && filtered[index >= 0 ? index : 0]) {
                event.preventDefault();
                choose(filtered[index >= 0 ? index : 0]);
              }
            }}
          />
          <button
            type="button"
            tabIndex={-1}
            disabled={disabled}
            aria-label="Mostrar técnicos"
            onMouseDown={(event) => event.preventDefault()}
            onClick={() => {
              input.current?.focus();
              if (open) close();
              else {
                setQuery("");
                setOpen(true);
              }
            }}
          >
            <ChevronDown size={15} />
          </button>
        </div>
        {open && !disabled && (
          <div className="crew-menu" id={`${id}-list`} role="listbox">
            {filtered.map((tech, position) => {
              const on = picked.includes(tech.id);
              return (
                <button
                  type="button"
                  tabIndex={-1}
                  key={tech.id}
                  role="option"
                  aria-selected={on || position === index}
                  className={position === index ? "active" : ""}
                  onMouseDown={(event) => event.preventDefault()}
                  onClick={() => choose(tech)}
                >
                  {multi && (on ? <Check size={12} /> : <i />)}
                  <span>
                    {tech.name}
                    {tech.is_extra_technician ? " · técnico extra" : ""}
                  </span>
                </button>
              );
            })}
            {!filtered.length && <p>Nenhum técnico encontrado.</p>}
          </div>
        )}
      </div>
    </>
  );
}
