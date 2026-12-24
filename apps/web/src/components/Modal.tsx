"use client";
import { useEffect, useRef, type ReactNode } from "react";
import { createPortal } from "react-dom";

export function Modal({ title, intro, onClose, children, wide }: { title: string; intro?: ReactNode; onClose: () => void; children: ReactNode; wide?: boolean }) {
  const box = useRef<HTMLDivElement>(null);
  const close = useRef(onClose);
  close.current = onClose;
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const key = (e: KeyboardEvent) => { if (e.key === "Escape") close.current(); };
    document.addEventListener("keydown", key);
    document.body.style.overflow = "hidden";
    box.current?.focus();
    return () => { document.removeEventListener("keydown", key); document.body.style.overflow = ""; before?.focus?.(); };
  }, []);
  // Drawn at the top of the page, because glass cards trap anything "fixed" inside them.
  const home = document.querySelector(".night") ?? document.body;
  return createPortal(
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-[#021f1f]/75 sm:items-center sm:p-4">
      <div ref={box} tabIndex={-1} role="dialog" aria-modal="true" aria-label={title}
        className={`solid max-h-[92dvh] w-full overflow-y-auto rounded-t-3xl border border-line p-5 outline-none sm:rounded-3xl sm:p-6 ${wide ? "sm:max-w-2xl" : "sm:max-w-lg"}`}>
        <div className="mb-4 flex items-start justify-between gap-4">
          <div>
            <h2 className="text-xl font-semibold">{title}</h2>
            {intro && <p className="mt-1 text-sm text-muted">{intro}</p>}
          </div>
          <button type="button" onClick={onClose} aria-label="Close" className="-mr-1 -mt-1 grid h-9 w-9 shrink-0 place-items-center rounded-full text-xl text-muted hover:bg-canvas hover:text-ink">×</button>
        </div>
        {children}
      </div>
    </div>, home);
}
