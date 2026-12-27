import variant from "@jitl/quickjs-singlefile-browser-release-sync";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";

import { createAnswerRuntime } from "./runtime";
import type { AnswerCommand } from "./view";

const runtime =
  newQuickJSWASMModuleFromVariant(variant).then(createAnswerRuntime);

const respond = async (data: AnswerCommand) => {
  try {
    const answer = await runtime;
    const frame =
      "program" in data
        ? answer.update(data.program, data.state)
        : answer.dispatch(data);
    self.postMessage(frame, { transfer: [] });
  } catch {
    // Never return a VM exception, which could include generated source.
    self.postMessage(null, { transfer: [] });
  }
};

self.addEventListener("message", ({ data }: MessageEvent<AnswerCommand>) => {
  void respond(data);
});
