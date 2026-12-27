import type { QuickJSWASMModule } from "quickjs-emscripten-core";
import { shouldInterruptAfterDeadline } from "quickjs-emscripten-core";
import { transform } from "sucrase";

import type { AnswerProgram } from "./schema";
import { parseFrame } from "./view";
import type { AnswerEvent, AnswerFrame } from "./view";

// The worker passes this source to QuickJS. Only serialized state and an
// inert component tree with control identifiers come back from the VM.
const RUNTIME = `
const ui = (() => {
  let state = [], cursor, callbacks, draw;
  function useState(initial) {
    const index = cursor++;
    if (index === state.length) {
      state.push(typeof initial === "function" ? initial() : initial);
    }
    return [state[index], next => {
      state[index] = typeof next === "function" ? next(state[index]) : next;
    }];
  }
  function element(tag, props, ...children) {
    const node = { ...props, tag, children: children.flat(Infinity)
      .filter(child => child != null && typeof child !== "boolean")
      .map(child => typeof child === "number" ? String(child) : child) };
    // Position is unstable when controls are revealed by earlier interactions.
    // Rebind queued events to the same control and its latest state closure.
    const event = tag === "button" ? "onClick" : "onChange";
    if (typeof node[event] === "function") {
      const base = JSON.stringify([tag, node.key ?? node.label ?? node.children.join("")]);
      let id = base;
      for (let i = 1; callbacks.has(id); i++) id = base + i;
      callbacks.set(id, node.disabled ? undefined : node[event]);
      node[event] = id;
    } else {
      delete node[event];
    }
    return node;
  }
  function render() {
    cursor = 0;
    callbacks = new Map();
    const tree = draw(useState, element);
    return JSON.stringify({ tree, state: JSON.stringify(state) });
  }
  return {
    update(next, saved) {
      if (saved) state = JSON.parse(saved);
      draw = next;
      return render();
    },
    dispatch({handler, value}) {
      callbacks.get(handler)?.(value);
      return render();
    }
  };
})();
`;

/** A dedicated, bounded VM with no host functions, module loader or DOM. */
export const createAnswerRuntime = (engine: QuickJSWASMModule) => {
  const vm = engine.newContext();
  vm.runtime.setMemoryLimit(4 * 1024 * 1024);
  vm.runtime.setMaxStackSize(256 * 1024);
  let initialized = false;

  const run = (source: string): AnswerFrame => {
    vm.runtime.setInterruptHandler(
      shouldInterruptAfterDeadline(Date.now() + 80)
    );
    const result = vm.evalCode(source, "answer.js", { type: "global" });
    if (result.error) {
      result.error.dispose();
      throw new Error("The interactive answer could not run.");
    }
    try {
      if (vm.typeof(result.value) !== "string") {
        throw new Error("The interactive answer did not return a view.");
      }
      return parseFrame(vm.getString(result.value));
    } finally {
      result.value.dispose();
    }
  };

  return {
    update({ setup, view }: AnswerProgram, state?: string) {
      const { code } = transform(
        `(useState, element) => {
        ${setup}
        return element("box", null, ${view.join(",\n")});
      }`,
        {
          transforms: ["jsx"],
          jsxPragma: "element",
          production: true,
          disableESTransforms: true,
        }
      );
      const frame = run(
        `${initialized ? "" : RUNTIME}ui.update(${code}, ${JSON.stringify(state ?? "")})`
      );
      initialized = true;
      return frame;
    },
    dispatch(event: AnswerEvent) {
      return run(`ui.dispatch(${JSON.stringify(event)})`);
    },
    dispose() {
      vm.dispose();
    },
  };
};
