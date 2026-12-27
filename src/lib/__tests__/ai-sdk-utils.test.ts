import { describe, expect, it } from "vitest";
import { z } from "zod";

import type { Id, TableNames } from "@/convex/_generated/dataModel";

import {
  convertAttachmentsToFileParts,
  convertConvexToAISDK,
  createPartsFromAIResponse,
  extractAttachmentsFromParts,
  extractReasoningFromParts,
  extractReasoningFromResponse,
  isConvexStorageId,
  parseChatMessages,
} from "../ai-sdk-utils";
import type { Attachment } from "../ai-sdk-utils";

const testId = <Table extends TableNames>(id: string): Id<Table> =>
  z.custom<Id<Table>>((value) => typeof value === "string").parse(id);

describe("chat request messages", () => {
  const text = { type: "text", text: "Hello" };
  const user = { id: "user", role: "user", parts: [text] };
  const answer = {
    type: "tool-render_ui",
    toolCallId: "budget",
    state: "output-available",
    input: {
      title: "Budget",
      summary: "£50",
      setup: "",
      view: ["<text>£50</text>"],
    },
    output: "Displayed",
  };

  const stored = {
    _id: testId<"messages">("messages:1"),
    _creationTime: 1,
    chatId: testId<"chats">("chats:1"),
    role: "user" as const,
    content: "What is 2 + 2?",
    metadata: {},
  };

  it("continues an imported chat whose earlier turns only have content", async () => {
    const question = convertConvexToAISDK(stored);
    const reply = convertConvexToAISDK({
      ...stored,
      _id: testId<"messages">("messages:2"),
      role: "assistant",
      content: "Four.",
      parts: [],
    });
    await expect(
      parseChatMessages([question, reply, user])
    ).resolves.toMatchObject([
      { role: "user", parts: [{ type: "text", text: stored.content }] },
      { role: "assistant", parts: [{ type: "text", text: "Four." }] },
      user,
    ]);
    await expect(
      parseChatMessages([{ ...user, parts: [] }])
    ).resolves.toBeUndefined();
  });

  it("preserves structured parts when a message also has search text", () => {
    const message = convertConvexToAISDK({
      ...stored,
      role: "assistant",
      parts: [answer],
    });
    expect(message.parts).toStrictEqual([answer]);
  });

  it.each([
    null,
    false,
    2,
    "text",
    {},
    { type: 1 },
    { type: "text" },
    { type: "text", text: 5 },
    { type: "text", text: {} },
    { type: "reasoning", text: false },
    { type: "file", mediaType: "image/png", url: 1 },
    { type: "file", url: "https://example.com/file.png" },
    { type: "tool-render_ui", state: "output-available" },
  ])("rejects %j in user input or assistant history", async (invalid) => {
    await expect(
      parseChatMessages([{ ...user, parts: [text, invalid] }])
    ).resolves.toBeUndefined();
    await expect(
      parseChatMessages([
        { id: "reply", role: "assistant", parts: [answer, invalid] },
        user,
      ])
    ).resolves.toBeUndefined();
  });

  it("rejects client-supplied system messages", async () => {
    await expect(
      parseChatMessages([{ ...user, role: "system" }])
    ).resolves.toBeUndefined();
  });

  it("replays completed legacy tool results and omits unfinished calls", async () => {
    const search = { toolName: "search", args: { query: "weather" } };
    const parts = createPartsFromAIResponse("Forecast", undefined, [
      {
        ...search,
        toolCallId: "first",
        state: "result",
        result: { degrees: 12 },
      },
      { ...search, toolCallId: "second", state: "call" },
      { ...search, toolCallId: "third", state: "partial-call" },
    ]);
    await expect(
      parseChatMessages([{ id: "reply", role: "assistant", parts }, user])
    ).resolves.toMatchObject([
      {
        parts: [
          { type: "text", text: "Forecast" },
          {
            type: "tool-search",
            state: "output-available",
            toolCallId: "first",
            input: search.args,
            output: { degrees: 12 },
          },
        ],
      },
      user,
    ]);
  });

  it("keeps answer summaries and file-only messages after a display-only error", async () => {
    const error = {
      type: "error",
      error: { code: "FAILED", message: "Try again" },
    };
    const file = {
      type: "file",
      mediaType: "image/png",
      url: "https://example.com/file.png",
    };
    const prior = {
      id: "reply",
      role: "assistant",
      parts: [answer, error, { type: "redacted" }],
    };
    const followUp = { id: "follow", role: "user", parts: [file] };
    await expect(
      parseChatMessages([user, prior, followUp])
    ).resolves.toMatchObject([
      user,
      { ...prior, parts: [{ type: "text", text: "Budget\n£50" }] },
      followUp,
    ]);
  });
});

