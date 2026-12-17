import { DefaultChatTransport } from "ai";
import { ConvexError } from "convex/values";

import { ERROR_CODES } from "./error-codes";
import { API_ROUTE_CHAT } from "./routes";

let authToken: string | null = null;

/** Records the Convex Auth token chat requests send; <Chat> calls it whenever the token changes. */
export const setChatAuthToken = (token: string | null) => {
  authToken = token;
};

/**
 * The transport every chat instance shares. Headers resolve per request, so an instance created
 * before Google sign-in or a token refresh sends the current token.
 */
export const chatTransport = new DefaultChatTransport({
  api: API_ROUTE_CHAT,
  headers: (): Record<string, string> => {
    if (authToken === null || authToken === "") {
      throw new ConvexError(ERROR_CODES.NOT_AUTHENTICATED);
    }
    return { Authorization: `Bearer ${authToken}` };
  },
});
