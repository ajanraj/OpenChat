import type { UIMessage } from "ai";
import { ConvexHttpClient } from "convex/browser";
import { describe, expect, it, vi } from "vitest";
import { z } from "zod";

import type { Id, TableNames } from "@/convex/_generated/dataModel";
import { MODELS_MAP } from "@/lib/config/models";
import { ERROR_CODES } from "@/lib/error-codes";
import { createMessageCreditTracker } from "@/lib/message-credits";

import { admitTurn } from "../api.chat";

vi.mock(import("@/lib/create-agent-tool"), () => ({
  createAgentTool: vi.fn<() => never>(),
}));

const premiumModel = Object.values(MODELS_MAP).find(
  (model) => model.premium && !model.apiKeyUsage?.userKeyOnly
);
if (!premiumModel) {
  throw new Error("Expected a premium model without user-key-only access");
}

const testId = <Table extends TableNames>(id: string): Id<Table> =>
  z.custom<Id<Table>>((value) => typeof value === "string").parse(id);

describe("POST /api/chat premium model access", () => {
  it("returns and saves PREMIUM_MODEL_ACCESS_DENIED for a non-premium user", async () => {
    const client = new ConvexHttpClient("https://example.convex.cloud");
    const mutation = vi
      .spyOn(client, "mutation")
      .mockResolvedValue({ messageId: testId("messages:1") });
    const userMessage = {
      id: testId("messages:1"),
      role: "user",
      parts: [{ type: "text", text: "Hello" }],
    } satisfies UIMessage;
    const credits = createMessageCreditTracker(
      client,
      new AbortController().signal
    );

    const response = await admitTurn({
      turn: {
        messages: [userMessage],
        chatId: testId("chats:1"),
        client,
        selectedModel: premiumModel,
      },
      credits,
      useUserKey: false,
      hasUserApiKey: false,
      isUserPremiumForPremiumModels: false,
    });

    expect(response?.status).toBe(403);
    await expect(response?.json()).resolves.toStrictEqual({
      error: {
        type: "premium_access_denied",
        message:
          "This model requires a premium subscription. Please upgrade to access premium models.",
        code: ERROR_CODES.PREMIUM_MODEL_ACCESS_DENIED,
      },
    });

    expect(mutation).toHaveBeenCalledTimes(2);
    const savedMessage: unknown = mutation.mock.calls[1]?.[1];
    expect(savedMessage).toMatchObject({
      parts: [
        {
          type: "error",
          error: { code: ERROR_CODES.PREMIUM_MODEL_ACCESS_DENIED },
        },
      ],
    });
  });
});
