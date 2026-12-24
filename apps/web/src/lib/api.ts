const raw = (process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000").trim().replace(/\/+$/, "");
/** Accepts "api.example.com" or a full URL. Set NEXT_PUBLIC_API_URL before building (it's baked in at build time). */
export const API_URL = /^https?:\/\//i.test(raw) ? raw : `https://${raw}`;

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown, public code?: string) {
    super(message);
  }
}

const TOKEN_KEY = "unisocial.token";
export const auth = {
  get: () => (typeof window === "undefined" ? null : window.localStorage.getItem(TOKEN_KEY)),
  set: (t: string) => window.localStorage.setItem(TOKEN_KEY, t),
  clear: () => window.localStorage.removeItem(TOKEN_KEY),
};

export async function api<T = any>(path: string, init: { method?: string; body?: unknown; public?: boolean } = {}): Promise<T> {
  const headers: Record<string, string> = {};
  if (init.body !== undefined) headers["Content-Type"] = "application/json";
  const token = auth.get();
  if (token && !init.public) headers.Authorization = `Bearer ${token}`;
  let res: Response;
  try {
    res = await fetch(`${API_URL}${path}`, {
      method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
      headers,
      body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
    });
  } catch {
    // Network failure or CORS rejection – the browser hides which, so name both.
    const pageIsHttps = typeof window !== "undefined" && window.location.protocol === "https:";
    const hint = API_URL.includes("localhost") && pageIsHttps
      ? "NEXT_PUBLIC_API_URL isn't set for this deployment – set it to your API's public URL and redeploy."
      : "Check the API is running, and that its CORS_ORIGINS includes this site's address.";
    throw new ApiError(0, `Can't reach the API at ${API_URL}. ${hint}`);
  }
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !init.public && typeof window !== "undefined" && !path.startsWith("/v1/auth/login")) {
      auth.clear();
      window.location.href = "/login";
    }
    const details = Array.isArray(data.details) ? data.details.map((d: any) => (typeof d === "string" ? d : `${d.path} ${d.message}`.trim())) : undefined;
    throw new ApiError(res.status, data.message ?? `Request failed (${res.status})`, details, data.error);
  }
  return data as T;
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.details && Array.isArray(e.details) && e.details.length ? `${e.message}: ${e.details.join("; ")}` : e.message;
  return e instanceof Error ? e.message : String(e);
}
