import { afterEach, describe, expect, it, vi } from "vitest";

import { chatTransport, setChatAuthToken } from "../chat-transport";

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
    "does not contact the server when the token is %s",
    async (token) => {
      vi.stubGlobal("fetch", fetchMock);
      setChatAuthToken(token);
      await expect(sendAndReadAuthorization()).rejects.toThrow("Sign in");
      expect(fetchMock).not.toHaveBeenCalled();
    }
  );
});
