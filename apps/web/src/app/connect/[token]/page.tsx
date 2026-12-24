"use client";
import { useParams, useSearchParams } from "next/navigation";
import { Suspense, useEffect, useState } from "react";
import { Alert, Button, Spinner } from "@/components/ui";
import { api, errorText } from "@/lib/api";
import { PLATFORM_LABEL } from "@/lib/format";

interface ConnectInfo {
  businessName: string;
  platforms: { platform: string; label: string }[];
  accounts: { platform: string; handle: string }[];
}

function ConnectInner() {
  const { token } = useParams<{ token: string }>();
  const params = useSearchParams();
  const [info, setInfo] = useState<ConnectInfo | null>(null);
  const [error, setError] = useState(params.get("error") ? "That didn't connect. Please try again." : "");
  const [busy, setBusy] = useState<string | null>(null);
  const path = `/v1/public/connect/${token}`;
  const detail = params.get("error");

  useEffect(() => {
    api<ConnectInfo>(path, { public: true }).then(setInfo).catch((e) => setError(errorText(e)));
  }, [path]);

  async function connect(platform: string) {
    setBusy(platform);
    setError("");
    try {
      const { authorizationUrl } = await api<{ authorizationUrl: string }>(path, { public: true, body: { platform } });
      window.location.href = authorizationUrl;
    } catch (e) {
      setError(errorText(e));
      setBusy(null);
    }
  }

  return (
    <main className="grid min-h-screen place-items-center px-4 py-10">
      <div className="w-full max-w-md space-y-5 rounded-2xl border border-line bg-white p-6 sm:p-8">
        <div>
          <div className="mb-4 grid h-9 w-9 place-items-center rounded-lg bg-brand-500 text-sm font-semibold text-white">US</div>
          <h1 className="text-lg font-semibold">{info ? `Connect ${info.businessName}'s accounts` : "Connect your accounts"}</h1>
          <p className="mt-1 text-sm text-muted">You&apos;ll sign in on the network&apos;s own website and choose what to approve. Your password is never shared with UniSocial.</p>
        </div>

        {params.get("connected") && <Alert kind="success">Connected. You can add another account or close this page.</Alert>}
        {error && <Alert>{error}{detail && info && <span className="mt-1 block text-xs">Reason given: {detail}</span>}</Alert>}
        {!info && !error && <Spinner />}

        {info && info.accounts.length > 0 && (
          <div>
            <h2 className="mb-2 text-sm font-semibold">Already connected</h2>
            <ul className="space-y-1 text-sm">
              {info.accounts.map((a) => <li key={`${a.platform}-${a.handle}`}>{PLATFORM_LABEL[a.platform] ?? a.platform}: {a.handle}</li>)}
            </ul>
          </div>
        )}

        {info && (info.platforms.length === 0
          ? <p className="text-sm text-muted">No networks are ready to connect yet. Please check back later.</p>
          : (
            <div className="space-y-2">
              {info.platforms.map((p) => (
                <Button key={p.platform} className="w-full" disabled={busy !== null} onClick={() => connect(p.platform)}>
                  {busy === p.platform ? "Opening…" : `Connect ${p.label}`}
                </Button>
              ))}
            </div>
          ))}

        {info && (
          <div className="space-y-2 border-t border-line pt-4 text-xs text-muted">
            <p>Approving lets the team managing {info.businessName} publish posts and see how they perform. Only choose the pages and accounts you want managed.</p>
            {info.platforms.some((p) => p.platform === "INSTAGRAM") && <p>Instagram needs a free Business or Creator account linked to a Facebook Page.</p>}
            <p>You can remove access at any time in the network&apos;s own settings.</p>
          </div>
        )}
      </div>
    </main>
  );
}

export default function ConnectPage() {
  return <Suspense fallback={<Spinner />}><ConnectInner /></Suspense>;
}
