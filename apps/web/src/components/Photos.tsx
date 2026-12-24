"use client";
import { useRef, useState } from "react";
import { LuImagePlus, LuX } from "react-icons/lu";
import { errorText } from "@/lib/api";
import { uploadPhoto } from "@/lib/photo";

const isVideo = (u: string) => /\.(mp4|mov|m4v|webm)(\?|$)/i.test(u);

/** Tap to take or choose photos. No web addresses to type. */
export function Photos({ tenantId, value, onChange, max = 10, label = "Add photo" }: { tenantId: string; value: string[]; onChange: (urls: string[]) => void; max?: number; label?: string }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState("");

  async function add(files: FileList | null) {
    if (!files?.length) return;
    setBusy(true); setError("");
    const urls = [...value];
    try {
      for (const f of [...files].slice(0, max - value.length)) { urls.push(await uploadPhoto(tenantId, f)); onChange([...urls]); }
    } catch (e) { setError(errorText(e)); } finally { setBusy(false); if (input.current) input.current.value = ""; }
  }

  return (
    <div>
      <div className="flex flex-wrap gap-2">
        {value.map((u, i) => (
          <div key={u} className="relative h-24 w-24 overflow-hidden rounded-xl border border-line bg-canvas">
            {isVideo(u) ? <span className="grid h-full place-items-center text-xs text-muted">Video</span> : <img src={u} alt={`Photo ${i + 1}`} className="h-full w-full object-cover" />}
            <button type="button" onClick={() => onChange(value.filter((x) => x !== u))} aria-label={`Remove photo ${i + 1}`} className="absolute right-1 top-1 grid h-7 w-7 place-items-center rounded-full bg-black/65 text-white"><LuX /></button>
          </div>
        ))}
        {value.length < max && (
          <button type="button" disabled={busy} onClick={() => input.current?.click()} className="grid h-24 w-24 place-items-center rounded-xl border border-dashed border-brand-500 bg-brand-50 p-2 text-center text-xs font-medium text-brand-700 disabled:opacity-60">
            <span className="grid justify-items-center gap-1.5"><LuImagePlus className="text-xl" />{busy ? "Uploading…" : label}</span>
          </button>
        )}
      </div>
      <input ref={input} type="file" accept="image/*" multiple={max > 1} hidden onChange={(e) => add(e.target.files)} />
      {error && <p role="alert" className="mt-2 text-xs text-red-700">{error}</p>}
    </div>
  );
}
