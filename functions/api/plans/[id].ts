import { handlePlans } from "../../_shared/plans";
import type { Context } from "../../_shared/types";

export const onRequestGet = (context: Context) => handlePlans(context, true);
export const onRequestPut = (context: Context) => handlePlans(context, true);
export const onRequestDelete = (context: Context) => handlePlans(context, true);
