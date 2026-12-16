import { setupGoogle } from "@convex-dev/auth/methods/google/server";
import { setupConvexAuth } from "@convex-dev/auth/server";
import { v } from "convex/values";

import { components, internal } from "./_generated/api";
import type { Id } from "./_generated/dataModel";
import { env, internalQuery, query } from "./_generated/server";
import { getAuthUserId } from "./lib/auth_identity";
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

export const { signOut, refreshSession } = authV2;

/** The browser SDK signs out when the session no longer represents a registered user. */
export const isAuthenticated = query({
  args: {},
  returns: v.boolean(),
  handler: async (ctx): Promise<boolean> => (await getAuthUserId(ctx)) !== null,
});

/** Actions use this query for the same v2 and registered-account checks. */
export const currentUserIdFromAction = internalQuery({
  args: {},
  returns: v.union(v.id("users"), v.null()),
  handler: async (ctx): Promise<Id<"users"> | null> => await getAuthUserId(ctx),
});

export const { startSignInWithGoogle, completeSignInWithGoogle } = setupGoogle(
  authV2,
  {
    component: components.authGoogle,
    allowedRedirectOrigins: googleV2AllowedOrigins(env.SITE_URL),
  }
).attachUserCallbacks({
  createUser: internal.google_identity.createForGoogle,
  onSignIn: internal.google_identity.syncGoogleProfile,
});
