import { useState } from "react";

import type { AnswerElement } from "@/lib/interactive-answer/view";

type Chart = Extract<AnswerElement, { tag: "chart" }>;

const number = new Intl.NumberFormat(undefined, { maximumSignificantDigits: 6 });
const width = 560;
const height = 160;

/** The same point selection works with touch, a mouse and the arrow keys. */
export function AnswerChart({ data, type, unit = "" }: Chart) {
	const [selected, setSelected] = useState<number>();
	const index = Math.min(selected ?? data.length - 1, data.length - 1);
	const point = data[index];
	const values = data.map(({ value }) => value);
	const low = Math.min(...values);
	const high = Math.max(...values);
	const minimum = type === "bar" ? Math.min(0, low) : low;
	const maximum = type === "bar" ? Math.max(0, high) : high;
	const y = (value: number) =>
		maximum === minimum ? height / 2 : ((maximum - value) / (maximum - minimum)) * height;
	const gap = width / data.length;
	const x = (i: number) =>
		type === "bar" ? (i + 0.5) * gap : (width * i) / (data.length - 1);
	const dot = `M${x(index)} ${y(point.value)}h0`;
	const points = data.map(({ value }, i) => `${x(i)},${y(value)}`).join(" ");
	const format = (value: number) =>
		`${number.format(value)}${unit === "%" || !unit ? "" : " "}${unit}`;
	const marker = `${point.label}, ${format(point.value)}`;

	return (
		<figure className="flex min-w-0 flex-col gap-2">
			<figcaption className="flex flex-wrap items-baseline justify-between gap-x-3">
				<span className="text-sm">{point.label}</span>
				<strong className="font-semibold text-xl tabular-nums">
					{format(point.value)}
				</strong>
			</figcaption>
			<div className="grid grid-cols-[auto_minmax(0,1fr)] gap-2">
				<div className="flex max-w-16 flex-col justify-between py-1.5 text-right text-muted-foreground text-xs tabular-nums has-[:only-child]:justify-center">
					<span>{number.format(maximum)}</span>
					{minimum !== maximum && <span>{number.format(minimum)}</span>}
				</div>
				<div className="relative min-w-0 rounded-md focus-within:ring-2 focus-within:ring-ring">
					<svg
						aria-hidden="true"
						className="h-44 w-full"
						preserveAspectRatio="none"
						viewBox={`-12 -10 ${width + 24} ${height + 20}`}
					>
						{[0, height / 2, height].map((level) => (
							<line
								key={level}
								stroke="var(--border)"
								strokeDasharray="4 5"
								x1={0}
								x2={width}
								y1={level}
								y2={level}
							/>
						))}
						{minimum <= 0 && maximum >= 0 && (
							<line
								stroke="var(--muted-foreground)"
								strokeOpacity={0.5}
								x1={0}
								x2={width}
								y1={y(0)}
								y2={y(0)}
							/>
						)}
						{type === "line" ? (
							<>
								<polyline
									fill="none"
									points={points}
									stroke="var(--chart-2)"
									strokeLinejoin="round"
									strokeWidth={2.5}
									vectorEffect="non-scaling-stroke"
								/>
								<line
									stroke="currentColor"
									strokeDasharray="3 4"
									strokeOpacity={0.6}
									x1={x(index)}
									x2={x(index)}
									y1={0}
									y2={height}
								/>
								<path
									d={dot}
									stroke="var(--card)"
									strokeLinecap="round"
									strokeWidth={13}
									vectorEffect="non-scaling-stroke"
								/>
								<path
									d={dot}
									stroke="var(--chart-2)"
									strokeLinecap="round"
									strokeWidth={9}
									vectorEffect="non-scaling-stroke"
								/>
							</>
						) : (
							data.map(({ value }, i) => (
								<rect
									fill="var(--chart-2)"
									fillOpacity={i === index ? 1 : 0.46}
									height={Math.abs(y(value) - y(0))}
									key={`bar-${i}`}
									rx={Math.min(gap / 9, 5)}
									width={gap * 0.72}
									x={x(i) - gap * 0.36}
									y={Math.min(y(value), y(0))}
								/>
							))
						)}
					</svg>
					<input
						aria-label="Inspect chart values"
						aria-valuetext={marker}
						className="absolute inset-0 m-0 size-full cursor-ew-resize opacity-0"
						max={data.length - 1}
						min={0}
						onChange={(event) => setSelected(event.currentTarget.valueAsNumber)}
						onPointerMove={(event) => {
							if (event.pointerType !== "mouse") return;
							const bounds = event.currentTarget.getBoundingClientRect();
							const position = (event.clientX - bounds.left) / bounds.width;
							const next =
								type === "bar"
									? Math.floor(position * data.length)
									: Math.round(position * (data.length - 1));
							setSelected(Math.max(0, next));
						}}
						type="range"
						value={index}
					/>
				</div>
				<div className="col-start-2 flex justify-between gap-3 text-muted-foreground text-xs">
					<span>{data[0].label}</span>
					<span className="text-right">{data.at(-1)?.label}</span>
				</div>
			</div>
			<details className="text-sm">
				<summary className="min-h-11 cursor-pointer content-center text-muted-foreground hover:text-foreground focus-visible:rounded-md focus-visible:ring-2 focus-visible:ring-ring sm:min-h-8">
					Data table
				</summary>
				<table className="w-full table-fixed">
					<tbody>
						{data.map(({ label, value }, i) => (
							<tr className="border-t" key={`row-${i}`}>
								<th className="py-1 text-left font-normal" scope="row">
									{label}
								</th>
								<td className="text-right font-medium tabular-nums">{format(value)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</details>
		</figure>
	);
}
