import { getToolName, isToolUIPart } from "ai";
import type {
  DynamicToolUIPart,
  ProviderMetadata,
  ToolUIPart,
  UIMessage,
} from "ai";
import { z } from "zod";

import { interactiveAnswerSchema, summaryTextSchema } from "./schema";

export const isPlainAnswer = (part: object) =>
  "format" in part && part.format === "plain";

const wasDisplayed = (part: ToolUIPart | DynamicToolUIPart) =>
  part.state === "output-available" && part.output === "Displayed";

// The private chat still displays a valid summary if rendering failed.
const visibleAnswer = (part: ToolUIPart | DynamicToolUIPart) =>
  part.state === "output-error" || wasDisplayed(part)
    ? summaryTextSchema.safeParse(part.input).data
    : undefined;

/** Copies and history use the same text as the conversation. */
export const messageText = (parts: UIMessage["parts"]): string => {
  let text = "";
  let afterAnswer = false;
  for (const part of parts) {
    const visible =
      isToolUIPart(part) && getToolName(part) === "render_ui"
        ? visibleAnswer(part)
        : part;
    if (visible?.type !== "text" || visible.text === "") {
      continue;
    }
    const isAnswer = isPlainAnswer(visible);
    if (text && (afterAnswer || isAnswer)) {
      text += "\n\n";
    }
    text += visible.text;
    afterAnswer = isAnswer;
  }
  return text;
};

const batchSchema = z.object({
  toolCallId: z.string().min(1),
  count: z.int().positive(),
});

// OpenAI numbers the children of a parallel call, but they can arrive in any order.
const hasAllChildren = (
  step: UIMessage["parts"],
  batches: ReadonlyMap<string, number>
) => {
  if (batches.size === 0) {
    return true;
  }
  const tools = step.filter(isToolUIPart);
  const ids = new Set(tools.map((tool) => tool.toolCallId));
  if (ids.size !== tools.length) {
    return false;
  }
  for (const [id, count] of batches) {
    if (count > ids.size) {
      return false;
    }
    for (let index = 0; index < count; index += 1) {
      if (!ids.delete(`${id}_${index}`)) {
        return false;
      }
    }
  }
  return true;
};

const canReplayView = (
  part: ToolUIPart | DynamicToolUIPart,
  toolModelId?: string
) =>
  toolModelId !== undefined &&
  part.toolMetadata?.modelId === toolModelId &&
  wasDisplayed(part) &&
  interactiveAnswerSchema.safeParse(part.input).success;

const historyStep = (step: UIMessage["parts"], toolModelId?: string) => {
  let replacedCall = false;
  const batches = new Map<string, number>();
  // Even an interrupted batch can include the view in a sibling's metadata.
  // Replay individual calls without the original wrapper.
  const withoutBatch = (metadata: ProviderMetadata): ProviderMetadata => {
    const clean = { ...metadata };
    for (const [provider, details] of Object.entries(metadata)) {
      const { parallelToolCall, ...rest } = details;
      if (parallelToolCall === undefined) {
        continue;
      }
      clean[provider] = rest;
      const batch = batchSchema.safeParse(parallelToolCall).data;
      if (!batch) {
        replacedCall = true;
        continue;
      }
      const count = batches.get(batch.toolCallId);
      replacedCall ||= count !== undefined && count !== batch.count;
      batches.set(batch.toolCallId, batch.count);
    }
    return clean;
  };

  const parts: UIMessage["parts"] = [];
  for (const part of step) {
    if (!isToolUIPart(part)) {
      parts.push(part);
      continue;
    }
    const name = getToolName(part);
    // Failed OpenAI wrappers can hold every child's raw input. A stopped
    // sibling without a result also makes the next SDK request invalid.
    if (
      name === "parallel" ||
      part.state === "input-streaming" ||
      part.state === "input-available" ||
      (part.state === "output-available" && part.preliminary === true)
    ) {
      replacedCall = true;
      continue;
    }
    if (name === "render_ui" && !canReplayView(part, toolModelId)) {
      replacedCall = true;
      const summary = visibleAnswer(part);
      if (summary) {
        parts.push(summary);
      }
      continue;
    }
    const tool = { ...part };
    if (tool.callProviderMetadata) {
      tool.callProviderMetadata = withoutBatch(tool.callProviderMetadata);
    }
    if ("resultProviderMetadata" in tool && tool.resultProviderMetadata) {
      tool.resultProviderMetadata = withoutBatch(tool.resultProviderMetadata);
    }
    parts.push(tool);
  }
  // A stream can stop after reasoning but before the call even starts.
  const hasOutput = parts.some(
    (part) => part.type === "text" || isToolUIPart(part)
  );
  return replacedCall || !hasOutput || !hasAllChildren(step, batches)
    ? parts.filter(
        ({ type }) => type !== "reasoning" && type !== "reasoning-file"
      )
    : parts;
};

/** Only the tool-capable model that created a view can use its program for edits. */
export const forModelHistory = (
  message: UIMessage,
  toolModelId?: string
): UIMessage => {
  if (message.role !== "assistant") {
    return message;
  }
  // The free router can choose a different model on every turn.
  const target = toolModelId === "openrouter/free" ? undefined : toolModelId;
  let step: UIMessage["parts"] = [];
  const steps = [step];
  for (const part of message.parts) {
    if (part.type === "step-start" || part.type === "steering-message") {
      step = [];
      steps.push(step);
    }
    step.push(part);
  }
  return {
    ...message,
    parts: steps.flatMap((group) => historyStep(group, target)),
  };
};
