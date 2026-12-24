/** WhatsApp's own sign-up pop-up. The customer signs in there and never sees a key or an ID. */
export interface WhatsAppSetup { appId: string; configId: string; version: string }
export interface WhatsAppResult { code: string; wabaId: string; phoneNumberId?: string; usesBusinessApp: boolean }
interface FB { init(o: object): void; login(cb: (r: { authResponse?: { code?: string } | null }) => void, o: object): void }
const win = () => window as unknown as { FB?: FB; fbAsyncInit?: () => void };

let loading: Promise<void> | undefined;
/** Load this before the button is pressed: browsers only allow pop-ups straight after a tap. */
export function loadWhatsApp(s: WhatsAppSetup): Promise<void> {
  loading ??= new Promise((done, fail) => {
    win().fbAsyncInit = () => { win().FB!.init({ appId: s.appId, version: s.version, xfbml: false, autoLogAppEvents: false }); done(); };
    const tag = document.createElement("script");
    tag.src = "https://connect.facebook.net/en_GB/sdk.js";
    tag.async = true;
    tag.onerror = () => { loading = undefined; fail(new Error("WhatsApp's sign-in couldn't load. Turn off any ad blocker for this page and try again.")); };
    document.head.append(tag);
  });
  return loading;
}

export function openWhatsApp(s: WhatsAppSetup): Promise<WhatsAppResult | null> {
  return new Promise((done, fail) => {
    let code: string | undefined;
    let account: Omit<WhatsAppResult, "code"> | undefined;
    let timer: ReturnType<typeof setTimeout> | undefined;
    const stop = () => { window.removeEventListener("message", heard); clearTimeout(timer); };
    const finish = () => { if (code && account) { stop(); done({ code, ...account }); } };
    const heard = (e: MessageEvent) => {
      let host = "";
      try { host = new URL(e.origin).hostname; } catch { return; }
      if (host !== "facebook.com" && !host.endsWith(".facebook.com")) return;
      let m: { type?: string; event?: string; data?: { waba_id?: string; phone_number_id?: string } };
      try { m = typeof e.data === "string" ? JSON.parse(e.data) : e.data; } catch { return; }
      if (m?.type !== "WA_EMBEDDED_SIGNUP" || !m.event?.startsWith("FINISH") || !m.data?.waba_id) return;
      account = { wabaId: String(m.data.waba_id), phoneNumberId: m.data.phone_number_id ? String(m.data.phone_number_id) : undefined, usesBusinessApp: m.event === "FINISH_WHATSAPP_BUSINESS_APP_ONBOARDING" };
      finish();
    };
    window.addEventListener("message", heard);
    win().FB!.login((r) => {
      code = r.authResponse?.code;
      if (!code) { stop(); return done(null); }
      finish();
      timer = setTimeout(() => { stop(); fail(new Error("WhatsApp didn't tell us which number you chose. Please try again.")); }, 10_000);
      if (account) clearTimeout(timer);
    }, { config_id: s.configId, response_type: "code", override_default_response_type: true, extras: { version: "v5" } });
  });
}
