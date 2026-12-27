import { anthropicModelCapabilities } from "@ai-sdk/anthropic";
import { isStepCount, tool } from "ai";
import type { LanguageModel, ToolSet, UIMessage } from "ai";

import { isInteractiveStarter } from "../config/suggestions";
import {
  interactiveAnswerSchema,
  viewLimits,
} from "../interactive-answer/schema";

const interactiveInstructions = `When asked to make or update an interactive answer, such as a calculator with sliders, an adjustable chart or a quiz, call render_ui directly. It displays the answer in this chat without an integration. Never say a view is present unless you have called render_ui. For source code or text-only requests, answer in text.`;

const canRequireTool = (model: LanguageModel) => {
  if (typeof model === "string") {
    return false;
  }
  if (model.provider === "anthropic.messages") {
    // Manual thinking and some adaptive models downgrade forced calls to auto.
    // The SDK still throws if the original choice was required and no call arrives.
    const capabilities = anthropicModelCapabilities(model.modelId)?.endpoints
      .messages.capabilities;
    return (
      capabilities?.tools.forcedChoice === true &&
      capabilities.reasoning.adaptive
    );
  }
  // Routed models can reject named tool choice, e.g. DeepSeek with thinking on.
  return (
    model.provider === "openai.responses" ||
    model.provider === "google.generative-ai" ||
    model.provider === "mistral.chat"
  );
};

export const chatToolOptions = (
  model: LanguageModel,
  instructions: string,
  tools: ToolSet,
  message: UIMessage | undefined
) => {
  const canRender = tools.render_ui !== undefined;
  const interactiveOnly = canRender && isInteractiveStarter(message);
  const guidance = interactiveOnly
    ? "Call render_ui exactly once to build the requested interactive answer in this chat. Include the working controls and omit any separate text response."
    : interactiveInstructions;
  return {
    model,
    instructions: canRender ? `${instructions}\n\n${guidance}` : instructions,
    tools,
    activeTools: interactiveOnly ? ["render_ui"] : undefined,
    toolChoice:
      interactiveOnly && canRequireTool(model)
        ? ({ type: "tool", toolName: "render_ui" } as const)
        : undefined,
    // The view is the complete answer. Another step could create a second copy.
    stopWhen: isStepCount(interactiveOnly ? 1 : 20),
  };
};

export const createRenderUITool = (modelId: string) =>
  tool({
    // The SDK keeps this on the tool part even if the enclosing message changes.
    metadata: { modelId },
    description: `Use this tool for interactive answers directly in chat when a visual comparison, adjustable calculation, diagram, checklist, quiz or small game helps. Use normal text for simple questions and requests for source code or text only. Do not repeat the visible summary.
Use plain JS in setup with const [value, setValue] = useState(initial) and local functions. State is JSON only. No network, browser APIs, timers, imports, external actions or private data. Callbacks receive the new value directly, never a DOM event.
Use only these lowercase JSX elements in view, no styles or HTML:
- box stacks children, row places them side by side, grid makes responsive columns. Give repeated or moving groups stable keys. heading, text, value label="..." for a prominent result.
- button onClick={fn} with optional pressed={bool} or disabled={bool}, checkbox label="..." checked={bool} onChange={fn}, slider or number with label, min, max, step, value and onChange. Keep min < max, value in range and 0 < step <= max - min. Label each control. Give repeated controls or controls with changing labels a stable key.
- chart type="bar" or "line" with data={[{label:"A",value:5},{label:"B",value:8}]} and optional unit (up to ${viewLimits.unit} characters). Use ${viewLimits.minChartPoints} to ${viewLimits.maxChartPoints} points with text or numeric labels and finite values. For longer series use wider intervals, e.g. yearly balances over ten years. Give multiple charts distinct stable keys.
- svg label="..." has a 360 by 200 viewBox. Draw with path, line, rect, circle and text, using unitless coordinates, nonnegative sizes and strokeWidth from 0 to ${viewLimits.strokeWidth}. Colors for stroke and fill: ink, muted, accent, contrast, warm, none.
Keep labels within ${viewLimits.label} characters and the view under ${viewLimits.elements} elements and at most ${viewLimits.depth} levels deep.
Use plain text or numbers inside heading, text, button and value. Write setup before view. Put controls in separate entries early. Controls only update this answer.
Example setup: const [n,setN]=useState(7)
Example view: ["<slider label='Bagels' min={1} max={24} step={1} value={n} onChange={setN}/>","<row><value label='Flour'>{n*75} g</value><value label='Cost'>{'$' + (n*1.25).toFixed(2)}</value></row>"]`,
    inputSchema: interactiveAnswerSchema,
    // The SDK streams the input already. Acknowledge it without sending a second copy.
    execute: () => "Displayed",
  });
