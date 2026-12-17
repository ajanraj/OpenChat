import type { useAuthActions } from "@convex-dev/auth/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import { act, renderHook } from "@testing-library/react";
import type { useMutation } from "convex/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import type { RateLimitState } from "@/lib/rate-limit-status";

import { UserProvider, useUser } from "../user-provider";

interface MockUser {
  _id: string;
  isAnonymous: boolean;
}
type CachedAnswer =
  | MockUser
  | null
  | RateLimitState
  | boolean
  | { _id: string; provider: string }[]
  | { _id: string; type: string }[];

const mocks = vi.hoisted(() => ({
  auth: { current: { isLoading: false, isAuthenticated: false } },
  // A synthetic session subject, never a user ID or a v1 composite.
  session: { current: null as string | null },
  signOut: vi.fn<() => Promise<void>>().mockResolvedValue(),
}));

vi.mock(import("convex/react"), async (importOriginal) => ({
  ...(await importOriginal()),
  useConvexAuth: () => ({ ...mocks.auth.current, isRefreshing: false }),
  // Mutations are never called in these tests
  useMutation: vi.fn<typeof useMutation>(),
}));
vi.mock(import("@convex-dev/auth/react"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAuthActions: () => ({
    setSession: vi.fn<ReturnType<typeof useAuthActions>["setSession"]>(),
    signOut: mocks.signOut,
  }),
  useAuthToken: () =>
    mocks.session.current === null
      ? null
      : `header.${btoa(JSON.stringify({ sub: mocks.session.current }))}.signature`,
}));

// A real query cache. Nothing fetches: tests seed each query's answer with `answer`, and like
// TanStack, a disabled query still returns what its key has cached ("skip" args are a key of
// their own, with nothing cached)
let queryClient = new QueryClient();

/** Caches `data` as the answer to the Convex query `name` called with `{}`. */
const answer = (name: string, data: CachedAnswer) => {
  queryClient.setQueryData(["convexQuery", name, {}], data);
};

const answerSession = (user: MockUser | null) => {
  const active = mocks.session.current;
  const prior = user?._id.replace("users:", "sessions:") ?? active;
  if (prior === null) {
    return;
  }
  const subject = prior;
  queryClient.setQueryData(
    ["convexQuery", "users:getCurrentSessionUser", { sessionSubject: subject }],
    user === null ? null : { sessionSubject: subject, user }
  );
};

const Wrapper = ({ children }: { children: ReactNode }) => (
  <QueryClientProvider client={queryClient}>
    <UserProvider>{children}</UserProvider>
  </QueryClientProvider>
);

const renderUser = () => renderHook(() => useUser(), { wrapper: Wrapper });

