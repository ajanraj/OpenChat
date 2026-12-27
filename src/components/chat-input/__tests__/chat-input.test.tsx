import type { ChatStatus } from "ai";
import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { describe, expect, it, vi } from "vitest";
import { Checkbox } from "@/components/ui/checkbox";
import { TooltipProvider } from "@/components/ui/tooltip";
import { ChatInput } from "../chat-input";

vi.mock("../button-file-upload", () => ({ ButtonFileUpload: () => null }));
vi.mock("../button-tools-dropdown", () => ({ ButtonToolsDropdown: () => null }));
vi.mock("../file-list", () => ({ FileList: () => null }));
vi.mock("../prompt-system", () => ({ PromptSystem: () => null }));
vi.mock("../select-model", () => ({ SelectModel: () => null }));
vi.mock("../select-reasoning-effort", () => ({ SelectReasoningEffort: () => null }));

type InputState = {
	isUserAuthenticated?: boolean;
	requiresText?: boolean;
	files?: File[];
	status?: ChatStatus;
	isStartingChat?: boolean;
	isSettingsLoading?: boolean;
	initialValue?: string;
};

function renderInput(initial: InputState) {
	const stop = vi.fn<() => void>();
	const onSendAction = vi.fn<(message: string, options: { enableSearch: boolean }) => Promise<boolean>>(
		async () => true,
	);
	const input = ({
		status = "ready",
		isUserAuthenticated = true,
		requiresText = false,
		files = [],
		isStartingChat = false,
		isSettingsLoading = false,
		initialValue = "hello",
	}: InputState) => (
		<ChatInput
			files={files}
			initialValue={initialValue}
			isReasoningModel={false}
			isSettingsLoading={isSettingsLoading}
			isStartingChat={isStartingChat}
			isUserAuthenticated={isUserAuthenticated}
			onFileRemoveAction={vi.fn()}
			onFileUploadAction={vi.fn()}
			onSelectModelAction={vi.fn()}
			onSelectReasoningEffortAction={vi.fn()}
			onSelectSystemPromptAction={vi.fn()}
			onSendAction={onSendAction}
			onSuggestionAction={vi.fn()}
			reasoningEffort="none"
			requiresText={requiresText}
			selectedModel="gpt-5.4-nano"
			status={status}
			stop={stop}
		/>
	);
	const { rerender } = render(input(initial), { wrapper: TooltipProvider });
	const name = initial.isUserAuthenticated === false ? "Sign in to send" : "Send message";
	const button = screen.getByRole<HTMLButtonElement>("button", {
		name: initial.status === "streaming" || initial.status === "submitted" ? "Stop" : name,
	});
	const textarea = screen.getByRole<HTMLTextAreaElement>("textbox");
	return { button, textarea, stop, onSendAction, update: (next: InputState) => rerender(input(next)) };
}

describe("Chat input keyboard focus", () => {
	it("leaves Space with an answer checkbox while keeping type-to-focus elsewhere", () => {
		const { textarea } = renderInput({});
		render(<section data-interactive-answer=""><Checkbox aria-label="Packed" /></section>);
		const checkbox = screen.getByRole("checkbox");
		checkbox.focus();
		fireEvent.keyDown(checkbox, { key: " " });
		expect(document.activeElement).toBe(checkbox);
		checkbox.blur();
		fireEvent.keyDown(document.body, { key: "a" });
		expect(document.activeElement).toBe(textarea);
	});
});

describe("Signed-out chat input", () => {
	it("announces the session check, then offers sign-in without requiring a draft", () => {
		const { button, textarea, onSendAction, update } = renderInput({
			isUserAuthenticated: false,
			isSettingsLoading: true,
			initialValue: "",
		});
		expect(button.disabled).toBe(true);
		expect(textarea.placeholder).toBe("Checking your session…");
		update({ isUserAuthenticated: false, initialValue: "" });
		expect(button.disabled).toBe(false);
		expect(textarea.placeholder).toBe("Sign in to send a message");
		fireEvent.click(button);
		expect(onSendAction).toHaveBeenCalledExactlyOnceWith("", { enableSearch: false });
	});
});

