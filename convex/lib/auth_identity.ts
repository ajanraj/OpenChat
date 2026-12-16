import { getAuthUserId as getLegacyUserId } from "@convex-dev/auth-v1/server";
import { getAuthUserId as getV2UserId } from "@convex-dev/auth/server";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { env } from "../_generated/server";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";

/** Select the server-verified issuer, never the shape of a client-supplied JWT. */
export const getAuthUserId = async (
  ctx: QueryCtx | MutationCtx | ActionCtx
): Promise<Id<"users"> | null> => {
  const identity = await ctx.auth.getUserIdentity();
  if (identity === null) {
    return null;
  }
  if (identity.issuer === `${env.CONVEX_CLOUD_URL}/components/auth`) {
    return "db" in ctx
      ? await getV2UserId(ctx)
      : await ctx.runQuery(internal.auth_v2.currentUserIdFromAction, {});
  }
  if (identity.issuer === env.CONVEX_SITE_URL) {
    return await getLegacyUserId(ctx);
  }
  return null;
};
