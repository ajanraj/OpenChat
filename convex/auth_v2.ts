import { setupGoogle } from "@convex-dev/auth/methods/google/server";
import { getAuthUserId, setupConvexAuth } from "@convex-dev/auth/server";
import { v } from "convex/values";

import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env, internalQuery } from "./_generated/server";

const authV2 = setupConvexAuth({
  component: components.auth,
  // Server chat requests retain the same access token for a stream that can
  // run for 300 seconds; the v2 default of 60 seconds is too short.
  accessTokenTtlSeconds: 3600,
});

export const { signOut, refreshSession, isAuthenticated } = authV2;

/** The auth SDK takes a query context; actions call this query after checking their issuer. */
export const currentUserIdFromAction = internalQuery({
  args: {},
  returns: v.union(v.id("users"), v.null()),
  handler: async (ctx): Promise<Id<"users"> | null> => await getAuthUserId(ctx),
});

export const { startSignInWithGoogle, completeSignInWithGoogle } = setupGoogle(
  authV2,
  {
    component: components.authGoogle,
    allowedRedirectOrigins:
      env.AUTH_V2_GOOGLE_ENABLED === "true"
        ? [env.SITE_URL ?? "http://localhost:3000"]
        : [],
  }
).attachUserCallbacks({
  createUser: internal.google_identity.createForGoogle,
  onSignIn: internal.google_identity.syncGoogleProfile,
});
