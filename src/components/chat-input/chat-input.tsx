import type { ChatStatus } from "ai";
import { ArrowUp, Globe, SpinnerGapIcon, Stop, X } from "@phosphor-icons/react";
import { useCallback, useEffect, useRef, useState } from "react";
import {
	PromptInput,
	PromptInputAction,
	PromptInputActions,
	PromptInputTextarea,
} from "@/components/prompt-kit/prompt-input";
import { Button } from "@/components/ui/button";
import { toast } from "@/components/ui/toast";
import type { ReasoningEffort } from "@/lib/config/schemas";
import {
	getAllowedLabel,
	PASTE_ALLOWED_MIME,
	UPLOAD_MAX_BYTES,
	UPLOAD_MAX_LABEL,
} from "@/lib/config/upload";
import { ButtonFileUpload } from "./button-file-upload";
import { ButtonToolsDropdown } from "./button-tools-dropdown";
import { FileList } from "./file-list";
import { PromptSystem } from "./prompt-system";
import { SelectModel } from "./select-model";
import { SelectReasoningEffort } from "./select-reasoning-effort";

type ChatInputProps = {
	status: ChatStatus;
	/**
	 * A new chat is starting (chat creation, then its first response): the input
	 * holds further sends, while typing stays open. Until the chat's request exists there is nothing
	 * to stop; once it does, Stop works as usual.
	 */
	isStartingChat?: boolean;
	/**
	 * The settings a send reads (the user's saved model and profile, an open chat's own model and
	 * persona) are still loading: sends wait so the message uses them. Typing doesn't wait.
	 */
	isSettingsLoading?: boolean;
	/** A new chat needs a text prompt; an existing chat also accepts attachment-only replies. */
	requiresText?: boolean;
	stop: () => void;
	/** Resolves whether the message went out; if it didn't, the input gives the text back. */
	onSendAction: (message: string, options: { enableSearch: boolean }) => Promise<boolean>;
	files: File[];
	onFileUploadAction: (files: File[]) => void;
	onFileRemoveAction: (file: File) => void;
	onSuggestionAction: (suggestion: string) => void;
	hasSuggestions?: boolean;
	onSelectModelAction: (model: string) => void;
	selectedModel: string;
	isUserAuthenticated: boolean;
	onSelectSystemPromptAction: (personaId: string) => void;
	selectedPersonaId?: string;
	isReasoningModel: boolean;
	reasoningEffort: ReasoningEffort;
	onSelectReasoningEffortAction: (reasoningEffort: ReasoningEffort) => void;
	/**
	 * Shown until the user types. A new value (e.g. a failed ?q= link's query) replaces an empty
	 * input, or goes ahead of what the user typed.
	 */
	initialValue?: string;
};

/**
 * Text handed back to the input (a message that didn't go out, a failed ?q= link's query) goes
 * ahead of what was typed since, so neither is lost, unless that is the same text typed again.
 */
function restoreAheadOf(draft: string | null, text: string): string {
	if (!draft || draft.trim() === text.trim()) {
		return draft || text;
	}
	return `${text}\n\n${draft}`;
}

