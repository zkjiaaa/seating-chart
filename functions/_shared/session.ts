import { evaluateReadiness } from "./config";
import { signToken, verifyToken } from "./crypto";
import { getUserById } from "./entitlements";
import { parseCookies, serializeCookie } from "./http";
import type { Env } from "./types";

export const SESSION_COOKIE = "seating_session";
export const OAUTH_COOKIE = "seating_oauth";
export const OAUTH_PATH = "/api/auth";

export async function signedCookie(request: Request, env: Env, name: string, payload: object) {
  const oauth = name === OAUTH_COOKIE;
  const ttl = oauth ? 600 : 2592000;
  const token = await signToken({ ...payload, kind: name, exp: Math.floor(Date.now() / 1000) + ttl }, env.SESSION_SECRET!);
  return serializeCookie(request, name, token, oauth ? OAUTH_PATH : "/", ttl);
}

export async function readCookie(request: Request, env: Env, name: string) {
  if (!evaluateReadiness(env).authReady) return null;
  const token = await verifyToken(parseCookies(request).get(name), env.SESSION_SECRET!);
  return token?.kind === name ? token : null;
}

export async function getAuthenticatedUser(request: Request, env: Env) {
  const token = await readCookie(request, env, SESSION_COOKIE);
  return typeof token?.userId === "string" ? getUserById(env.DB, token.userId) : null;
}
