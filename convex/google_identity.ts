import { vGoogleProfile } from "@convex-dev/auth/methods/google/server";
import { ConvexError, v } from "convex/values";

import type { Id } from "./_generated/dataModel";
import { env, internalMutation } from "./_generated/server";
import type { MutationCtx } from "./_generated/server";
import { createOpenChatUser } from "./lib/auth_profile";
import { googleV2AllowedOrigins } from "./lib/auth_v2_policy";

const google = v.object({ name: v.literal("google"), profile: vGoogleProfile });

const assertPilotEnabled = () => {
  if (env.AUTH_V2_GOOGLE_ENABLED !== "true") {
    throw new ConvexError("Google sign-in with Convex Auth v2 is disabled");
  }
  if (googleV2AllowedOrigins("true", env.SITE_URL).length === 0) {
    throw new ConvexError(
      "Set SITE_URL to the HTTPS frontend origin to use Google sign-in with Convex Auth v2"
    );
  }
};

const findGoogleAccount = async (ctx: MutationCtx, subject: string) =>
  await ctx.db
    .query("authAccounts")
    .withIndex("providerAndAccountId", (q) =>
      q.eq("provider", "google").eq("providerAccountId", subject)
    )
    .unique();

const requireRegisteredUser = async (ctx: MutationCtx, userId: Id<"users">) => {
  const user = await ctx.db.get("users", userId);
  if (user === null || user.isAnonymous === true) {
    throw new ConvexError("Google account is not linked to a registered user");
  }
};

/** The Google component passes Google’s verified subject, never email, to this mutation. */
export const createForGoogle = internalMutation({
  args: { method: google },
  returns: v.id("users"),
  handler: async (ctx, { method: { profile } }) => {
    assertPilotEnabled();
    const existing = await findGoogleAccount(ctx, profile.id);
    if (existing !== null) {
      await requireRegisteredUser(ctx, existing.userId);
      return existing.userId;
    }

    const userId = await createOpenChatUser(ctx, false, {});
    // v1 and v2 use the same indexed Google-account mapping during cutover.
    // The read and this insert are atomic, so a legacy login cannot race a
    // first v2 login into creating two accounts for the same Google subject.
    await ctx.db.insert("authAccounts", {
      provider: "google",
      providerAccountId: profile.id,
      userId,
    });
    return userId;
  },
});

export const syncGoogleProfile = internalMutation({
  args: { method: google, userId: v.id("users") },
  returns: v.null(),
  handler: async (ctx, { method: { profile }, userId }) => {
    assertPilotEnabled();
    await requireRegisteredUser(ctx, userId);
    const account = await findGoogleAccount(ctx, profile.id);
    if (account?.userId !== userId) {
      throw new ConvexError("Google account mapping changed; sign-in stopped");
    }

    const verifiedEmail =
      profile.emailVerified && profile.email !== "" ? profile.email : undefined;
    await ctx.db.patch("users", userId, {
      email: verifiedEmail,
      emailVerificationTime:
        verifiedEmail === undefined ? undefined : Date.now(),
      ...(profile.name === undefined ? {} : { name: profile.name }),
      // The stable v2 Google API has only an OIDC picture URL; it cannot
      // distinguish a custom photo from Google's generated placeholder. Do
      // not overwrite a People API-verified legacy photo with that URL.
      ...(profile.picture === undefined ? { image: undefined } : {}),
    });
    return null;
  },
});
