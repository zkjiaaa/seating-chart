import { endpoint, evaluateReadiness, sanitizeReturnPath } from "../../_shared/config";
import { randomBase64Url, sha256Base64Url } from "../../_shared/crypto";
import { problem } from "../../_shared/http";
import { OAUTH_COOKIE, signedCookie } from "../../_shared/session";
import type { Context } from "../../_shared/types";

export async function onRequestGet({ request, env }: Context) {
  if (!evaluateReadiness(env).authReady) return problem(503, "CONFIG_ERROR");
  const url = new URL(request.url);
  const next = sanitizeReturnPath(url.searchParams.get("next"));
  const state = randomBase64Url();
  const codeVerifier = randomBase64Url();
  const auth = new URL(endpoint(env, env.GOOGLE_AUTH_BASE_URL, "https://accounts.google.com/o/oauth2/v2/auth"));
  auth.search = new URLSearchParams({
    client_id: env.GOOGLE_CLIENT_ID!, redirect_uri: url.origin + "/api/auth/callback",
    response_type: "code", scope: "openid email profile", prompt: "select_account",
    state, code_challenge: await sha256Base64Url(codeVerifier), code_challenge_method: "S256",
  }).toString();
  return new Response(null, { status: 302, headers: {
    Location: auth.href, "Cache-Control": "no-store",
    "Set-Cookie": await signedCookie(request, env, OAUTH_COOKIE, { next, state, codeVerifier }),
  } });
}
