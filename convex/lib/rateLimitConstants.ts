import { HOUR } from "@convex-dev/rate-limiter";

// Rate limit values - Single source of truth
export const RATE_LIMITS = {
  // Historical guest receipt capacity, not a current allowance.
  ANONYMOUS_DAILY: 5,
  AUTHENTICATED_DAILY: 20,
  STANDARD_MONTHLY: 1500,
  // Premium credits for premium users
  PREMIUM_MONTHLY: 100,
  MONTHLY_PERIOD_DAYS: 30,
} as const;

// Time periods
const DAY = 24 * HOUR;

// Calculated periods
export const PERIODS = {
  DAILY: DAY,
  MONTHLY: RATE_LIMITS.MONTHLY_PERIOD_DAYS * DAY,
} as const;
