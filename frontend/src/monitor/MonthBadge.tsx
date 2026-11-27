import { useEffect, useLayoutEffect, useRef, useState } from "react";
import "./monthBadge.css";

function money(value: string | number) {
  const n = Number(value) || 0;
  return n.toLocaleString("pt-BR", {
    style: "currency",
    currency: "BRL",
    maximumFractionDigits: 0,
  });
}

type Face = "count" | "money";

/** Count ↔ R$ via vertical ticker; horizontal scroll when text is wider than the pill. */
export function MonthBadge({
  count,
  total,
  bump,
}: {
  count: number;
  total: string | number;
  bump: number;
}) {
  const amount = Number(total) || 0;
  const countLabel = String(count);
  const moneyLabel = money(amount);

  const root = useRef<HTMLSpanElement>(null);
  const windowRef = useRef<HTMLSpanElement>(null);
  const countRow = useRef<HTMLSpanElement>(null);
  const moneyRow = useRef<HTMLSpanElement>(null);

  const [face, setFace] = useState<Face>("count");
  const [bumping, setBumping] = useState(false);
  const [holdMs, setHoldMs] = useState(3200);

  const fitWidthRef = useRef(() => {});
  fitWidthRef.current = () => {
    const node = root.current;
    const countEl = countRow.current;
    const moneyEl = moneyRow.current;
    if (!node || !countEl || !moneyEl) return;

    const header = node.closest("header.monitor-tech") as HTMLElement | null;
    const lead = node.parentElement as HTMLElement | null;
    const nameEl = header?.querySelector(
      ":scope > strong",
    ) as HTMLElement | null;
    const headerW =
      header?.clientWidth || lead?.parentElement?.clientWidth || 240;
    const leftInset = lead
      ? Number.parseFloat(getComputedStyle(lead).left) || 8
      : 8;
    const nameGap = 10;

    let avail = Math.floor(headerW * 0.48 - leftInset);
    if (header && nameEl) {
      const hr = header.getBoundingClientRect();
      const nr = nameEl.getBoundingClientRect();
      avail = Math.floor(nr.left - hr.left - leftInset - nameGap);
    }
    // Never exceed free zone left of the centered name (may be < CSS min).
    const maxW = Math.max(0, avail);

    // Measure <em> text — row scrollWidth is circular (min-width: 100%).
    const textW = (row: HTMLSpanElement) => {
      const em = row.querySelector("em");
      return em?.scrollWidth || row.scrollWidth;
    };
    const content = Math.max(textW(countEl), textW(moneyEl));
    // Roomier pad when free zone is wide; tight when near the name.
    const pad = maxW >= content + 22 ? 20 : maxW >= content + 14 ? 16 : 12;
    const comfort =
      maxW > content + pad ? Math.min(10, maxW - content - pad) : 0;
    const need = content + pad + comfort;
    const width = Math.max(0, Math.min(maxW, need));
    const prevW = Number.parseFloat(node.style.width) || 0;
    const reduceMotion = window.matchMedia(
      "(prefers-reduced-motion: reduce)",
    ).matches;
    // Soft grow; shrink snaps so mid-transition never overlaps the name.
    node.style.transition =
      reduceMotion || width + 1 < prevW
        ? "none"
        : "width 0.28s cubic-bezier(0.33, 0.1, 0.2, 1)";
    // Compact pad when free zone is tiny so border-box padding cannot spill into name.
    const edgePad = maxW < 28 ? "2px" : maxW < 44 ? "4px" : "";
    node.style.minWidth = "0";
    node.style.width = `${width}px`;
    node.style.maxWidth = `${maxW}px`;
    node.style.paddingLeft = edgePad;
    node.style.paddingRight = edgePad;
    if (lead) lead.style.maxWidth = `${maxW}px`;
  };

  useLayoutEffect(() => {
    fitWidthRef.current();
  }, [countLabel, moneyLabel, face, bump]);

  useLayoutEffect(() => {
    const win = windowRef.current;
    const active = face === "count" ? countRow.current : moneyRow.current;
    const idle = face === "count" ? moneyRow.current : countRow.current;
    if (!win || !active) {
      setHoldMs(3000);
      return;
    }

    for (const el of [countRow.current, moneyRow.current]) {
      if (!el) continue;
      el.style.animation = "none";
      el.style.transform = "translateX(0)";
      el.classList.remove("is-scrolling");
    }
    if (idle) idle.classList.remove("is-scrolling");

    const gap = active.scrollWidth - win.clientWidth;
    if (gap <= 1) {
      setHoldMs(3000);
      return;
    }

    active.classList.add("is-scrolling");
    const duration = Math.max(1.8, gap * 0.06);
    active.style.setProperty("--month-shift", `-${gap}px`);
    void active.offsetWidth;
    active.style.animation = `monitor-month-hscroll ${duration}s ease-in-out forwards`;
    setHoldMs(duration * 1000 + 1000);
  }, [face, countLabel, moneyLabel]);

  useEffect(() => {
    if (!count && !amount) return;
    const id = window.setTimeout(() => {
      setFace((f) => (f === "count" ? "money" : "count"));
    }, holdMs + 620);
    return () => clearTimeout(id);
  }, [face, holdMs, count, amount]);

  useEffect(() => {
    if (!bump) return;
    setBumping(true);
    setFace("count");
    const id = window.setTimeout(() => setBumping(false), 700);
    return () => clearTimeout(id);
  }, [bump]);

  useEffect(() => {
    const node = root.current;
    const header = node?.closest("header.monitor-tech") ?? null;
    const onResize = () => fitWidthRef.current();
    window.addEventListener("resize", onResize);
    const ro =
      typeof ResizeObserver !== "undefined"
        ? new ResizeObserver(onResize)
        : null;
    if (header && ro) ro.observe(header);
    return () => {
      window.removeEventListener("resize", onResize);
      ro?.disconnect();
    };
  }, []);

  if (!count && !amount) return null;

  return (
    <span
      ref={root}
      className={`monitor-month-badge${bumping ? " is-bump" : ""}`}
      title="Concluídos no mês · valor"
      aria-label={
        face === "count"
          ? `${count} atendimentos no mês`
          : `${moneyLabel} no mês`
      }
    >
      <span className="monitor-month-window" ref={windowRef}>
        <span
          className={`monitor-month-stack${face === "money" ? " is-money" : ""}`}
        >
          <span className="monitor-month-row" ref={countRow}>
            <em>{countLabel}</em>
          </span>
          <span className="monitor-month-row" ref={moneyRow}>
            <em className="is-money">{moneyLabel}</em>
          </span>
        </span>
      </span>
    </span>
  );
}