describe(isConvexStorageId, () => {
  it("returns true for valid 32-character lowercase alphanumeric string", () => {
    expect(isConvexStorageId("abc123def456ghi789jkl012mno345pq")).toBeTruthy();
  });

  it("returns false for strings starting with http", () => {
    expect(isConvexStorageId("https://example.com/file.png")).toBeFalsy();
    expect(isConvexStorageId("http://example.com/file.png")).toBeFalsy();
  });

  it("returns false for data URLs", () => {
    expect(isConvexStorageId("data:image/png;base64,abc123")).toBeFalsy();
  });

  it("returns false for blob URLs", () => {
    expect(isConvexStorageId("blob:https://example.com/uuid")).toBeFalsy();
  });

  it("returns false for strings that are too short", () => {
    expect(isConvexStorageId("abc123")).toBeFalsy();
  });

  it("returns false for strings that are too long", () => {
    expect(
      isConvexStorageId("abc123def456ghi789jkl012mno345pqrstuvwxyz")
    ).toBeFalsy();
  });

  it("returns false for strings with uppercase letters", () => {
    expect(isConvexStorageId("ABC123DEF456GHI789JKL012MNO345PQ")).toBeFalsy();
  });

  it("returns false for strings with special characters", () => {
    expect(isConvexStorageId("abc123-def456-ghi789-jkl012-mno")).toBeFalsy();
  });
});

describe(extractAttachmentsFromParts, () => {
  it("returns undefined for undefined parts", () => {
    expect(extractAttachmentsFromParts()).toBeUndefined();
  });

  it("returns undefined for empty parts array", () => {
    expect(extractAttachmentsFromParts([])).toBeUndefined();
  });

  it("returns undefined when no file parts exist", () => {
    const parts = [{ type: "text" as const, text: "Hello" }];

    expect(extractAttachmentsFromParts(parts)).toBeUndefined();
  });

  it("extracts file parts as attachments", () => {
    const parts = [
      {
        type: "file" as const,
        url: "https://example.com/file.png",
        mediaType: "image/png",
        filename: "file.png",
      },
    ];

    const result = extractAttachmentsFromParts(parts);

    expect(result).toBeDefined();
    expect(result?.length).toBe(1);
    expect(result?.[0].url).toBe("https://example.com/file.png");
    expect(result?.[0].contentType).toBe("image/png");
    expect(result?.[0].name).toBe("file.png");
  });

  it("sets storageId for Convex storage IDs", () => {
    const storageId = "abc123def456ghi789jkl012mno345pq";
    const parts = [
      {
        type: "file" as const,
        url: storageId,
        mediaType: "image/png",
        filename: "file.png",
      },
    ];

    const result = extractAttachmentsFromParts(parts);

    expect(result?.[0].storageId).toBe(storageId);
  });

  it("does not set storageId for regular URLs", () => {
    const parts = [
      {
        type: "file" as const,
        url: "https://example.com/file.png",
        mediaType: "image/png",
        filename: "file.png",
      },
    ];

    const result = extractAttachmentsFromParts(parts);

    expect(result?.[0].storageId).toBeUndefined();
  });
});

