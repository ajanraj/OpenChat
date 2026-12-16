import { ConvexAuthProvider } from "@convex-dev/auth-v1/react";
import { ConvexQueryClient } from "@convex-dev/react-query";
import { QueryClient } from "@tanstack/react-query";
import { ConvexReactClient } from "convex/react";
import { useSyncExternalStore } from "react";

import {
  authLaneKey,
  GOOGLE_V2_ENABLED,
  readV2Lane,
  shouldUseV2Lane,
  V2_ACCESS_TOKEN_LEEWAY_SECONDS,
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

const getSsrV2Lane = () => false;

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
  const v2 = useSyncExternalStore(
    listenForLaneChanges,
    getBrowserV2Lane,
    getSsrV2Lane
  );
  return v2 ? (
    <AuthV2Provider client={client}>{children}</AuthV2Provider>
  ) : (
    <ConvexAuthProvider client={client}>{children}</ConvexAuthProvider>
  );
};
