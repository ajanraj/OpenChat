import { HOUR, RateLimiter } from "@convex-dev/rate-limiter";

import { components } from "./_generated/api";
import { PERIODS, RATE_LIMITS } from "./lib/rateLimitConstants";

export const rateLimiter = new RateLimiter(components.rateLimiter, {
  // Historical guest bucket, retained for already-issued refund receipts only.
  anonymousDaily: {
    kind: "fixed window",
    rate: RATE_LIMITS.ANONYMOUS_DAILY,
    period: PERIODS.DAILY,
    capacity: RATE_LIMITS.ANONYMOUS_DAILY,
    start: Date.now(),
  },

  // Authenticated users: daily limit
  authenticatedDaily: {
    kind: "fixed window",
    rate: RATE_LIMITS.AUTHENTICATED_DAILY,
    period: PERIODS.DAILY,
    capacity: RATE_LIMITS.AUTHENTICATED_DAILY,
    start: Date.now(),
  },

  // Standard monthly limit for all users
  standardMonthly: {
    kind: "fixed window",
    rate: RATE_LIMITS.STANDARD_MONTHLY,
    period: PERIODS.MONTHLY,
    capacity: RATE_LIMITS.STANDARD_MONTHLY,
    start: Date.now(),
  },

  // Premium monthly limit for premium credit for premium users
  premiumMonthly: {
    kind: "fixed window",
    rate: RATE_LIMITS.PREMIUM_MONTHLY,
    period: PERIODS.MONTHLY,
    capacity: RATE_LIMITS.PREMIUM_MONTHLY,
    start: Date.now(),
  },

  // Per-user upload URLs (files.generateUploadUrl): refills 60/hour, bursts up to 20
  fileUpload: {
    kind: "token bucket",
    rate: 60,
    period: HOUR,
    capacity: 20,
  },
});
