import { useAuthToken } from "@convex-dev/auth/react";
import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
} from "@tanstack/react-router";
import {
  act,
  cleanup,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { ConvexHttpClient } from "convex/browser";
import { ConvexReactClient } from "convex/react";
import { getFunctionName } from "convex/server";
import { afterEach, describe, expect, it, vi } from "vitest";

import { UserProvider, useUser } from "@/providers/user-provider";
import { Route as loginRoute } from "@/routes/auth/index";

import { AuthV2Provider, v2StorageNamespace } from "../auth-v2-provider";

vi.mock(import("@/components/header-go-back"), () => ({
  HeaderGoBack: () => <div />,
}));
vi.mock(import("@/components/ui/text-hover-effect"), () => ({
  TextHoverEffect: () => <div />,
}));

const deployment = "https://openchat-fixture.convex.cloud";
const callbackPath = "/auth?convexAuthCode=synthetic-code";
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
  const { user, signOut } = useUser();
  const session = useAuthToken();
  return (
    <>
      <output
        aria-label="Current profile"
        data-token-present={session !== null}
      >
        {user?.name ?? "No account"}
      </output>
      <button
        type="button"
        onClick={() => {
          void signOut();
        }}
      >
        Sign out
      </button>
    </>
  );
};

describe("Google v2 browser SDK integration", () => {
  afterEach(() => {
    cleanup();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });

  it("redeems, confirms, refreshes and signs out a v2 session through the installed SDK and UserProvider", async () => {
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
    rotate.mockResolvedValue(null);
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
    window.history.replaceState({}, "", callbackPath);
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
    const root = createRootRoute({
      component: () => (
        <AuthV2Provider client={client}>
          <QueryClientProvider client={queries}>
            <UserProvider>
              <ProfileProbe />
              <Outlet />
            </UserProvider>
          </QueryClientProvider>
        </AuthV2Provider>
      ),
    });
    const auth = createRoute({
      getParentRoute: () => root,
      path: "/auth",
      component: loginRoute.options.component,
    });
    const home = createRoute({
      getParentRoute: () => root,
      path: "/",
      component: () => <div>Signed-in home</div>,
    });
    const router = createRouter({
      routeTree: root.addChildren([auth, home]),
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
      pendingPath: router.state.location.pathname,
      disabled: screen
        .getByRole("button", { name: /Continue with Google/u })
        .hasAttribute("disabled"),
      legacy: stored.get(legacyKey),
      redeemed: requests.mock.calls.map(([fn, args]): [string, unknown] => [
        getFunctionName(fn),
        args,
      ]),
      currentProfile: screen.getByRole("status", { name: "Current profile" })
        .textContent,
    }).toStrictEqual({
      loaded: original,
      pendingPath: "/auth",
      disabled: true,
      legacy: "synthetic-legacy-token",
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
    await screen.findByText("Signed-in home");
    const profile = screen.getByText("Fixture member");
    expect({
      visible: profile.dataset.tokenPresent,
      destination: router.state.location.href,
      flowCleared: !stored.has(v2FlowKey),
      callbackParam: new URL(browser.href).searchParams.has("convexAuthCode"),
    }).toStrictEqual({
      visible: "true",
      destination: "/",
      flowCleared: true,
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
    fireEvent.click(screen.getByRole("button", { name: "Sign out" }));
    await screen.findByText("No account");
    expect({
      signOut: rotate.mock.calls
        .slice(1)
        .map(([fn, args]): [string, unknown] => [getFunctionName(fn), args]),
      jwt: stored.get(v2JwtKey),
      refresh: stored.get(`__convexAuthRefreshToken_${namespace}`),
      legacy: stored.get(legacyKey),
    }).toStrictEqual({
      signOut: [
        ["auth_v2:signOut", { refreshToken: "synthetic-rotated-refresh" }],
      ],
      jwt: undefined,
      refresh: undefined,
      legacy: "synthetic-legacy-token",
    });
    cleanup();
    queries.clear();
    await client.close();
  });
});
