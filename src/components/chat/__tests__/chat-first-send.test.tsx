import type { FileUIPart } from "ai";
import { act, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import Chat from "../chat";

type ChatInputProps = {
	status: string;
	isStartingChat?: boolean;
	isSettingsLoading?: boolean;
	initialValue?: string;
	selectedModel: string;
	onSendAction: (message: string, options: { enableSearch: boolean }) => Promise<boolean>;
	onSuggestionAction: (suggestion: string) => void;
	onFileUploadAction: (files: File[]) => void;
};

const mocks = vi.hoisted(() => ({
	chatInput: { current: null as ChatInputProps | null },
	// The messages the open conversation shows
	conversation: { current: [] as { role: string }[] },
	navigate: vi.fn<(options: { to: string; replace?: boolean }) => void>(),
	search: { current: {} as Record<string, string> },
	user: {
		current: { user: null as { _id: string; isAnonymous: boolean } | null, isLoading: false },
	},
	profile: {
		current: { activeProfile: undefined as { _id: string } | undefined, isProfilesLoading: false },
	},
	chatId: { current: null as string | null },
	session: { current: "original" },
	isQueryLoading: { current: false },
	files: { current: [] as File[] },
	clearFiles: vi.fn<() => void>(),
	restoreFiles: vi.fn<(files: readonly File[]) => void>(),
	processFiles: vi.fn<() => Promise<FileUIPart[]>>(async () => []),
	addFiles: vi.fn<(files: File[]) => void>(),
	handleCreateChat:
		vi.fn<
			(title: string, model: string, personaId?: string, profileId?: string) => Promise<string | null>
		>(),
	sendMessages: vi.fn<(options: { body?: object }) => Promise<ReadableStream>>(
		async () =>
			new ReadableStream({
				start(controller) {
					controller.close();
				},
			}),
	),
}));

vi.mock("@/components/chat-input/chat-input", () => ({
	ChatInput: (props: ChatInputProps) => {
		mocks.chatInput.current = props;
		return null;
	},
}));
vi.mock("@/components/chat/conversation", () => ({
	Conversation: ({ messages }: { messages: { role: string }[] }) => {
		mocks.conversation.current = messages;
		return null;
	},
}));
vi.mock("../dialog-auth", () => ({
	DialogAuth: ({ open }: { open: boolean }) =>
		open ? <div role="dialog" aria-label="Sign in to send" /> : null,
}));
vi.mock("@/components/ui/toast", () => ({ toast: vi.fn() }));
vi.mock("@convex-dev/react-query", () => ({ convexQuery: () => ({}) }));
vi.mock("@tanstack/react-query", () => ({
	useQuery: () => ({ data: undefined, isLoading: mocks.isQueryLoading.current }),
}));
vi.mock("@tanstack/react-router", () => ({
	useRouter: () => ({ navigate: mocks.navigate }),
	useSearch: () => mocks.search.current,
}));
vi.mock("convex/react", () => ({ useMutation: () => vi.fn() }));
vi.mock("@/lib/chat-transport", () => ({
	createChatTransport: () => ({ sendMessages: mocks.sendMessages, reconnectToStream: async () => null }),
	isChatSessionActive: (scope: string | null) => scope !== null && scope === currentScope(),
}));
vi.mock("@/providers/chat-session-provider", () => ({
	useChatSession: () => ({
		chatId: mocks.chatId.current,
		isDeleting: false,
		setIsDeleting: () => undefined,
	}),
}));
vi.mock("@/providers/profile-provider", () => ({
	useProfile: () => mocks.profile.current,
}));
const currentScope = () => {
	const user = mocks.user.current.user;
	return user && !user.isAnonymous ? `${user._id}:${mocks.session.current}` : null;
};
vi.mock("@/providers/user-provider", () => ({
	useUser: () => ({
		...mocks.user.current,
		chatScope: currentScope(),
		hasPremium: false,
		hasApiKey: new Map(),
		isApiKeysLoading: false,
	}),
}));
vi.mock("@/hooks/use-chat-operations", () => ({
	useChatOperations: () => ({
		handleCreateChat: mocks.handleCreateChat,
		handleModelChange: vi.fn(),
		handleBranch: vi.fn(),
		handleDeleteMessage: vi.fn(),
	}),
}));
vi.mock("@/hooks/use-chat-validation", () => ({
	useChatValidation: () => ({
		checkRateLimits: () => true,
		validateModelAccess: () => true,
		validateSearchQuery: (query: string) => query,
	}),
}));
vi.mock("@/hooks/use-file-handling", () => ({
	useFileHandling: () => ({
		files: mocks.files.current,
		addFiles: mocks.addFiles,
		removeFile: vi.fn(),
		clearFiles: mocks.clearFiles,
		restoreFiles: mocks.restoreFiles,
		processFiles: mocks.processFiles,
		createOptimisticFiles: () => [],
		hasFiles: mocks.files.current.length > 0,
		uploadFile: vi.fn(),
		saveFileAttachment: vi.fn(),
	}),
}));
vi.mock("@/hooks/use-document-title", () => ({ useDocumentTitle: () => undefined }));

const account = { user: { _id: "users:1", isAnonymous: false }, isLoading: false };

function holdCreation() {
	const pending = Promise.withResolvers<string>();
	mocks.handleCreateChat.mockReturnValue(pending.promise);
	return () => pending.resolve(`chats:pending-${++createdChats}`);
}

// Unique across tests: the chat registry is module state.
let createdChats = 0;

describe("Chat first send", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		mocks.search.current = {};
		mocks.user.current = account;
		mocks.profile.current = { activeProfile: undefined, isProfilesLoading: false };
		mocks.chatId.current = null;
		mocks.session.current = "original";
		mocks.isQueryLoading.current = false;
		mocks.files.current = [];
		mocks.handleCreateChat.mockImplementation(async () => `chats:new-${++createdChats}`);
		mocks.processFiles.mockResolvedValue([]);
	});

	it("starts one chat when a member sends again while creation is pending", async () => {
		const finishCreation = holdCreation();
		render(<Chat />);

		// Block bodies: the handlers return submit's promise, which would make act async
		act(() => {
			mocks.chatInput.current?.onSendAction("first", { enableSearch: false });
		});
		// The input holds further sends while the chat starts
		expect(mocks.chatInput.current?.isStartingChat).toBe(true);
		// A second send that gets past the input's own hold (mocked out here)
		act(() => {
			mocks.chatInput.current?.onSuggestionAction("second");
		});

		await act(async () => {
			finishCreation();
		});
		await vi.waitFor(() => expect(mocks.sendMessages).toHaveBeenCalledTimes(1));

		expect(mocks.handleCreateChat).toHaveBeenCalledTimes(1);
		expect(mocks.handleCreateChat.mock.calls[0]?.[0]).toBe("first");
		await vi.waitFor(() => expect(mocks.chatInput.current?.isStartingChat).toBe(false));
	});

	it("starts one chat when a member sends while a ?q= link is starting one", async () => {
		mocks.search.current = { model: "gpt-5.4-nano", q: "from the link" };
		const finishCreation = holdCreation();
		render(<Chat />);
		expect(mocks.chatInput.current?.isStartingChat).toBe(true);

		act(() => {
			mocks.chatInput.current?.onSuggestionAction("manual");
		});
		await act(async () => {
			finishCreation();
		});
		await vi.waitFor(() => expect(mocks.sendMessages).toHaveBeenCalledTimes(1));

		expect(mocks.handleCreateChat).toHaveBeenCalledTimes(1);
		expect(mocks.handleCreateChat.mock.calls[0]?.[0]).toBe("from the link");
	});

	it("waits for a returning user's saved profile before starting a ?q= chat", async () => {
		mocks.search.current = { model: "gpt-5.4-nano", q: "from the link" };
		mocks.profile.current = { activeProfile: undefined, isProfilesLoading: true };
		const { rerender } = render(<Chat />);

		// Typed sends wait too
		expect(mocks.chatInput.current?.isSettingsLoading).toBe(true);
		await act(async () => {});
		expect(mocks.handleCreateChat).not.toHaveBeenCalled();

		mocks.profile.current = { activeProfile: { _id: "profiles:work" }, isProfilesLoading: false };
		rerender(<Chat />);

		await vi.waitFor(() => expect(mocks.handleCreateChat).toHaveBeenCalledTimes(1));
		expect(mocks.handleCreateChat.mock.calls[0]?.[3]).toBe("profiles:work");
		expect(mocks.chatInput.current?.isSettingsLoading).toBe(false);
	});

	it.each([
		{ state: "signed out", user: null },
		{ state: "a retained guest row", user: { _id: "users:old", isAnonymous: true } },
	])("opens sign-in before a typed send or suggestion for $state", async ({ user }) => {
		mocks.user.current = { user, isLoading: false };
		render(<Chat />);
		expect(mocks.chatInput.current?.isSettingsLoading).toBe(false);
		let sent: boolean | undefined;
		await act(async () => {
			sent = await mocks.chatInput.current?.onSendAction("draft", { enableSearch: false });
			mocks.chatInput.current?.onSuggestionAction("suggestion");
			mocks.chatInput.current?.onFileUploadAction([new File(["file"], "notes.txt")]);
		});

		expect(sent).toBe(false);
		expect(await screen.findByRole("dialog", { name: "Sign in to send" })).toBeTruthy();
		expect(mocks.addFiles).not.toHaveBeenCalled();
		expect(mocks.processFiles).not.toHaveBeenCalled();
		expect(mocks.handleCreateChat).not.toHaveBeenCalled();
		expect(mocks.sendMessages).not.toHaveBeenCalled();
	});

	it("does not start a request while checking the session", async () => {
		mocks.user.current = { user: null, isLoading: true };
		render(<Chat />);
		await act(async () => {
			await mocks.chatInput.current?.onSendAction("hello", { enableSearch: false });
			mocks.chatInput.current?.onSuggestionAction("example");
		});
		expect(screen.queryByRole("dialog")).toBeNull();
		expect(mocks.handleCreateChat).not.toHaveBeenCalled();
		expect(mocks.sendMessages).not.toHaveBeenCalled();
	});

	it("does not upload or send if the session ends during creation", async () => {
		const finishCreation = holdCreation();
		mocks.files.current = [new File(["private"], "notes.txt")];
		const { rerender } = render(<Chat />);
		act(() => {
			mocks.chatInput.current?.onSendAction("draft", { enableSearch: false });
		});
		expect(mocks.handleCreateChat).toHaveBeenCalledOnce();
		mocks.user.current = { user: null, isLoading: false };
		rerender(<Chat />);
		await act(async () => {
			finishCreation();
		});
		expect(mocks.processFiles).not.toHaveBeenCalled();
		expect(mocks.sendMessages).not.toHaveBeenCalled();
		expect(mocks.navigate).not.toHaveBeenCalled();
	});

	it.each([
		{
			settings: "the user's data loads",
			arrange: () => {
				mocks.user.current = { user: null, isLoading: true };
			},
		},
		{
			settings: "the user's profiles load",
			arrange: () => {
				mocks.profile.current = { activeProfile: undefined, isProfilesLoading: true };
			},
		},
		{
			settings: "the open chat's model and persona load",
			arrange: () => {
				mocks.chatId.current = "chats:open";
				mocks.isQueryLoading.current = true;
			},
		},
	])("holds sends until $settings", ({ arrange }) => {
		arrange();
		render(<Chat />);

		expect(mocks.chatInput.current?.isSettingsLoading).toBe(true);
	});

	it("drops an account's attachments as soon as its session ends", () => {
		mocks.user.current = { user: { _id: "users:1", isAnonymous: false }, isLoading: false };
		mocks.files.current = [new File(["notes"], "notes.txt")];
		const { rerender } = render(<Chat />);
		expect(mocks.clearFiles).not.toHaveBeenCalled();

		// UserProvider drops the user the moment Convex reports no session
		mocks.user.current = { user: null, isLoading: false };
		rerender(<Chat />);
		expect(mocks.clearFiles).toHaveBeenCalled();
	});

	it.each([
		{ outcome: "the message went out", sent: true, arrange: () => undefined },
		{
			outcome: "the chat couldn't be created",
			sent: false,
			arrange: () => {
				mocks.handleCreateChat.mockResolvedValue(null);
			},
		},
	])("tells the input whether $outcome", async ({ sent, arrange }) => {
		arrange();
		render(<Chat />);

		let result: boolean | undefined;
		await act(async () => {
			result = await mocks.chatInput.current?.onSendAction("hello", { enableSearch: false });
		});

		expect(result).toBe(sent);
		expect(mocks.sendMessages).toHaveBeenCalledTimes(sent ? 1 : 0);
	});

	it("returns the signed-out ?q= link to the composer without replay on sign-in", async () => {
		mocks.search.current = { model: "gpt-5.4-mini", q: "from the link" };
		mocks.user.current = { user: null, isLoading: false };
		const { rerender } = render(<Chat />);

		// The link is processed once; sending from the input is the retry
		await waitFor(() => expect(mocks.chatInput.current?.initialValue).toBe("from the link"));
		expect(mocks.chatInput.current?.selectedModel).toBe("gpt-5.4-mini");
		expect(await screen.findByRole("dialog", { name: "Sign in to send" })).toBeTruthy();
		expect(mocks.navigate).toHaveBeenCalledWith({ to: "/", replace: true });
		mocks.search.current = {};
		mocks.user.current = account;
		rerender(<Chat />);
		expect(mocks.handleCreateChat).not.toHaveBeenCalled();
		expect(mocks.sendMessages).not.toHaveBeenCalled();
	});

	it("sends a ?q= link's first message with the link's model, not the default", async () => {
		mocks.search.current = { model: "gpt-5.4-mini", q: "from the link" };
		render(<Chat />);

		await waitFor(() => expect(mocks.sendMessages).toHaveBeenCalledTimes(1));
		expect(mocks.handleCreateChat.mock.calls[0]?.[1]).toBe("gpt-5.4-mini");
		expect(mocks.sendMessages.mock.calls[0]?.[0]).toMatchObject({
			body: { model: "gpt-5.4-mini" },
		});
	});

	it.each(["", "  "])("keeps a signed-in member’s attachments when a new chat has no prompt (%j)", async (prompt) => {
		mocks.user.current = { user: { _id: "users:1", isAnonymous: false }, isLoading: false };
		mocks.files.current = [new File(["notes"], "notes.txt")];
		render(<Chat />);

		let result: boolean | undefined;
		await act(async () => {
			result = await mocks.chatInput.current?.onSendAction(prompt, { enableSearch: false });
		});

		expect(result).toBe(false);
		expect(mocks.handleCreateChat).not.toHaveBeenCalled();
		expect(mocks.clearFiles).not.toHaveBeenCalled();
	});

	it("sends a file-only reply in an existing chat without an empty text part", async () => {
		const uploadedFile: FileUIPart = {
			type: "file",
			mediaType: "text/plain",
			filename: "notes.txt",
			url: "https://files.example.invalid/notes.txt",
		};
		mocks.chatId.current = "chats:with-upload";
		mocks.files.current = [new File(["notes"], "notes.txt")];
		mocks.processFiles.mockResolvedValue([uploadedFile]);
		render(<Chat />);
		let sent: boolean | undefined;
		await act(async () => {
			sent = await mocks.chatInput.current?.onSendAction("", { enableSearch: false });
		});

		expect(sent).toBe(true);
		expect(mocks.handleCreateChat).not.toHaveBeenCalled();
		expect(mocks.restoreFiles).not.toHaveBeenCalled();
		expect(mocks.sendMessages.mock.calls[0]?.[0]).toMatchObject({
			messages: [{ role: "user", parts: [uploadedFile] }],
		});
	});

	it("restores the failed file-only reply instead of sending an empty message", async () => {
		mocks.chatId.current = "chats:failed-upload";
		mocks.files.current = [new File(["notes"], "notes.txt")];
		render(<Chat />);
		let sent: boolean | undefined;
		await act(async () => {
			sent = await mocks.chatInput.current?.onSendAction("", { enableSearch: false });
		});

		expect(sent).toBe(false);
		expect(mocks.processFiles).toHaveBeenCalledOnce();
		expect(mocks.restoreFiles).toHaveBeenCalledExactlyOnceWith(mocks.files.current);
		expect(mocks.sendMessages).not.toHaveBeenCalled();
	});

	it.each(["chat", "account"] as const)("does not revive a failed reply after changing %s", async (scope) => {
		const pending = Promise.withResolvers<FileUIPart[]>();
		mocks.chatId.current = "chats:source";
		mocks.files.current = [new File(["notes"], "notes.txt")];
		mocks.processFiles.mockReturnValue(pending.promise);
		const { rerender } = render(<Chat />);
		let submission: Promise<boolean> | undefined;
		act(() => {
			submission = mocks.chatInput.current?.onSendAction("", { enableSearch: false });
		});
		expect(mocks.processFiles).toHaveBeenCalledOnce();

		if (scope === "chat") {
			mocks.chatId.current = "chats:different";
		} else {
			mocks.user.current = { user: { _id: "users:different", isAnonymous: false }, isLoading: false };
		}
		rerender(<Chat />);
		await act(async () => {
			pending.resolve([]);
			await expect(submission).resolves.toBe(false);
		});

		expect(mocks.restoreFiles).not.toHaveBeenCalled();
		expect(mocks.sendMessages).not.toHaveBeenCalled();
	});

	it("hands a ?q= link's query back when its attachments can't be processed", async () => {
		mocks.search.current = { model: "gpt-5.4-mini", q: "from the link" };
		mocks.user.current = { user: { _id: "users:1", isAnonymous: false }, isLoading: false };
		mocks.files.current = [new File(["notes"], "notes.txt")];
		// A single file's failed upload is toasted and dropped instead; this is processing that throws
		mocks.processFiles.mockRejectedValue(new Error("Processing failed"));
		render(<Chat />);

		await waitFor(() => expect(mocks.chatInput.current?.initialValue).toBe("from the link"));
		expect(mocks.sendMessages).not.toHaveBeenCalled();
	});

	it("hides an account's chat once it signs out, and forgets its messages", async () => {
		mocks.user.current = { user: { _id: "users:owner", isAnonymous: false }, isLoading: false };
		mocks.chatId.current = "chats:private";
		const { container, rerender } = render(<Chat />);
		await act(async () => {
			await mocks.chatInput.current?.onSendAction("private note", { enableSearch: false });
		});
		await waitFor(() => expect(mocks.conversation.current).toHaveLength(1));

		// Signed out (here or in another tab) while the chat's cached data still loads fine
		mocks.user.current = { user: null, isLoading: false };
		rerender(<Chat />);
		expect(container.innerHTML).toBe("");
		expect(mocks.navigate).toHaveBeenCalledWith({ to: "/", replace: true });

		// A different Google account visits the same chat on this browser
		mocks.user.current = { user: { _id: "users:next", isAnonymous: false }, isLoading: false };
		rerender(<Chat />);
		expect(mocks.conversation.current).toEqual([]);
	});

	it("never reuses a chat instance when the same person returns with a new session", async () => {
		mocks.chatId.current = "chats:before-reauth";
		const { rerender } = render(<Chat />);
		await act(async () => {
			await mocks.chatInput.current?.onSendAction("old-session note", { enableSearch: false });
		});
		await waitFor(() => expect(mocks.conversation.current).toHaveLength(1));

		rerender(<p>Settings</p>);
		mocks.session.current = "reauthenticated";
		rerender(<Chat />);
		expect(mocks.conversation.current).toEqual([]);
	});

	it("keeps a signed-in member's first message when moving to the new chat", async () => {
		const { rerender } = render(<Chat />);
		await act(async () => {
			await mocks.chatInput.current?.onSendAction("first", { enableSearch: false });
		});
		const newChatId = await mocks.handleCreateChat.mock.results[0]?.value;

		mocks.chatId.current = newChatId ?? null;
		rerender(<Chat />);

		await waitFor(() => expect(mocks.conversation.current).toHaveLength(1));
	});
});
