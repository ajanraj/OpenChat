import { getAuthUserId as getV2UserId } from "@convex-dev/auth/server";

import { internal } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import { env } from "../_generated/server";
import type { ActionCtx, MutationCtx, QueryCtx } from "../_generated/server";

/** Resolve a live Convex Auth v2 session belonging to a registered OpenChat user. */
export const getAuthUserId = async (
  ctx: QueryCtx | MutationCtx | ActionCtx
): Promise<Id<"users"> | null> => {
  // Actions do not read the app database directly. The query verifies the same
  // caller's identity and confirms that the account is live and registered.
  if (!("db" in ctx)) {
    return await ctx.runQuery(internal.auth_v2.currentUserIdFromAction, {});
  }
  const identity = await ctx.auth.getUserIdentity();
  if (identity?.issuer !== `${env.CONVEX_CLOUD_URL}/components/auth`) {
    return null;
  }
  const userId = await getV2UserId(ctx);
  const user = userId === null ? null : await ctx.db.get("users", userId);
  return user === null || user.isAnonymous === true ? null : user._id;
};
