import type { DynamicToolUIPart, ToolUIPart } from "ai";
import { z } from "zod";

// The model writes JSX strings, so the tool schema can't describe their contents.
export const viewLimits = {
  minChartPoints: 2,
  maxChartPoints: 64,
  label: 160,
  unit: 20,
  strokeWidth: 30,
  elements: 256,
  depth: 12,
} as const;

export const answerSummarySchema = z.object({
  title: z.string().trim().min(1).max(120),
  summary: z
    .string()
    .trim()
    .min(1)
    .max(1000)
    .describe(
      "A useful standalone plain-text answer, including the key result at the initial settings. Shown with the interface and used when copying or sharing."
    ),
});

const viewEntry = z.string().trim().max(4000);
const maxEntries = 24;

export const interactiveAnswerSchema = answerSummarySchema
  .extend({
    setup: z
      .string()
      .max(6000)
      .describe(
        "Local JavaScript declarations with useState, or an empty string. No imports or return statement."
      ),
    view: z
      .array(viewEntry.min(1))
      .min(1)
      .max(maxEntries)
      .describe(
        "Ordered JSX expressions sharing setup. One complete element per string, so earlier controls work while later elements stream."
      ),
  })
  .strict()
  .refine(
    ({ setup, view }) => setup.length + view.join("").length <= 16_000,
    "Keep the entire UI under 16,000 characters."
  );

type InteractiveAnswer = z.infer<typeof interactiveAnswerSchema>;
export type AnswerProgram = Pick<InteractiveAnswer, "setup" | "view">;

const partialAnswerSchema = answerSummarySchema.extend({
  setup: interactiveAnswerSchema.shape.setup,
  view: z.array(viewEntry).max(maxEntries),
});

// The SDK repairs partial JSON, so even an unfinished JSX string can look
// complete. Once the next entry starts, its predecessor is safe to compile.
export const streamingAnswer = (input: unknown) => {
  // If the model writes setup after view, setup itself may still be a
  // repaired prefix. Only compile while the last field being written is view.
  const partial =
    input !== null &&
    typeof input === "object" &&
    Object.keys(input).at(-1) === "view"
      ? partialAnswerSchema.safeParse(input)
      : null;
  return partial?.success === true
    ? interactiveAnswerSchema.safeParse({
        ...partial.data,
        view: partial.data.view.slice(0, -1),
      }).data
    : undefined;
};

export const wasDisplayed = (part: ToolUIPart | DynamicToolUIPart) =>
  part.state === "output-available" &&
  part.preliminary !== true &&
  part.output === "Displayed";

// A saved tool result can have a readable summary but no runnable program.
export const answerProgram = (
  part: ToolUIPart | DynamicToolUIPart,
  streaming = false
) => {
  if (streaming && part.state === "input-streaming") {
    return streamingAnswer(part.input);
  }
  return wasDisplayed(part) || (streaming && part.state === "input-available")
    ? interactiveAnswerSchema.safeParse(part.input).data
    : undefined;
};

// Keep literal text literal, including Markdown image and link syntax.
export const summaryTextSchema = answerSummarySchema.transform(
  ({ title, summary }) =>
    ({ type: "text", format: "plain", text: `${title}\n${summary}` }) as const
);

// Public shares only include completed results, never rejected input or metadata.
const displayedAnswerSchema = z.object({
  type: z.literal("tool-render_ui"),
  state: z.literal("output-available"),
  input: summaryTextSchema,
  output: z.literal("Displayed"),
});

export const plainAnswerPart = (part: unknown) =>
  displayedAnswerSchema.safeParse(part).data?.input;
