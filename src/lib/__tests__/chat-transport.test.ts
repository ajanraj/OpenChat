import { Chat } from "@ai-sdk/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { toast } from "@/components/ui/toast";

import { createChatErrorHandler } from "../chat-error-utils";
import { chatTransport, setChatAuthToken } from "../chat-transport";
import { ERROR_CODES, getErrorMessage } from "../error-codes";

vi.mock(import("@/components/ui/toast"), () => ({
  toast: vi.fn<typeof toast>(),
}));

const fetchMock = vi.fn<
  (url: RequestInfo | URL, init?: RequestInit) => Promise<Response>
>(
  async () =>
    await Promise.resolve(
      new Response("", { headers: { "Content-Type": "text/event-stream" } })
    )
);

const sendAndReadAuthorization = async () => {
  fetchMock.mockClear();
  await chatTransport.sendMessages({
    chatId: "chats:1",
    messages: [],
    abortSignal: undefined,
    trigger: "submit-message",
    messageId: undefined,
  });
  return new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get(
    "authorization"
  );
};

describe("chatTransport (DefaultChatTransport)", () => {
  afterEach(() => {
    setChatAuthToken(null);
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends the token current at request time, not when the transport was created", async () => {
    vi.stubGlobal("fetch", fetchMock);

    setChatAuthToken("google-session-token");
    await expect(sendAndReadAuthorization()).resolves.toBe(
      "Bearer google-session-token"
    );

    setChatAuthToken("refreshed-token");
    await expect(sendAndReadAuthorization()).resolves.toBe(
      "Bearer refreshed-token"
    );
  });

  it.each([null, ""])(
    "shows sign-in rather than contacting the server when the token is %s",
    async (token) => {
      vi.stubGlobal("fetch", fetchMock);
      setChatAuthToken(token);
      const chat = new Chat({
        transport: chatTransport,
        onError: createChatErrorHandler(),
      });
      await chat.sendMessage({ text: "Synthetic local draft" });

      expect(chat.error).toMatchObject({ data: ERROR_CODES.NOT_AUTHENTICATED });
      expect(fetchMock).not.toHaveBeenCalled();
      expect(toast).toHaveBeenCalledExactlyOnceWith({
        title: getErrorMessage(ERROR_CODES.NOT_AUTHENTICATED),
        status: "error",
      });
    }
  );
});
