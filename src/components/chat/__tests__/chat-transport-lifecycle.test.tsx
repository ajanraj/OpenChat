import { QueryClient, QueryClientProvider } from "@tanstack/react-query";
import {
	createMemoryHistory,
	createRootRoute,
	createRoute,
	createRouter,
	Outlet,
	RouterProvider,
} from "@tanstack/react-router";
import { act, cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import type { FileUIPart } from "ai";
import { useSyncExternalStore } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { ChatSessionProvider } from "@/providers/chat-session-provider";
import { UserProvider, useUser } from "@/providers/user-provider";
import Chat from "../chat";

const mocks = vi.hoisted(() => ({
	auth: {
		token: null as string | null,
		listeners: new Set<() => void>(),
	},
	files: { current: [] as File[] },
	processFiles: vi.fn<() => Promise<FileUIPart[]>>(),
	restoreFiles: vi.fn<() => void>(),
	submitted: { current: undefined as Promise<boolean> | undefined },
}));

const subscribe = (listener: () => void) => {
	mocks.auth.listeners.add(listener);
	return () => { mocks.auth.listeners.delete(listener); };
};
const currentToken = () => mocks.auth.token;
const useFixtureToken = () => useSyncExternalStore(subscribe, currentToken);
const getToken = (subject: string, version = "initial") =>
	`fixture.${btoa(JSON.stringify({ sub: subject }))}.${version}`;
function setFixtureSession(subject: string | null, version?: string) {
	mocks.auth.token = subject === null ? null : getToken(subject, version);
	for (const listener of mocks.auth.listeners) listener();
}

vi.mock("@convex-dev/auth/react", () => ({
	useAuthActions: () => ({ signOut: vi.fn() }),
	useAuthToken: () => useFixtureToken(),
}));
vi.mock("convex/react", async (original) => ({
	...(await original<typeof import("convex/react")>()),
	useConvexAuth: () => ({ isLoading: false, isAuthenticated: useFixtureToken() !== null }),
	useMutation: () => async () => Date.now(),
}));
vi.mock("@/providers/profile-provider", () => ({
	useProfile: () => ({ activeProfile: undefined, isProfilesLoading: false }),
}));
vi.mock("@/hooks/use-chat-operations", () => ({
	useChatOperations: () => ({}),
}));
vi.mock("@/hooks/use-file-handling", () => ({
	useFileHandling: () => ({
		files: mocks.files.current,
		clearFiles: () => undefined,
		restoreFiles: mocks.restoreFiles,
		processFiles: mocks.processFiles,
		createOptimisticFiles: () => [],
		hasFiles: true,
	}),
}));
vi.mock("@/components/chat/conversation", () => ({ Conversation: () => null }));
vi.mock("@/components/chat-input/chat-input", () => ({
	ChatInput: ({ isSettingsLoading, onSendAction }: {
		isSettingsLoading?: boolean;
		onSendAction: (message: string, options: { enableSearch: boolean }) => Promise<boolean>;
	}) => (
		<button disabled={isSettingsLoading} type="button" onClick={() => {
			mocks.submitted.current = onSendAction("", { enableSearch: false });
		}}>Send fixture attachment</button>
	),
}));

const filePart: FileUIPart = {
	type: "file",
	filename: "notes.txt",
	mediaType: "text/plain",
	url: "https://files.example.invalid/notes.txt",
};
const originalSubject = "session-original";
const accountsBySession = new Map([
	[originalSubject, "users:original"],
	["session-different-account", "users:different"],
	["session-reauth", "users:original"],
]);

const SettingsProbe = () => {
	const { user } = useUser();
	return <p>Settings {user?._id ?? "signed-out"}</p>;
};

let nextFixtureChat = 0;

async function startPendingUpload() {
	// Chat instances survive navigation in the real app; don't reuse one between tests.
	nextFixtureChat += 1;
	const chatId = `fixture-${nextFixtureChat}`;
	const pending = Promise.withResolvers<FileUIPart[]>();
	mocks.processFiles.mockReturnValueOnce(pending.promise);
	const request = vi.fn<typeof fetch>(async () => new Response("", {
		headers: { "Content-Type": "text/event-stream" },
	}));
	vi.stubGlobal("fetch", request);
	const queries = new QueryClient({
		defaultOptions: {
			queries: {
				retry: false,
				queryFn({ queryKey: [, name, args] }) {
					if (name === "users:getCurrentSessionUser" &&
						typeof args === "object" && args !== null &&
						"sessionSubject" in args && typeof args.sessionSubject === "string") {
						const id = accountsBySession.get(args.sessionSubject);
						return id ? { sessionSubject: args.sessionSubject, user: { _id: id } } : null;
					}
					if (name === "chats:getChat") return { title: "Fixture chat" };
					return null;
				},
			},
		},
	});
	const root = createRootRoute({
		component: () => (
			<QueryClientProvider client={queries}>
				<UserProvider>
					<ChatSessionProvider><Outlet /></ChatSessionProvider>
				</UserProvider>
			</QueryClientProvider>
		),
	});
	const chat = createRoute({ getParentRoute: () => root, path: "/c/$chatId", component: Chat });
	const settings = createRoute({ getParentRoute: () => root, path: "/settings", component: SettingsProbe });
	const router = createRouter({
		routeTree: root.addChildren([chat, settings]),
		history: createMemoryHistory({ initialEntries: [`/c/${chatId}`] }),
	});
	await router.load();
	render(<RouterProvider router={router} />);
	const button = await screen.findByRole("button", { name: "Send fixture attachment" });
	await waitFor(() => expect(button.hasAttribute("disabled")).toBe(false));
	fireEvent.click(button);
	await waitFor(() => expect(mocks.processFiles).toHaveBeenCalledOnce());
	await act(async () => { await router.navigate({ to: "/settings" }); });
	expect(screen.queryByRole("button", { name: "Send fixture attachment" })).toBeNull();
	await screen.findByText("Settings users:original");
	return { pending, request, queries, chatId };
}

describe("File reply outliving its chat route", () => {
	beforeEach(() => {
		vi.clearAllMocks();
		vi.spyOn(window, "scrollTo").mockImplementation(() => undefined);
		mocks.files.current = [new File(["Offline fixture"], "notes.txt")];
		mocks.submitted.current = undefined;
		setFixtureSession(originalSubject);
	});

	afterEach(() => {
		cleanup();
		setFixtureSession(null);
		vi.restoreAllMocks();
		vi.unstubAllGlobals();
	});

	it.each(["initial", "rotated"])("uses the still-live (%s token) session when the upload finishes on Settings", async (version) => {
		const { pending, request, queries, chatId } = await startPendingUpload();
		act(() => { setFixtureSession(originalSubject, version); });
		await act(async () => {
			pending.resolve([filePart]);
			await expect(mocks.submitted.current).resolves.toBe(true);
		});
		expect(request).toHaveBeenCalledOnce();
		expect(request.mock.calls[0]?.[1]?.body).toContain(`"chatId":"${chatId}"`);
		const headers = new Headers(request.mock.calls[0]?.[1]?.headers);
		expect(headers.get("Authorization") === `Bearer ${getToken(originalSubject, version)}`).toBe(true);
		expect(mocks.restoreFiles).not.toHaveBeenCalled();
		cleanup();
		queries.clear();
	});

	it.each([
		{ state: "signing out", next: null, account: "signed-out" },
		{ state: "switching accounts", next: "session-different-account", account: "users:different" },
		{ state: "signing in again as the same account", next: "session-reauth", account: "users:original" },
	])("does not send the old reply after $state on Settings", async ({ next, account }) => {
		const { pending, request, queries } = await startPendingUpload();
		if (next === "session-different-account") {
			// The SDK requests a reload for a cross-tab switch. Exercise the
			// protection in the original document before that reload completes.
			vi.stubGlobal("location", { reload: vi.fn<() => void>() });
		} else {
			act(() => { setFixtureSession(null); });
			await screen.findByText("Settings signed-out");
		}
		if (next !== null) act(() => { setFixtureSession(next); });
		await screen.findByText(`Settings ${account}`);
		await act(async () => {
			pending.resolve([filePart]);
			await expect(mocks.submitted.current).resolves.toBe(false);
		});
		expect(request).not.toHaveBeenCalled();
		expect(mocks.restoreFiles).not.toHaveBeenCalled();
		cleanup();
		queries.clear();
	});
});
