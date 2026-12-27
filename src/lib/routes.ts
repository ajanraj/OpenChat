import { APP_BASE_URL } from "./config/constants";

export const API_ROUTE_CHAT = "/api/chat";
export const API_ROUTE_CREATE_CHAT = "/api/create-chat";

// Copied links follow the open site, even when its canonical domain differs.
export const chatShareUrl = (
  chatId: string,
  origin = typeof window === "undefined" ? APP_BASE_URL : window.location.origin
) => new URL(`/share/${encodeURIComponent(chatId)}`, origin).href;
