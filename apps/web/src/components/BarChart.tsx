"use client";
import { useState } from "react";

/**
 * Single-series bar chart (one hue, no legend). Each bar is its own hover/focus target
 * with a tooltip; a table view carries the same values for keyboard/screen-reader users.
 */
export function BarChart({ data, format, label }: { data: { x: string; y: number }[]; format: (n: number) => string; label: string }) {
  const [active, setActive] = useState<number | null>(null);
  const [table, setTable] = useState(false);
  const max = Math.max(1, ...data.map((d) => d.y));
  const H = 160;

  return (
    <div>
      <div className="mb-2 flex justify-end">
        <button className="text-xs text-brand-600 hover:underline" onClick={() => setTable(!table)}>{table ? "Show chart" : "Show table"}</button>
      </div>
      {table ? (
        <div className="max-h-56 overflow-auto">
          <table className="w-full text-sm">
            <thead><tr className="text-left text-xs text-muted"><th className="py-1 font-medium">Date</th><th className="py-1 text-right font-medium">{label}</th></tr></thead>
            <tbody>{data.map((d) => <tr key={d.x} className="border-t border-line"><td className="py-1">{d.x}</td><td className="py-1 text-right tabular-nums">{format(d.y)}</td></tr>)}</tbody>
          </table>
        </div>
      ) : (
        <div className="relative">
          <div className="flex items-end gap-[2px] border-b border-line" style={{ height: H }} role="img" aria-label={`${label} per day`}>
            {data.map((d, i) => (
              <button
                key={d.x}
                className="group relative flex h-full flex-1 items-end focus:outline-none"
                onPointerEnter={() => setActive(i)} onPointerLeave={() => setActive(null)}
                onFocus={() => setActive(i)} onBlur={() => setActive(null)}
                aria-label={`${d.x}: ${format(d.y)}`}
              >
                <span
                  className={`block w-full rounded-t-[4px] transition-opacity ${active === i ? "opacity-80" : ""}`}
                  style={{ height: d.y ? `${Math.max(2, (d.y / max) * H)}px` : 0, background: "linear-gradient(0deg, var(--color-hibiscus), var(--color-mango))" }}
                />
              </button>
            ))}
          </div>
          {active !== null && data[active] && (
            <div
              className="pointer-events-none absolute -top-2 z-10 -translate-x-1/2 -translate-y-full rounded-md solid border border-line px-2 py-1 text-xs"
              style={{ left: `${((active + 0.5) / data.length) * 100}%` }}
            >
              <div className="text-muted">{data[active].x}</div>
              <div className="font-medium tabular-nums">{format(data[active].y)}</div>
            </div>
          )}
          <div className="mt-1 flex justify-between text-[11px] text-muted">
            <span>{data[0]?.x}</span><span>{data[data.length - 1]?.x}</span>
          </div>
        </div>
      )}
    </div>
  );
}

/** Horizontal funnel: ordinal stages, one hue. */
export function Funnel({ steps }: { steps: { step: string; value: number }[] }) {
  const max = Math.max(1, ...steps.map((s) => s.value));
  return (
    <ul className="space-y-3">
      {steps.map((s) => {
        return (
          <li key={s.step}>
            <div className="mb-1 flex justify-between text-xs">
              <span className="font-medium">{s.step}</span>
              <span className="tabular-nums text-muted">{s.value.toLocaleString()}</span>
            </div>
            <div className="h-2.5 rounded-full bg-canvas">
              <div className="h-2.5 rounded-full" style={{ width: `${(s.value / max) * 100}%`, background: "linear-gradient(90deg, var(--color-hibiscus), var(--color-mango))", minWidth: s.value ? 4 : 0 }} />
            </div>
          </li>
        );
      })}
    </ul>
  );
}
