import { setupGoogle } from "@convex-dev/auth/methods/google/server";
import { getAuthUserId, setupConvexAuth } from "@convex-dev/auth/server";
import { v } from "convex/values";

import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env, internalQuery } from "./_generated/server";
import {
  googleV2AllowedOrigins,
  V2_ACCESS_TOKEN_TTL_SECONDS,
  V2_SESSION_MAX_AGE_SECONDS,
} from "./lib/auth_v2_policy";

const authV2 = setupConvexAuth({
  component: components.auth,
  accessTokenTtlSeconds: V2_ACCESS_TOKEN_TTL_SECONDS,
  sessionMaxLifetimeSeconds: V2_SESSION_MAX_AGE_SECONDS,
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
    allowedRedirectOrigins: googleV2AllowedOrigins(
      env.AUTH_V2_GOOGLE_ENABLED,
      env.SITE_URL
    ),
  }
).attachUserCallbacks({
  createUser: internal.google_identity.createForGoogle,
  onSignIn: internal.google_identity.syncGoogleProfile,
});
