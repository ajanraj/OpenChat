import { useRef, useState } from "react";
import type { FocusEvent, PointerEvent, ReactNode } from "react";
import {
	Popover,
	PopoverAnchor,
	PopoverContent,
} from "@/components/ui/popover";
import { faviconUrl } from "@/lib/markdown-render";

const OPEN_DELAY_MS = 150;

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
 * to them through event delegation.
 */
export function SourceHoverCard({ children }: SourceHoverCardProps) {
	const [pill, setPill] = useState<HTMLAnchorElement | null>(null);
	const openTimer = useRef<ReturnType<typeof setTimeout> | undefined>(
		undefined,
	);

	const close = () => {
		clearTimeout(openTimer.current);
		setPill(null);
	};

	const handlePointerOver = (event: PointerEvent<HTMLDivElement>) => {
		const target = pillFrom(event.target);
		if (target === null || target === pill) {
			return;
		}
		clearTimeout(openTimer.current);
		openTimer.current = setTimeout(() => setPill(target), OPEN_DELAY_MS);
	};

	const handlePointerOut = (event: PointerEvent<HTMLDivElement>) => {
		const from = pillFrom(event.target);
		if (from !== null && from !== pillFrom(event.relatedTarget)) {
			close();
		}
	};

	const handleFocus = (event: FocusEvent<HTMLDivElement>) => {
		const target = pillFrom(event.target);
		if (target !== null) {
			clearTimeout(openTimer.current);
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
				className="pointer-events-none flex w-80 flex-col gap-2 p-3 shadow-xs"
				onCloseAutoFocus={(event) => event.preventDefault()}
				// The wrapper's focus and blur handlers already follow focus between pills.
				onFocusOutside={(event) => event.preventDefault()}
				onOpenAutoFocus={(event) => event.preventDefault()}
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
			</PopoverContent>
		</Popover>
	);
}
