import { handlePlans } from "../../_shared/plans";
import type { Context } from "../../_shared/types";

export const onRequestGet = (context: Context) => handlePlans(context, false);
export const onRequestPost = (context: Context) => handlePlans(context, false);
