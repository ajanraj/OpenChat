import { useRef, useState } from "react";
import type { FocusEvent, PointerEvent, ReactNode } from "react";
import {
	Popover,
	PopoverAnchor,
	PopoverContent,
} from "@/components/ui/popover";
import { faviconUrl } from "@/lib/markdown-render";

const OPEN_DELAY_MS = 150;
// Time to move the pointer from a pill onto its card before the card closes.
const CLOSE_DELAY_MS = 100;

const pillFrom = (target: EventTarget | null): HTMLAnchorElement | null =>
	target instanceof Element
		? target.closest<HTMLAnchorElement>("a[data-source]")
		: null;

export type SourceHoverCardProps = {
	children: ReactNode;
};

/**
 * Shows one hover card for whichever citation pill (`a[data-source]`, written
 * by `sourceLinkHtml`) inside `children` is hovered or focused. Markdown is
 * rendered as HTML, so the pills are plain elements and the card is anchored
 * to them through event delegation. The card stays open while the pointer is
 * on it, so its content can be hovered (WCAG 1.4.13).
 */
export function SourceHoverCard({ children }: SourceHoverCardProps) {
	const [pill, setPill] = useState<HTMLAnchorElement | null>(null);
	// One pending open or close at a time.
	const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);

	const keepOpen = () => clearTimeout(timer.current);

	const close = () => {
		clearTimeout(timer.current);
		setPill(null);
	};

	// Pointer leave closes the card, unless its pill has focus; blur closes that one.
	const scheduleClose = () => {
		clearTimeout(timer.current);
		if (pill !== null && pill === document.activeElement) {
			return;
		}
		timer.current = setTimeout(() => setPill(null), CLOSE_DELAY_MS);
	};

	const handlePointerOver = (event: PointerEvent<HTMLDivElement>) => {
		const target = pillFrom(event.target);
		if (target === null) {
			return;
		}
		clearTimeout(timer.current);
		if (target !== pill) {
			timer.current = setTimeout(() => setPill(target), OPEN_DELAY_MS);
		}
	};

	const handlePointerOut = (event: PointerEvent<HTMLDivElement>) => {
		const from = pillFrom(event.target);
		if (from !== null && from !== pillFrom(event.relatedTarget)) {
			scheduleClose();
		}
	};

	const handleFocus = (event: FocusEvent<HTMLDivElement>) => {
		const target = pillFrom(event.target);
		if (target !== null) {
			clearTimeout(timer.current);
			setPill(target);
		}
	};

	let domain = "";
	if (pill !== null) {
		try {
			domain = new URL(pill.href).hostname;
		} catch {
			domain = pill.href;
		}
	}

	return (
		<Popover
			onOpenChange={(open) => {
				if (!open) {
					close();
				}
			}}
			open={pill !== null}
		>
			<PopoverAnchor virtualRef={{ current: pill }} />
			{/* Delegates hover and focus from the pills, which are the interactive elements. */}
			<div
				onBlur={close}
				onFocus={handleFocus}
				onPointerOut={handlePointerOut}
				onPointerOver={handlePointerOver}
			>
				{children}
			</div>
			<PopoverContent
				align="start"
				aria-label={pill?.dataset.title}
				className="w-80 p-0 shadow-xs"
				onCloseAutoFocus={(event) => event.preventDefault()}
				// The wrapper's focus and blur handlers already follow focus between pills.
				onFocusOutside={(event) => event.preventDefault()}
				onOpenAutoFocus={(event) => event.preventDefault()}
				onPointerEnter={keepOpen}
				onPointerLeave={scheduleClose}
			>
				{/* A pointer shortcut to the pill's link. Keyboard users already
				    have the pill, so the card stays out of the tab order, and
				    pressing it keeps focus on the pill so the card does not close
				    before the click lands. */}
				<a
					className="flex flex-col gap-2 p-3"
					href={pill?.href}
					onMouseDown={(event) => event.preventDefault()}
					rel="noopener noreferrer"
					tabIndex={-1}
					target="_blank"
				>
					<div className="flex items-center gap-1.5">
						<img
							alt=""
							className="rounded-full"
							decoding="async"
							height={16}
							referrerPolicy="no-referrer"
							src={faviconUrl(domain, 16)}
							width={16}
						/>
						<div className="truncate text-primary text-sm">
							{domain.replace("www.", "")}
						</div>
					</div>
					<div className="line-clamp-2 font-medium text-sm">
						{pill?.dataset.title}
					</div>
				</a>
			</PopoverContent>
		</Popover>
	);
}
