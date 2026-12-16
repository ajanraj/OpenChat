import {
  useAuthActions as useLegacyActions,
  useAuthToken as useLegacyToken,
} from "@convex-dev/auth-v1/react";
import type { ConvexAuthActionsContext } from "@convex-dev/auth-v1/react";
import { createContext, useContext, useMemo } from "react";

import { GOOGLE_V2_ENABLED, GOOGLE_V2_PATH } from "./auth-lane";

export interface V2AuthState extends ConvexAuthActionsContext {
  token: string | null;
  oauthError: string | null;
}

export const V2AuthContext = createContext<V2AuthState | null>(null);

export const useAuthActions = (): ConvexAuthActionsContext => {
  const legacy = useLegacyActions();
  const v2 = useContext(V2AuthContext);
  return useMemo(() => {
    if (v2 !== null) {
      return v2;
    }
    if (!GOOGLE_V2_ENABLED) {
      return legacy;
    }
    return {
      ...legacy,
      async signIn(provider, params) {
        if (provider === "google") {
          window.location.assign(GOOGLE_V2_PATH);
          return { signingIn: false };
        }
        return await legacy.signIn(provider, params);
      },
    };
  }, [legacy, v2]);
};

export const useAuthToken = (): string | null => {
  const legacy = useLegacyToken();
  const v2 = useContext(V2AuthContext);
  return v2 === null ? legacy : v2.token;
};

export const useOAuthError = (): string | null =>
  useContext(V2AuthContext)?.oauthError ?? null;
