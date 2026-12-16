import { components } from "../_generated/api";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";

/** V2 records outlive a rollout toggle, so always remove them with the account. */
export const deleteV2AuthData = async (
  ctx: MutationCtx,
  userId: Id<"users">
): Promise<void> => {
  // Auth v2.1 caps accounts at 100 sessions. Revoking a session deletes its
  // row now, and the component batches refresh-token deletion asynchronously.
  const sessions = await ctx.runQuery(components.auth.public.listSessions, {
    userId,
  });
  if (sessions.length > 0) {
    await ctx.runMutation(components.auth.public.revokeSessions, {
      sessionIds: sessions.map(({ sessionId }) => sessionId),
    });
  }
  await ctx.runMutation(components.authGoogle.provider.deleteUser, { userId });
};
