import {
  JWT_STORAGE_KEY,
  REFRESH_TOKEN_STORAGE_KEY,
} from "@convex-dev/auth/browser";
import {
  useOauth,
  useSignInWithGoogle,
} from "@convex-dev/auth/methods/google/react";
import {
  ConvexAuthProvider,
  useAuthActions,
  useAuthToken,
} from "@convex-dev/auth/react";
import { ConvexHttpClient } from "convex/browser";
import { useConvexAuth } from "convex/react";
import type { ConvexReactClient } from "convex/react";
import { useCallback, useEffect, useMemo, useRef } from "react";
import type { ReactNode } from "react";
import { toast } from "sonner";

import { api } from "@/convex/_generated/api";

import { V2AuthContext } from "./auth-hooks";
import type { V2AuthState } from "./auth-hooks";
import {
  GOOGLE_V2_ENABLED,
  GOOGLE_V2_PATH,
  hasGoogleV2Callback,
  isGoogleV2Page,
  readV2Lane,
  repairV2LaneCookie,
  setV2Lane,
  useIsGoogleV2Page,
  v2StorageNamespace,
} from "./auth-lane";

const sdkStorageKey = (name: string, namespace: string): string =>
  `${name}_${namespace.replaceAll(/[^a-zA-Z0-9]/gu, "")}`;

const getCallbackState = (deployment: string) => {
  if (
    typeof window === "undefined" ||
    !hasGoogleV2Callback(window.location.pathname, window.location.search)
  ) {
    return null;
  }
  try {
    return {
      previousToken: window.localStorage.getItem(
        sdkStorageKey(JWT_STORAGE_KEY, v2StorageNamespace(deployment))
      ),
    };
  } catch {
    return null;
  }
};

const getOAuthErrorMessage = (
  flowError: ReturnType<typeof useOauth>["flowError"]
): string | null => {
  if (flowError === null) {
    return null;
  }
  return flowError.error === "ACCESS_DENIED"
    ? "Google sign-in was cancelled."
    : "Google sign-in couldn't finish. Try again or go back.";
};

/** Close only this browser's previous session, after v2 has authenticated. */
const retireLegacySession = async (deployment: string): Promise<void> => {
  const jwtKey = sdkStorageKey(JWT_STORAGE_KEY, deployment);
  const previous = window.localStorage.getItem(jwtKey);
  for (const name of [
    JWT_STORAGE_KEY,
    REFRESH_TOKEN_STORAGE_KEY,
    "__convexAuthOAuthVerifier",
  ]) {
    window.localStorage.removeItem(sdkStorageKey(name, deployment));
  }
  if (previous !== null) {
    const client = new ConvexHttpClient(deployment, {
      auth: previous,
      fetch: async (request, options) =>
        await fetch(request, {
          ...options,
          keepalive: true,
          signal: AbortSignal.timeout(2500),
        }),
    });
    try {
      await client.action(api.auth.signOut, {});
    } catch {
      // A timeout, expired JWT or offline error cannot restore local credentials.
    }
  }
};

const V2AuthSession = ({
  children,
  deployment,
}: {
  children: ReactNode;
  deployment: string;
}) => {
  const { signOut } = useAuthActions();
  const { signIn } = useSignInWithGoogle(api.auth_v2);
  const { flowError } = useOauth();
  const token = useAuthToken();
  const { isAuthenticated, isLoading } = useConvexAuth();
  const onPilotPage = useIsGoogleV2Page();
  const callbackRef = useRef<ReturnType<typeof getCallbackState> | undefined>(
    undefined
  );
  const handoffStarted = useRef(false);
  const explicitSignOut = useRef(false);
  if (callbackRef.current === undefined) {
    callbackRef.current = getCallbackState(deployment);
  }

  const returnToLegacy = useCallback(
    (destination = "/") => {
      if (!setV2Lane(deployment, false)) {
        throw new Error("This browser cannot save the sign-in mode.");
      }
      window.location.replace(destination);
    },
    [deployment]
  );

  // Synchronize the selected browser lane only after Convex confirms the v2
  // session. Cancellation and failed callbacks leave the legacy session alone.
  useEffect(() => {
    const callback = callbackRef.current;
    if (
      callback !== undefined &&
      callback !== null &&
      !handoffStarted.current &&
      !isLoading &&
      flowError === null &&
      isAuthenticated &&
      token !== null &&
      token !== callback.previousToken &&
      onPilotPage
    ) {
      handoffStarted.current = true;
      void (async () => {
        const previousLane = readV2Lane(deployment);
        const restorePreviousLane = () => {
          setV2Lane(deployment, previousLane);
          toast.error(
            "Your browser could not switch the session. Go back to keep your original session."
          );
        };
        if (!setV2Lane(deployment, true)) {
          restorePreviousLane();
          return;
        }
        try {
          await retireLegacySession(deployment);
          window.location.replace(
            isGoogleV2Page(window.location.pathname, window.location.search)
              ? "/"
              : window.location.href
          );
        } catch {
          restorePreviousLane();
        }
      })();
    } else if (
      !isLoading &&
      token === null &&
      !onPilotPage &&
      !explicitSignOut.current
    ) {
      try {
        returnToLegacy(window.location.href);
      } catch {
        toast.error(
          "Couldn't return to guest mode. Check your browser storage settings."
        );
      }
    } else if (isAuthenticated && token !== null && readV2Lane(deployment)) {
      repairV2LaneCookie(deployment);
    }
  }, [
    deployment,
    flowError,
    isAuthenticated,
    isLoading,
    onPilotPage,
    returnToLegacy,
    token,
  ]);

  const state = useMemo<V2AuthState>(
    () => ({
      token,
      oauthError: getOAuthErrorMessage(flowError),
      async signIn(provider) {
        if (provider === "anonymous") {
          returnToLegacy();
          return { signingIn: false };
        }
        if (provider !== "google" || !GOOGLE_V2_ENABLED) {
          throw new Error("New Google v2 sign-ins are disabled.");
        }
        const result = await signIn({
          redirectTo: new URL(GOOGLE_V2_PATH, window.location.origin).href,
        });
        if (result.status === "error") {
          throw new Error("Couldn't start Google sign-in. Please try again.");
        }
        return { signingIn: false, redirect: result.redirect };
      },
      async signOut() {
        explicitSignOut.current = true;
        try {
          await signOut();
          returnToLegacy();
        } catch (error) {
          explicitSignOut.current = false;
          throw error;
        }
      },
    }),
    [flowError, returnToLegacy, signIn, signOut, token]
  );
  return (
    <V2AuthContext.Provider value={state}>{children}</V2AuthContext.Provider>
  );
};

export const AuthV2Provider = ({
  client,
  children,
}: {
  client: ConvexReactClient;
  children: ReactNode;
}) => (
  <ConvexAuthProvider
    client={client}
    api={api.auth_v2}
    storageNamespace={v2StorageNamespace(client.url)}
  >
    <V2AuthSession deployment={client.url}>{children}</V2AuthSession>
  </ConvexAuthProvider>
);
