import "@fontsource/stix-two-math/400.css";
import vitesseDark from "@pierre/highlights/themes/vitesse-dark";
import vitesseLight from "@pierre/highlights/themes/vitesse-light";
import { createHighlightsPlugin } from "@pierre/words/highlights";
import { createMermaidPlugin } from "@pierre/words/mermaid";
import { Markdown as WordsMarkdown } from "@pierre/words/react";
import { CatchBoundary } from "@tanstack/react-router";
import { render as renderMermaid } from "pele";
import { memo } from "react";
import {
	normalizeMath,
	softBreaksToBr,
	sourceLinkHtml,
} from "@/lib/markdown-render";
import { cn } from "@/lib/utils";
import { SourceHoverCard } from "./source";

// Code colors follow the page's color-scheme through CSS light-dark(), so a
// theme switch needs no re-render.
const PLUGINS = {
	code: createHighlightsPlugin({
		themes: { light: vitesseLight, dark: vitesseDark },
		defaultColor: "light-dark()",
	}),
	mermaid: createMermaidPlugin({ render: renderMermaid }),
};
// Hooks run in key order over the whole HTML, so links become pills before
// paragraphs gain their line breaks.
const COMPONENTS = { a: sourceLinkHtml, p: softBreaksToBr, li: softBreaksToBr };
// Raw HTML that models use inside markdown; Words drops every other tag.
const ALLOWED_HTML = {
	br: [],
	sub: [],
	sup: [],
	kbd: [],
	details: ["open"],
	summary: [],
};
const ANIMATION = { animation: "fadeIn", duration: 220 } as const;

export type MarkdownProps = {
	children: string;
	id?: string;
	className?: string;
	isAnimating?: boolean;
};

function MarkdownComponent({
	children,
	id,
	className,
	isAnimating = false,
}: MarkdownProps) {
	return (
		<div
			className={cn("markdown-body whitespace-normal", className)}
			id={id}
		>
			{/* A render error shows the raw text instead of breaking the whole chat. */}
			<CatchBoundary
				errorComponent={() => (
					<div className="whitespace-pre-wrap">{children}</div>
				)}
				getResetKey={() => children}
			>
				<SourceHoverCard>
					<WordsMarkdown
						allowedHtml={ALLOWED_HTML}
						animated={ANIMATION}
						cjk={true}
						components={COMPONENTS}
						isAnimating={isAnimating}
						lineNumbers={false}
						math={true}
						plugins={PLUGINS}
					>
						{normalizeMath(children)}
					</WordsMarkdown>
				</SourceHoverCard>
			</CatchBoundary>
		</div>
	);
}

const Markdown = memo(MarkdownComponent);
Markdown.displayName = "Markdown";

export { Markdown };
