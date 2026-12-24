"use client";
import type { ButtonHTMLAttributes, InputHTMLAttributes, ReactNode, SelectHTMLAttributes, TextareaHTMLAttributes } from "react";

const cx = (...c: (string | false | null | undefined)[]) => c.filter(Boolean).join(" ");

export function Button({ variant = "primary", size = "md", className, ...p }: ButtonHTMLAttributes<HTMLButtonElement> & { variant?: "primary" | "secondary" | "ghost" | "danger"; size?: "sm" | "md" }) {
  return (
    <button
      {...p}
      className={cx(
        "inline-flex items-center justify-center gap-2 rounded-lg font-medium transition disabled:cursor-not-allowed disabled:opacity-50",
        size === "sm" ? "px-2.5 py-1.5 text-xs" : "px-4 py-2 text-sm",
        variant === "primary" && "bg-brand-500 text-white hover:bg-brand-600",
        variant === "secondary" && "border border-line bg-white text-ink hover:bg-canvas",
        variant === "ghost" && "text-muted hover:bg-canvas hover:text-ink",
        variant === "danger" && "border border-red-200 bg-white text-red-700 hover:bg-red-50",
        className,
      )}
    />
  );
}

export function Card({ children, className, title, action }: { children: ReactNode; className?: string; title?: string; action?: ReactNode }) {
  return (
    <section className={cx("rounded-xl border border-line bg-white", className)}>
      {title && (
        <header className="flex items-center justify-between border-b border-line px-5 py-3">
          <h2 className="text-sm font-semibold">{title}</h2>
          {action}
        </header>
      )}
      <div className="p-5">{children}</div>
    </section>
  );
}

export function Field({ label, hint, children }: { label: string; hint?: string; children: ReactNode }) {
  return (
    <label className="block">
      <span className="mb-1 block text-xs font-medium text-muted">{label}</span>
      {children}
      {hint && <span className="mt-1 block text-xs text-muted">{hint}</span>}
    </label>
  );
}

const control = "w-full rounded-lg border border-line bg-white px-3 py-2 text-sm placeholder:text-gray-400 focus:border-brand-500 focus:outline-none";
export const Input = (p: InputHTMLAttributes<HTMLInputElement>) => <input {...p} className={cx(control, p.className)} />;
export const Textarea = (p: TextareaHTMLAttributes<HTMLTextAreaElement>) => <textarea rows={4} {...p} className={cx(control, p.className)} />;
export const Select = (p: SelectHTMLAttributes<HTMLSelectElement>) => <select {...p} className={cx(control, p.className)} />;

const STATUS_STYLE: Record<string, string> = {
  PUBLISHED: "bg-emerald-50 text-emerald-700", PAID: "bg-emerald-50 text-emerald-700", CONNECTED: "bg-emerald-50 text-emerald-700", ACTIVE: "bg-emerald-50 text-emerald-700",
  APPROVED: "bg-brand-50 text-brand-700", SCHEDULED: "bg-brand-50 text-brand-700", QUEUED: "bg-brand-50 text-brand-700", PUBLISHING: "bg-brand-50 text-brand-700",
  PENDING_APPROVAL: "bg-amber-50 text-amber-800", PENDING: "bg-amber-50 text-amber-800", ONBOARDING: "bg-amber-50 text-amber-800", PARTIALLY_PUBLISHED: "bg-amber-50 text-amber-800",
  TRIALING: "bg-brand-50 text-brand-700", MANAGED: "bg-gray-100 text-gray-700", NONE: "bg-gray-100 text-gray-700", PAST_DUE: "bg-red-50 text-red-700", CANCELED: "bg-gray-100 text-gray-600",
  FAILED: "bg-red-50 text-red-700", REJECTED: "bg-red-50 text-red-700", EXPIRED: "bg-red-50 text-red-700", ERROR: "bg-red-50 text-red-700", CANCELLED: "bg-gray-100 text-gray-600",
};
export function Badge({ children, tone }: { children: ReactNode; tone?: string }) {
  const key = tone ?? String(children);
  return <span className={cx("inline-flex items-center rounded-full px-2 py-0.5 text-xs font-medium", STATUS_STYLE[key] ?? "bg-gray-100 text-gray-700")}>{String(children).replace(/_/g, " ").toLowerCase()}</span>;
}

export function Alert({ kind = "error", children, onClose }: { kind?: "error" | "success" | "info"; children: ReactNode; onClose?: () => void }) {
  return (
    <div role={kind === "error" ? "alert" : "status"} className={cx(
      "flex items-start justify-between gap-3 rounded-lg border px-4 py-3 text-sm",
      kind === "error" && "border-red-200 bg-red-50 text-red-800",
      kind === "success" && "border-emerald-200 bg-emerald-50 text-emerald-800",
      kind === "info" && "border-brand-100 bg-brand-50 text-brand-700",
    )}>
      <div>{children}</div>
      {onClose && <button onClick={onClose} aria-label="Dismiss" className="opacity-60 hover:opacity-100">×</button>}
    </div>
  );
}

export function Stat({ label, value, sub }: { label: string; value: ReactNode; sub?: ReactNode }) {
  return (
    <div className="rounded-xl border border-line bg-white p-4">
      <div className="text-xs font-medium text-muted">{label}</div>
      <div className="mt-1 text-2xl font-semibold tabular-nums">{value}</div>
      {sub && <div className="mt-0.5 text-xs text-muted">{sub}</div>}
    </div>
  );
}

export function Empty({ title, children }: { title: string; children?: ReactNode }) {
  return (
    <div className="rounded-xl border border-dashed border-line bg-white px-6 py-10 text-center">
      <p className="font-medium">{title}</p>
      {children && <div className="mt-1 text-sm text-muted">{children}</div>}
    </div>
  );
}

export function PageHeader({ title, subtitle, action }: { title: string; subtitle?: ReactNode; action?: ReactNode }) {
  return (
    <div className="mb-6 flex flex-wrap items-end justify-between gap-3">
      <div>
        <h1 className="text-xl font-semibold">{title}</h1>
        {subtitle && <p className="mt-1 text-sm text-muted">{subtitle}</p>}
      </div>
      {action}
    </div>
  );
}

export const Spinner = () => <div className="py-12 text-center text-sm text-muted">Loading…</div>;
