import type { UIMessage as MessageType } from "@ai-sdk/react";
import type { Infer } from "convex/values";
import React, { useCallback, useState } from "react";
import type { ReasoningEffort } from "@/lib/config/schemas";
import { messageText } from "@/lib/interactive-answer/text";
import type { Message as MessageSchema } from "../../../convex/schema/message";
import { MessageAssistant } from "./message-assistant";
import { MessageUser } from "./message-user";

export type MessageProps = {
	variant: MessageType["role"];
	expectsView?: boolean;
	model?: string;
	id: string;
	isLast?: boolean;
	readOnly?: boolean;
	onDelete: (id: string) => void;
	onEdit: (
		id: string,
		newText: string,
		options: {
			model: string;
			enableSearch: boolean;
			files: File[];
			reasoningEffort: ReasoningEffort;
			removedFileUrls?: string[];
		},
	) => void;
	onReload: (id: string) => void;
	onBranch: () => void;
	hasScrollAnchor?: boolean;
	parts?: MessageType["parts"];
	status?: "streaming" | "ready" | "submitted" | "error"; // Add status prop
	metadata?: Infer<typeof MessageSchema>["metadata"];
	isUserAuthenticated?: boolean;
	isReasoningModel?: boolean;
	reasoningEffort?: ReasoningEffort;
};

function MessageComponent({
	variant,
	expectsView,
	model,
	id,
	isLast,
	readOnly,
	onDelete,
	onEdit,
	onReload,
	onBranch,
	hasScrollAnchor,
	parts,
	status, // Receive status prop
	metadata,
	isUserAuthenticated = false,
	isReasoningModel = false,
	reasoningEffort = "none",
}: MessageProps) {
	const [copied, setCopied] = useState(false);

	const copyToClipboard = useCallback(() => {
		const textContent = messageText(parts ?? []);
		navigator.clipboard.writeText(textContent);
		setCopied(true);
		setTimeout(() => setCopied(false), 500);
	}, [parts]);

	if (variant === "user") {
		return (
			<MessageUser
				copied={copied}
				copyToClipboard={copyToClipboard}
				editFiles={[]}
				hasScrollAnchor={hasScrollAnchor}
				id={id}
				isReasoningModel={isReasoningModel}
				isSearchEnabled={metadata?.includeSearch ?? false}
				isUserAuthenticated={isUserAuthenticated}
				onDelete={onDelete}
				onEdit={onEdit}
				parts={parts}
				readOnly={readOnly}
				reasoningEffort={reasoningEffort}
				selectedModel={model ?? ""}
				status={status}
			/>
		);
	}

	if (variant === "assistant") {
		return (
			<MessageAssistant
				copied={copied}
				copyToClipboard={copyToClipboard}
				expectsView={expectsView}
				hasScrollAnchor={hasScrollAnchor}
				id={id}
				isLast={isLast}
				metadata={metadata}
				model={model}
				onBranch={onBranch}
				onReload={onReload}
				parts={parts}
				readOnly={readOnly}
				status={status}
			/>
		);
	}

	return null;
}

// Regenerate must use the latest model and reasoning settings.
const equalMessage = (a: MessageProps, b: MessageProps) =>
	a.id === b.id &&
	a.variant === b.variant &&
	a.expectsView === b.expectsView &&
	a.isLast === b.isLast &&
	a.hasScrollAnchor === b.hasScrollAnchor &&
	a.model === b.model &&
	a.readOnly === b.readOnly &&
	a.status === b.status &&
	a.metadata === b.metadata &&
	a.isUserAuthenticated === b.isUserAuthenticated &&
	a.isReasoningModel === b.isReasoningModel &&
	a.reasoningEffort === b.reasoningEffort &&
	a.parts === b.parts &&
	a.onReload === b.onReload &&
	a.onDelete === b.onDelete &&
	a.onEdit === b.onEdit;
// onBranch is bound to the message ID in the conversation.

export const Message = React.memo(MessageComponent, equalMessage);
Message.displayName = "Message";
