"use client";
import { useSearchParams } from "next/navigation";
import { Suspense, useCallback, useEffect, useState } from "react";
import { can, useTenant } from "@/components/tenant/TenantContext";
import { Alert, Badge, Button, Card, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { dateTime, PLATFORM_LABEL } from "@/lib/format";
import type { SocialAccount } from "@/lib/types";

interface PlatformInfo { platform: string; label: string; configured: boolean }

function AccountsInner() {
  const { tenant } = useTenant();
  const params = useSearchParams();
  const [accounts, setAccounts] = useState<SocialAccount[] | null>(null);
  const [platforms, setPlatforms] = useState<PlatformInfo[]>([]);
  const [error, setError] = useState(params.get("error") ?? "");
  const [busy, setBusy] = useState<string | null>(null);
  const manage = can(tenant, "MANAGER");

  const load = useCallback(async () => {
    try {
      const [a, p] = await Promise.all([api<SocialAccount[]>(`/v1/tenants/${tenant.id}/social-accounts`), api<PlatformInfo[]>("/v1/platforms")]);
      setAccounts(a);
      setPlatforms(p);
    } catch (e) { setError(errorText(e)); }
  }, [tenant.id]);
  useEffect(() => { load(); }, [load]);

  async function connect(platform: string) {
    setBusy(platform);
    try {
      const { authorizationUrl } = await api<{ authorizationUrl: string }>(`/v1/tenants/${tenant.id}/social-accounts/connect`, {
        body: { platform, redirectTo: `${window.location.origin}/clients/${tenant.id}/accounts` },
      });
      window.location.href = authorizationUrl;
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  }

  async function disconnect(a: SocialAccount) {
    if (!confirm(`Disconnect ${a.handle}? Scheduled posts to it will be removed.`)) return;
    try {
      await api(`/v1/tenants/${tenant.id}/social-accounts/${a.id}`, { method: "DELETE" });
      await load();
    } catch (e) { setError(errorText(e)); }
  }

  if (!accounts) return <Spinner />;
  const connected = params.get("connected");

  return (
    <div className="space-y-6">
      {params.get("welcome") && !connected && <Alert kind="info">Client created. Next: connect their social accounts. Each connection opens the platform's own sign-in, so the client (or you, with their login) approves access.</Alert>}
      {connected && <Alert kind="success">Connected {connected} {PLATFORM_LABEL[params.get("platform") ?? ""] ?? ""} account{connected === "1" ? "" : "s"}.</Alert>}
      {error && <Alert onClose={() => setError("")}>{error}</Alert>}

      <Card title="Connected accounts">
        {accounts.length === 0 ? <p className="text-sm text-muted">No accounts connected yet.</p> : (
          <ul className="divide-y divide-line">
            {accounts.map((a) => (
              <li key={a.id} className="flex flex-wrap items-center justify-between gap-3 py-3">
                <div className="flex items-center gap-3">
                  {a.avatarUrl ? <img src={a.avatarUrl} alt="" className="h-9 w-9 rounded-full" /> : <div className="grid h-9 w-9 place-items-center rounded-full bg-canvas text-xs font-semibold">{(PLATFORM_LABEL[a.platform] ?? "?")[0]}</div>}
                  <div>
                    <div className="text-sm font-medium">{a.displayName ?? a.handle} <span className="font-normal text-muted">{a.handle}</span></div>
                    <div className="text-xs text-muted">{PLATFORM_LABEL[a.platform]} · connected {dateTime(a.connectedAt)}</div>
                    {a.lastError && a.status !== "CONNECTED" && <div className="text-xs text-red-700">{a.lastError}</div>}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <Badge>{a.status}</Badge>
                  {manage && a.status !== "CONNECTED" && <Button size="sm" onClick={() => connect(a.platform)}>Reconnect</Button>}
                  {manage && <Button size="sm" variant="ghost" onClick={() => disconnect(a)}>Disconnect</Button>}
                </div>
              </li>
            ))}
          </ul>
        )}
      </Card>

      {manage && (
        <Card title="Connect a platform">
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {platforms.map((p) => (
              <div key={p.platform} className="rounded-lg border border-line p-4">
                <div className="text-sm font-medium">{p.label}</div>
                <div className="mb-3 mt-1 text-xs text-muted">{p.configured ? "Ready to connect" : "Add this platform's app keys to the API's environment to enable it"}</div>
                <Button size="sm" variant="secondary" disabled={!p.configured || busy !== null} onClick={() => connect(p.platform)}>
                  {busy === p.platform ? "Opening…" : "Connect"}
                </Button>
              </div>
            ))}
          </div>
        </Card>
      )}
    </div>
  );
}

export default function AccountsPage() {
  return <Suspense fallback={<Spinner />}><AccountsInner /></Suspense>;
}
