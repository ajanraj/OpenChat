import { tool } from "ai";

import { interactiveAnswerSchema } from "../interactive-answer/schema";

export const renderUITool = tool({
  description: `Use this tool for interactive answers directly in chat when a visual comparison, adjustable calculation, diagram, checklist, quiz or small game helps. Use normal text for simple questions and requests for source code or text only. Do not repeat the visible summary.
Use plain JS in setup with const [value, setValue] = useState(initial) and local functions. State is JSON only. No network, browser APIs, timers, imports, external actions or private data. Callbacks receive the new value directly, never a DOM event.
Use only these lowercase JSX elements in view, no styles or HTML:
- box stacks children, row places them side by side, grid makes responsive columns. heading, text, value label="..." for a prominent result.
- button onClick={fn} with optional pressed={bool} or disabled={bool}, checkbox label="..." checked={bool} onChange={fn}, slider or number with label, min, max, step, value and onChange. Label each control. Give repeated controls or controls with changing labels a stable key.
- chart type="bar" or "line" with data={[{label:"A",value:5},{label:"B",value:8}]} and optional unit.
- svg label="..." has a 360 by 200 viewBox. Draw with path, line, rect, circle and text, using SVG coordinates and strokeWidth. Colors for stroke and fill: ink, muted, accent, contrast, warm, none.
Use plain text or numbers inside heading, text, button and value. Write setup before view. Put controls in separate entries early. Controls only update this answer.
Example setup: const [n,setN]=useState(7)
Example view: ["<slider label='Bagels' min={1} max={24} step={1} value={n} onChange={setN}/>","<row><value label='Flour'>{n*75} g</value><value label='Water'>{n*45} g</value></row>"]`,
  inputSchema: interactiveAnswerSchema,
  // The SDK streams the input already. Acknowledge it without sending a second copy.
  execute: () => "Displayed",
});
