import type { ConvexAuthActionsContextType } from "@convex-dev/auth/react";
import { cleanup, render } from "@testing-library/react";
import { ConvexHttpClient } from "convex/browser";
import { ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { authLaneKey, shouldUseV2Lane, v2StorageNamespace } from "../auth-lane";
import { AuthV2Provider } from "../auth-v2-provider";

const deployment = "https://openchat-fixture.convex.cloud";
const laneKey = authLaneKey(deployment);
const legacyKey = "__convexAuthJWT_httpsopenchatfixtureconvexcloud";
const v2Key = "__convexAuthJWT_httpsopenchatfixtureconvexcloudopenchatv2";

const mocks = vi.hoisted(() => ({
  auth: { isAuthenticated: true, isLoading: false },
  token: null as null | string,
  flowError: null as null | { error: "ACCESS_DENIED" },
  signOut: vi.fn<() => Promise<void>>().mockResolvedValue(),
  replace: vi.fn<(path: string) => void>(),
}));

vi.mock(import("@convex-dev/auth/react"), async (original) => ({
  ...(await original()),
  ConvexAuthProvider: ({ children }: { children: ReactNode }) => (
    <div>{children}</div>
  ),
  useAuthActions: () => ({
    setSession: vi.fn<ConvexAuthActionsContextType["setSession"]>(),
    signOut: mocks.signOut,
  }),
  useAuthToken: () => mocks.token,
}));

vi.mock(import("@convex-dev/auth/methods/google/react"), async (original) => ({
  ...(await original()),
  useOauth: () => ({ flowError: mocks.flowError }),
  useSignInWithGoogle: () => ({
    signIn: async () =>
      await Promise.reject(new Error("No live Google sign-in in this fixture")),
  }),
}));

vi.mock(import("convex/react"), async (original) => ({
  ...(await original()),
  useConvexAuth: () => ({ ...mocks.auth, isRefreshing: false }),
}));

describe("selecting the staged auth lane", () => {
  it.each([
    [false, false, "/auth", "?googleV2=1", false],
    [false, true, "/auth", "?googleV2=1", true],
    [false, true, "/auth/callback", "?googleV2=1&code=connector", false],
    [true, false, "/", "", true],
    [false, true, "/", "", false],
  ])(
    "selects v2 only for a marked session or a permitted pilot path",
    (persisted, enabled, pathname, search, expected) => {
      expect(shouldUseV2Lane({ persisted, enabled, pathname, search })).toBe(
        expected
      );
    }
  );

  it("uses a different token namespace for v2", () => {
    expect(v2StorageNamespace(deployment)).not.toBe(deployment);
  });
});

const renderSession = () =>
  render(
    <AuthV2Provider client={new ConvexReactClient(deployment)}>
      <div>Application</div>
    </AuthV2Provider>
  );

describe("switching after the staged Google callback", () => {
  let stored: Map<string, string>;

  beforeEach(() => {
    stored = new Map([
      [legacyKey, "legacy-token"],
      [v2Key, "previous-v2-token"],
    ]);
    vi.stubGlobal("localStorage", {
      getItem: (key: string) => stored.get(key) ?? null,
      setItem: (key: string, value: string) => {
        stored.set(key, value);
      },
      removeItem: (key: string) => {
        stored.delete(key);
      },
    });
    vi.stubGlobal("location", {
      pathname: "/auth/",
      search: "?googleV2=1&convexAuthCode=fixture",
      replace: mocks.replace,
    });
    vi.spyOn(ConvexHttpClient.prototype, "action").mockResolvedValue(null);
    mocks.token = "confirmed-v2-token";
    mocks.auth.isAuthenticated = true;
    mocks.auth.isLoading = false;
    mocks.flowError = null;
    mocks.replace.mockClear();
  });

  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
  });

  it("does not retire the legacy guest session when Google cancels", () => {
    mocks.flowError = { error: "ACCESS_DENIED" };
    renderSession();
    expect(stored.get(legacyKey)).toBe("legacy-token");
    expect(stored.get(laneKey)).toBeUndefined();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("does not switch based on the previous v2 token", () => {
    mocks.token = "previous-v2-token";
    renderSession();
    expect(stored.get(legacyKey)).toBe("legacy-token");
    expect(stored.get(laneKey)).toBeUndefined();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("does not switch before Convex confirms the new token", () => {
    mocks.auth.isAuthenticated = false;
    renderSession();
    expect(stored.get(legacyKey)).toBe("legacy-token");
    expect(stored.get(laneKey)).toBeUndefined();
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("moves this browser to v2 only once a new token is confirmed", () => {
    renderSession();
    expect(stored.get(laneKey)).toBe("active");
    expect(stored.has(legacyKey)).toBeFalsy();
    expect(mocks.replace).toHaveBeenCalledWith("/");
  });
});
