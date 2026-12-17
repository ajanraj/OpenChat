import { Chat } from "@ai-sdk/react";
import { afterEach, describe, expect, it, vi } from "vitest";

import { toast } from "@/components/ui/toast";

import { createChatErrorHandler } from "../chat-error-utils";
import {
  createChatTransport,
  setChatTransportSession,
} from "../chat-transport";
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

const scope = "users:1:session-1";
const currentTransport = createChatTransport(scope);

const send = async () =>
  await currentTransport.sendMessages({
    chatId: "chats:1",
    messages: [],
    abortSignal: undefined,
    trigger: "submit-message",
    messageId: undefined,
    headers: { Authorization: "Bearer synthetic-other-scope" },
  });

const sendAndReadAuthorization = async () => {
  fetchMock.mockClear();
  await send();
  return new Headers(fetchMock.mock.calls[0]?.[1]?.headers).get(
    "authorization"
  );
};

describe(createChatTransport, () => {
  afterEach(() => {
    setChatTransportSession(null);
    vi.clearAllMocks();
    vi.unstubAllGlobals();
  });

  it("sends the token current at request time, not when the transport was created", async () => {
    vi.stubGlobal("fetch", fetchMock);

    setChatTransportSession({ scope, token: "google-session-token" });
    await expect(sendAndReadAuthorization()).resolves.toBe(
      "Bearer google-session-token"
    );

    setChatTransportSession({ scope, token: "refreshed-token" });
    await expect(sendAndReadAuthorization()).resolves.toBe(
      "Bearer refreshed-token"
    );
  });

  it("rechecks the session after SDK preparation and before fetch", async () => {
    vi.stubGlobal("fetch", fetchMock);
    setChatTransportSession({ scope, token: "synthetic-old" });
    const sending = send();
    setChatTransportSession({
      scope: "users:2:session-2",
      token: "synthetic-new",
    });

    await expect(sending).rejects.toMatchObject({
      data: ERROR_CODES.NOT_AUTHENTICATED,
    });
    expect(fetchMock).not.toHaveBeenCalled();
  });

  it.each([
    null,
    { scope, token: "" },
    { scope: "users:1:session-2", token: "synthetic-relogin-token" },
  ])(
    "shows sign-in rather than using an absent or mismatched session",
    async (binding) => {
      vi.stubGlobal("fetch", fetchMock);
      setChatTransportSession(binding);
      const chat = new Chat({
        transport: currentTransport,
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
