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

const encodeDeployment = (deployment: string): string =>
  Array.from(new TextEncoder().encode(deployment), (byte) =>
    byte.toString(16).padStart(2, "0")
  ).join("");

export const authLaneCookieKey = (deployment: string): string =>
  `openchat-v2-${encodeDeployment(deployment)}`;

const readLaneCookie = (deployment: string, cookies: string) => {
  const prefix = `${authLaneCookieKey(deployment)}=`;
  const value = cookies
    .split(/;\s*/u)
    .find((cookie) => cookie.startsWith(prefix))
    ?.slice(prefix.length);
  return value === "active" || value === "legacy" ? value : null;
};

export const readV2LaneCookie = (
  deployment: string,
  cookies: string
): boolean => readLaneCookie(deployment, cookies) === "active";

const readBrowserLaneCookie = (deployment: string) => {
  try {
    return readLaneCookie(deployment, document.cookie);
  } catch {
    return null;
  }
};

export const readBrowserV2LaneCookie = (deployment: string): boolean =>
  readBrowserLaneCookie(deployment) === "active";

const syncLaneCookie = (
  deployment: string,
  mark: "active" | "legacy" | ""
): void => {
  try {
    const secure = window.location.protocol === "https:" ? "; Secure" : "";
    const maxAge = mark === "" ? 0 : V2_SESSION_MAX_AGE_SECONDS;
    // oxlint-disable-next-line unicorn/no-document-cookie -- Commit a synchronous lane hint even on older browsers without Cookie Store.
    document.cookie = `${authLaneCookieKey(deployment)}=${mark}; Max-Age=${maxAge}; Path=/; SameSite=Lax${secure}`;
  } catch {
    // This cookie is only an SSR selection hint; no credentials reside here.
  }
};

export const setV2Lane = (deployment: string, active: boolean): boolean => {
  let saved = false;
  try {
    if (active) {
      window.localStorage.setItem(authLaneKey(deployment), "active");
    } else {
      window.localStorage.removeItem(authLaneKey(deployment));
    }
    saved = true;
  } catch {
    // A cookie can still select the SDK if writing this local marker failed.
  }
  // A legacy cookie overrides a stale v2 marker that the browser won't remove.
  const inactiveHint = saved ? "" : "legacy";
  syncLaneCookie(deployment, active ? "active" : inactiveHint);
  return readV2Lane(deployment) === active;
};

export const repairV2LaneCookie = (deployment: string): void => {
  if (!readBrowserV2LaneCookie(deployment)) {
    syncLaneCookie(deployment, "active");
  }
};

export const readV2Lane = (deployment: string): boolean => {
  const cookieLane = readBrowserLaneCookie(deployment);
  if (cookieLane !== null) {
    return cookieLane === "active";
  }
  try {
    return window.localStorage.getItem(authLaneKey(deployment)) === "active";
  } catch {
    return false;
  }
};

export const v2StorageNamespace = (deployment: string): string =>
  `openchatv2${encodeDeployment(deployment)}`;
