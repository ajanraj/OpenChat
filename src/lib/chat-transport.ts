import { DefaultChatTransport } from "ai";
import { ConvexError } from "convex/values";

import { ERROR_CODES } from "./error-codes";
import { API_ROUTE_CHAT } from "./routes";

interface ChatTransportSession {
  scope: string;
  token: string;
}

let activeSession: ChatTransportSession | null = null;

/** Bound by the app's UserProvider, independently of the mounted route. */
export const setChatTransportSession = (
  session: ChatTransportSession | null
) => {
  activeSession = session;
};

const tokenForScope = (scope: string | null): string | null =>
  scope !== null && activeSession?.scope === scope && activeSession.token !== ""
    ? activeSession.token
    : null;

export const isChatSessionActive = (scope: string | null): boolean =>
  tokenForScope(scope) !== null;

/** Each chat instance can use only its own session, including after transport awaits. */
export const createChatTransport = (scope: string | null) =>
  new DefaultChatTransport({
    api: API_ROUTE_CHAT,
    async fetch(input, init) {
      const token = tokenForScope(scope);
      if (token === null) {
        throw new ConvexError(ERROR_CODES.NOT_AUTHENTICATED);
      }

      // Check the live owner at actual dispatch and replace any supplied bearer.
      const headers = new Headers(init?.headers);
      headers.set("Authorization", `Bearer ${token}`);
      return await globalThis.fetch(input, { ...init, headers });
    },
  });
