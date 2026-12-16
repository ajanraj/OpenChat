import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, render, screen, waitFor } from "@testing-library/react";
import { ConvexHttpClient } from "convex/browser";
import { ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UserProvider, useUser } from "@/providers/user-provider";

import { useAuthToken } from "../auth-hooks";
import { authLaneKey, setV2Lane, v2StorageNamespace } from "../auth-lane";
import { AuthV2Provider } from "../auth-v2-provider";

const deployment = "https://openchat-fixture.convex.cloud";
const callbackPath = "/auth?googleV2=1&convexAuthCode=synthetic-code";
const namespace = v2StorageNamespace(deployment);
const legacyKey = "__convexAuthJWT_httpsopenchatfixtureconvexcloud";
const v2JwtKey = `__convexAuthJWT_${namespace}`;
const v2FlowKey = `__convexAuthProvider_oauth_flow_${namespace}`;
const subject = "synthetic-session-id";
const userId = "synthetic-app-user-id";
const refreshToken = "synthetic-refresh";
const token = (marker: string) =>
  `eyJhbGciOiJFUzI1NiJ9.${btoa(JSON.stringify({ sub: subject, exp: Math.floor(Date.now() / 1000) + 600, marker }))}.fixture-signature`;

const noop = () => {
  /* in-memory transport */
};

const ProfileProbe = () => {
  const { user } = useUser();
  const session = useAuthToken();
  return (
    <output aria-label="Current profile" data-token-present={session !== null}>
      {user?.name ?? "No account"}
    </output>
  );
};

describe("Google v2 browser SDK integration", () => {
  afterEach(() => {
    cleanup();
    setV2Lane(deployment, false);
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });

  it("redeems, confirms and refreshes a synthetic callback through the installed SDK and UserProvider", async () => {
    const client = new ConvexReactClient(deployment, { logger: false });
    const original = token("initial");
    const rotated = token("rotated");
    const bundle = {
      accessToken: original,
      refreshToken,
      refreshTokenExpiresAt: Date.now() + 100_000,
      userId,
    };
    const requests = vi
      .spyOn(client, "mutation")
      .mockResolvedValueOnce({ status: "complete", tokens: bundle })
      .mockResolvedValue(Date.now());
    const rotate = vi
      .spyOn(ConvexHttpClient.prototype, "mutation")
      .mockResolvedValueOnce({
        kind: "rotated",
        tokens: {
          ...bundle,
          accessToken: rotated,
          refreshToken: "synthetic-rotated-refresh",
        },
      });
    const revokeLegacy = vi
      .spyOn(ConvexHttpClient.prototype, "action")
      .mockResolvedValue(null);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("No live transport in this fixture")
    );
    const wire: {
      fetch?: Parameters<typeof client.setAuth>[0];
      confirm?: Parameters<typeof client.setAuth>[1];
    } = {};
    vi.spyOn(client, "setAuth").mockImplementation((fetchToken, onChange) => {
      wire.fetch = fetchToken;
      wire.confirm = onChange;
    });
    vi.spyOn(window, "scrollTo").mockImplementation(noop);
    vi.spyOn(client, "clearAuth").mockImplementation(noop);
    vi.spyOn(client, "watchQuery").mockReturnValue({
      onUpdate: () => noop,
      localQueryResult: () => true,
      journal: vi.fn<() => undefined>(),
    });
    const browser = window.location;
    const replace = vi.fn<(destination: string) => void>();
    window.history.replaceState({}, "", callbackPath);
    vi.stubGlobal("location", {
      get href() {
        return browser.href;
      },
      get pathname() {
        return browser.pathname;
      },
      get search() {
        return browser.search;
      },
      hash: "",
      protocol: browser.protocol,
      replace,
    });
    const stored = new Map<string, string>([
      [legacyKey, "synthetic-legacy-token"],
      [
        v2FlowKey,
        JSON.stringify({
          providerName: "google",
          state: "synthetic-state",
          completeSignIn: "auth_v2:completeSignInWithGoogle",
        }),
      ],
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
    const transportAuthenticated = Promise.withResolvers<true>();
    const queries = new QueryClient({
      defaultOptions: {
        queries: {
          retry: false,
          async queryFn({ queryKey: [, name, args] }) {
            if (
              name === "users:getCurrentSessionUser" &&
              typeof args === "object" &&
              args !== null &&
              "sessionSubject" in args &&
              args.sessionSubject === subject
            ) {
              await transportAuthenticated.promise;
              return {
                sessionSubject: subject,
                user: { _id: userId, name: "Fixture member" },
              };
            }
            return await Promise.resolve(
              name === "users:userHasPremium" ? false : null
            );
          },
        },
      },
    });
    const root = createRootRoute();
    const auth = createRoute({
      getParentRoute: () => root,
      path: "/auth",
      component: () => (
        <AuthV2Provider client={client}>
          <QueryClientProvider client={queries}>
            <UserProvider>
              <ProfileProbe />
            </UserProvider>
          </QueryClientProvider>
        </AuthV2Provider>
      ),
    });
    const router = createRouter({
      routeTree: root.addChildren([auth]),
      history: createMemoryHistory({ initialEntries: [callbackPath] }),
    });
    await router.load();
    render(<RouterProvider router={router} />);
    await waitFor(() => {
      expect(wire.fetch).toBeTypeOf("function");
    });
    const loaded = await wire.fetch?.({ forceRefreshToken: false });
    expect({
      loaded,
      legacy: stored.get(legacyKey),
      marker: stored.get(authLaneKey(deployment)),
      redeemed: requests.mock.calls.map(([fn, args]): [string, unknown] => [
        getFunctionName(fn),
        args,
      ]),
      currentProfile: screen.getByRole("status", { name: "Current profile" })
        .textContent,
    }).toStrictEqual({
      loaded: original,
      legacy: "synthetic-legacy-token",
      marker: undefined,
      redeemed: [
        [
          "auth_v2:completeSignInWithGoogle",
          { code: "synthetic-code", state: "synthetic-state" },
        ],
      ],
      currentProfile: "No account",
    });
    await act(async () => {
      wire.confirm?.(true);
      transportAuthenticated.resolve(true);
      await transportAuthenticated.promise;
    });
    const profile = await screen.findByText("Fixture member");
    expect({
      visible: profile.dataset.tokenPresent,
      marker: stored.get(authLaneKey(deployment)),
      oldSessionPresent: stored.has(legacyKey),
      revoked: revokeLegacy.mock.calls.map(([fn, args]): [string, unknown] => [
        getFunctionName(fn),
        args,
      ]),
      navigated: replace.mock.calls,
      callbackParam: new URL(browser.href).searchParams.has("convexAuthCode"),
    }).toStrictEqual({
      visible: "true",
      marker: "active",
      oldSessionPresent: false,
      revoked: [["auth:signOut", {}]],
      navigated: [["/"]],
      callbackParam: false,
    });
    await act(async () => {
      await wire.fetch?.({ forceRefreshToken: true });
    });
    expect({
      jwt: stored.get(v2JwtKey),
      requests: rotate.mock.calls.map(([fn, args]): [string, unknown] => [
        getFunctionName(fn),
        args,
      ]),
      profile: screen.getByText("Fixture member").textContent,
    }).toStrictEqual({
      jwt: rotated,
      requests: [["auth_v2:refreshSession", { refreshToken }]],
      profile: "Fixture member",
    });
    cleanup();
    queries.clear();
    await client.close();
  });
});
