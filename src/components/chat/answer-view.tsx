import { useId, useState } from "react";
import { Button } from "@/components/ui/button";
import { Checkbox } from "@/components/ui/checkbox";
import { Input } from "@/components/ui/input";
import type { useAnswerRuntime } from "@/lib/interactive-answer/use-answer-runtime";
import type { AnswerElement } from "@/lib/interactive-answer/view";
import { AnswerChart } from "./answer-chart";

type Controls = ReturnType<typeof useAnswerRuntime>["controls"];
type Control = Extract<AnswerElement, { tag: "slider" | "number" }>;

const colors = {
	ink: "var(--foreground)",
	muted: "var(--muted-foreground)",
	accent: "var(--chart-2)",
	contrast: "var(--chart-1)",
	warm: "var(--chart-4)",
	none: "none",
};

function DrawingLayer({ node }: { node: AnswerElement }) {
	if (node.tag === "text") {
		return (
			<text fill={colors[node.fill ?? "ink"]} fontSize={15} x={node.x} y={node.y}>
				{node.children.filter((child) => typeof child === "string")}
			</text>
		);
	}
	if (
		node.tag !== "circle" &&
		node.tag !== "line" &&
		node.tag !== "path" &&
		node.tag !== "rect"
	)
		return null;
	const paint = {
		fill: colors[node.fill ?? "none"],
		stroke: colors[node.stroke ?? "ink"],
		strokeWidth: node.strokeWidth ?? 2,
	};
	switch (node.tag) {
		case "circle":
			return <circle {...paint} cx={node.cx} cy={node.cy} r={node.r} />;
		case "rect":
			return (
				<rect {...paint} height={node.height} width={node.width} x={node.x} y={node.y} />
			);
		case "line":
			return <line {...paint} x1={node.x1} x2={node.x2} y1={node.y1} y2={node.y2} />;
		case "path":
			return <path {...paint} d={node.d} />;
	}
}

function NumberControl({ node, controls }: { node: Control; controls: Controls }) {
	const { label, min, max, step, onChange } = node;
	const pending = controls.edits[onChange];
	const value = typeof pending === "number" ? pending : node.value;
	const [draft, setDraft] = useState<string>();
	const id = useId();
	const update = (next: number) => controls.dispatch({ handler: onChange, value: next });
	if (node.tag === "slider") {
		return (
			<div className="flex min-w-0 flex-1 flex-col">
				<div className="flex flex-wrap items-baseline justify-between gap-x-3 text-sm">
					<label htmlFor={id}>{label}</label>
					<output className="font-medium tabular-nums" htmlFor={id}>
						{value.toLocaleString(undefined, { maximumSignificantDigits: 8 })}
					</output>
				</div>
				<input
					className="h-11 w-full min-w-0 cursor-pointer rounded-md accent-chart-2 focus-visible:ring-2 focus-visible:ring-ring sm:h-8"
					id={id}
					max={max}
					min={min}
					onChange={(event) => update(event.currentTarget.valueAsNumber)}
					step={step}
					type="range"
					value={value}
				/>
			</div>
		);
	}

	return (
		<label className="flex min-w-0 flex-1 flex-col gap-1.5 text-sm">
			{label}
			<Input
				autoComplete="off"
				aria-describedby={id}
				className="peer h-11 tabular-nums sm:h-9"
				inputMode="decimal"
				max={max}
				min={min}
				onBlur={() => setDraft(undefined)}
				onChange={(event) => {
					const input = event.currentTarget;
					setDraft(input.value);
					if (input.validity.valid && Number.isFinite(input.valueAsNumber)) {
						update(input.valueAsNumber);
					}
				}}
				required
				step={step}
				type="number"
				value={draft ?? value}
			/>
			<span className="hidden text-destructive text-xs peer-invalid:block" id={id}>
				Choose a value between {min} and {max} in steps of {step}.
			</span>
		</label>
	);
}

function elementKey(node: AnswerElement, siblings: Map<string, number>) {
	if ("onChange" in node) return node.onChange;
	if (node.tag === "button") return node.onClick;
	// A conditional heading should not remount an unkeyed chart below it.
	const group = JSON.stringify([node.tag, node.identity]);
	const index = siblings.get(group) ?? 0;
	siblings.set(group, index + 1);
	return `${group}-${index}`;
}

/** The model can select these primitives, never a host tag or arbitrary props. */
export function AnswerView({
	node,
	controls,
}: {
	node: AnswerElement;
	controls: Controls;
}) {
	const { dispatch, edits } = controls;
	const siblings = new Map<string, number>();
	const children = node.children.map((child) =>
		typeof child === "string" ? (
			child
		) : (
			<AnswerView controls={controls} key={elementKey(child, siblings)} node={child} />
		),
	);
	switch (node.tag) {
		case "box":
			return <div className="flex min-w-0 flex-col gap-3">{children}</div>;
		case "row":
			return (
				<div className="flex min-w-0 flex-wrap items-center gap-3 [&>*:not(button)]:flex-auto">
					{children}
				</div>
			);
		case "grid":
			return (
				<div className="grid min-w-0 grid-cols-[repeat(auto-fit,minmax(min(100%,8rem),1fr))] gap-4">
					{children}
				</div>
			);
		case "heading":
			return <h3 className="font-semibold">{children}</h3>;
		case "text":
			return (
				<div className="whitespace-pre-wrap text-sm leading-relaxed">{children}</div>
			);
		case "value": {
			// QuickJS lacks Intl. Format single numeric amounts in the user's locale
			// and leave already formatted text untouched.
			const first = node.children[0];
			const amount = node.children.length === 1 && typeof first === "string" && first.trim()
				? Number(first)
				: Number.NaN;
			return (
				<dl className="min-w-0">
					<dt className="text-muted-foreground text-sm">{node.label}</dt>
					<dd
						aria-live="polite"
						className="font-semibold text-2xl tracking-tight tabular-nums"
					>
						{node.currency && Number.isFinite(amount)
							? amount.toLocaleString(undefined, { style: "currency", currency: node.currency })
							: children}
					</dd>
				</dl>
			);
		}
		case "button":
			return (
				<Button
					aria-pressed={node.pressed}
					className="h-auto min-h-11 max-w-full whitespace-normal sm:min-h-9"
					disabled={node.disabled}
					onClick={() => dispatch({ handler: node.onClick })}
					type="button"
					variant={node.pressed ? "default" : "outline"}
				>
					{children}
				</Button>
			);
		case "checkbox": {
			const pending = edits[node.onChange];
			return (
				<label className="flex min-h-11 cursor-pointer items-center gap-3 text-sm sm:min-h-8">
					<Checkbox
						checked={typeof pending === "boolean" ? pending : node.checked}
						onCheckedChange={(checked) =>
							dispatch({ handler: node.onChange, value: checked === true })
						}
					/>
					<span>{node.label}</span>
				</label>
			);
		}
		case "number":
		case "slider":
			return <NumberControl controls={controls} node={node} />;
		case "chart":
			return <AnswerChart {...node} />;
		case "svg":
			return (
				<svg
					aria-label={node.label}
					className="mx-auto w-full max-w-lg"
					role="img"
					strokeLinecap="round"
					strokeLinejoin="round"
					viewBox="0 0 360 200"
				>
					{node.children.map((child, i) =>
						typeof child === "string" ? null : (
							<DrawingLayer key={`${child.tag}-${i}`} node={child} />
						),
					)}
				</svg>
			);
		default:
			return null;
	}
}