describe("ChatInput while a new chat starts", () => {
	it("holds the typed message until the chat's request exists, while typing stays open", () => {
		const { button, textarea, onSendAction } = renderInput({ isStartingChat: true });

		expect(textarea.disabled).toBe(false);
		// Held: Enter neither sends nor adds a line (the textarea never adds one on Enter)
		expect(fireEvent.keyDown(textarea, { key: "Enter" })).toBe(false);
		expect(onSendAction).not.toHaveBeenCalled();
		expect(button.disabled).toBe(true);
		// The spinner shows the chat and first response are on their way, and screen readers hear it
		expect(button.getAttribute("aria-busy")).toBe("true");
		expect(screen.getByRole("status").textContent).toBe("Starting your chat…");
		fireEvent.click(button);

		expect(onSendAction).not.toHaveBeenCalled();
		expect(textarea.value).toBe("hello");
	});

	it("lets the first response be stopped once it streams", () => {
		const { button, stop, onSendAction } = renderInput({
			status: "streaming",
			isStartingChat: true,
		});

		expect(button.disabled).toBe(false);
		expect(button.getAttribute("aria-busy")).toBe("false");
		fireEvent.click(button);

		expect(stop).toHaveBeenCalledTimes(1);
		expect(onSendAction).not.toHaveBeenCalled();
	});
});

describe("ChatInput with attachments", () => {
	const files = [new File(["fixture"], "notes.txt")];

	it("requires text alongside uploads when starting a new chat", () => {
		const { button, textarea, onSendAction, update } = renderInput({
			initialValue: "  ",
			requiresText: true,
		});
		const liveStatus = screen.getByRole("status");
		expect(liveStatus.textContent).toBe("");

		update({ files, initialValue: "  ", requiresText: true });
		expect(screen.getByRole("status")).toBe(liveStatus);
		expect(liveStatus.textContent).toBe("Add a message to start this chat");
		expect(button.disabled).toBe(true);
		fireEvent.click(button);
		fireEvent.keyDown(textarea, { key: "Enter" });

		fireEvent.change(textarea, { target: { value: "Please summarize the file" } });
		expect(liveStatus.textContent).toBe("");
		expect(button.disabled).toBe(false);
		expect(onSendAction).not.toHaveBeenCalled();
	});

	it.each(["click", "Enter"] as const)("sends attachment-only messages by %s in an existing chat", (trigger) => {
		const { button, textarea, onSendAction } = renderInput({ files, initialValue: "" });
		expect(button.disabled).toBe(false);
		if (trigger === "click") fireEvent.click(button);
		else fireEvent.keyDown(textarea, { key: "Enter" });
		expect(onSendAction).toHaveBeenCalledExactlyOnceWith("", { enableSearch: false });
	});
});

describe("ChatInput while saved settings load", () => {
	it("announces loading before the text requirement", () => {
		const files = [new File(["fixture"], "notes.txt")];
		const { textarea, update } = renderInput({
			isSettingsLoading: true,
			initialValue: "",
			requiresText: true,
			files,
		});
		fireEvent.keyDown(textarea, { key: "Enter" });
		expect(screen.getByRole("status").textContent).toBe("Loading your settings…");
		update({ initialValue: "", requiresText: true, files });
		expect(screen.getByRole("status").textContent).toBe("Add a message to start this chat");
	});

	it("retains the chat-start spinner when settings are loading too", () => {
		const { button } = renderInput({
			isStartingChat: true,
			isSettingsLoading: true,
			initialValue: "",
			requiresText: true,
			files: [new File(["fixture"], "notes.txt")],
		});
		expect(button.disabled).toBe(true);
		expect(button.getAttribute("aria-busy")).toBe("true");
		expect(button.querySelector(".animate-spin")).not.toBeNull();
		expect(screen.getByRole("status").textContent).toBe("Starting your chat…");
	});

	it("keeps typing open and holds the message until the settings arrive", () => {
		const { button, textarea, onSendAction, update } = renderInput({ isSettingsLoading: true });

		expect(textarea.disabled).toBe(false);
		expect(button.disabled).toBe(true);
		// Nothing to announce until the user tries to send
		expect(screen.getByRole("status").textContent).toBe("");
		expect(fireEvent.keyDown(textarea, { key: "Enter" })).toBe(false);
		expect(onSendAction).not.toHaveBeenCalled();
		expect(textarea.value).toBe("hello");
		expect(screen.getByRole("status").textContent).toBe("Loading your settings…");

		update({ isSettingsLoading: false });
		expect(screen.getByRole("status").textContent).toBe("Ready to send.");
		expect(button.disabled).toBe(false);
		fireEvent.keyDown(textarea, { key: "Enter" });

		expect(onSendAction).toHaveBeenCalledExactlyOnceWith("hello", { enableSearch: false });
		// A new chat's start ends it, so it isn't announced again once the chat has started
		update({ isStartingChat: true });
		expect(screen.getByRole("status").textContent).toBe("Starting your chat…");
		update({});
		expect(screen.getByRole("status").textContent).toBe("");

		// So does an existing chat's request
		update({ isSettingsLoading: true });
		fireEvent.keyDown(textarea, { key: "Enter" });
		update({});
		expect(screen.getByRole("status").textContent).toBe("Ready to send.");
		update({ status: "submitted" });
		expect(screen.getByRole("status").textContent).toBe("");
		update({});
		expect(screen.getByRole("status").textContent).toBe("");
	});
});

