export const GOOGLE_V2_PARAM = "googleV2";
export const GOOGLE_V2_PATH = "/auth/?googleV2=1";
export const GOOGLE_V2_ENABLED =
  import.meta.env.VITE_AUTH_V2_GOOGLE_ENABLED === "true";
export const V2_ACCESS_TOKEN_LEEWAY_SECONDS = 360;

export const isGoogleV2Page = (pathname: string, search: string): boolean =>
  (pathname === "/auth" || pathname === "/auth/") &&
  new URLSearchParams(search).get(GOOGLE_V2_PARAM) === "1";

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

export const readV2Lane = (deployment: string): boolean => {
  try {
    return window.localStorage.getItem(authLaneKey(deployment)) === "active";
  } catch {
    return false;
  }
};

export const v2StorageNamespace = (deployment: string): string =>
  `${deployment}-openchat-v2`;
