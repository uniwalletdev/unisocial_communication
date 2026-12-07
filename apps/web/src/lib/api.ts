export const API_URL = process.env.NEXT_PUBLIC_API_URL ?? "http://localhost:4000";

export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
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
  const res = await fetch(`${API_URL}${path}`, {
    method: init.method ?? (init.body !== undefined ? "POST" : "GET"),
    headers,
    body: init.body !== undefined ? JSON.stringify(init.body) : undefined,
  });
  if (res.status === 204) return undefined as T;
  const data = await res.json().catch(() => ({}));
  if (!res.ok) {
    if (res.status === 401 && !init.public && typeof window !== "undefined" && !path.startsWith("/v1/auth/login")) {
      auth.clear();
      window.location.href = "/login";
    }
    const details = Array.isArray(data.details) ? data.details.map((d: any) => (typeof d === "string" ? d : `${d.path} ${d.message}`.trim())) : undefined;
    throw new ApiError(res.status, data.message ?? `Request failed (${res.status})`, details);
  }
  return data as T;
}

export function errorText(e: unknown): string {
  if (e instanceof ApiError) return e.details && Array.isArray(e.details) && e.details.length ? `${e.message}: ${e.details.join("; ")}` : e.message;
  return e instanceof Error ? e.message : String(e);
}
