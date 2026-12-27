import { ArrowCounterClockwiseIcon } from "@phosphor-icons/react";
import type { ToolUIPart } from "ai";
import { useId, useState } from "react";

import { Button } from "@/components/ui/button";
import { Skeleton } from "@/components/ui/skeleton";
import {
	answerSummarySchema,
	interactiveAnswerSchema,
	streamingAnswer,
	type AnswerProgram,
} from "@/lib/interactive-answer/schema";
import { useAnswerRuntime } from "@/lib/interactive-answer/use-answer-runtime";
import { AnswerView } from "./answer-view";

function LoadingView() {
	return (
		<div role="status">
			<span className="sr-only">Building interactive answer</span>
			<Skeleton className="h-24 w-full rounded-lg motion-reduce:animate-none" />
		</div>
	);
}

function UnavailableView() {
	return (
		<p className="text-muted-foreground text-sm" role="status">
			This interactive view couldn’t load. Ask for a simpler version or a text
			explanation.
		</p>
	);
}

function AnswerSurface({ program }: { program: AnswerProgram }) {
	const { container, tree, controls, failed } = useAnswerRuntime(program);
	return (
		<div ref={container}>
			{failed && <UnavailableView />}
			{!failed && !tree && <LoadingView />}
			{!failed && tree && <AnswerView controls={controls} node={tree} />}
		</div>
	);
}

export function InteractiveAnswer({
	part,
	streaming,
}: {
	part: ToolUIPart;
	streaming: boolean;
}) {
	const [revision, setRevision] = useState(0);
	const heading = useId();
	const building = streaming && part.state === "input-streaming";
	const ready =
		(part.state === "output-available" && part.output === "Displayed") ||
		(streaming && part.state === "input-available");
	const program = building
		? streamingAnswer(part.input)
		: ready
			? interactiveAnswerSchema.safeParse(part.input).data
			: undefined;
	const summary = program ?? answerSummarySchema.safeParse(part.input).data;

	if (!summary) return building ? <LoadingView /> : <UnavailableView />;

	return (
		<section
			aria-labelledby={heading}
			data-interactive-answer=""
			className="ph-no-capture my-2 flex min-w-0 flex-col gap-4 rounded-2xl border bg-card p-4 text-card-foreground [overflow-wrap:anywhere] sm:p-5"
		>
			<div className="flex items-start justify-between gap-2">
				<div className="flex min-w-0 flex-col gap-1">
					<h2 className="font-semibold text-base tracking-tight" id={heading}>
						{summary.title}
					</h2>
					<p className="whitespace-pre-line text-muted-foreground text-sm leading-relaxed">
						{summary.summary}
					</p>
				</div>
				{program && (
					<Button
						aria-label="Reset interactive answer"
						className="-mt-2 -mr-2 size-11 shrink-0 text-muted-foreground sm:size-9"
						onClick={() => setRevision((previous) => previous + 1)}
						size="icon"
						title="Reset interactive answer"
						type="button"
						variant="ghost"
					>
						<ArrowCounterClockwiseIcon aria-hidden="true" />
					</Button>
				)}
			</div>
			{program && <AnswerSurface key={revision} program={program} />}
			{!program && (building ? <LoadingView /> : <UnavailableView />)}
		</section>
	);
}
