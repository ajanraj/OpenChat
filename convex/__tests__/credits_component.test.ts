// @vitest-environment edge-runtime
/// <reference types="vite/client" />
import { register } from "@convex-dev/rate-limiter/test";
import { convexTest } from "convex-test";
import { describe, expect, it } from "vitest";

import { internal } from "../_generated/api";
import { RATE_LIMITS } from "../lib/rateLimitConstants";
import { rateLimiter } from "../rateLimiter";
import schema from "../schema";

const modules = import.meta.glob(["../_generated/*.js", "../users.ts"]);

describe("credit refunds with the Convex rate limiter", () => {
  it("restores one token per refund and caps the real bucket at capacity", async () => {
    const t = convexTest(schema, modules);
    register(t);
    const userId = await t.run(async (ctx) => await ctx.db.insert("users", {}));
    const bucket = "standardMonthly";
    const key = userId;
    const capacity = RATE_LIMITS.STANDARD_MONTHLY;

    const { ts: windowStart } = await t.run(async (ctx) => {
      await rateLimiter.limit(ctx, bucket, { key, count: 2, throws: true });
      return await rateLimiter.getValue(ctx, bucket, { key });
    });
    const refund = async () =>
      await t.mutation(internal.users.refundMessageCreditInternal, {
        userId,
        receipt: [{ bucket, windowStart }],
      });
    const read = async () =>
      await t.query(
        async (ctx) => await rateLimiter.getValue(ctx, bucket, { key })
      );

    await expect(read()).resolves.toMatchObject({ value: capacity - 2 });
    await refund();
    await expect(read()).resolves.toMatchObject({ value: capacity - 1 });
    await refund();
    await expect(read()).resolves.toMatchObject({ value: capacity });
    await refund();
    await expect(read()).resolves.toMatchObject({ value: capacity });
  });
});
