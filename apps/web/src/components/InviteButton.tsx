"use client";
import { useState } from "react";
import { api, errorText } from "@/lib/api";
import { dateTime } from "@/lib/format";
import { Alert, Button } from "./ui";

export function InviteButton() {
  const [link, setLink] = useState<{ url: string; expiresAt: string } | null>(null);
  const [error, setError] = useState("");
  const [copied, setCopied] = useState(false);
  return (
    <>
      <Button variant="secondary" onClick={async () => {
        setError(""); setCopied(false);
        try { setLink(await api("/v1/invites", { method: "POST" })); } catch (e) { setError(errorText(e)); }
      }}>Invite someone</Button>
      {(link || error) && (
        <div className="fixed inset-0 z-10 grid place-items-center bg-[#021f1f]/70 p-4" role="dialog" aria-modal="true" aria-label="Invite link">
          <div className="w-full max-w-md space-y-3 solid rounded-3xl border border-line p-6 text-left">
            <h2 className="font-semibold">Invite link</h2>
            {error && <Alert>{error}</Alert>}
            {link && (
              <>
                <p className="text-sm text-muted">One person can use this to create their own account. It works until {dateTime(link.expiresAt)}.</p>
                <input readOnly value={link.url} aria-label="Invite link" onFocus={(e) => e.currentTarget.select()} className="w-full rounded-lg border border-line bg-canvas px-3 py-2 text-sm" />
              </>
            )}
            <div className="flex gap-2">
              {link && <Button size="sm" onClick={() => navigator.clipboard.writeText(link.url).then(() => setCopied(true), () => setError("Couldn't copy. Select the link and copy it."))}>{copied ? "Copied" : "Copy link"}</Button>}
              <Button size="sm" variant="ghost" onClick={() => { setLink(null); setError(""); }}>Close</Button>
            </div>
          </div>
        </div>
      )}
    </>
  );
}
