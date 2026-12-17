export type JsonResponse = {
  ok: boolean;
  status: number;
  data: unknown;
  text: string;
};

/** Small fetch wrapper with timeout; never throws on HTTP error status (network errors throw). */
export async function fetchJson(
  url: string,
  init?: RequestInit & { timeoutMs?: number },
): Promise<JsonResponse> {
  const { timeoutMs = 10_000, ...rest } = init ?? {};
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, { ...rest, signal: controller.signal, cache: "no-store" });
    const text = await res.text();
    let data: unknown = null;
    try {
      data = text ? JSON.parse(text) : null;
    } catch {
      data = null;
    }
    return { ok: res.ok, status: res.status, data, text };
  } finally {
    clearTimeout(timer);
  }
}

export function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

export function errorDescription(data: unknown, fallback: string): string {
  if (data && typeof data === "object") {
    const obj = data as Record<string, unknown>;
    for (const key of ["error_description", "description", "message", "detail", "title", "error"]) {
      const value = obj[key];
      if (typeof value === "string" && value.length > 0) return value;
      if (value && typeof value === "object") {
        const nested = (value as Record<string, unknown>).message;
        if (typeof nested === "string") return nested;
      }
    }
  }
  return fallback;
}
