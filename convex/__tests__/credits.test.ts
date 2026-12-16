import type { getAuthUserId } from "@convex-dev/auth/server";
import { calculateRateLimit, DAY, HOUR } from "@convex-dev/rate-limiter";
import { getFunctionAddress } from "convex/server";
import { ConvexError } from "convex/values";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ERROR_CODES } from "../../src/lib/error-codes";
import type { Id } from "../_generated/dataModel";
import type { MutationCtx } from "../_generated/server";
import {
  assertMessageCreditAvailable,
  consumeMessageCredit,
  refundMessageCredit,
} from "../lib/credits";
import { refundMessageCredit as refundMessageCreditMutation } from "../users";

interface LimitOptions {
  key: string;
  count?: number;
  throws?: boolean;
}

interface BucketValue {
  value: number;
  ts: number;
  config: {
    kind: "fixed window";
    rate: number;
    period: number;
    capacity: number;
  };
}

const mocks = vi.hoisted(() => ({
  check:
    vi.fn<
      (
        ctx: unknown,
        name: string,
        options: { key: string }
      ) => Promise<{ ok: boolean }>
    >(),
  limit:
    vi.fn<
      (
        ctx: unknown,
        name: string,
        options: LimitOptions
      ) => Promise<{ ok: boolean }>
    >(),
  getValue:
    vi.fn<
      (
        ctx: unknown,
        name: string,
        options: { key: string }
      ) => Promise<BucketValue>
    >(),
  hasActivePremium: vi.fn<(ctx: unknown, userId: string) => Promise<boolean>>(),
  getAuthUserId: vi.fn<typeof getAuthUserId>(),
}));

// The real limiter, with the calls credits make answered from `buckets` below
vi.mock(import("../rateLimiter"), async (importOriginal) => {
  const { rateLimiter } = await importOriginal();
  return {
    rateLimiter: Object.assign(rateLimiter, {
      check: mocks.check,
      limit: mocks.limit,
      getValue: mocks.getValue,
    }),
  };
});

vi.mock(import("../stripe"), () => ({
  hasActivePremium: mocks.hasActivePremium,
}));

vi.mock(import("@convex-dev/auth/server"), () => ({
  getAuthUserId: mocks.getAuthUserId,
}));

const isUserId = (id: string): id is Id<"users"> => id.startsWith("users:");

const toUserId = (id: string): Id<"users"> => {
  if (!isUserId(id)) {
    throw new Error(`${id} is not a users id`);
  }
  return id;
};

const USER_ID = toUserId("users:user1");
const NOW = Date.parse("2026-10-14T12:00:00Z");
// Start of the current window of every bucket charged at NOW
const WINDOW = NOW - HOUR;

// Exercise the real credit() client; only the Convex component mutation is simulated.
const creditMutation =
  vi.fn<
    (
      fn: unknown,
      args: { name: string; key: string; count: number }
    ) => Promise<null>
  >();

/** Stored state per bucket, using the limiter's window calculations. */
let buckets: Map<string, { value: number; ts: number }>;

/** The buckets' config: 5 tokens per day or month, with windows starting at WINDOW. */
const configFor = (name: string) => {
  const period = name.endsWith("Monthly") ? 30 * DAY : DAY;
  return {
    kind: "fixed window",
    rate: 5,
    period,
    capacity: 5,
    start: WINDOW,
  } as const;
};

/** Stored tokens of a bucket (undefined if never charged). */
const valueOf = (name: string) => buckets.get(name)?.value;

const isMutationCtx = (ctx: object): ctx is MutationCtx => "db" in ctx;

/** The user lookup and rate limiter component calls used by credits. */
const ctxFor = (user: { isAnonymous?: boolean } | null): MutationCtx => {
  const ctx = {
    runMutation: creditMutation,
    db: {
      get: vi
        .fn<() => Promise<{ _id: Id<"users">; isAnonymous?: boolean } | null>>()
        .mockResolvedValue(user ? { _id: USER_ID, ...user } : null),
    },
  };
  if (!isMutationCtx(ctx)) {
    throw new Error("The fake ctx lacks db");
  }
  return ctx;
};

