export function money(minor: number, currency: string) {
  try {
    return new Intl.NumberFormat("en", { style: "currency", currency, maximumFractionDigits: minor % 100 === 0 ? 0 : 2 }).format(minor / 100);
  } catch {
    return `${currency} ${(minor / 100).toFixed(2)}`;
  }
}
export const CURRENCIES = ["GBP", "USD", "EUR", "NGN", "GHS", "KES", "ZAR"];
export const num = (n: number) => new Intl.NumberFormat("en", { notation: n >= 10000 ? "compact" : "standard" }).format(n);
export const dateTime = (d: string | Date) => new Date(d).toLocaleString(undefined, { dateStyle: "medium", timeStyle: "short" });
export const shortDate = (d: string) => new Date(d).toLocaleDateString(undefined, { month: "short", day: "numeric" });

export const PLATFORM_LABEL: Record<string, string> = {
  FACEBOOK: "Facebook", INSTAGRAM: "Instagram", TIKTOK: "TikTok", YOUTUBE: "YouTube",
  LINKEDIN: "LinkedIn", X: "X", SANDBOX: "Sandbox", DIRECT: "Direct / bio",
};
export const pretty = (s: string) => s.charAt(0) + s.slice(1).toLowerCase().replace(/_/g, " ");
