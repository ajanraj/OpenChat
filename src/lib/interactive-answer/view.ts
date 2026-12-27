import { z } from "zod";

import { viewLimits } from "./schema";
import type { AnswerProgram } from "./schema";

// JSX quotes produce strings. A blanket Number() conversion would also turn
// blank strings and non-finite values serialized as null into plausible zeros.
const decimal = /^[+-]?(?:\d+(?:\.\d*)?|\.\d+)(?:[Ee][+-]?\d+)?$/u;
const numeric = (schema = z.number()) =>
  z.preprocess(
    (input) =>
      typeof input === "string" && decimal.test(input.trim())
        ? Number(input)
        : input,
    schema
  );

// Only these values cross from the VM to the native renderer. In particular,
// never forward a bag of generated props to React or accept a URL or CSS color.
const label = z.string().trim().min(1).max(viewLimits.label);
const event = z.string().min(1).max(1024);
const color = z.enum(["ink", "muted", "accent", "contrast", "warm", "none"]);
const paint = {
  stroke: color.optional(),
  fill: color.optional(),
  strokeWidth: numeric(
    z.number().min(0).max(viewLimits.strokeWidth)
  ).optional(),
};
const position = numeric(z.number().min(-10_000).max(10_000));
const size = numeric(z.number().min(0).max(10_000));
const element = z.discriminatedUnion("tag", [
  z.object({ tag: z.enum(["row", "box", "grid", "heading"]) }),
  z.object({
    tag: z.literal("text"),
    x: position.optional(),
    y: position.optional(),
    fill: color.optional(),
  }),
  z.object({
    tag: z.literal("value"),
    label,
    currency: z
      .string()
      .regex(/^[A-Za-z]{3}$/u)
      .optional()
      .catch(undefined),
  }),
  z.object({
    tag: z.literal("button"),
    onClick: event,
    disabled: z.boolean().optional(),
    pressed: z.boolean().optional(),
  }),
  z.object({
    tag: z.literal("checkbox"),
    label,
    checked: z.boolean(),
    onChange: event,
  }),
  z
    .object({
      tag: z.enum(["slider", "number"]),
      label,
      min: numeric(),
      max: numeric(),
      step: numeric(z.number().positive()),
      value: numeric(),
      onChange: event,
    })
    .refine(
      ({ min, max, value, step }) =>
        min < max &&
        min <= value &&
        value <= max &&
        step <= max - min &&
        Number.isFinite((max - min) / step)
    ),
  z.object({
    tag: z.literal("chart"),
    type: z.enum(["bar", "line"]),
    data: z
      .array(
        z.object({
          label: z.union([label, z.number().transform(String)]),
          value: numeric(z.number().min(-1e100).max(1e100)),
        })
      )
      .min(viewLimits.minChartPoints)
      .max(viewLimits.maxChartPoints),
    unit: z.string().max(viewLimits.unit).optional(),
  }),
  z.object({ tag: z.literal("svg"), label }),
  z.object({
    tag: z.literal("path"),
    d: z
      .string()
      .max(4096)
      .regex(/^[Mm][MmLlHhVvCcSsQqTtAaZzEe0-9.,+\s-]+$/u),
    ...paint,
  }),
  z.object({
    tag: z.literal("circle"),
    cx: position,
    cy: position,
    r: size,
    ...paint,
  }),
  z.object({
    tag: z.literal("rect"),
    x: position,
    y: position,
    width: size,
    height: size,
    ...paint,
  }),
  z.object({
    tag: z.literal("line"),
    x1: position,
    x2: position,
    y1: position,
    y2: position,
    ...paint,
  }),
]);
const shapes = new Set(["circle", "line", "rect", "path"]);
const containers = new Set(["row", "box", "grid", "svg"]);
const branch = z.object({
  key: z.union([z.string().max(1024), z.number()]).nullish(),
  children: z.array(z.unknown()).max(viewLimits.elements),
});
const snapshot = z.object({ tree: z.unknown(), state: z.string().max(32_000) });

export type AnswerElement = z.infer<typeof element> & {
  identity?: string | number;
  children: AnswerNode[];
};
type AnswerNode = AnswerElement | string;
export interface AnswerFrame {
  tree: AnswerElement;
  state: string;
}
export interface AnswerEvent {
  handler: string;
  value?: number | boolean;
}
export type AnswerCommand =
  | AnswerEvent
  | { program: AnswerProgram; state?: string };

export const parseFrame = (source: string): AnswerFrame => {
  if (source.length > 96_000) {
    throw new Error("The interactive answer is too large.");
  }
  const { tree, state } = snapshot.parse(JSON.parse(source));
  let count = 0;
  const visit = (
    node: unknown,
    depth: number,
    drawing = false
  ): AnswerElement => {
    count += 1;
    if (count > viewLimits.elements || depth > viewLimits.depth) {
      throw new Error("The interactive answer is too complex.");
    }
    const props = element.parse(node);
    const { children, key } = branch.parse(node);
    const { tag } = props;
    if (tag !== "text" && drawing !== shapes.has(tag)) {
      throw new Error("Drawing elements must be inside a diagram.");
    }
    if (
      tag === "svg" &&
      (children.length === 0 ||
        children.some((child) => typeof child === "string"))
    ) {
      throw new Error("A diagram needs labelled drawing elements.");
    }
    if (
      tag === "button" &&
      !children.some(
        (child) => typeof child === "string" && child.trim().length > 0
      )
    ) {
      throw new Error("Buttons need a visible label.");
    }
    if (
      !containers.has(tag) &&
      children.some((child) => typeof child !== "string")
    ) {
      throw new Error(
        "Only layouts and diagrams can contain other components."
      );
    }
    return {
      ...props,
      ...(key === undefined || key === null ? {} : { identity: key }),
      children: children.map((child) =>
        typeof child === "string"
          ? child
          : visit(child, depth + 1, tag === "svg")
      ),
    };
  };
  return { tree: visit(tree, 0), state };
};
