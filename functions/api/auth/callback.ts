import { endpoint, sanitizeReturnPath } from "../../_shared/config";
import { timingSafeEqual } from "../../_shared/crypto";
import { upsertGoogleUser } from "../../_shared/entitlements";
import { clearCookie, fetchUpstream } from "../../_shared/http";
import { OAUTH_COOKIE, OAUTH_PATH, readCookie, SESSION_COOKIE, signedCookie } from "../../_shared/session";
import { type Context, nonempty } from "../../_shared/types";

export async function onRequestGet({ request, env }: Context) {
  const { origin, searchParams } = new URL(request.url);
  let next = "/";
  function redirect(error?: string, session?: string) {
    const dest = new URL(next, origin);
    if (error) dest.searchParams.set("auth_error", error);
    const headers = new Headers({
      Location: dest.href, "Cache-Control": "no-store", "Referrer-Policy": "no-referrer",
      "Set-Cookie": clearCookie(request, OAUTH_COOKIE, OAUTH_PATH),
    });
    if (session) headers.append("Set-Cookie", session);
    return new Response(null, { status: 302, headers });
  }

  try {
    const oauth = await readCookie(request, env, OAUTH_COOKIE);
    if (!nonempty(oauth?.state) || !nonempty(oauth.codeVerifier) ||
        !timingSafeEqual(oauth.state, searchParams.get("state") ?? "")) return redirect("state_mismatch");
    if (typeof oauth.next === "string") next = sanitizeReturnPath(oauth.next);
    if (searchParams.get("error") === "access_denied") return redirect("cancelled");
    const code = searchParams.get("code");
    if (!code || searchParams.has("error")) return redirect("auth_failed");

    const token = await fetchUpstream(endpoint(env, env.GOOGLE_TOKEN_URL, "https://oauth2.googleapis.com/token"), {
      method: "POST", body: new URLSearchParams({
        client_id: env.GOOGLE_CLIENT_ID!, client_secret: env.GOOGLE_CLIENT_SECRET!,
        code, code_verifier: oauth.codeVerifier, grant_type: "authorization_code",
        redirect_uri: origin + "/api/auth/callback",
      }),
    });
    if (!token.ok) return redirect("auth_failed");
    const access = (await token.json()).access_token;
    if (!nonempty(access)) return redirect("auth_failed");
    const info = await fetchUpstream(endpoint(env, env.GOOGLE_USERINFO_URL, "https://openidconnect.googleapis.com/v1/userinfo"),
      { headers: { Authorization: "Bearer " + access } });
    if (!info.ok) return redirect("auth_failed");
    const profile = await info.json();
    if (!nonempty(profile.sub) || !nonempty(profile.email) || !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(profile.email))
      return redirect("auth_failed");
    if (profile.email_verified !== true) return redirect("unverified_email");
    const user = await upsertGoogleUser(env.DB, profile.sub, {
      email: profile.email, name: nonempty(profile.name) ? profile.name : null,
      picture: nonempty(profile.picture) ? profile.picture : null,
    });
    return redirect(undefined, await signedCookie(request, env, SESSION_COOKIE, { userId: user.id }));
  } catch {
    return redirect("auth_failed");
  }
}
