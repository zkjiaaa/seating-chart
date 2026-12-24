const encoder = new TextEncoder();
function base64url(bytes: Uint8Array) {
  return btoa(String.fromCharCode(...bytes)).replaceAll("+", "-").replaceAll("/", "_").replace(/=+$/, "");
}
export function randomBase64Url(size = 32) {
  return base64url(crypto.getRandomValues(new Uint8Array(size)));
}
export async function sha256Base64Url(text: string) {
  return base64url(new Uint8Array(await crypto.subtle.digest("SHA-256", encoder.encode(text))));
}
export async function hmacSha256Bytes(secret: string, text: string) {
  const key = await crypto.subtle.importKey("raw", encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" }, false, ["sign"]);
  return new Uint8Array(await crypto.subtle.sign("HMAC", key, encoder.encode(text)));
}
export async function hmacSha256Hex(secret: string, text: string) {
  return Array.from(await hmacSha256Bytes(secret, text), b => b.toString(16).padStart(2, "0")).join("");
}
export function timingSafeEqual(a: string, b: string) {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  return diff === 0;
}
export async function signToken(payload: object, secret: string) {
  const data = base64url(encoder.encode(JSON.stringify(payload)));
  return data + "." + base64url(await hmacSha256Bytes(secret, data));
}
export async function verifyToken(token: string | undefined, secret: string) {
  if (!token || token.length > 4096) return null;
  const parts = token.split(".");
  if (parts.length !== 2 || !timingSafeEqual(parts[1], base64url(await hmacSha256Bytes(secret, parts[0])))) return null;
  try {
    const raw = atob(parts[0].replaceAll("-", "+").replaceAll("_", "/"));
    const data: Record<string, unknown> = JSON.parse(new TextDecoder().decode(Uint8Array.from(raw, c => c.charCodeAt(0))));
    return typeof data.exp === "number" && data.exp > Date.now() / 1000 ? data : null;
  } catch {
    return null;
  }
}
