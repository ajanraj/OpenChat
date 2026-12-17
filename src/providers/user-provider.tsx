import { useAuthActions, useAuthToken } from "@convex-dev/auth/react";
import { convexQuery } from "@convex-dev/react-query";
import { useQuery as useTanStackQuery } from "@tanstack/react-query";
import { useConvexAuth, useMutation } from "convex/react";
import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
} from "react";

import { setChatTransportSession } from "@/lib/chat-transport";
import {
  getNextRateLimitReset,
  measureServerClockOffset,
  resolveRateLimitStatus,
} from "@/lib/rate-limit-status";
import type { RateLimitStatus } from "@/lib/rate-limit-status";

import { api } from "../../convex/_generated/api";
import type { Doc, Id } from "../../convex/_generated/dataModel";

export type UserProfile = Doc<"users">;

export interface ApiKey {
  _id: Id<"user_api_keys">;
  provider: string;
  mode?: "priority" | "fallback";
  messageCount?: number;
  createdAt?: number;
  updatedAt?: number;
}

export type Connector = Doc<"connectors">;

interface UserContextType {
  /**
   * Null for a signed-out visitor from the moment a session ends. Not
   * settled while isLoading: a confirmed session's user may still be on its way.
   */
  user: UserProfile | null;
  /** Opaque account/session scope; the transport bearer is never in this context. */
  chatScope: string | null;
  /** True while the session or the user's data is still loading. */
  isLoading: boolean;
  signOut: () => Promise<void>;
  updateUser: (updates: Partial<UserProfile>) => Promise<void>;
  // User capabilities and settings
  hasPremium: boolean;
  rateLimitStatus: RateLimitStatus | undefined;
  // API Keys
  apiKeys: ApiKey[];
  hasApiKey: Map<string, boolean>;
  hasOpenAI: boolean;
  hasAnthropic: boolean;
  hasGemini: boolean;
  isApiKeysLoading: boolean;
  // Connectors
  connectors: Connector[];
  isConnectorsLoading: boolean;
}

const UserContext = createContext<UserContextType | undefined>(undefined);

// setTimeout fires immediately for delays above 2^31 - 1 ms (~24.8 days)
const MAX_TIMEOUT_MS = 2_147_483_647;

/** Cache key only: Convex checks that the connection's verified subject matches. */
const getTokenSubject = (token: string | null): string | null => {
  const payload = token?.split(".")[1];
  if (payload === undefined || payload === "") {
    return null;
  }
  try {
    const claims: unknown = JSON.parse(
      atob(payload.replaceAll("-", "+").replaceAll("_", "/"))
    );
    return typeof claims === "object" &&
      claims !== null &&
      "sub" in claims &&
      typeof claims.sub === "string"
      ? claims.sub
      : null;
  } catch {
    return null;
  }
};

/** Whether any of the loading flags is set. */
const anyLoading = (flags: boolean[]): boolean => flags.includes(true);

const useChatTransportScope = (
  user: UserProfile | null,
  sessionSubject: string | null,
  authToken: string | null
): string | null => {
  const scope =
    user === null || sessionSubject === null
      ? null
      : `${user._id}:${sessionSubject}`;

  // Commit before children can run passive effects (e.g. a ?q= send), and
  // keep this binding through chat-to-settings navigation.
  useLayoutEffect(() => {
    setChatTransportSession(
      authToken === null || scope === null ? null : { scope, token: authToken }
    );
    return () => {
      setChatTransportSession(null);
    };
  }, [authToken, scope]);

  return scope;
};

