import { getToolName, isToolUIPart } from "ai";
import type {
  DynamicToolUIPart,
  ProviderMetadata,
  ToolUIPart,
  UIMessage,
} from "ai";

import { summaryTextSchema } from "./schema";

export const isPlainAnswer = (part: object) =>
  "format" in part && part.format === "plain";

// The private chat still displays a valid summary if rendering failed.
const visibleAnswer = (part: ToolUIPart | DynamicToolUIPart) =>
  part.state === "output-error" ||
  (part.state === "output-available" && part.output === "Displayed")
    ? summaryTextSchema.safeParse(part.input).data
    : undefined;

/** Copies and history use the same text as the conversation. */
export const messageText = (parts: UIMessage["parts"]): string => {
  let text = "";
  let afterAnswer = false;
  for (const part of parts) {
    const visible = part.type === "tool-render_ui" ? visibleAnswer(part) : part;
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

// A sibling tool can carry the entire batch, even when streaming stopped
// before render_ui arrived. Replay individual calls with their other metadata.
const withoutBatch = (metadata: ProviderMetadata): ProviderMetadata =>
  Object.fromEntries(
    Object.entries(metadata).map(
      ([provider, { parallelToolCall: _batch, ...rest }]) => [provider, rest]
    )
  );

/** Private storage keeps the program. Later models receive only its visible text. */
export const forModelHistory = (message: UIMessage): UIMessage => {
  if (message.role !== "assistant") {
    return message;
  }
  const parts: UIMessage["parts"] = [];
  for (const part of message.parts) {
    if (!isToolUIPart(part)) {
      parts.push(part);
    } else if (getToolName(part) === "render_ui") {
      const summary = visibleAnswer(part);
      if (summary) {
        parts.push(summary);
      }
    } else {
      const tool = { ...part };
      if (tool.callProviderMetadata) {
        tool.callProviderMetadata = withoutBatch(tool.callProviderMetadata);
      }
      if ("resultProviderMetadata" in tool && tool.resultProviderMetadata) {
        tool.resultProviderMetadata = withoutBatch(tool.resultProviderMetadata);
      }
      parts.push(tool);
    }
  }
  return { ...message, parts };
};
