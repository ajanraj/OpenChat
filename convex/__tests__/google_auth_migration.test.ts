// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { register } from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { internal } from "../_generated/api";
import { getAuthUserId } from "../lib/auth_identity";
import schema from "../schema";

const modules = import.meta.glob([
  "../_generated/*.js",
  "../google_identity.ts",
]);
const legacyIssuer = "https://openchat-fixture.convex.site";
const v2Issuer = "https://openchat-fixture.convex.cloud/components/auth";
const subject = "google-test-subject";
const verifiedProfile = {
  id: subject,
  email: "verified@example.test",
  emailVerified: true,
  name: "Fixture",
};

const setup = () => {
  const t = convexTest(schema, modules);
  register(t);
  return t;
};

describe("the Google account migration", () => {
  beforeEach(() => {
    vi.stubEnv("CONVEX_SITE_URL", legacyIssuer);
    vi.stubEnv("CONVEX_CLOUD_URL", "https://openchat-fixture.convex.cloud");
    vi.stubEnv("SITE_URL", "https://app.example.test");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("reuses the existing user ID by provider subject, including when their email changes", async () => {
    const t = setup();
    const userId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("users", {
        email: "previous@example.test",
        preferredModel: "preserve-this",
      });
      await ctx.db.insert("authAccounts", {
        provider: "google",
        providerAccountId: subject,
        userId: id,
      });
      return id;
    });
    const method = { name: "google" as const, profile: verifiedProfile };
    await expect(
      t.mutation(internal.google_identity.createForGoogle, { method })
    ).resolves.toBe(userId);
    await t.mutation(internal.google_identity.syncGoogleProfile, {
      method,
      userId,
    });

    const user = await t.run(async (ctx) => await ctx.db.get("users", userId));
    expect(user).toMatchObject({
      email: verifiedProfile.email,
      preferredModel: "preserve-this",
    });
    expect(user?.emailVerificationTime).toBeTypeOf("number");
  });

  it("does not merge a guest by verified email or write a legacy mapping for a new identity", async () => {
    const t = setup();
    const otherId = await t.run(
      async (ctx) =>
        await ctx.db.insert("users", {
          email: verifiedProfile.email,
          isAnonymous: true,
        })
    );
    const method = {
      name: "google" as const,
      profile: verifiedProfile,
    };
    const userId = await t.mutation(internal.google_identity.createForGoogle, {
      method,
    });
    expect(userId).not.toBe(otherId);
    await t.mutation(internal.google_identity.syncGoogleProfile, {
      method,
      userId,
    });
    await expect(
      t.run(async (ctx) => await ctx.db.query("authAccounts").collect())
    ).resolves.toStrictEqual([]);
    const user = await t.run(async (ctx) => await ctx.db.get("users", userId));
    expect(user).toMatchObject({
      name: verifiedProfile.name,
      email: verifiedProfile.email,
    });
    await expect(
      t.run(async (ctx) => await ctx.db.get("users", otherId))
    ).resolves.toMatchObject({
      isAnonymous: true,
      email: verifiedProfile.email,
    });
  });

  it("does not replace a legacy photo with an OIDC placeholder and clears omitted or unverified fields", async () => {
    const t = setup();
    const legacyPhoto = "https://images.example.test/custom-profile.png";
    const userId = await t.run(async (ctx) => {
      const id = await ctx.db.insert("users", {
        email: verifiedProfile.email,
        emailVerificationTime: 1,
        image: legacyPhoto,
      });
      await ctx.db.insert("authAccounts", {
        provider: "google",
        providerAccountId: subject,
        userId: id,
      });
      return id;
    });
    await t.mutation(internal.google_identity.syncGoogleProfile, {
      userId,
      method: {
        name: "google",
        profile: {
          ...verifiedProfile,
          picture: "https://images.example.test/default.png",
        },
      },
    });
    const readUser = async () =>
      await t.run(async (ctx) => await ctx.db.get("users", userId));
    await expect(readUser()).resolves.toMatchObject({ image: legacyPhoto });
    await t.mutation(internal.google_identity.syncGoogleProfile, {
      userId,
      method: {
        name: "google",
        profile: { ...verifiedProfile, emailVerified: false },
      },
    });
    const user = await readUser();
    expect([
      user?.email,
      user?.emailVerificationTime,
      user?.image,
    ]).toStrictEqual([undefined, undefined, undefined]);
  });

  it("refuses a Google mapping to a guest or to a different account", async () => {
    const t = setup();
    const { guestId, userId } = await t.run(async (ctx) => {
      const guest = await ctx.db.insert("users", { isAnonymous: true });
      const member = await ctx.db.insert("users", { isAnonymous: false });
      await ctx.db.insert("authAccounts", {
        provider: "google",
        providerAccountId: subject,
        userId: guest,
      });
      return { guestId: guest, userId: member };
    });
    const method = { name: "google" as const, profile: verifiedProfile };
    await expect(
      t.mutation(internal.google_identity.createForGoogle, { method })
    ).rejects.toThrow("not linked to a registered user");
    await expect(
      t.mutation(internal.google_identity.syncGoogleProfile, { method, userId })
    ).rejects.toThrow("mapping changed");
    await expect(
      t.run(async (ctx) => await ctx.db.get("users", guestId))
    ).resolves.toMatchObject({ isAnonymous: true });
  });

  it("reports an invalid SITE_URL distinctly without creating a Google account", async () => {
    vi.stubEnv("SITE_URL", "http://frontend.example.test");
    const t = setup();
    await expect(
      t.mutation(internal.google_identity.createForGoogle, {
        method: { name: "google", profile: verifiedProfile },
      })
    ).rejects.toThrow("Set SITE_URL to the HTTPS frontend origin");
    await expect(
      t.run(async (ctx) => await ctx.db.query("authAccounts").collect())
    ).resolves.toStrictEqual([]);
  });

  it("does not acknowledge a retained v1 account as an authenticated session", async () => {
    const t = setup();
    const userId = await t.run(
      async (ctx) => await ctx.db.insert("users", { name: "Retained member" })
    );
    const sessionSubject = `${userId}|existing-guest-session`;
    await expect(
      t
        .withIdentity({ issuer: legacyIssuer, subject: sessionSubject })
        .query(getAuthUserId)
    ).resolves.toBeNull();
    await expect(
      t
        .withIdentity({ issuer: `${v2Issuer}/other`, subject: sessionSubject })
        .query(getAuthUserId)
    ).resolves.toBeNull();
  });

  it("fails closed on a stale or ambiguous legacy subject mapping", async () => {
    const t = setup();
    const method = { name: "google" as const, profile: verifiedProfile };
    await t.run(async (ctx) => {
      const removed = await ctx.db.insert("users", { name: "Deleted fixture" });
      await ctx.db.insert("authAccounts", {
        provider: "google",
        providerAccountId: subject,
        userId: removed,
      });
      await ctx.db.delete("users", removed);
    });
    await expect(
      t.mutation(internal.google_identity.createForGoogle, { method })
    ).rejects.toThrow("not linked to a registered user");
    await t.run(async (ctx) => {
      const other = await ctx.db.insert("users", { name: "Other fixture" });
      await ctx.db.insert("authAccounts", {
        provider: "google",
        providerAccountId: subject,
        userId: other,
      });
    });
    await expect(
      t.mutation(internal.google_identity.createForGoogle, { method })
    ).rejects.toThrow(/more than one result/u);
  });
});
