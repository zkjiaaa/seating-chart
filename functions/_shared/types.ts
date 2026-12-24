import type { D1Database } from "@cloudflare/workers-types";

export type DB = D1Database;
export interface Env {
  DB: DB;
  GOOGLE_CLIENT_ID?: string;
  GOOGLE_CLIENT_SECRET?: string;
  SESSION_SECRET?: string;
  CREEM_API_KEY?: string;
  CREEM_PRODUCT_ID?: string;
  CREEM_ENV?: string;
  CREEM_WEBHOOK_SECRET?: string;
  GOOGLE_AUTH_BASE_URL?: string;
  GOOGLE_TOKEN_URL?: string;
  GOOGLE_USERINFO_URL?: string;
  CREEM_API_BASE_URL?: string;
}
export type Context = { request: Request; env: Env; params?: Record<string, string | string[]> };
export type User = { id: string; email: string; name: string | null; picture: string | null };

export function nonempty(value: unknown): value is string {
  return typeof value === "string" && value.trim().length > 0;
}
