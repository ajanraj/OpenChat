import { ConvexAuthProvider } from "@convex-dev/auth-v1/react";
import { ConvexQueryClient } from "@convex-dev/react-query";
import { QueryClient } from "@tanstack/react-query";
import { useRouterState } from "@tanstack/react-router";
import { createIsomorphicFn } from "@tanstack/react-start";
import { getCookie } from "@tanstack/react-start/server";
import { ConvexReactClient } from "convex/react";
import { useState, useSyncExternalStore } from "react";

import { V2_ACCESS_TOKEN_LEEWAY_SECONDS } from "@/convex/lib/auth_v2_policy";

import {
  authLaneCookieKey,
  authLaneKey,
  GOOGLE_V2_ENABLED,
  readBrowserV2LaneCookie,
  readV2Lane,
  shouldUseV2Lane,
} from "./auth-lane";
import { AuthV2Provider } from "./auth-v2-provider";

const convexUrl: unknown = import.meta.env.VITE_CONVEX_URL;
if (typeof convexUrl !== "string") {
  throw new TypeError(
    "VITE_CONVEX_URL is not set; add your Convex deployment URL to the environment."
  );
}
const laneKey = authLaneKey(convexUrl);
const getBrowserV2Lane = () =>
  shouldUseV2Lane({
    persisted: readV2Lane(convexUrl),
    enabled: GOOGLE_V2_ENABLED,
    pathname: window.location.pathname,
    search: window.location.search,
  });
const client = new ConvexReactClient(
  convexUrl,
  // Renew v2 JWTs far enough ahead of expiry to cover a full chat request.
  typeof window !== "undefined" && getBrowserV2Lane()
    ? { authRefreshTokenLeewaySeconds: V2_ACCESS_TOKEN_LEEWAY_SECONDS }
    : undefined
);

/**
 * The app's QueryClient, wired so convexQuery() keys are fetched and kept live through `client`.
 * getRouter creates one per router (once in the browser, per request on the server), and the
 * router's SSR query integration provides it to the app.
 */
export const createConvexQueryClient = () => {
  const convexQueryClient = new ConvexQueryClient(client);

  const queryClient = new QueryClient({
    defaultOptions: {
      queries: {
        // Convex query configuration
        queryKeyHashFn: convexQueryClient.hashFn(),
        queryFn: convexQueryClient.queryFn(),
        // Cache time: Data stays in cache for 10 minutes after becoming unused
        gcTime: 10 * 60 * 1000,
        // Data is considered fresh for 30 seconds - reduces redundant requests
        staleTime: 30 * 1000,
        // Prevent refetching when user switches tabs - Convex handles real-time updates
        refetchOnWindowFocus: false,
      },
    },
  });

  // Connect ConvexQueryClient to QueryClient
  convexQueryClient.connect(queryClient);

  return queryClient;
};

const readHydrationLaneCookie = createIsomorphicFn()
  .server(() => getCookie(authLaneCookieKey(convexUrl)) === "active")
  .client(() => readBrowserV2LaneCookie(convexUrl));

// A full navigation clears the old Convex connection and query cache together.
const onStorage = (event: StorageEvent) => {
  if (event.key === laneKey && event.oldValue !== event.newValue) {
    window.location.reload();
  }
};

const listenForLaneChanges = () => {
  window.addEventListener("storage", onStorage);
  return () => {
    window.removeEventListener("storage", onStorage);
  };
};

export const ConvexProvider = ({ children }: { children: React.ReactNode }) => {
  const { pathname, searchStr } = useRouterState({
    select: (state) => state.location,
  });
  // Pick a lane once per document. A non-credential cookie mirrors the local
  // selection so SSR and normal hydration mount the same SDK. If a browser
  // omits cookies, fall back to its own persisted selection after hydration.
  // oxlint-disable-next-line react/hook-use-state -- Initial SDK choice is immutable until full navigation.
  const [bootLane] = useState(() => {
    const hydration = shouldUseV2Lane({
      persisted: readHydrationLaneCookie(),
      enabled: GOOGLE_V2_ENABLED,
      pathname,
      search: searchStr,
    });
    return {
      hydration,
      browser: typeof window === "undefined" ? hydration : getBrowserV2Lane(),
    };
  });
  const v2 = useSyncExternalStore(
    listenForLaneChanges,
    () => bootLane.browser,
    () => bootLane.hydration
  );
  return v2 ? (
    <AuthV2Provider client={client}>{children}</AuthV2Provider>
  ) : (
    <ConvexAuthProvider client={client}>{children}</ConvexAuthProvider>
  );
};
