import { createAnthropic } from "@ai-sdk/anthropic";
import { createGateway } from "@ai-sdk/gateway";
import { createOpenAI } from "@ai-sdk/openai";
import { createOpenRouter } from "@openrouter/ai-sdk-provider";
import {
  convertToModelMessages,
  generateText,
  readUIMessageStream,
  simulateReadableStream,
  streamText,
  toUIMessageStream,
} from "ai";
import { MockLanguageModelV4 } from "ai/test";
import { describe, expect, it, vi } from "vitest";

import { parseChatMessages } from "@/lib/ai-sdk-utils";
import { INTERACTIVE_PROMPTS } from "@/lib/config/suggestions";
import {
  interactiveAnswerSchema,
  streamingAnswer,
} from "@/lib/interactive-answer/schema";
import { messageText } from "@/lib/interactive-answer/text";
import { compactMessagePartsForStorage } from "@/lib/message-parts-storage";
import { getOpenRouterReasoningOptions } from "@/lib/model-utils";

import { chatToolOptions, createRenderUITool } from "../render-ui";

const billPrompt =
  "Make a bill splitter with sliders for the tip and group size";
const question = (text: string) => ({
  id: "question",
  role: "user" as const,
  parts: [{ type: "text" as const, text }],
});

const calculator = {
  title: "Split the bill",
  summary: "At £80 plus a 15% tip, four people pay £23 each.",
  setup: "const [people, setPeople] = useState(4)",
  view: [
    "<slider label='People' min={1} max={12} step={1} value={people} onChange={setPeople}/>",
    "<value label='Each'>£{(92/people).toFixed(2)}</value>",
  ],
};

const replay = async (messages: unknown[], toolModelId?: string) => {
  const parsed = await parseChatMessages(messages, toolModelId);
  if (!parsed) {
    throw new Error("Valid private history was rejected");
  }
  return await convertToModelMessages(parsed);
};

const modelId = "gpt-6-astra";
const displayed = {
  type: "tool-render_ui",
  toolCallId: "call_bill",
  input: calculator,
  state: "output-available",
  output: "Displayed",
};
const summary = `${calculator.title}\n${calculator.summary}`;
const storedItem = (type: "reasoning" | "text", itemId: string) => ({
  type,
  text: "Estimate",
  providerMetadata: { openai: { itemId } },
});

// Capture the Responses payload after the adapter turns stored IDs into references.
const followUp = async (call: object) => {
  let body: unknown;
  const openai = createOpenAI({
    apiKey: "test",
    fetch: async (url, init) => {
      body = await new Request(url, init).json();
      return Response.json({ output: [] });
    },
  });
  const parts = [
    storedItem("reasoning", "rs_previous"),
    storedItem("text", "msg_previous"),
    { type: "step-start" },
    storedItem("reasoning", "rs_bill"),
    {
      type: displayed.type,
      toolCallId: displayed.toolCallId,
      input: calculator,
      toolMetadata: { modelId },
      ...call,
    },
  ];
  // Message metadata may have been refreshed independently of the parts.
  const reply = {
    id: "reply",
    role: "assistant",
    metadata: { modelId },
    parts,
  };
  const edit = { type: "text", text: "Add a tip slider" };
  const messages = await replay(
    [reply, { id: "edit", role: "user", parts: [edit] }],
    modelId
  );
  await generateText({
    model: openai.responses(modelId),
    messages,
    maxRetries: 0,
  });
  return body;
};