describe("ChatInput after a send", () => {
	it("clears the message once it went out", async () => {
		const { textarea, onSendAction } = renderInput({});

		fireEvent.keyDown(textarea, { key: "Enter" });

		await waitFor(() => expect(onSendAction).toHaveBeenCalledTimes(1));
		expect(textarea.value).toBe("");
	});

	it("gives the message back when it didn't go out", async () => {
		const { textarea, button, onSendAction } = renderInput({ isUserAuthenticated: false });
		expect(button.getAttribute("aria-label")).toBe("Sign in to send");
		// The signed-out submit opens the dialog rather than sending.
		onSendAction.mockResolvedValue(false);

		fireEvent.keyDown(textarea, { key: "Enter" });
		expect(textarea.value).toBe("");

		await waitFor(() => expect(textarea.value).toBe("hello"));
	});

	it("gives the message back ahead of a follow-up typed while it was starting", async () => {
		let finish: (sent: boolean) => void = () => undefined;
		const { textarea, onSendAction, update } = renderInput({});
		onSendAction.mockReturnValue(
			new Promise((resolve) => {
				finish = resolve;
			}),
		);

		fireEvent.keyDown(textarea, { key: "Enter" });
		update({ isStartingChat: true });
		fireEvent.change(textarea, { target: { value: "and another thing" } });
		finish(false);
		update({ isStartingChat: false });

		await waitFor(() => expect(textarea.value).toBe("hello\n\nand another thing"));
	});

	it("gives back one copy of a message that was typed again while it was starting", async () => {
		let finish: (sent: boolean) => void = () => undefined;
		const { textarea, onSendAction } = renderInput({});
		onSendAction.mockReturnValue(
			new Promise((resolve) => {
				finish = resolve;
			}),
		);

		fireEvent.keyDown(textarea, { key: "Enter" });
		fireEvent.change(textarea, { target: { value: "hello " } });
		finish(false);

		await waitFor(() => expect(onSendAction).toHaveBeenCalledTimes(1));
		await waitFor(() => expect(textarea.value).toBe("hello "));
	});
});

describe("ChatInput when its initial value changes", () => {
	it("shows a query handed back into an input the user cleared", () => {
		const { textarea, update } = renderInput({ initialValue: "" });
		fireEvent.change(textarea, { target: { value: "half a thought" } });
		fireEvent.change(textarea, { target: { value: "" } });

		// e.g. a ?q= link whose start failed
		update({ initialValue: "from the link" });

		expect(textarea.value).toBe("from the link");
	});

	it("puts the query ahead of what the user typed, keeping both", () => {
		const { textarea, update } = renderInput({ initialValue: "" });
		fireEvent.change(textarea, { target: { value: "my own words" } });

		update({ initialValue: "from the link" });

		expect(textarea.value).toBe("from the link\n\nmy own words");
	});

	it("doesn't repeat a query the user already typed", () => {
		const { textarea, update } = renderInput({ initialValue: "" });
		fireEvent.change(textarea, { target: { value: "from the link" } });

		update({ initialValue: "from the link" });

		expect(textarea.value).toBe("from the link");
	});
});
