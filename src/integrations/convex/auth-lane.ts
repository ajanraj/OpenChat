import { useRouterState } from "@tanstack/react-router";

import { V2_SESSION_MAX_AGE_SECONDS } from "@/convex/lib/auth_v2_policy";

export const GOOGLE_V2_PARAM = "googleV2";
export const GOOGLE_V2_PATH = "/auth/?googleV2=1";
export const GOOGLE_V2_ENABLED =
  import.meta.env.VITE_AUTH_V2_GOOGLE_ENABLED === "true";

export const isGoogleV2Page = (pathname: string, search: string): boolean =>
  (pathname === "/auth" || pathname === "/auth/") &&
  new URLSearchParams(search).get(GOOGLE_V2_PARAM) === "1";

export const useIsGoogleV2Page = (): boolean =>
  useRouterState({
    select: ({ location }) =>
      isGoogleV2Page(location.pathname, location.searchStr),
  });

export const hasGoogleV2Callback = (
  pathname: string,
  search: string
): boolean =>
  isGoogleV2Page(pathname, search) &&
  new URLSearchParams(search).has("convexAuthCode");

/** A rollback stops new starts, while a browser with a live v2 session keeps it. */
export const shouldUseV2Lane = ({
  persisted,
  enabled,
  pathname,
  search,
}: {
  persisted: boolean;
  enabled: boolean;
  pathname: string;
  search: string;
}): boolean => persisted || (enabled && isGoogleV2Page(pathname, search));

export const authLaneKey = (deployment: string): string =>
  `openchat.auth.v2.${deployment}`;

export const authLaneCookieKey = (deployment: string): string =>
  `openchat-v2-${deployment.replaceAll(/[^a-zA-Z0-9]/gu, "")}`;

export const readV2LaneCookie = (
  deployment: string,
  cookies: string
): boolean =>
  cookies.split(/;\s*/u).includes(`${authLaneCookieKey(deployment)}=active`);

export const readBrowserV2LaneCookie = (deployment: string): boolean => {
  try {
    return readV2LaneCookie(deployment, document.cookie);
  } catch {
    return false;
  }
};

const syncLaneCookie = (deployment: string, active: boolean): void => {
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    const maxAge = active ? V2_SESSION_MAX_AGE_SECONDS : 0;
    // oxlint-disable-next-line unicorn/no-document-cookie -- Commit a synchronous lane hint even on older browsers without Cookie Store.
    document.cookie = `${authLaneCookieKey(deployment)}=${active ? "active" : ""}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure}`;
  } catch {
    // This cookie is only an SSR selection hint; no credentials reside here.
  }
};

export const setV2Lane = (deployment: string, active: boolean): void => {
  if (active) {
    window.localStorage.setItem(authLaneKey(deployment), "active");
  } else {
    window.localStorage.removeItem(authLaneKey(deployment));
  }
  syncLaneCookie(deployment, active);
};

export const repairV2LaneCookie = (deployment: string): void => {
  if (!readBrowserV2LaneCookie(deployment)) {
    syncLaneCookie(deployment, true);
  }
};

export const readV2Lane = (deployment: string): boolean => {
  try {
    return window.localStorage.getItem(authLaneKey(deployment)) === "active";
  } catch {
    return false;
  }
};

export const v2StorageNamespace = (deployment: string): string =>
  `${deployment}-openchat-v2`;
