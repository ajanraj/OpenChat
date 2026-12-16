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
import { v } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { api, components } from "../_generated/api";
import { deleteV2AuthData } from "../lib/auth_v2_cleanup";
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

describe("the installed v2 auth component", () => {
  beforeEach(() => {
    vi.stubEnv("CONVEX_CLOUD_URL", cloudUrl);
    vi.stubEnv("CONVEX_SITE_URL", "https://openchat-fixture.convex.site");
    vi.stubEnv("AUTH_V2_GOOGLE_ENABLED", undefined);
  });

  afterEach(() => {
    vi.unstubAllEnvs();
  });

  it("keeps legacy and v2 authentication on separate trusted issuer and audience pairs", async () => {
    const { default: config } = await import("../auth.config");
    expect(config.providers).toStrictEqual([
      {
        domain: "https://openchat-fixture.convex.site",
        applicationID: "convex",
      },
      {
        type: "customJwt",
        applicationID: "convex-auth",
        issuer: `${cloudUrl}/components/auth`,
        jwks: `${cloudUrl}/.well-known/jwks.json`,
        algorithm: "ES256",
      },
    ]);
  });

  it("fails closed without an explicit redirect origin, even when enabled", () => {
    expect([
      googleV2AllowedOrigins("true", undefined),
      googleV2AllowedOrigins("true", " "),
      googleV2AllowedOrigins(undefined, "https://app.example.test"),
      googleV2AllowedOrigins("true", "https://app.example.test"),
    ]).toStrictEqual([[], [], [], ["https://app.example.test"]]);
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
    expect(googleV2AllowedOrigins("true", siteUrl)).toStrictEqual(expected);
  });

  it("keeps a v2 session usable with new sign-ins disabled and revokes it when the account is deleted", async () => {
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

    await t.run(async (ctx) => {
      await deleteV2AuthData(ctx, userId);
    });
    await expect(
      Promise.all([
        googleUser(providerAccountId),
        googleUser(unrelatedProvider),
        authenticated.query(api.users.getCurrentSessionUser, {
          sessionSubject: sessionId,
        }),
        t.mutation(api.auth_v2.refreshSession, {
          refreshToken: rotated.tokens.refreshToken,
        }),
      ])
    ).resolves.toStrictEqual([
      null,
      unrelatedUser,
      null,
      { kind: "noSession" },
    ]);
  });
});