export function ChatInput({
	status,
	isStartingChat = false,
	isSettingsLoading = false,
	requiresText = false,
	stop,
	onSendAction,
	files,
	onFileUploadAction,
	onFileRemoveAction,
	onSuggestionAction,
	hasSuggestions,
	onSelectModelAction,
	selectedModel,
	isUserAuthenticated,
	onSelectSystemPromptAction,
	selectedPersonaId,
	isReasoningModel,
	reasoningEffort,
	onSelectReasoningEffortAction,
	initialValue = "",
}: ChatInputProps) {
	const isRequestActive = status === "streaming" || status === "submitted";
	// Creating a chat can take seconds before the request exists
	const isStartPending = isStartingChat && !isRequestActive;
	// A held send keeps the message in the input
	const isSendHeld = isStartingChat || isSettingsLoading;

	// Local state for input value to prevent parent re-renders
	const [draftValue, setDraftValue] = useState<string | null>(null);
	const [shownInitialValue, setShownInitialValue] = useState(initialValue);
	if (initialValue !== shownInitialValue) {
		setShownInitialValue(initialValue);
		// An empty input just shows it; otherwise it goes ahead of what the user typed, never over it
		if (!draftValue) {
			setDraftValue(null);
		} else if (initialValue) {
			setDraftValue(restoreAheadOf(draftValue, initialValue));
		}
	}
	const value = draftValue ?? initialValue;
	const [searchEnabled, setSearchEnabled] = useState(false);
	const toggleSearch = useCallback(() => {
		setSearchEnabled((prev) => !prev);
	}, []);
	const textareaRef = useRef<HTMLTextAreaElement | null>(null);

	const isEmpty = value.trim() === "";
	const needsText = isUserAuthenticated && requiresText && files.length > 0 && isEmpty;
	const canSend = !isUserAuthenticated || !isEmpty || (!requiresText && files.length > 0);
	const handleValueChange = useCallback((nextValue: string) => {
		setDraftValue(nextValue);
	}, []);

	// Clears the input at once. A message that didn't go out (e.g. sign-in required) comes
	// back, ahead of anything typed while it was on its way
	const send = useCallback(() => {
		if (!canSend) return;
		const message = value;
		setDraftValue("");
		void onSendAction(message, { enableSearch: searchEnabled }).then((sent) => {
			if (!sent) {
				setDraftValue((current) => restoreAheadOf(current, message));
			}
		});
	}, [canSend, onSendAction, searchEnabled, value]);

	// Enter while saved settings load sends nothing, so the status says why, then that sending works
	// once they arrive; that lasts until the next hold or request, so it is never stale or repeated
	const [settingsWait, setSettingsWait] = useState<"idle" | "waiting" | "ready">("idle");
	if (settingsWait === "waiting" && !isSettingsLoading) {
		setSettingsWait("ready");
	} else if (settingsWait === "ready" && (isSendHeld || isRequestActive)) {
		setSettingsWait("idle");
	}

	const handleKeyDown = useCallback(
		(e: React.KeyboardEvent) => {
			if (isRequestActive || e.key !== "Enter" || e.shiftKey) {
				return;
			}
			if (isSendHeld) {
				if (isSettingsLoading) {
					setSettingsWait("waiting");
				}
				return;
			}
			e.preventDefault();
			send();
		},
		[send, isRequestActive, isSendHeld, isSettingsLoading],
	);

	const handleMainClick = () => {
		if (isRequestActive) {
			stop();
			return;
		}
		if (isSendHeld) {
			return;
		}

		send();
	};

	const handleSuggestionClick = useCallback(
		(suggestion: string) => {
			setDraftValue(suggestion);
			if (!isSendHeld && !isRequestActive) onSuggestionAction(suggestion);
		},
		[onSuggestionAction, isSendHeld, isRequestActive],
	);

	const handlePaste = useCallback(
		(e: ClipboardEvent) => {
			const items = e.clipboardData?.items;
			if (!items) {
				return;
			}

			// Check if there are any file items in the clipboard (not just text)
			const hasFiles = Array.from(items).some((item) => item.kind === "file");
			// If user is not authenticated and trying to paste files, prevent it
			if (!isUserAuthenticated && hasFiles) {
				e.preventDefault();
				return;
			}

			// If no files or user is authenticated, allow default text paste behavior
			if (!hasFiles) {
				return;
			}

			// Handle image pasting for authenticated users
			const imageFiles: File[] = [];
			const allowed = new Set<string>(PASTE_ALLOWED_MIME as readonly string[]);
			let hadInvalidType = false;
			let hadTooLarge: { size: number } | null = null;

			for (const item of Array.from(items)) {
				if (item.type && allowed.has(item.type)) {
					const file = item.getAsFile();
					if (file) {
						if (file.size > UPLOAD_MAX_BYTES) {
							hadTooLarge = { size: file.size };
							continue;
						}
						const newFile = new File(
							[file],
							`pasted-image-${Date.now()}.${file.type.split("/")[1]}`,
							{ type: file.type },
						);
						imageFiles.push(newFile);
					}
				} else if (item.type.startsWith("image/")) {
					hadInvalidType = true;
				}
			}

			if (imageFiles.length > 0) {
				onFileUploadAction(imageFiles);
			} else {
				// If there were image items but none matched allowed types, show feedback
				const hadAnyImages = Array.from(items).some((it) =>
					it.type.startsWith("image/"),
				);
				if (hadAnyImages) {
					e.preventDefault();
					if (hadTooLarge) {
						toast({
							title: "File too large",
							description: `Max ${UPLOAD_MAX_LABEL} per file`,
							status: "error",
						});
					} else if (hadInvalidType) {
						toast({
							title: "File not supported",
							description: `Allowed: ${getAllowedLabel(Array.from(allowed))}`,
							status: "error",
						});
					}
				}
			}
		},
		[isUserAuthenticated, onFileUploadAction],
	);

	useEffect(() => {
		const el = textareaRef.current;
		if (!el) {
			return;
		}
		el.addEventListener("paste", handlePaste);
		return () => el.removeEventListener("paste", handlePaste);
	}, [handlePaste]);

	// Auto-focus on typing: focus the textarea when user starts typing
	useEffect(() => {
		const handleGlobalKeyDown = (e: KeyboardEvent) => {
			// Don't interfere if input is already focused or disabled
			if (isRequestActive || !textareaRef.current) {
				return;
			}

			// Space activates the focused answer control, including Radix checkboxes.
			const activeElement = document.activeElement;
			if (
				activeElement?.closest("[data-interactive-answer]") ||
				activeElement?.matches("input, textarea") ||
				(activeElement instanceof HTMLElement && activeElement.isContentEditable)
			) {
				return;
			}

			// Don't focus on modifier keys, function keys, or special keys
			if (e.ctrlKey || e.metaKey || e.altKey) {
				return;
			}

			// Only focus on printable characters (exclude special keys)
			const isPrintableChar =
				e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey;

			if (isPrintableChar && textareaRef.current) {
				// Focus the textarea and let the character be typed normally
				textareaRef.current.focus();
			}
		};

		document.addEventListener("keydown", handleGlobalKeyDown);
		return () => document.removeEventListener("keydown", handleGlobalKeyDown);
	}, [isRequestActive]);

	// Compute tooltip text and icon without nested ternary expressions
	const sendLabel = isUserAuthenticated ? "Send message" : "Sign in to send";
	let placeholder = isUserAuthenticated ? "How can I help you today?" : "Sign in to send a message";
	let tooltipText = sendLabel;
	let sendIcon = <ArrowUp className="size-4" />;
	if (isRequestActive) {
		tooltipText = "Stop";
		sendIcon = <Stop className="size-4" />;
	} else if (isStartPending) {
		tooltipText = "Starting your chat…";
		sendIcon = <SpinnerGapIcon aria-hidden="true" className="size-4 animate-spin" />;
	} else if (isSettingsLoading) {
		placeholder = isUserAuthenticated ? "Loading your settings…" : "Checking your session…";
		tooltipText = placeholder;
	} else if (needsText) {
		placeholder = "Add a message to start this chat";
		tooltipText = placeholder;
	}
	// Announced to screen readers: why a send is waiting, and when it no longer is
	let holdStatus = "";
	if (isStartPending) {
		holdStatus = "Starting your chat…";
	} else if (settingsWait === "waiting") {
		holdStatus = placeholder;
	} else if (!isSettingsLoading && !isRequestActive && needsText) {
		holdStatus = placeholder;
	} else if (settingsWait === "ready") {
		holdStatus = isUserAuthenticated ? "Ready to send." : "Sign in to send.";
	}

	return (
		<div className="relative flex w-full flex-col gap-4">
			<span aria-live="polite" className="sr-only" role="status">
				{holdStatus}
			</span>
				{hasSuggestions ? (
					<PromptSystem
						selectedModel={selectedModel}
						isEmpty={isEmpty}
						onSelectSystemPrompt={onSelectSystemPromptAction}
						onSuggestion={handleSuggestionClick}
						onValueChange={handleValueChange}
						selectedPersonaId={selectedPersonaId}
					/>
				) : null}
			<div className="relative order-2 px-2 pb-3 sm:pb-4 md:order-1">
					<PromptInput
						className="relative z-10 p-0 pb-2 backdrop-blur-xl"
						maxHeight={200}
						onValueChange={handleValueChange}
						value={value}
					>
					<FileList files={files} onFileRemoveAction={onFileRemoveAction} />
					<PromptInputTextarea
						className="mt-2 ml-2 text-foreground leading-[1.3]"
						disabled={isRequestActive}
						onKeyDown={handleKeyDown}
						placeholder={placeholder}
						ref={textareaRef}
					/>
					<PromptInputActions className="mt-5 w-full justify-between px-2 sm:px-2">
						<div className="flex origin-left scale-90 transform gap-1 sm:scale-100 sm:gap-2">
							<ButtonFileUpload
								isUserAuthenticated={isUserAuthenticated}
								model={selectedModel}
								onFileUpload={onFileUploadAction}
							/>
							<ButtonToolsDropdown
								isUserAuthenticated={isUserAuthenticated}
								onToggleSearch={toggleSearch}
								searchEnabled={searchEnabled}
								selectedModel={selectedModel}
							/>
							{searchEnabled ? (
								<Button
									aria-label="Disable search"
									className="group hidden size-9 rounded-full border border-blue-200 bg-blue-50 p-0 sm:flex dark:border-blue-800 dark:bg-blue-950/30"
									onClick={toggleSearch}
									size="sm"
									type="button"
									variant="outline"
								>
									<Globe className="size-4 text-blue-700 transition-opacity group-hover:opacity-0 dark:text-blue-400" />
									<X className="absolute size-4 text-blue-700 opacity-0 transition-opacity group-hover:opacity-100 dark:text-blue-400" />
								</Button>
							) : null}
							<SelectModel
								isUserAuthenticated={isUserAuthenticated}
								onSelectModel={onSelectModelAction}
								selectedModel={selectedModel}
							/>
							{isReasoningModel ? (
								<SelectReasoningEffort
									isUserAuthenticated={isUserAuthenticated}
									modelId={selectedModel}
									onSelectReasoningEffortAction={onSelectReasoningEffortAction}
									reasoningEffort={reasoningEffort}
								/>
							) : null}
						</div>
						<PromptInputAction tooltip={tooltipText}>
							<Button
								aria-busy={isStartPending}
								aria-label={isRequestActive ? "Stop" : sendLabel}
								className="origin-right scale-90 transform rounded-full transition-all duration-300 ease-out sm:scale-100"
								disabled={!isRequestActive && (isSendHeld || !canSend)}
								onClick={handleMainClick}
								size="sm"
								type="button"
							>
								{sendIcon}
							</Button>
						</PromptInputAction>
					</PromptInputActions>
				</PromptInput>
			</div>
		</div>
	);
}
