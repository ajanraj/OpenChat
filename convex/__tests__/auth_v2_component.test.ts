// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { registerGoogleOauth } from "@convex-dev/auth/components/google/test";
import authTest from "@convex-dev/auth/test";
import { convexTest } from "convex-test";
import {
  componentsGeneric,
  getFunctionAddress,
  mutationGeneric,
} from "convex/server";
import type { FunctionReference } from "convex/server";
import { ConvexError, v } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { ERROR_CODES } from "../../src/lib/error-codes";
import { api, components } from "../_generated/api";
import {
  googleV2AllowedOrigins,
  V2_ACCESS_TOKEN_LEEWAY_SECONDS,
  V2_ACCESS_TOKEN_TTL_SECONDS,
} from "../lib/auth_v2_policy";
import schema from "../schema";

const modules = import.meta.glob([
  "../_generated/*.js",
  "../auth_v2.ts",
  "../google_identity.ts",
  "../users.ts",
]);
const cloudUrl = "https://openchat-fixture.convex.cloud";
const refreshToken = "synthetic-test-refresh-token";

// This fixture writes only to the component's in-memory test DB. It stands in
// for the Google callback without configuring or contacting a real provider.
const seedSession = mutationGeneric({
  args: { userId: v.string(), hash: v.string() },
  returns: v.string(),
  handler: async (ctx, args) => {
    const sessionId = await ctx.db.insert("sessions", {
      userId: args.userId,
      component: "authGoogle",
    });
    await ctx.db.insert("refreshTokens", {
      hash: args.hash,
      sessionId,
      state: "issued",
    });
    return sessionId;
  },
});

type SeedSession = FunctionReference<
  "mutation",
  "internal",
  { userId: string; hash: string },
  string
>;
const property = (target: unknown, name: string): unknown =>
  typeof target === "object" && target !== null
    ? Reflect.get(target, name)
    : undefined;
const isSeedSession = (value: unknown): value is SeedSession =>
  getFunctionAddress(value).reference ===
  "_reference/childComponent/auth/appFixture/seedSession";

const fixture = property(
  property(property(componentsGeneric(), "auth"), "appFixture"),
  "seedSession"
);

const jwtClaims = z.object({
  iss: z.string(),
  sub: z.string(),
  iat: z.number(),
  exp: z.number(),
});

const deletionOutcome = async (request: Promise<null>) => {
  try {
    return await request;
  } catch (error) {
    if (
      error instanceof ConvexError &&
      error.data === ERROR_CODES.NOT_AUTHENTICATED
    ) {
      return ERROR_CODES.NOT_AUTHENTICATED;
    }
    throw error;
  }
};