describe("UserProvider loading", () => {
  beforeEach(() => {
    mocks.auth.current = { isLoading: false, isAuthenticated: false };
    mocks.session.current = null;
    mocks.signOut.mockClear();
    queryClient = new QueryClient({
      defaultOptions: { queries: { retry: false, queryFn: () => null } },
    });
    // Resolve account settings immediately unless a test supplies its own.
    answer("users:userHasPremium", false);
    answer("users:getRateLimitStatus", null);
    answer("api_keys:getApiKeys", []);
    answer("connectors:listUserConnectors", []);
  });

  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const member = { _id: "users:1", isAnonymous: false };

  it.each([
    {
      state: "a signed-out visitor",
      isAuthenticated: false,
      token: null,
      cached: null,
      user: null,
      isLoading: false,
    },
    {
      state: "a confirmed Google session",
      isAuthenticated: true,
      token: "sessions:1",
      cached: member,
      user: member,
      isLoading: false,
    },
    {
      // getCurrentUser still holds the null it answered before the stored session was confirmed;
      // /settings and /tasks would otherwise send a returning user to /auth
      state: "a confirmed session whose user hasn't arrived",
      isAuthenticated: true,
      token: "sessions:1",
      cached: null,
      user: null,
      isLoading: true,
    },
    {
      // Signed out here or in another tab; a stalled connection can keep the old answer cached
      state: "a session that ended while its user is still cached",
      isAuthenticated: false,
      token: null,
      cached: member,
      user: null,
      isLoading: false,
    },
    {
      // e.g. a session confirmed on a reconnect, before the cache catches up
      state: "a new session while the previous account's user is still cached",
      isAuthenticated: true,
      token: "sessions:2",
      cached: member,
      user: null,
      isLoading: true,
    },
  ])(
    "reports $state",
    ({ isAuthenticated, token, cached, user, isLoading }) => {
      mocks.auth.current = { isLoading: false, isAuthenticated };
      mocks.session.current = token;
      answerSession(cached);

      const { result } = renderUser();

      expect(result.current.user).toStrictEqual(user);
      expect(result.current.isLoading).toBe(isLoading);
    }
  );

  it("never exposes a retained anonymous row or enables its capabilities", () => {
    mocks.auth.current = { isLoading: false, isAuthenticated: true };
    mocks.session.current = "sessions:1";
    answerSession({ _id: "users:1", isAnonymous: true });
    answer("users:userHasPremium", true);
    answer("users:getRateLimitStatus", {
      isPremium: false,
      daily: null,
      monthly: {
        value: 1,
        ts: Date.now(),
        rate: 5,
        capacity: 5,
        period: 86_400_000,
      },
      premium: null,
    });
    answer("api_keys:getApiKeys", [
      { _id: "user_api_keys:old", provider: "openai" },
    ]);
    answer("connectors:listUserConnectors", [
      { _id: "connectors:old", type: "github" },
    ]);

    const { result } = renderUser();
    const {
      user,
      hasPremium,
      rateLimitStatus,
      apiKeys,
      hasOpenAI,
      connectors,
    } = result.current;

    expect({
      user,
      hasPremium,
      rateLimitStatus,
      apiKeys,
      hasOpenAI,
      connectors,
    }).toStrictEqual({
      user: null,
      hasPremium: false,
      rateLimitStatus: undefined,
      apiKeys: [],
      hasOpenAI: false,
      connectors: [],
    });
  });

  it("waits on a confirmed session's user however long it takes, and never signs it out", () => {
    vi.useFakeTimers();
    // e.g. a reconnect confirmed the session and the connection dropped before the user's answer
    mocks.auth.current = { isLoading: false, isAuthenticated: true };
    mocks.session.current = "sessions:1";
    const { result } = renderUser();

    act(() => {
      vi.advanceTimersByTime(60 * 60 * 1000);
    });
    // A stalled profile query is not a sign-out signal
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(result.current.isLoading).toBeTruthy();

    act(() => {
      answerSession({ _id: "users:1", isAnonymous: false });
      // TanStack notifies observers on a timer
      vi.advanceTimersByTime(0);
    });

    expect(result.current.isLoading).toBeFalsy();
    expect(result.current.user).toStrictEqual({
      _id: "users:1",
      isAnonymous: false,
    });
  });

  it("drops an account's rate limit, plan and keys the moment its session ends", () => {
    const day = 24 * 60 * 60 * 1000;
    const exhausted: RateLimitState = {
      isPremium: false,
      daily: { value: 0, ts: Date.now(), rate: 5, capacity: 5, period: day },
      monthly: {
        value: 1400,
        ts: Date.now(),
        rate: 1500,
        capacity: 1500,
        period: 30 * day,
      },
      premium: null,
    };
    answer("users:getRateLimitStatus", exhausted);
    answer("users:userHasPremium", true);
    answer("api_keys:getApiKeys", [
      { _id: "user_api_keys:1", provider: "openai" },
    ]);
    mocks.auth.current = { isLoading: false, isAuthenticated: true };
    mocks.session.current = "sessions:1";
    answerSession({ _id: "users:1", isAnonymous: false });
    const { result, rerender } = renderUser();
    /** The account data the session ending must drop. */
    const accountData = () => ({
      remaining: result.current.rateLimitStatus?.effectiveRemaining,
      hasPremium: result.current.hasPremium,
      hasOpenAI: result.current.hasOpenAI,
    });
    expect(accountData()).toStrictEqual({
      remaining: 0,
      hasPremium: true,
      hasOpenAI: true,
    });

    // A signed-out visitor must not see the previous account’s exhausted credits.
    mocks.auth.current = { isLoading: false, isAuthenticated: false };
    mocks.session.current = null;
    rerender();

    expect(result.current.rateLimitStatus).toBeUndefined();
    expect(accountData()).toStrictEqual({
      remaining: undefined,
      hasPremium: false,
      hasOpenAI: false,
    });
  });

  it("refills exhausted credits once the window resets, even when the timer wakes early", () => {
    vi.useFakeTimers();
    const day = 24 * 60 * 60 * 1000;
    // Half a millisecond ahead: the first timer's delay (999.5 ms) is truncated and wakes early
    queryClient.setQueryData(["serverClockOffset"], 0.5);
    answer("users:getRateLimitStatus", {
      isPremium: false,
      daily: {
        value: 0,
        ts: Date.now() + 1000 - day,
        rate: 5,
        capacity: 5,
        period: day,
      },
      monthly: {
        value: 1400,
        ts: Date.now(),
        rate: 1500,
        capacity: 1500,
        period: 30 * day,
      },
      premium: null,
    });
    mocks.auth.current = { isLoading: false, isAuthenticated: true };
    mocks.session.current = "sessions:1";
    answerSession(member);
    const { result } = renderUser();
    expect(result.current.rateLimitStatus?.effectiveRemaining).toBe(0);

    act(() => {
      vi.advanceTimersByTime(999);
    });
    expect(result.current.rateLimitStatus?.effectiveRemaining).toBe(0);

    act(() => {
      vi.advanceTimersByTime(1);
    });
    expect(result.current.rateLimitStatus?.effectiveRemaining).toBe(5);
  });

  it("re-arms the reset timer when the reset is beyond setTimeout's maximum delay", () => {
    vi.useFakeTimers();
    const day = 24 * 60 * 60 * 1000;
    // setTimeout's longest delay, about 24.8 days
    const maxTimeoutMs = 2_147_483_647;
    queryClient.setQueryData(["serverClockOffset"], 0);
    // The monthly window ends 30 days out, so the first timer wakes before it does
    answer("users:getRateLimitStatus", {
      isPremium: false,
      daily: { value: 5, ts: 0, rate: 5, capacity: 5, period: day },
      monthly: {
        value: 0,
        ts: Date.now(),
        rate: 1500,
        capacity: 1500,
        period: 30 * day,
      },
      premium: null,
    });
    mocks.auth.current = { isLoading: false, isAuthenticated: true };
    mocks.session.current = "sessions:1";
    answerSession(member);
    const { result } = renderUser();
    expect(result.current.rateLimitStatus?.effectiveRemaining).toBe(0);

    act(() => {
      vi.advanceTimersByTime(maxTimeoutMs);
    });
    expect(result.current.rateLimitStatus?.effectiveRemaining).toBe(0);
    expect(vi.getTimerCount()).toBeGreaterThan(0);

    act(() => {
      vi.advanceTimersByTime(30 * day - maxTimeoutMs);
    });
    expect(result.current.rateLimitStatus?.effectiveRemaining).toBeGreaterThan(
      0
    );
  });

  it("reloads instead of waiting when another tab's sign-in swaps the token's account", () => {
    const reload = vi.fn<() => void>();
    vi.stubGlobal("location", { reload });
    mocks.auth.current = { isLoading: false, isAuthenticated: true };
    mocks.session.current = "sessions:1";
    const { rerender } = renderUser();

    // A sign-out, then another sign-in: Convex Auth reconnects as each, so nothing reloads
    mocks.session.current = null;
    rerender();
    mocks.session.current = "sessions:2";
    rerender();
    expect(reload).not.toHaveBeenCalled();

    // Straight to another account: this tab's connection would stay on the previous one
    mocks.session.current = "sessions:3";
    rerender();
    expect(reload).toHaveBeenCalledOnce();
  });
});