describe(convertAttachmentsToFileParts, () => {
  it("converts attachments to file parts", () => {
    const attachments: Attachment[] = [
      {
        name: "test.png",
        contentType: "image/png",
        url: "https://example.com/test.png",
      },
    ];

    const result = convertAttachmentsToFileParts(attachments);

    expect(result).toHaveLength(1);
    expect(result[0].type).toBe("file");
    expect(result[0].url).toBe("https://example.com/test.png");
    expect(result[0].mediaType).toBe("image/png");
    expect(result[0].filename).toBe("test.png");
  });

  it("uses storageId when available", () => {
    const storageId = "abc123def456ghi789jkl012mno345pq";
    const attachments: Attachment[] = [
      {
        name: "test.png",
        contentType: "image/png",
        url: "https://example.com/test.png",
        storageId,
      },
    ];

    const result = convertAttachmentsToFileParts(attachments);

    expect(result[0].url).toBe(storageId);
  });

  it("uses default content type when not provided", () => {
    const attachments: Attachment[] = [
      {
        name: "test.bin",
        url: "https://example.com/test.bin",
      },
    ];

    const result = convertAttachmentsToFileParts(attachments);

    expect(result[0].mediaType).toBe("application/octet-stream");
  });

  it("handles empty attachments array", () => {
    const result = convertAttachmentsToFileParts([]);

    expect(result).toStrictEqual([]);
  });
});

describe(extractReasoningFromResponse, () => {
  it("returns undefined for empty parts", () => {
    expect(extractReasoningFromResponse([])).toBeUndefined();
  });

  it("returns undefined when no reasoning parts exist", () => {
    const parts = [{ type: "text" as const, text: "Hello" }];

    expect(extractReasoningFromResponse(parts)).toBeUndefined();
  });

  it("extracts reasoning text from reasoning parts", () => {
    const parts = [
      { type: "text" as const, text: "Hello" },
      { type: "reasoning" as const, text: "Let me think about this..." },
    ];

    const result = extractReasoningFromResponse(parts);

    expect(result).toBe("Let me think about this...");
  });

  it("joins multiple reasoning parts with newlines", () => {
    const parts = [
      { type: "reasoning" as const, text: "First thought" },
      { type: "reasoning" as const, text: "Second thought" },
    ];

    const result = extractReasoningFromResponse(parts);

    expect(result).toBe("First thought\nSecond thought");
  });
});

describe(extractReasoningFromParts, () => {
  it("returns undefined for undefined parts", () => {
    expect(extractReasoningFromParts()).toBeUndefined();
  });

  it("returns undefined for empty parts", () => {
    expect(extractReasoningFromParts([])).toBeUndefined();
  });

  it("returns undefined when no reasoning parts exist", () => {
    const parts = [{ type: "text" as const, text: "Hello" }];

    expect(extractReasoningFromParts(parts)).toBeUndefined();
  });

  it("returns first reasoning part text", () => {
    const parts = [
      { type: "reasoning" as const, text: "First thought" },
      { type: "reasoning" as const, text: "Second thought" },
    ];

    const result = extractReasoningFromParts(parts);

    expect(result).toBe("First thought");
  });
});

describe(createPartsFromAIResponse, () => {
  it("creates parts with text content", () => {
    const result = createPartsFromAIResponse("Hello world");

    expect(result).toHaveLength(1);
    expect(result[0]).toStrictEqual({ type: "text", text: "Hello world" });
  });

  it("adds reasoning part when provided", () => {
    const result = createPartsFromAIResponse("Hello", "Thinking...");

    expect(result).toHaveLength(2);
    expect(result[1]).toStrictEqual({ type: "reasoning", text: "Thinking..." });
  });

  it("adds tool invocation parts", () => {
    const toolInvocations = [
      {
        toolCallId: "call-1",
        toolName: "web_search",
        args: { query: "test" },
        result: { results: [] },
        state: "result" as const,
      },
    ];

    const result = createPartsFromAIResponse(
      "Result",
      undefined,
      toolInvocations
    );

    expect(result).toHaveLength(2);
    expect(result[1].type).toBe("tool-web_search");
  });

  it("handles multiple tool invocations", () => {
    const toolInvocations = [
      {
        toolCallId: "call-1",
        toolName: "search",
        state: "result" as const,
      },
      {
        toolCallId: "call-2",
        toolName: "calculator",
        state: "result" as const,
      },
    ];

    const result = createPartsFromAIResponse(
      "Result",
      undefined,
      toolInvocations
    );

    expect(result).toHaveLength(3);
  });

  it("handles empty tool invocations array", () => {
    const result = createPartsFromAIResponse("Hello", undefined, []);

    expect(result).toHaveLength(1);
  });

  it("handles undefined tool invocations", () => {
    const result = createPartsFromAIResponse("Hello");

    expect(result).toHaveLength(1);
  });
});
