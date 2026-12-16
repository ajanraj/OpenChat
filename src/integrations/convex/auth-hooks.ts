import {
  useAuthActions as useLegacyActions,
  useAuthToken as useLegacyToken,
} from "@convex-dev/auth-v1/react";
import type { ConvexAuthActionsContext } from "@convex-dev/auth-v1/react";
import { createContext, useContext } from "react";

export interface V2AuthState extends ConvexAuthActionsContext {
  token: string | null;
  oauthError: string | null;
}

export const V2AuthContext = createContext<V2AuthState | null>(null);

export const useAuthActions = (): ConvexAuthActionsContext => {
  const legacy = useLegacyActions();
  return useContext(V2AuthContext) ?? legacy;
};

export const useAuthToken = (): string | null => {
  const legacy = useLegacyToken();
  const v2 = useContext(V2AuthContext);
  return v2 === null ? legacy : v2.token;
};

export const useOAuthError = (): string | null =>
  useContext(V2AuthContext)?.oauthError ?? null;
