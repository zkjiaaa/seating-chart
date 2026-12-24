import { evaluateReadiness } from "../../_shared/config";
import { hasActiveProEntitlement } from "../../_shared/entitlements";
import { jsonResponse } from "../../_shared/http";
import { getAuthenticatedUser } from "../../_shared/session";
import type { Context } from "../../_shared/types";

export async function onRequestGet({ request, env }: Context) {
  const { authReady, purchaseReady, envConfigReady } = evaluateReadiness(env);
  const user = await getAuthenticatedUser(request, env);
  const hasPro = user && envConfigReady
    ? await hasActiveProEntitlement(env.DB, user.id, env.CREEM_PRODUCT_ID!, env.CREEM_ENV!) : false;
  return jsonResponse({ authenticated: Boolean(user), user, hasPro, authReady, purchaseReady });
}