describe("the installed v2 auth component", () => {
  beforeEach(() => {
    vi.stubEnv("CONVEX_CLOUD_URL", cloudUrl);
    vi.stubEnv("CONVEX_SITE_URL", "https://openchat-fixture.convex.site");
    vi.stubEnv("SITE_URL", "https://app.example.test");
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("trusts only the v2 issuer and audience", async () => {
    const { default: config } = await import("../auth.config");
    expect(config.providers).toStrictEqual([
      {
        type: "customJwt",
        applicationID: "convex-auth",
        issuer: `${cloudUrl}/components/auth`,
        jwks: `${cloudUrl}/.well-known/jwks.json`,
        algorithm: "ES256",
      },
    ]);
  });

  it("fails closed without an explicit redirect origin", () => {
    expect([
      googleV2AllowedOrigins(undefined),
      googleV2AllowedOrigins(" "),
      googleV2AllowedOrigins("https://app.example.test"),
    ]).toStrictEqual([[], [], ["https://app.example.test"]]);
    expect(V2_ACCESS_TOKEN_LEEWAY_SECONDS).toBeGreaterThan(300);
    expect(V2_ACCESS_TOKEN_TTL_SECONDS).toBeGreaterThan(
      V2_ACCESS_TOKEN_LEEWAY_SECONDS
    );
  });

  it.each([
    [" http://localhost:3000/ ", ["http://localhost:3000"]],
    ["http://127.0.0.1:3000", ["http://127.0.0.1:3000"]],
    ["http://[::1]:3000", ["http://[::1]:3000"]],
    [" https://FRONTEND.example.test/ ", ["https://frontend.example.test"]],
    ["http://frontend.example.test", []],
    ["http://localhost.example.test", []],
    ["https://frontend.example.test/subpath", []],
    ["https://frontend.example.test/?param=x", []],
    ["ftp://frontend.example.test", []],
    ["not a URL", []],
  ])("normalizes and validates v2 redirect origin %s", (siteUrl, expected) => {
    expect(googleV2AllowedOrigins(siteUrl)).toStrictEqual(expected);
  });

  it("refreshes a registered v2 session then revokes it and both mappings on owner deletion", async () => {
    const t = convexTest(schema, modules);
    t.registerComponent("auth", authTest.schema, {
      ...authTest.modules,
      "../component/appFixture.ts": async () =>
        await Promise.resolve({ seedSession }),
    });
    registerGoogleOauth(t);
    const userId = await t.run(
      async (ctx) => await ctx.db.insert("users", { name: "Fixture member" })
    );
    const googleAccounts = components.authGoogle.provider;
    const providerAccountId = "fixture-google-account";
    const unrelatedProvider = "other-fixture-google-account";
    const legacyAccountId = await t.run(
      async (ctx) =>
        await ctx.db.insert("authAccounts", {
          provider: "google",
          providerAccountId,
          userId,
        })
    );
    const unrelatedUser = await t.run(async (ctx) => {
      const unrelated = await ctx.db.insert("users", { name: "Other fixture" });
      await ctx.runMutation(googleAccounts._internal_dangerous_createAccount, {
        providerAccountId,
        userId,
      });
      await ctx.runMutation(googleAccounts._internal_dangerous_createAccount, {
        providerAccountId: unrelatedProvider,
        userId: unrelated,
      });
      return unrelated;
    });
    const googleUser = async (provider: string) =>
      await t.run(
        async (ctx) =>
          await ctx.runQuery(googleAccounts.getUserIdByAccount, {
            providerAccountId: provider,
          })
      );
    await expect(googleUser(providerAccountId)).resolves.toBe(userId);
    const bytes = await crypto.subtle.digest(
      "SHA-256",
      new TextEncoder().encode(refreshToken)
    );
    const hash = Array.from(new Uint8Array(bytes), (byte) =>
      byte.toString(16).padStart(2, "0")
    ).join("");
    if (!isSeedSession(fixture)) {
      throw new Error("Expected the in-memory session seeding function");
    }
    const sessionId = await t.mutation(fixture, {
      userId,
      hash,
    });

    const rotated = await t.mutation(api.auth_v2.refreshSession, {
      refreshToken,
    });
    if (rotated.kind !== "rotated") {
      throw new Error(
        "Expected the real v2 component to rotate the fixture session"
      );
    }
    const claims = jwtClaims.parse(
      JSON.parse(
        atob(
          (rotated.tokens.accessToken.split(".")[1] ?? "")
            .replaceAll("-", "+")
            .replaceAll("_", "/")
        )
      )
    );
    expect({
      issuer: claims.iss,
      subject: claims.sub,
      lifetime: claims.exp - claims.iat,
    }).toStrictEqual({
      issuer: `${cloudUrl}/components/auth`,
      subject: sessionId,
      lifetime: 600,
    });
    const authenticated = t.withIdentity({
      issuer: claims.iss,
      subject: claims.sub,
    });
    await expect(
      authenticated.query(api.users.getCurrentSessionUser, {
        sessionSubject: "another-session",
      })
    ).resolves.toBeNull();
    await expect(
      authenticated.query(api.users.getCurrentSessionUser, {
        sessionSubject: sessionId,
      })
    ).resolves.toMatchObject({
      sessionSubject: sessionId,
      user: { _id: userId },
    });

    // Verify the authenticated entry point without running queued external cleanup.
    vi.useFakeTimers();
    try {
      await authenticated.mutation(api.users.deleteAccount, {});
    } finally {
      vi.useRealTimers();
    }
    await expect(
      Promise.all([
        googleUser(providerAccountId),
        googleUser(unrelatedProvider),
        t.run(async (ctx) => await ctx.db.get("authAccounts", legacyAccountId)),
        authenticated.query(api.users.getCurrentSessionUser, {
          sessionSubject: sessionId,
        }),
        t.mutation(api.auth_v2.refreshSession, {
          refreshToken: rotated.tokens.refreshToken,
        }),
        deletionOutcome(authenticated.mutation(api.users.deleteAccount, {})),
      ])
    ).resolves.toStrictEqual([
      null,
      unrelatedUser,
      null,
      null,
      { kind: "noSession" },
      ERROR_CODES.NOT_AUTHENTICATED,
    ]);
  });

  it("does not expose guest or deleted users even when the core has a session", async () => {
    const t = convexTest(schema, modules);
    t.registerComponent("auth", authTest.schema, {
      ...authTest.modules,
      "../component/appFixture.ts": async () =>
        await Promise.resolve({ seedSession }),
    });
    const users = await t.run(async (ctx) => {
      const guest = await ctx.db.insert("users", { isAnonymous: true });
      const deleted = await ctx.db.insert("users", { name: "Deleted fixture" });
      await ctx.db.delete("users", deleted);
      return [guest, deleted];
    });
    if (!isSeedSession(fixture)) {
      throw new Error("Expected the in-memory session seeding function");
    }
    const results = await Promise.all(
      users.map(async (userId) => {
        const subject = await t.mutation(fixture, { userId, hash: userId });
        const session = t.withIdentity({
          issuer: `${cloudUrl}/components/auth`,
          subject,
        });
        return await Promise.all([
          session.query(api.users.getCurrentUser, {}),
          session.query(api.auth_v2.isAuthenticated, {}),
          deletionOutcome(session.mutation(api.users.deleteAccount, {})),
        ]);
      })
    );
    expect(results).toStrictEqual([
      [null, false, ERROR_CODES.NOT_AUTHENTICATED],
      [null, false, ERROR_CODES.NOT_AUTHENTICATED],
    ]);
  });
});
