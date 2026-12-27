import variant from "@jitl/quickjs-singlefile-browser-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

import { createAnswerRuntime } from "./runtime";
import type { AnswerFrame } from "./view";

const handlerAt = (frame: AnswerFrame, index: number) => {
  const node = frame.tree.children[index];
  if (typeof node !== "string") {
    if ("onChange" in node) {
      return node.onChange;
    }
    if (node.tag === "button") {
      return node.onClick;
    }
  }
  throw new Error("Expected an interactive control");
};

const engine = newQuickJSWASMModuleFromVariant(variant);
const setup = "const [n,setN] = useState(7);";
const slider =
  "<slider label='Bagels' value={n} onChange={setN} min={1} max={24} step={1}/>";

describe(createAnswerRuntime, () => {
  let runtime: ReturnType<typeof createAnswerRuntime>;

  beforeEach(async () => {
    runtime = createAnswerRuntime(await engine);
  });
  afterEach(() => {
    runtime.dispose();
  });

  it("preserves a slider moved while streaming and updates all dependent elements", async () => {
    const first = runtime.update({ setup, view: [slider] });
    runtime.dispatch({ handler: handlerAt(first, 0), value: 9 });
    const view = [
      slider,
      "<row><value label='Flour'>{n * 75} g</value><value label='Water'>{n * 45} g</value></row>",
      "<button onClick={() => setN(n+1)}>Add</button>",
    ];
    const frame = runtime.update({ setup, view });
    expect(frame.tree.children).toMatchObject([
      { tag: "slider", value: 9 },
      {
        tag: "row",
        children: [{ children: ["675", " g"] }, { children: ["405", " g"] }],
      },
      { tag: "button" },
    ]);
    const next = runtime.dispatch({ handler: handlerAt(frame, 2) });
    expect(next.tree.children[0]).toMatchObject({ value: 10 });
    const other = createAnswerRuntime(await engine);
    try {
      expect(other.update({ setup, view }, next.state)).toStrictEqual(next);
    } finally {
      other.dispose();
    }
  });

  it("keeps queued events on the original control when another appears or disappears", () => {
    const initial = runtime.update({
      setup,
      view: ["n > 7 && <button onClick={() => setN(1)}>Reset</button>", slider],
    });
    const handler = handlerAt(initial, 0);
    const expanded = runtime.dispatch({ handler, value: 8 });
    const reset = handlerAt(expanded, 0);
    expect(handlerAt(expanded, 1)).toBe(handler);
    expect(
      runtime.dispatch({ handler, value: 9 }).tree.children[1]
    ).toMatchObject({ value: 9 });
    const collapsed = runtime.dispatch({ handler: reset });
    expect(collapsed.tree.children).toMatchObject([
      { tag: "slider", value: 1 },
    ]);
    expect(runtime.dispatch({ handler: reset })).toStrictEqual(collapsed);
  });

  it("uses explicit keys to distinguish repeated, reordered controls", () => {
    const initial = runtime.update({
      setup: "const [id,set]=useState(0)",
      view: [
        "<value label='Selected'>{id}</value>",
        "(id ? [2,1] : [1,2]).map(i => <button key={i} onClick={() => set(i)}>Pick</button>)",
      ],
    });
    const first = handlerAt(initial, 1);
    const second = handlerAt(initial, 2);
    runtime.dispatch({ handler: first });
    expect(
      runtime.dispatch({ handler: second }).tree.children[0]
    ).toMatchObject({ children: ["2"] });
  });

  it("runs without browser or host capabilities and returns only declared attributes", () => {
    const { tree } = runtime.update({
      setup: "",
      view: [
        "<text style={{position:'fixed'}} onClick={() => 1}>{[typeof fetch, typeof document, typeof window, typeof postMessage, typeof process, typeof XMLHttpRequest].join(',')}</text>",
      ],
    });
    expect(tree.children).toStrictEqual([
      {
        tag: "text",
        children: [
          "undefined,undefined,undefined,undefined,undefined,undefined",
        ],
      },
    ]);
  });

  it.each([
    "<slider label='Size' min={10} max={1} step={1} value={2} onChange={()=>1}/>",
    "<chart type='line' data={[{label:'A',value:5},{label:'B',value:NaN}]}/>",
    "<button onClick={() => 1}></button>",
    "<button onClick={() => 1}><number label='Invalid' /></button>",
    "<svg label='Wrong children'><button onClick={() => 1}>Nested</button></svg>",
    "<line x1={0} y1={1} x2={1} y2={2}/>",
    "<iframe src='https://example.org' />",
    "<svg label='Test'><path d='M0 0' fill='url(https://example.org)' /></svg>",
    "<button onClick='alert(1)'>Button</button>",
    "<box>{Array.from({length: 300}, () => <text>Too many</text>)}</box>",
    "<text>{'x'.repeat(100000)}</text>",
    "<text>{'x'.repeat(5000000)}</text>",
    "<text>{fetch('https://example.org')}</text>",
    "<text>{(() => { while (true) {} })()}</text>",
  ])("contains invalid or over-budget content in %s", (source) => {
    expect(() => runtime.update({ setup: "", view: [source] })).toThrow(Error);
  });
});