describe("Interactive answers", () => {
  it.each(INTERACTIVE_PROMPTS)(
    "requires a single view for %s",
    async (prompt) => {
      let request: unknown;
      const openai = createOpenAI({
        apiKey: "test",
        fetch: async (url, init) => {
          request = await new Request(url, init).json();
          return Response.json({
            output: [
              {
                type: "function_call",
                id: "fc_1",
                call_id: "call",
                name: "render_ui",
                arguments: JSON.stringify(calculator),
              },
            ],
          });
        },
      });
      const tool = createRenderUITool("gpt-6-luna");
      const result = await generateText({
        prompt,
        ...chatToolOptions(
          openai.responses("gpt-6-luna"),
          "System",
          { render_ui: tool, search: tool },
          question(prompt)
        ),
      });
      expect(request).toMatchObject({
        tool_choice: { type: "function", name: "render_ui" },
        tools: [{ name: "render_ui" }],
      });
      expect(result.steps).toHaveLength(1);
    }
  );

  it.each([
    ["claude-sonnet-4-5-20250929", undefined, undefined, "tool"],
    ["claude-haiku-4-5-20251001", "none", "disabled", "tool"],
    ["claude-opus-4-5-20251101", "none", "disabled", "tool"],
    ["claude-sonnet-4-5-20250929", "high", "enabled", "auto"],
    ["claude-sonnet-5-5", "high", "adaptive", "auto"],
    ["claude-haiku-5-5", "high", "adaptive", "tool"],
  ] as const)(
    "sends the supported tool choice for %s at reasoning effort %s",
    async (id, reasoning, thinking, choice) => {
      const text = "Here’s your bill splitter.";
      const call = {
        type: "tool_use",
        id: "call_bill",
        name: "render_ui",
        input: calculator,
      };
      const capture = vi.fn<typeof fetch>().mockResolvedValue(
        Response.json({
          id: "msg_1",
          type: "message",
          role: "assistant",
          model: id,
          content: choice === "tool" ? [call] : [{ type: "text", text }],
          stop_reason: choice === "tool" ? "tool_use" : "end_turn",
          usage: { input_tokens: 12, output_tokens: 6 },
        })
      );
      const anthropic = createAnthropic({ apiKey: "test", fetch: capture });
      const result = await generateText({
        prompt: billPrompt,
        ...chatToolOptions(
          anthropic(id),
          "System",
          { render_ui: createRenderUITool(id) },
          question(billPrompt),
          reasoning
        ),
      });
      expect(result.toolResults[0]?.output ?? result.text).toBe(
        choice === "tool" ? "Displayed" : text
      );
      expect(capture).toHaveBeenCalledOnce();
      await expect(
        new Request(...capture.mock.calls[0]).json()
      ).resolves.toMatchObject({
        ...(thinking === undefined ? {} : { thinking: { type: thinking } }),
        tool_choice:
          choice === "tool"
            ? { type: choice, name: "render_ui" }
            : { type: choice },
        tools: [{ name: "render_ui" }],
      });
    }
  );

  it.each(["deepseek/deepseek-v4-pro", "qwen/qwen3.8-max"])(
    "requests only render_ui and preserves high reasoning on %s",
    async (id) => {
      const gateway = id === "deepseek/deepseek-v4-pro";
      const reply = gateway
        ? {
            content: [],
            usage: { inputTokens: { total: 1 }, outputTokens: { total: 1 } },
            finishReason: { unified: "stop" },
          }
        : {
            choices: [
              {
                index: 0,
                message: { role: "assistant", content: "" },
                finish_reason: "stop",
              },
            ],
          };
      const capture = vi
        .fn<typeof fetch>()
        .mockResolvedValue(Response.json(reply));
      const settings = { apiKey: "test", fetch: capture };
      const model = gateway
        ? createGateway(settings)(id)
        : createOpenRouter(settings)(id);
      const tool = createRenderUITool(id);
      await generateText({
        prompt: billPrompt,
        ...chatToolOptions(
          model,
          "System",
          { render_ui: tool, search: tool },
          question(billPrompt),
          "high"
        ),
        providerOptions: {
          openrouter: getOpenRouterReasoningOptions(id, "high"),
        },
      });
      const request: unknown = await new Request(
        ...capture.mock.calls[0]
      ).json();
      expect(request).toMatchObject(
        gateway
          ? {
              reasoning: "high",
              toolChoice: { type: "auto" },
              tools: [{ name: "render_ui" }],
            }
          : {
              reasoning: { enabled: true, effort: "high" },
              tool_choice: "auto",
              tools: [{ function: { name: "render_ui" } }],
            }
      );
      expect(JSON.stringify(request)).toContain("Call render_ui exactly once");
    }
  );

  it("leaves edited prompts and non-interactive models free to answer in text", () => {
    const model = new MockLanguageModelV4({ provider: "openai.responses" });
    const tools = { render_ui: createRenderUITool(modelId) };
    const normal = chatToolOptions(
      model,
      "System",
      tools,
      question(`${billPrompt}, as Python code only`)
    );
    expect(normal.toolChoice).toBeUndefined();
    expect(normal.instructions).toContain("render_ui");
    const unsupported = chatToolOptions(
      model,
      "System",
      {},
      question(billPrompt)
    );
    expect(unsupported.toolChoice).toBeUndefined();
    expect(unsupported.instructions).toBe("System");
    expect(
      chatToolOptions(model, "System", tools, {
        ...question(billPrompt),
        role: "assistant",
      }).toolChoice
    ).toBeUndefined();
  });

  it("stores the program with its origin and sends only a summary to text-only models", async () => {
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
      prompt: billPrompt,
      ...chatToolOptions(
        model,
        "System",
        { render_ui: createRenderUITool(modelId) },
        question(billPrompt)
      ),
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
      toolMetadata: { modelId },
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

  it("keeps the original call and reasoning paired for edits by the same model", async () => {
    const body = await followUp(displayed);
    expect(body).toMatchObject({
      input: [
        { type: "item_reference", id: "rs_previous" },
        { type: "item_reference", id: "msg_previous" },
        { type: "item_reference", id: "rs_bill" },
        {
          type: "function_call",
          call_id: "call_bill",
          name: "render_ui",
          arguments: JSON.stringify(calculator),
        },
        {
          type: "function_call_output",
          call_id: "call_bill",
          output: "Displayed",
        },
        { role: "user" },
      ],
    });
  });

  it.each([
    { ...displayed, toolMetadata: { modelId: "another-model" } },
    { state: "output-error", errorText: "private failure" },
    { state: "input-streaming" },
    { state: "input-available" },
  ])(
    "removes only the affected step's reasoning when replacing $state",
    async (call) => {
      const body = await followUp(call);
      expect(body).toMatchObject({
        input: [
          { type: "item_reference", id: "rs_previous" },
          { type: "item_reference", id: "msg_previous" },
          ...(call.state.startsWith("output-")
            ? [{ role: "assistant", content: summary }]
            : []),
          { role: "user" },
        ],
      });
      expect(JSON.stringify(body)).not.toContain(calculator.setup);
    }
  );

  it("keeps a failed view's visible summary in copies and follow-ups", async () => {
    const failed = {
      type: "tool-render_ui" as const,
      toolCallId: "bill",
      state: "output-error" as const,
      input: { ...calculator, view: [] },
      errorText: "private error",
    };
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

  it.each(["openrouter/free", undefined])(
    "does not replay a program from a routed or unknown origin (%s)",
    async (origin) => {
      const target = origin ?? modelId;
      const toolMetadata =
        origin === undefined ? undefined : { modelId: origin };
      const parts = [{ ...displayed, toolMetadata }];
      const prior = {
        id: "reply",
        role: "assistant",
        metadata: { modelId: target },
        parts,
      };
      const history = await replay([prior], target);
      expect(history).toMatchObject([
        { role: "assistant", content: [{ type: "text", text: summary }] },
      ]);
    }
  );

  it("omits an unexpanded parallel wrapper and reasoning from an interrupted step", async () => {
    const wrapper = {
      type: "tool-parallel",
      toolCallId: "batch",
      state: "output-error",
      input: {
        tool_uses: [
          { recipient_name: "functions.render_ui", parameters: calculator },
        ],
      },
      errorText: "Unknown tool",
    };
    const parts = [
      storedItem("reasoning", "rs_batch"),
      wrapper,
      { type: "step-start" },
      storedItem("reasoning", "rs_stopped"),
    ];
    await expect(
      replay([{ id: "reply", role: "assistant", parts }])
    ).resolves.toStrictEqual([]);
  });

  it("keeps a sibling search result without replaying the original batch arguments", async () => {
    const input = { query: "tip" };
    const metadata = {
      openai: {
        parallelToolCall: {
          toolCallId: "batch",
          count: 2,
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
    } as const;
    expect(messageText([answer, { ...answer, toolName: "search" }])).toBe(
      summary
    );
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
          { type: "text", text: summary },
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
      {
        id: "reply",
        role: "assistant",
        parts: [storedItem("reasoning", "rs_batch"), search],
      },
    ]);
    expect(partial?.[0]?.parts).toMatchObject([{ type: "tool-search", input }]);
    expect(JSON.stringify(partial)).not.toContain("render_ui");
  });

  it.each([
    ["batch_1", "batch_0", true],
    ["batch_0", "batch_1", true],
    ["batch_0", "batch_0", false],
    ["batch_1", "other_0", false],
  ] as const)(
    "checks parallel calls %s and %s by ID, even with late metadata",
    async (first, second, complete) => {
      const search = {
        type: "tool-search",
        state: "output-available",
        input: { query: "tip" },
        output: "15%",
      };
      const reasoning = storedItem("reasoning", "rs_batch");
      const parts = [
        reasoning,
        { ...search, toolCallId: first },
        {
          ...search,
          toolCallId: second,
          resultProviderMetadata: {
            openai: { parallelToolCall: { toolCallId: "batch", count: 2 } },
          },
        },
      ];
      const history = await parseChatMessages([
        { id: "reply", role: "assistant", parts },
      ]);
      expect(history?.[0]?.parts).toMatchObject([
        ...(complete ? [reasoning] : []),
        { toolCallId: first },
        { toolCallId: second },
      ]);
    }
  );

  it("can continue a chat after the user stops a tool call", async () => {
    const history = await replay([
      {
        id: "stopped",
        role: "assistant",
        parts: [
          { type: "text", text: "Here is my estimate." },
          {
            type: "tool-search",
            toolCallId: "pending",
            state: "input-available",
            input: { query: "tip" },
          },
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
