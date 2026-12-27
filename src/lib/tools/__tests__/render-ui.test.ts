import {
  convertToModelMessages,
  readUIMessageStream,
  simulateReadableStream,
  streamText,
  toUIMessageStream,
} from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it } from "vitest";

import { parseChatMessages } from "@/lib/ai-sdk-utils";
import {
  interactiveAnswerSchema,
  streamingAnswer,
} from "@/lib/interactive-answer/schema";
import { messageText } from "@/lib/interactive-answer/text";
import { compactMessagePartsForStorage } from "@/lib/message-parts-storage";

import { renderUITool } from "../render-ui";

const calculator = {
  title: "Split the bill",
  summary: "At £80 plus a 15% tip, four people pay £23 each.",
  setup: "const [people, setPeople] = useState(4)",
  view: [
    "<slider label='People' min={1} max={12} step={1} value={people} onChange={setPeople}/>",
    "<value label='Each'>£{(92/people).toFixed(2)}</value>",
  ],
};

const replay = async (messages: unknown[]) => {
  const parsed = await parseChatMessages(messages);
  if (!parsed) {
    throw new Error("Valid private history was rejected");
  }
  return await convertToModelMessages(parsed);
};

describe("Interactive answers", () => {
  it("stores the complete program but only sends its visible summary on later turns", async () => {
    const input = JSON.stringify(calculator);
    const split = input.indexOf("<value") + 4;
    const model = new MockLanguageModelV4({
      doStream: {
        stream: simulateReadableStream({
          chunks: [
            { type: "tool-input-start", id: "call", toolName: "render_ui" },
            {
              type: "tool-input-delta",
              id: "call",
              delta: input.slice(0, split),
            },
            { type: "tool-input-delta", id: "call", delta: input.slice(split) },
            { type: "tool-input-end", id: "call" },
            {
              type: "tool-call",
              toolName: "render_ui",
              toolCallId: "call",
              input,
            },
            {
              type: "finish",
              finishReason: { unified: "tool-calls", raw: undefined },
              usage: {
                inputTokens: {
                  total: 3,
                  noCache: 3,
                  cacheRead: 0,
                  cacheWrite: 0,
                },
                outputTokens: { total: 20, text: 20, reasoning: 0 },
              },
            },
          ],
        }),
      },
    });
    const result = streamText({
      model,
      prompt: "Make an adjustable bill splitter",
      tools: { render_ui: renderUITool },
    });
    const snapshots = await Array.fromAsync(
      readUIMessageStream({
        stream: toUIMessageStream({ stream: result.stream }),
        terminateOnError: true,
      })
    );
    expect(
      snapshots.some(({ parts }) =>
        parts.some(
          (part) =>
            part.type === "tool-render_ui" &&
            part.state === "input-streaming" &&
            streamingAnswer(part.input)?.view[0] === calculator.view[0]
        )
      )
    ).toBeTruthy();
    const parts = snapshots.at(-1)?.parts ?? [];
    const stored = compactMessagePartsForStorage(parts, messageText(parts));
    const history = await replay([
      { id: "reply", role: "assistant", parts: stored },
    ]);
    expect(stored.at(-1)).toMatchObject({
      type: "tool-render_ui",
      state: "output-available",
      input: calculator,
      output: "Displayed",
    });
    expect(
      messageText([
        { type: "text", text: "Before" },
        ...parts,
        { type: "text", text: "After" },
      ])
    ).toBe(
      "Before\n\nSplit the bill\nAt £80 plus a 15% tip, four people pay £23 each.\n\nAfter"
    );
    expect(history).toMatchObject([
      {
        role: "assistant",
        content: [{ type: "text", text: messageText(parts) }],
      },
    ]);
    expect(JSON.stringify(history)).not.toContain(calculator.setup);
  });

  it("keeps a failed view's visible summary in copies and follow-ups", async () => {
    const failed = {
      type: "tool-render_ui" as const,
      toolCallId: "bill",
      state: "output-error" as const,
      input: { ...calculator, view: [] },
      errorText: "private error",
    };
    const summary = `${calculator.title}\n${calculator.summary}`;
    expect(messageText([failed])).toBe(summary);
    expect(messageText([{ ...failed, input: { title: "Incomplete" } }])).toBe(
      ""
    );
    const history = await replay([
      { id: "reply", role: "assistant", parts: [failed] },
    ]);
    expect(history).toMatchObject([
      { role: "assistant", content: [{ type: "text", text: summary }] },
    ]);
    expect(JSON.stringify(history)).not.toContain("private error");
  });

  it("keeps a sibling search result without replaying the original batch arguments", async () => {
    const input = { query: "tip" };
    const metadata = {
      openai: {
        parallelToolCall: {
          input: JSON.stringify({
            tool_uses: [
              { recipient_name: "functions.search", parameters: input },
              { recipient_name: "functions.render_ui", parameters: calculator },
            ],
          }),
        },
      },
      google: { thoughtSignature: "preserve" },
    };
    const search = {
      type: "tool-search",
      toolCallId: "batch_0",
      state: "output-available",
      input,
      output: "15%",
      callProviderMetadata: metadata,
      resultProviderMetadata: metadata,
    };
    const answer = {
      type: "dynamic-tool",
      toolName: "render_ui",
      toolCallId: "batch_1",
      state: "output-available",
      input: calculator,
      output: "Displayed",
    };
    const history = await replay([
      { id: "reply", role: "assistant", parts: [search, answer] },
    ]);
    expect(history).toMatchObject([
      {
        role: "assistant",
        content: [
          {
            type: "tool-call",
            toolName: "search",
            input,
            providerOptions: { google: metadata.google },
          },
          { type: "text", text: `${calculator.title}\n${calculator.summary}` },
        ],
      },
      {
        role: "tool",
        content: [
          {
            type: "tool-result",
            toolName: "search",
            output: { type: "text", value: "15%" },
          },
        ],
      },
    ]);
    expect(JSON.stringify(history)).not.toContain("render_ui");
    // A stopped stream can save the first call without its later siblings.
    const partial = await parseChatMessages([
      { id: "reply", role: "assistant", parts: [search] },
    ]);
    expect(partial?.[0]?.parts).toHaveLength(1);
    expect(JSON.stringify(partial)).not.toContain("render_ui");
  });

  it("can continue a chat after the user stops a tool call", async () => {
    const history = await replay([
      {
        id: "stopped",
        role: "assistant",
        parts: [
          { type: "text", text: "Here is my estimate." },
          {
            type: "tool-render_ui",
            toolCallId: "call",
            state: "input-available",
            input: calculator,
          },
        ],
      },
      {
        id: "next",
        role: "user",
        parts: [{ type: "text", text: "Continue" }],
      },
    ]);
    expect(history).toMatchObject([
      {
        role: "assistant",
        content: [{ type: "text", text: "Here is my estimate." }],
      },
      { role: "user", content: [{ type: "text", text: "Continue" }] },
    ]);
  });

  it("does not execute an unfinished JSX string repaired by streaming JSON", () => {
    expect(streamingAnswer({ ...calculator, view: ["<slid"] })).toBeUndefined();
    expect(
      streamingAnswer({ ...calculator, view: [calculator.view[0], "<val"] })
        ?.view
    ).toStrictEqual([calculator.view[0]]);
  });

  it("limits the program size and requires a useful text alternative", () => {
    for (const invalid of [
      { ...calculator, title: "" },
      { ...calculator, summary: "  " },
      { ...calculator, view: [] },
      { ...calculator, setup: "x".repeat(6001) },
      { ...calculator, view: Array.from({ length: 25 }, () => "<box/>") },
      {
        ...calculator,
        view: Array.from({ length: 6 }, () => "a".repeat(3000)),
      },
      { ...calculator, script: "unexpected" },
    ]) {
      expect(interactiveAnswerSchema.safeParse(invalid).success).toBeFalsy();
    }
  });
});
