export function jsonResponse(data: object, status = 200) {
  return Response.json(data, { status, headers: { "Cache-Control": "no-store" } });
}
export function problem(status: number, code: string, error = "Unable to complete this request.") {
  return jsonResponse({ code, error }, status);
}
export function methodNotAllowed(allow = "POST") {
  return Response.json(
    { code: "METHOD_NOT_ALLOWED", error: "Method not allowed." },
    { status: 405, headers: { "Cache-Control": "no-store", Allow: allow } },
  );
}
export const ALLOWED_ORIGINS = new Set(["https://seating.215lab.com"]);
export function requireSameOriginPost(request: Request) {
  return requireSameOriginMutation(request, ["POST"]);
}
export function requireSameOriginMutation(request: Request, allowedMethods = ["POST", "PUT", "DELETE"]) {
  const url = new URL(request.url);
  const allowed = ALLOWED_ORIGINS.has(url.origin) ||
    (url.protocol === "https:" && url.hostname.endsWith(".pages.dev")) ||
    ["localhost", "127.0.0.1"].includes(url.hostname);
  return allowed && allowedMethods.includes(request.method) && request.headers.get("origin") === url.origin;
}
export function parseCookies(request: Request) {
  const cookies = new Map<string, string>();
  for (const part of (request.headers.get("cookie") ?? "").split(";")) {
    const i = part.indexOf("=");
    if (i > 0) cookies.set(part.slice(0, i).trim(), part.slice(i + 1).trim());
  }
  return cookies;
}
export function serializeCookie(request: Request, name: string, value: string, path: string, ttl: number) {
  const secure = new URL(request.url).protocol === "https:" ? "; Secure" : "";
  return `${name}=${value}; Path=${path}; Max-Age=${ttl}; HttpOnly; SameSite=Lax${secure}`;
}
export function clearCookie(request: Request, name: string, path: string) {
  return serializeCookie(request, name, "", path, 0);
}
export async function readBoundedText(request: Request, maxBytes: number) {
  if (Number(request.headers.get("content-length")) > maxBytes) return null;
  const reader = request.body?.getReader();
  if (!reader) return "";
  const bytes = new Uint8Array(maxBytes);
  let size = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (size + value.length > maxBytes) {
      void reader.cancel().catch(() => {});
      return null;
    }
    bytes.set(value, size);
    size += value.length;
  }
  return new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(bytes.subarray(0, size));
}
export function fetchUpstream(url: string, init: RequestInit) {
  return fetch(url, { ...init, redirect: "error", signal: AbortSignal.timeout(8000) });
}
