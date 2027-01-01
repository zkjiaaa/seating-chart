import { clearCookie, jsonResponse, methodNotAllowed, problem, requireSameOriginPost } from "../../_shared/http";
import { SESSION_COOKIE } from "../../_shared/session";
import type { Context } from "../../_shared/types";

export function onRequestPost({ request }: Context) {
  if (!requireSameOriginPost(request)) return problem(403, "BAD_ORIGIN");
  const response = jsonResponse({ ok: true });
  response.headers.append("Set-Cookie", clearCookie(request, SESSION_COOKIE, "/"));
  return response;
}

export function onRequest() {
  return methodNotAllowed("POST");
}
