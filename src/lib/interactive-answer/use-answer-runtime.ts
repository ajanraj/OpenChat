import { useEffect, useEffectEvent, useRef, useState } from "react";

import type { AnswerProgram } from "./schema";
import type {
  AnswerCommand,
  AnswerElement,
  AnswerEvent,
  AnswerFrame,
} from "./view";

/** Only visible answers need a worker. Restore local state on scroll-back. */
export const useAnswerRuntime = ({ setup, view }: AnswerProgram) => {
  const container = useRef<HTMLDivElement>(null);
  const send = useRef<((command: AnswerCommand) => void) | null>(null);
  const saved = useRef<string | undefined>(undefined);
  const previous = useRef("");
  const [frame, setFrame] = useState<{
    tree: AnswerElement;
    source?: string;
  }>();
  const [edits, setEdits] = useState<Partial<Record<string, number | boolean>>>(
    {}
  );
  const [failed, setFailed] = useState(false);

  // The SDK sends new snapshots for every token, including unfinished elements.
  const source = JSON.stringify([setup, view]);
  const syncProgram = useEffectEvent(() => {
    if (send.current) {
      send.current({
        program: { setup, view },
        state: previous.current === "" ? saved.current : undefined,
      });
      previous.current = source;
    }
  });

  useEffect(() => {
    let worker: Worker | undefined;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let pending = 0;
    let stopped = false;
    let visible = true;
    const close = () => {
      clearTimeout(timeout);
      worker?.terminate();
      worker = undefined;
      pending = 0;
      send.current = null;
      previous.current = "";
    };
    const fail = () => {
      stopped = true;
      close();
      setFailed(true);
    };
    // Bound startup and stalls, but allow a busy worker to keep making progress.
    const watchProgress = () => {
      clearTimeout(timeout);
      if (pending > 0) {
        timeout = setTimeout(fail, 10_000);
      }
    };
    const start = () => {
      if (stopped || worker) {
        return;
      }
      try {
        worker = new Worker(new URL("answer.worker.ts", import.meta.url), {
          type: "module",
        });
      } catch {
        fail();
        return;
      }
      worker.addEventListener("error", fail);
      worker.addEventListener(
        "message",
        ({ data }: MessageEvent<AnswerFrame | null>) => {
          if (!data) {
            fail();
            return;
          }
          pending -= 1;
          watchProgress();
          // Only the last queued reply is known to match the latest program.
          // Earlier frames can still supply usable controls while it runs.
          setFrame({
            tree: data.tree,
            source: pending === 0 ? previous.current : undefined,
          });
          if (pending === 0) {
            setEdits({});
            if (!visible) {
              close();
            }
          }
          saved.current = data.state;
        }
      );
      send.current = (command) => {
        pending += 1;
        if (pending === 1) {
          watchProgress();
        }
        worker?.postMessage(command, []);
      };
      syncProgram();
    };
    let observer: IntersectionObserver | undefined;
    if (container.current && typeof IntersectionObserver !== "undefined") {
      observer = new IntersectionObserver(
        ([entry]) => {
          visible = entry.isIntersecting;
          if (visible) {
            start();
          } else if (pending === 0) {
            close();
          }
        },
        { rootMargin: "300px" }
      );
      observer.observe(container.current);
    } else {
      start();
    }
    return () => {
      stopped = true;
      observer?.disconnect();
      close();
    };
  }, []);

  useEffect(() => {
    if (previous.current !== source) {
      syncProgram();
    }
  }, [source]);

  const dispatch = (event: AnswerEvent) => {
    if (!send.current) {
      return;
    }
    // Keep native inputs responsive to rapid keystrokes while the VM catches up.
    const { handler, value } = event;
    if (value !== undefined) {
      setEdits((current) => ({ ...current, [handler]: value }));
    }
    send.current(event);
  };
  return {
    container,
    tree: frame?.tree,
    current: frame?.source === source,
    controls: { dispatch, edits },
    failed,
  };
};