const errorCodeOf = async (promise: Promise<unknown>): Promise<unknown> => {
  try {
    await promise;
    return null;
  } catch (error) {
    return error instanceof ConvexError ? error.data : error;
  }
};

type RefundHandler = (
  ctx: MutationCtx,
  args: {
    serverSecret: string;
    receipt: { bucket: string; windowStart: number }[];
  }
) => Promise<null>;

const hasRefundHandler = (fn: object): fn is { _handler: RefundHandler } =>
  "_handler" in fn && typeof fn._handler === "function";

/** The handler Convex keeps on a registered mutation, to call it without a deployment. */
const handlerOf = (fn: object): RefundHandler => {
  if (!hasRefundHandler(fn)) {
    throw new Error("The registered mutation has no _handler");
  }
  return fn._handler;
};

describe("message credits", () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ["Date"] });
    vi.setSystemTime(NOW);
    buckets = new Map();
    mocks.check.mockImplementation(
      async (_ctx, name) =>
        await Promise.resolve({
          ok:
            calculateRateLimit(
              buckets.get(name) ?? null,
              configFor(name),
              Date.now(),
              1
            ).value >= 0,
        })
    );
    mocks.limit.mockImplementation(async (_ctx, name, { count = 1 }) => {
      const { value, ts } = calculateRateLimit(
        buckets.get(name) ?? null,
        configFor(name),
        Date.now(),
        count
      );
      buckets.set(name, { value, ts });
      return await Promise.resolve({ ok: true });
    });
    creditMutation.mockImplementation(async (fn, { name, count }) => {
      if (
        getFunctionAddress(fn).reference?.endsWith("/creditRateLimit") !== true
      ) {
        throw new Error("Expected the limiter's credit mutation");
      }
      const bucket = buckets.get(name);
      if (bucket) {
        bucket.value = Math.min(configFor(name).capacity, bucket.value + count);
      }
      return await Promise.resolve(null);
    });
    mocks.getValue.mockImplementation(
      async (_ctx, name) =>
        await Promise.resolve({
          ...(buckets.get(name) ?? { value: 5, ts: 0 }),
          config: configFor(name),
        })
    );
    mocks.hasActivePremium.mockResolvedValue(false);
    mocks.getAuthUserId.mockResolvedValue(USER_ID);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.clearAllMocks();
    vi.unstubAllEnvs();
  });

  describe(consumeMessageCredit, () => {
    it("charges the daily and monthly buckets of a signed-in free user", async () => {
      await expect(
        consumeMessageCredit(ctxFor({ isAnonymous: false }), USER_ID)
      ).resolves.toStrictEqual([
        { bucket: "authenticatedDaily", windowStart: WINDOW },
        { bucket: "standardMonthly", windowStart: WINDOW },
      ]);

      expect(valueOf("authenticatedDaily")).toBe(4);
      expect(valueOf("standardMonthly")).toBe(4);
    });

    it("charges the anonymous daily bucket for guests", async () => {
      await expect(
        consumeMessageCredit(ctxFor({ isAnonymous: true }), USER_ID)
      ).resolves.toStrictEqual([
        { bucket: "anonymousDaily", windowStart: WINDOW },
        { bucket: "standardMonthly", windowStart: WINDOW },
      ]);

      expect(valueOf("anonymousDaily")).toBe(4);
      expect(buckets.has("authenticatedDaily")).toBeFalsy();
    });

    it("charges only premium credits for premium users on premium-credit models", async () => {
      mocks.hasActivePremium.mockResolvedValue(true);
      await expect(
        consumeMessageCredit(ctxFor({}), USER_ID, { usesPremiumCredits: true })
      ).resolves.toStrictEqual([
        { bucket: "premiumMonthly", windowStart: WINDOW },
      ]);

      expect([...buckets.keys()]).toStrictEqual(["premiumMonthly"]);
    });

    it("skips the daily bucket for premium users on standard models", async () => {
      mocks.hasActivePremium.mockResolvedValue(true);
      await expect(
        consumeMessageCredit(ctxFor({}), USER_ID)
      ).resolves.toStrictEqual([
        { bucket: "standardMonthly", windowStart: WINDOW },
      ]);

      expect([...buckets.keys()]).toStrictEqual(["standardMonthly"]);
    });

    it.each([
      ["authenticatedDaily", ERROR_CODES.DAILY_LIMIT_REACHED],
      ["standardMonthly", ERROR_CODES.MONTHLY_LIMIT_REACHED],
    ])(
      "throws without charging anything when %s is exhausted",
      async (bucket, code) => {
        buckets.set(bucket, { value: 0, ts: WINDOW });

        await expect(
          errorCodeOf(consumeMessageCredit(ctxFor({}), USER_ID))
        ).resolves.toBe(code);
        expect(mocks.limit).not.toHaveBeenCalled();
      }
    );

    it("throws PREMIUM_LIMIT_REACHED when premium credits are exhausted", async () => {
      mocks.hasActivePremium.mockResolvedValue(true);
      buckets.set("premiumMonthly", { value: 0, ts: WINDOW });

      await expect(
        errorCodeOf(
          consumeMessageCredit(ctxFor({}), USER_ID, {
            usesPremiumCredits: true,
          })
        )
      ).resolves.toBe(ERROR_CODES.PREMIUM_LIMIT_REACHED);
    });

    it("enforces subscription access when the model requires premium", async () => {
      await expect(
        errorCodeOf(
          consumeMessageCredit(ctxFor({}), USER_ID, { requiresPremium: true })
        )
      ).resolves.toBe(ERROR_CODES.PREMIUM_MODEL_ACCESS_DENIED);
      expect(mocks.limit).not.toHaveBeenCalled();
    });

    it("throws USER_NOT_FOUND for a missing user", async () => {
      await expect(
        errorCodeOf(consumeMessageCredit(ctxFor(null), USER_ID))
      ).resolves.toBe(ERROR_CODES.USER_NOT_FOUND);
    });
  });

  describe(assertMessageCreditAvailable, () => {
    it("checks credits without charging them", async () => {
      await assertMessageCreditAvailable(ctxFor({}), USER_ID);
      expect(mocks.limit).not.toHaveBeenCalled();

      buckets.set("authenticatedDaily", { value: 0, ts: WINDOW });
      await expect(
        errorCodeOf(assertMessageCreditAvailable(ctxFor({}), USER_ID))
      ).resolves.toBe(ERROR_CODES.DAILY_LIMIT_REACHED);
    });
  });

  describe(refundMessageCredit, () => {
    it("returns the credit to every charged bucket", async () => {
      const ctx = ctxFor({});
      const receipt = await consumeMessageCredit(ctx, USER_ID);
      await refundMessageCredit(ctx, USER_ID, receipt);

      expect(valueOf("authenticatedDaily")).toBe(5);
      expect(valueOf("standardMonthly")).toBe(5);
    });

    it("restores the charged buckets even after the subscription changed", async () => {
      mocks.hasActivePremium.mockResolvedValue(true);
      const receipt = await consumeMessageCredit(ctxFor({}), USER_ID, {
        usesPremiumCredits: true,
      });
      // The subscription lapses mid-generation
      mocks.hasActivePremium.mockResolvedValue(false);

      await refundMessageCredit(ctxFor({}), USER_ID, receipt);

      expect(valueOf("premiumMonthly")).toBe(5);
      expect(buckets.has("authenticatedDaily")).toBeFalsy();
      expect(buckets.has("standardMonthly")).toBeFalsy();
    });

    it("adds back one credit per bucket without reading the user or subscription", async () => {
      buckets.set("standardMonthly", { value: 3, ts: WINDOW });
      const entry = { bucket: "standardMonthly", windowStart: WINDOW } as const;

      await refundMessageCredit(ctxFor(null), USER_ID, [entry, entry]);

      expect(valueOf("standardMonthly")).toBe(4);
      expect(creditMutation).toHaveBeenCalledOnce();
      expect(mocks.hasActivePremium).not.toHaveBeenCalled();
    });

    it("does not overfill a bucket that is already at capacity", async () => {
      buckets.set("standardMonthly", { value: 5, ts: WINDOW });

      await refundMessageCredit(ctxFor({}), USER_ID, [
        { bucket: "standardMonthly", windowStart: WINDOW },
      ]);

      expect(valueOf("standardMonthly")).toBe(5);
      expect(mocks.limit).not.toHaveBeenCalled();
    });

    it("refunds a charge made before a daily reset to the monthly bucket only", async () => {
      vi.setSystemTime(WINDOW + DAY - 1);
      const late = await consumeMessageCredit(ctxFor({}), USER_ID);
      // The daily window resets, and the user spends a credit in the new one
      vi.setSystemTime(WINDOW + DAY + 1);
      const next = await consumeMessageCredit(ctxFor({}), USER_ID);

      // The late generation fails: its daily token is gone with its window
      await refundMessageCredit(ctxFor({}), USER_ID, late);
      expect(valueOf("authenticatedDaily")).toBe(4);
      expect(valueOf("standardMonthly")).toBe(4);

      await refundMessageCredit(ctxFor({}), USER_ID, next);
      expect(valueOf("authenticatedDaily")).toBe(5);
      expect(valueOf("standardMonthly")).toBe(5);
    });
  });

  describe("users.refundMessageCredit", () => {
    const refund = handlerOf(refundMessageCreditMutation);

    it("refunds the caller's charged buckets with the server secret", async () => {
      vi.stubEnv("SERVER_ROUTE_SECRET", "route-secret");
      buckets.set("premiumMonthly", { value: 4, ts: WINDOW });
      await refund(ctxFor({}), {
        serverSecret: "route-secret",
        receipt: [{ bucket: "premiumMonthly", windowStart: WINDOW }],
      });

      expect(creditMutation).toHaveBeenCalledOnce();
      expect(creditMutation.mock.calls[0]?.[1]).toMatchObject({
        name: "premiumMonthly",
        key: USER_ID,
        count: 1,
      });
    });

    it.each([
      ["a wrong secret", "route-secret", "guess"],
      ["an unset secret", "", ""],
    ])(
      "refuses %s before touching credits",
      async (_label, configured, provided) => {
        vi.stubEnv("SERVER_ROUTE_SECRET", configured);

        await expect(
          errorCodeOf(
            refund(ctxFor({}), {
              serverSecret: provided,
              receipt: [{ bucket: "standardMonthly", windowStart: WINDOW }],
            })
          )
        ).resolves.toBe(ERROR_CODES.UNAUTHORIZED);
        expect(creditMutation).not.toHaveBeenCalled();
        expect(mocks.limit).not.toHaveBeenCalled();
      }
    );
  });
});

// The refund window guard depends on the limiter's projection across library upgrades.
describe("rate limiter refund contract", () => {
  const config = {
    kind: "fixed window",
    rate: 20,
    period: DAY,
    capacity: 20,
  } as const;

  it("projects a bucket to the start of the window it is in", () => {
    expect(calculateRateLimit({ value: 19, ts: 0 }, config, DAY - 1).ts).toBe(
      0
    );
    expect(calculateRateLimit({ value: 19, ts: 0 }, config, DAY + 1).ts).toBe(
      DAY
    );
  });
});