export const UserProvider = ({
  children,
}: {
  children: React.ReactNode;
  initialUser?: null;
}) => {
  const { signOut } = useAuthActions();
  const { isLoading: isAuthLoading, isAuthenticated } = useConvexAuth();
  const authToken = useAuthToken();
  const sessionSubject = getTokenSubject(authToken);

  const { data: cachedSession = null, isLoading: isUserLoading } =
    useTanStackQuery({
      ...convexQuery(
        api.users.getCurrentSessionUser,
        !isAuthenticated || sessionSubject === null
          ? "skip"
          : { sessionSubject }
      ),
      // Never retain another session’s private profile after sign-out.
      gcTime: 0,
    });
  // A user exists only while its session does, and only as that session's account. The cached
  // answer lags the session, indefinitely on a stalled connection: once Convex reports no session
  // (sign-out here or in another tab, or a rejected token) it is dropped at once, and a new session
  // never sees the previous account's while its own is on the way
  const user =
    isAuthenticated &&
    sessionSubject !== null &&
    cachedSession?.sessionSubject === sessionSubject &&
    cachedSession.user.isAnonymous !== true
      ? cachedSession.user
      : null;

  const chatScope = useChatTransportScope(user, sessionSubject, authToken);

  // A token that turns straight into another account's comes from another tab signing in to it.
  // Convex Auth doesn't hand that token to this tab's connection, which keeps answering as the
  // previous account until the token refreshes, so the tab reloads as the new one
  const previousSessionSubject = useRef(sessionSubject);
  useEffect(() => {
    const previous = previousSessionSubject.current;
    previousSessionSubject.current = sessionSubject;
    if (
      previous !== null &&
      sessionSubject !== null &&
      previous !== sessionSubject
    ) {
      window.location.reload();
    }
  }, [sessionSubject]);

  // The account's capabilities and settings. Without a user their queries take "skip" args, a key of
  // their own: a disabled query would still return the previous account's cached answer (e.g. an
  // exhausted rate limit after sign-out), and `enabled` alone doesn't stop the Convex subscription.
  // Their answers are dropped as soon as their account is (gcTime 0), so a later session's queries
  // start empty and wait for its own answers instead of showing the previous account's
  const { data: hasPremium, isLoading: isPremiumLoading } = useTanStackQuery({
    ...convexQuery(api.users.userHasPremium, user === null ? "skip" : {}),
    enabled: user !== null,
    gcTime: 0,
  });

  const { data: rateLimitState, isLoading: isRateLimitLoading } =
    useTanStackQuery({
      ...convexQuery(api.users.getRateLimitStatus, user === null ? "skip" : {}),
      enabled: user !== null,
      gcTime: 0,
    });

  // Credit windows run on the server's clock; a device clock running behind would keep an
  // exhausted window that has already reset. Measured once per session (TanStack retries a
  // round trip too slow to trust).
  const getServerTime = useMutation(api.users.getServerTime);
  const { data: serverClockOffset = 0 } = useTanStackQuery({
    queryKey: ["serverClockOffset"],
    queryFn: async () =>
      await measureServerClockOffset(async () => await getServerTime({})),
    enabled: user !== null,
    staleTime: Number.POSITIVE_INFINITY,
    gcTime: Number.POSITIVE_INFINITY,
  });

  // The query returns raw credit buckets; remaining credits depend on the current time,
  // so resolve them here and again whenever the next window resets.
  const [now, setNow] = useState(() => Date.now());
  const rateLimitStatus = useMemo(
    () =>
      rateLimitState
        ? resolveRateLimitStatus(rateLimitState, now + serverClockOffset)
        : undefined,
    [rateLimitState, now, serverClockOffset]
  );
  const nextRateLimitReset = rateLimitStatus
    ? getNextRateLimitReset(rateLimitStatus)
    : undefined;

  useEffect(() => {
    let timeout: ReturnType<typeof setTimeout> | undefined;
    // Re-arms until the reset has passed: setTimeout caps delays at MAX_TIMEOUT_MS and can wake
    // early (the offset has fractional ms), and a status resolved before the reset keeps the
    // same nextRateLimitReset, so this effect wouldn't run again
    const arm = (resetAt: number) => {
      const remaining = resetAt - (Date.now() + serverClockOffset);
      timeout = setTimeout(
        () => {
          if (resetAt > Date.now() + serverClockOffset) {
            arm(resetAt);
          } else {
            setNow(Date.now());
          }
        },
        Math.min(Math.max(Math.ceil(remaining), 0), MAX_TIMEOUT_MS)
      );
    };
    if (nextRateLimitReset !== undefined) {
      arm(nextRateLimitReset);
    }
    return () => {
      clearTimeout(timeout);
    };
  }, [nextRateLimitReset, serverClockOffset]);

  const { data: apiKeysQuery, isLoading: isApiKeysLoading } = useTanStackQuery({
    ...convexQuery(api.api_keys.getApiKeys, user === null ? "skip" : {}),
    enabled: user !== null,
    gcTime: 0,
  });

  const { data: connectorsQuery, isLoading: isConnectorsLoading } =
    useTanStackQuery({
      ...convexQuery(
        api.connectors.listUserConnectors,
        user === null ? "skip" : {}
      ),
      enabled: user !== null,
      gcTime: 0,
    });
  const updateUserProfile = useMutation(api.users.updateUserProfile);

  const updateUser = useCallback(
    async (updates: Partial<UserProfile>) => {
      // Note: Model preference updates (favoriteModels, disabledModels) should use
      // the profile mutations in convex/profiles.ts (via useModelPreferences/useModelSettings).
      // This function is for general profile updates only.
      await updateUserProfile({ updates });
    },
    [updateUserProfile]
  );

  // Process API keys data
  const apiKeys = useMemo(
    () => (apiKeysQuery ?? []) as ApiKey[],
    [apiKeysQuery]
  );

  // Process connectors data
  const connectors = useMemo(() => connectorsQuery ?? [], [connectorsQuery]);

  const hasApiKey = useMemo(() => {
    const keyMap = new Map<string, boolean>();
    for (const key of apiKeys) {
      keyMap.set(key.provider, true);
    }
    return keyMap;
  }, [apiKeys]);

  const hasOpenAI = hasApiKey.get("openai") ?? false;
  const hasAnthropic = hasApiKey.get("anthropic") ?? false;
  const hasGemini = hasApiKey.get("gemini") ?? false;

  // Wait for the profile bound to this session, not a pre-auth or stale answer.
  // The v2 SDK watches for server-side session revocation and clears its token.
  const combinedLoading = anyLoading([
    isAuthLoading,
    isUserLoading,
    isAuthenticated && user === null,
    user !== null &&
      anyLoading([
        isPremiumLoading,
        isRateLimitLoading,
        isApiKeysLoading,
        isConnectorsLoading,
      ]),
  ]);

  const contextValue = useMemo(
    () => ({
      user,
      chatScope,
      isLoading: combinedLoading,
      signOut,
      updateUser,
      // User capabilities and settings
      hasPremium: hasPremium ?? false,
      rateLimitStatus,
      // API Keys
      apiKeys,
      hasApiKey,
      hasOpenAI,
      hasAnthropic,
      hasGemini,
      isApiKeysLoading,
      // Connectors
      connectors,
      isConnectorsLoading,
    }),
    [
      user,
      chatScope,
      combinedLoading,
      signOut,
      updateUser,
      hasPremium,
      rateLimitStatus,
      apiKeys,
      hasApiKey,
      hasOpenAI,
      hasAnthropic,
      hasGemini,
      isApiKeysLoading,
      connectors,
      isConnectorsLoading,
    ]
  );

  return (
    <UserContext.Provider value={contextValue}>{children}</UserContext.Provider>
  );
};

export const useUser = () => {
  const context = useContext(UserContext);
  if (!context) {
    throw new Error("useUser must be used within a UserProvider");
  }
  return context;
};
