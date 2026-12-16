import type { ConvexAuthActionsContextType } from "@convex-dev/auth/react";
import {
  act,
  cleanup,
  render,
  renderHook,
  waitFor,
} from "@testing-library/react";
import { ConvexHttpClient } from "convex/browser";
import { ConvexReactClient } from "convex/react";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { api } from "@/convex/_generated/api";

import { useAuthActions } from "../auth-hooks";
import {
  authLaneCookieKey,
  authLaneKey,
  readV2Lane,
  readV2LaneCookie,
  setV2Lane,
  shouldUseV2Lane,
  v2StorageNamespace,
} from "../auth-lane";
import { AuthV2Provider } from "../auth-v2-provider";

const deployment = "https://openchat-fixture.convex.cloud";
const laneKey = authLaneKey(deployment);
const legacyKey = "__convexAuthJWT_httpsopenchatfixtureconvexcloud";
const v2Key = `__convexAuthJWT_${v2StorageNamespace(deployment)}`;

const mocks = vi.hoisted(() => ({
  auth: { isAuthenticated: true, isLoading: false },
  token: null as null | string,
  flowError: null as null | { error: "ACCESS_DENIED" },
  signOut: vi.fn<() => Promise<void>>().mockResolvedValue(),
  revokeLegacySession: vi.fn<typeof ConvexHttpClient.prototype.action>(),
  replace: vi.fn<(path: string) => void>(),
  location: { pathname: "/auth/", searchStr: "" },
  blockMarkerWrite: false,
  blockMarkerRemoval: false,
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

vi.mock(import("../auth-lane"), async (original) => {
  const lane = await original();
  return {
    ...lane,
    useIsGoogleV2Page: () =>
      lane.isGoogleV2Page(mocks.location.pathname, mocks.location.searchStr),
  };
});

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

  it("matches only a deployment-scoped, non-credential SSR lane cookie", () => {
    const cookie = `${authLaneCookieKey(deployment)}=active`;
    expect(
      readV2LaneCookie(deployment, `sidebarOpen=true; ${cookie}`)
    ).toBeTruthy();
    expect(
      readV2LaneCookie("https://different.convex.cloud", cookie)
    ).toBeFalsy();
    expect(readV2LaneCookie(deployment, `unrelated-${cookie}`)).toBeFalsy();
    expect(
      readV2LaneCookie(deployment.replace("-fixture", "fixture"), cookie)
    ).toBeFalsy();
    expect(
      v2StorageNamespace(deployment.replace("-fixture", "fixture"))
    ).not.toBe(v2StorageNamespace(deployment));
  });
});

const session = () => (
  <AuthV2Provider client={new ConvexReactClient(deployment)}>
    <div>Application</div>
  </AuthV2Provider>
);
const renderSession = () => render(session());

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
        if (key === laneKey && mocks.blockMarkerWrite) {
          throw new Error("Fixture blocks the local marker write");
        }
        stored.set(key, value);
      },
      removeItem: (key: string) => {
        if (key === laneKey && mocks.blockMarkerRemoval) {
          throw new Error("Fixture blocks the local marker removal");
        }
        stored.delete(key);
      },
    });
    mocks.location.pathname = "/auth/";
    mocks.location.searchStr = "?googleV2=1&convexAuthCode=fixture";
    vi.stubGlobal("location", {
      get href() {
        return `http://localhost${mocks.location.pathname}${mocks.location.searchStr}`;
      },
      get pathname() {
        return mocks.location.pathname;
      },
      get search() {
        return mocks.location.searchStr;
      },
      hash: "",
      protocol: "http:",
      replace: mocks.replace,
    });
    mocks.revokeLegacySession.mockReset().mockResolvedValue(null);
    vi.spyOn(ConvexHttpClient.prototype, "action").mockImplementation(
      mocks.revokeLegacySession
    );
    mocks.token = "confirmed-v2-token";
    mocks.auth.isAuthenticated = true;
    mocks.auth.isLoading = false;
    mocks.flowError = null;
    mocks.replace.mockClear();
  });

  afterEach(() => {
    cleanup();
    mocks.blockMarkerWrite = false;
    mocks.blockMarkerRemoval = false;
    setV2Lane(deployment, false);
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

  it("waits for server revocation before navigating once a new token is confirmed", async () => {
    const finishSignOut = Promise.withResolvers<null>();
    mocks.revokeLegacySession.mockReturnValueOnce(finishSignOut.promise);
    renderSession();
    expect([
      stored.get(laneKey),
      readV2LaneCookie(deployment, document.cookie),
      stored.has(legacyKey),
    ]).toStrictEqual(["active", true, false]);
    expect(mocks.revokeLegacySession).toHaveBeenCalledExactlyOnceWith(
      api.auth.signOut,
      {}
    );
    expect(mocks.replace).not.toHaveBeenCalled();
    await act(async () => {
      finishSignOut.resolve(null);
      await finishSignOut.promise;
    });
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/");
  });

  it("keeps the confirmed v2 session when legacy server revocation fails offline", async () => {
    mocks.revokeLegacySession.mockRejectedValueOnce(
      new Error("Offline fixture")
    );
    renderSession();
    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledWith("/");
    });
    expect(stored.get(laneKey)).toBe("active");
    expect(stored.has(legacyKey)).toBeFalsy();
  });

  it("completes a confirmed callback using the cookie when the local lane marker cannot be written", async () => {
    mocks.blockMarkerWrite = true;
    renderSession();
    await waitFor(() => {
      expect(mocks.replace).toHaveBeenCalledExactlyOnceWith("/");
    });
    expect([
      readV2Lane(deployment),
      stored.has(laneKey),
      stored.has(legacyKey),
    ]).toStrictEqual([true, false, false]);
  });

  it("returns to the legacy lane when logout cannot remove a stale local marker", async () => {
    mocks.location.searchStr = "?googleV2=1";
    setV2Lane(deployment, true);
    mocks.blockMarkerRemoval = true;
    const client = new ConvexReactClient(deployment);
    const { result } = renderHook(useAuthActions, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AuthV2Provider client={client}>{children}</AuthV2Provider>
      ),
    });
    await result.current.signOut();
    expect([
      readV2Lane(deployment),
      stored.get(laneKey),
      mocks.replace.mock.calls,
    ]).toStrictEqual([false, "active", [["/"]]]);
  });

  it("propagates a real SDK logout error instead of pretending to sign out", async () => {
    mocks.location.searchStr = "?googleV2=1";
    setV2Lane(deployment, true);
    const denied = new Error("Auth storage write failed");
    mocks.signOut.mockRejectedValueOnce(denied);
    const client = new ConvexReactClient(deployment);
    const { result } = renderHook(useAuthActions, {
      wrapper: ({ children }: { children: ReactNode }) => (
        <AuthV2Provider client={client}>{children}</AuthV2Provider>
      ),
    });
    await expect(result.current.signOut()).rejects.toBe(denied);
    expect(stored.get(laneKey)).toBe("active");
    expect(mocks.replace).not.toHaveBeenCalled();
  });

  it("restores the saved guest on leaving a still-loading callback with a stale v2 marker", () => {
    setV2Lane(deployment, true);
    stored.delete(v2Key);
    mocks.auth.isLoading = true;
    mocks.auth.isAuthenticated = false;
    mocks.token = null;
    const { rerender } = renderSession();
    expect(mocks.replace).not.toHaveBeenCalled();
    mocks.location.pathname = "/privacy";
    mocks.location.searchStr = "";
    rerender(session());
    expect([
      mocks.replace.mock.calls,
      stored.get(legacyKey),
      readV2Lane(deployment),
    ]).toStrictEqual([[["http://localhost/privacy"]], "legacy-token", false]);
  });

  it("keeps an existing v2 session when a still-loading callback is left", () => {
    setV2Lane(deployment, true);
    mocks.auth.isLoading = true;
    mocks.auth.isAuthenticated = false;
    mocks.token = null;
    const { rerender } = renderSession();
    mocks.location.pathname = "/privacy";
    mocks.location.searchStr = "";
    rerender(session());
    expect([
      mocks.replace.mock.calls,
      stored.get(v2Key),
      readV2Lane(deployment),
    ]).toStrictEqual([[], "previous-v2-token", true]);
  });

  it("restores the untouched legacy session on client navigation from the pilot to Terms", () => {
    mocks.location.searchStr = "?googleV2=1";
    mocks.auth.isAuthenticated = false;
    mocks.token = null;
    const { rerender } = renderSession();
    expect(mocks.replace).not.toHaveBeenCalled();
    mocks.location.pathname = "/terms";
    mocks.location.searchStr = "?source=fixture";
    rerender(session());
    expect(mocks.replace).toHaveBeenCalledExactlyOnceWith(
      "http://localhost/terms?source=fixture"
    );
    expect(stored.get(legacyKey)).toBe("legacy-token");
    expect(stored.has(laneKey)).toBeFalsy();
    expect(mocks.revokeLegacySession).not.toHaveBeenCalled();
  });
});
