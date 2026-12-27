import type { ToolUIPart, UIMessage } from "ai";

import { plainAnswerPart, summaryTextSchema } from "./schema";

export const isPlainAnswer = (part: object) =>
  "format" in part && part.format === "plain";

// The private chat still displays a valid summary if rendering failed.
const visibleAnswer = (part: ToolUIPart) =>
  part.state === "output-error"
    ? summaryTextSchema.safeParse(part.input).data
    : plainAnswerPart(part);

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

/** Preserve the source for follow-ups, or give a text-only model the visible summary.
 * An interrupted tool call cannot be replayed without its result. */
export const answerHistory = (messages: UIMessage[], supportsTools: boolean) =>
  messages.map((message) => {
    if (
      message.role !== "assistant" ||
      !message.parts.some((part) => part.type === "tool-render_ui")
    ) {
      return message;
    }
    const parts: UIMessage["parts"] = [];
    for (const part of message.parts) {
      if (part.type !== "tool-render_ui") {
        parts.push(part);
      } else if (
        supportsTools &&
        (part.state === "output-available" || part.state === "output-error")
      ) {
        parts.push(part);
      } else {
        const plain = visibleAnswer(part);
        if (plain) {
          parts.push(plain);
        }
      }
    }
    return { ...message, parts };
  });
