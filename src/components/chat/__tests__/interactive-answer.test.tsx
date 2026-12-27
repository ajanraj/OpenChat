import variant from "@jitl/quickjs-singlefile-browser-release-sync";
import { act, fireEvent, render, screen } from "@testing-library/react";
import type { ChatStatus, ToolUIPart, UIMessage } from "ai";
import { newQuickJSWASMModuleFromVariant } from "quickjs-emscripten-core";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { TooltipProvider } from "@/components/ui/tooltip";
import { INTERACTIVE_PROMPTS } from "@/lib/config/suggestions";
import { createAnswerRuntime } from "@/lib/interactive-answer/runtime";
import { summaryTextSchema } from "@/lib/interactive-answer/schema";
import { parseFrame } from "@/lib/interactive-answer/view";
import type { AnswerCommand, AnswerFrame } from "@/lib/interactive-answer/view";
import { Conversation } from "../conversation";
import { InteractiveAnswer } from "../interactive-answer";

vi.mock("../message-user", () => ({ MessageUser: () => null }));
vi.mock("@/components/prompt-kit/markdown", () => ({
	Markdown: ({ children }: { children: string }) => <p>{children}</p>,
}));

const setup = "const [n, setN] = useState(4)";
const slider =
	"<slider label='Guests' min={1} max={9} step={1} onChange={setN} value={n}/>";
const answer = {
	title: "Dinner",
	summary: "For four guests, use 400 g of rice.",
	setup,
	view: [slider, "<value label='Rice'>{100*n} g</value>"],
};
const completed: ToolUIPart = {
	type: "tool-render_ui",
	toolCallId: "dinner",
	state: "output-available",
	input: answer,
	output: "Displayed",
};

const frame = (value: number): AnswerFrame => ({
	tree: {
		tag: "slider",
		label: "Guests",
		min: 1,
		max: 9,
		step: 1,
		value,
		onChange: "guests",
		children: [],
	},
	state: JSON.stringify([value]),
});

// Control reply order to exercise a slow worker without relying on timeouts.
const workers: TestWorker[] = [];
class TestWorker extends EventTarget {
	messages: AnswerCommand[] = [];
	terminate = vi.fn<() => void>();

	constructor() {
		super();
		workers.push(this);
	}

	postMessage(command: AnswerCommand) {
		this.messages.push(command);
	}

	reply(data: AnswerFrame | null) {
		act(() => {
			this.dispatchEvent(new MessageEvent("message", { data }));
		});
	}
}

const noop = () => undefined;
const chat = (
	parts: UIMessage["parts"],
	onReload: (id: string) => void,
	{
		status = "ready",
		prompt = INTERACTIVE_PROMPTS[0],
		selectedModel = "claude-4-5-sonnet-reasoning",
	}: { status?: ChatStatus; prompt?: string; selectedModel?: string } = {},
) => (
	<TooltipProvider>
		<Conversation
			messages={[
				{ id: "request", role: "user", parts: [{ type: "text", text: prompt }] },
				{ id: "reply", role: "assistant", model: "claude-4-5-sonnet-reasoning", parts },
			]}
			onBranch={noop}
			onDelete={noop}
			onEdit={noop}
			onReload={onReload}
			selectedModel={selectedModel}
			status={status}
		/>
	</TooltipProvider>
);

describe("Interactive chat answers", () => {
	beforeEach(() => {
		workers.length = 0;
		vi.stubGlobal("Worker", TestWorker);
		vi.stubGlobal("IntersectionObserver", undefined);
	});
	afterEach(() => {
		vi.unstubAllGlobals();
		vi.useRealTimers();
	});

	it("offers regeneration with the current model only after a starter finishes without a view", async () => {
		const onReload = vi.fn<(id: string) => void>();
		const originalReload = vi.fn<(id: string) => void>();
		const reply: UIMessage["parts"] = [
			{ type: "step-start" },
			{ type: "custom", kind: "anthropic.message_start" },
			{ type: "text", text: "Here’s your bill splitter." },
		];
		const missing = /didn’t create the interactive view/i;
		const { rerender } = render(chat(reply, originalReload, { status: "streaming" }));
		expect(screen.queryByText(missing)).toBeNull();
		rerender(chat(reply, originalReload, { status: "error" }));
		expect(screen.getByText(missing)).toBeTruthy();
		rerender(chat(reply, originalReload));
		expect(screen.getByText(missing).getAttribute("role")).toBe("status");
		rerender(chat(reply, onReload, { selectedModel: "gpt-6-luna" }));
		fireEvent.click(screen.getByRole("button", { name: "Regenerate" }));
		expect(onReload).toHaveBeenCalledWith("reply");
		expect(originalReload).not.toHaveBeenCalled();
		rerender(chat(reply, onReload, { prompt: "Explain how to split a bill" }));
		expect(screen.queryByText(missing)).toBeNull();
		rerender(chat([summaryTextSchema.parse(answer)], onReload));
		expect(screen.queryByText(missing)).toBeNull();
		expect(screen.queryByText("Regenerate")).toBeNull();
		rerender(chat([completed], onReload));
		await screen.findByRole("heading", { name: answer.title });
		expect(screen.queryByText(missing)).toBeNull();
		expect(screen.queryByText("Regenerate")).toBeNull();
	});

	it("offers a single retry when the view fails or a different tool answers", async () => {
		const onReload = vi.fn<(id: string) => void>();
		const failed: ToolUIPart = {
			type: "tool-render_ui",
			toolCallId: "failed",
			state: "output-error",
			errorText: "Invalid tool input",
			input: answer,
		};
		const { rerender } = render(chat([failed], onReload));
		await screen.findByText(answer.summary);
		expect(screen.getByRole("status").textContent).toContain("couldn’t load");
		fireEvent.click(screen.getByText("Regenerate"));
		expect(onReload).toHaveBeenCalledWith("reply");
		rerender(chat([{ ...completed, input: { ...answer, view: [] } }], onReload));
		expect(screen.getByRole("status").textContent).toContain("couldn’t load");
		expect(screen.getByText("Regenerate")).toBeTruthy();
		rerender(chat([{ ...completed, preliminary: true }], onReload));
		expect(screen.getByText("Regenerate")).toBeTruthy();
		expect(workers).toHaveLength(0);
		const other: ToolUIPart = { ...completed, type: "tool-other" };
		rerender(chat([other], onReload));
		expect(screen.getByRole("status").textContent).toContain("didn’t create");
		expect(screen.getByText("Regenerate")).toBeTruthy();
		rerender(chat([failed, completed], onReload));
		expect(screen.queryByText("Regenerate")).toBeNull();
	});

	it("displays a valid dynamic render_ui call without a retry notice", async () => {
		render(chat([{
			type: "dynamic-tool",
			toolName: "render_ui",
			toolCallId: "dynamic",
			state: "output-available",
			input: answer,
			output: "Displayed",
		}], noop));
		await screen.findByRole("heading", { name: answer.title });
		workers[0].reply(frame(4));
		expect(screen.getByRole("slider")).toHaveProperty("value", "4");
		expect(screen.queryByText("Regenerate")).toBeNull();
	});

	it("offers regeneration for an empty or failed runtime and clears it after reset", async () => {
		const onReload = vi.fn<(id: string) => void>();
		render(chat([completed], onReload));
		await screen.findByText(answer.summary);
		workers[0].reply(parseFrame(JSON.stringify({
			tree: { tag: "box", children: [
				{ tag: "row", children: [] },
				{ tag: "svg", label: "Star trails", children: [{ tag: "text", children: [] }] },
			] },
			state: "[]",
		})));
		expect(screen.getByText("Regenerate")).toBeTruthy();
		const reset = screen.getByRole("button", { name: "Reset interactive answer" });
		fireEvent.click(reset);
		workers[1].reply(frame(4));
		expect(screen.queryByText("Regenerate")).toBeNull();
		fireEvent.change(screen.getByRole("slider"), { target: { value: "5" } });
		workers[1].reply(null);
		expect(screen.getByText(answer.summary)).toBeTruthy();
		fireEvent.click(screen.getByText("Regenerate"));
		expect(onReload).toHaveBeenCalledWith("reply");
	});

	it("keeps an empty preview loading until the final program has drawn", async () => {
		const input = { ...answer, view: ["<box/>", slider] };
		const { rerender } = render(chat([{
			type: "tool-render_ui",
			toolCallId: completed.toolCallId,
			state: "input-streaming",
			input,
		}], noop, { status: "streaming" }));
		await screen.findByText(answer.summary);
		workers[0].reply({ tree: { tag: "box", children: [] }, state: "[]" });
		rerender(chat([{ ...completed, input }], noop));
		expect(screen.getByRole("status").textContent).toContain("Building interactive answer");
		expect(screen.queryByText("Regenerate")).toBeNull();
		workers[0].reply(frame(4));
		expect(screen.getByRole("slider")).toHaveProperty("value", "4");
	});

	it("calculates and formats each person's share as the bill splitter streams", async () => {
		const runtime = createAnswerRuntime(await newQuickJSWASMModuleFromVariant(variant));
		const input = {
			title: "Bill splitter",
			summary: "Four people pay £23 each, including a 15% tip.",
			setup: "const [bill,setBill]=useState(80), [tip,setTip]=useState(15), [n,setN]=useState(4)",
			view: [
				"<number label='Bill' min={0} max={9999} step={0.01} value={bill} onChange={setBill}/>",
				"<slider label='Tip (%)' min={0} max={40} step={1} value={tip} onChange={setTip}/>",
				slider,
				"<value label='Per person' currency='GBP'>{bill*(1+tip/100)/n}</value>",
			],
		};
		const money = new Intl.NumberFormat(undefined, { style: "currency", currency: "GBP" });
		const respond = () => {
			const worker = workers[0];
			const command = worker.messages.shift();
			if (!command) throw new Error("Expected a worker command");
			worker.reply("program" in command
				? runtime.update(command.program, command.state)
				: runtime.dispatch(command));
		};
		try {
			const { rerender } = render(chat([{
				type: "tool-render_ui", toolCallId: completed.toolCallId,
				state: "input-streaming", input,
			}], noop, { status: "streaming" }));
			await screen.findByText(input.summary);
			respond();
			const guests = screen.getByRole("slider", { name: "Guests" });
			fireEvent.change(guests, { target: { value: "5" } });
			respond();
			rerender(chat([{ ...completed, input }], noop));
			respond();
			expect(screen.getByRole("slider", { name: "Guests" })).toBe(guests);
			const share = screen.getByRole("definition");
			expect(share.textContent).toBe(money.format(18.4));
			fireEvent.change(screen.getByRole("slider", { name: "Tip (%)" }), { target: { value: "20" } });
			respond();
			expect(share.textContent).toBe(money.format(19.2));
			fireEvent.change(screen.getByRole("spinbutton"), { target: { value: "100" } });
			respond();
			expect(share.textContent).toBe(money.format(24));
		} finally {
			runtime.dispose();
		}
	});

	it("keeps existing amounts intact when currency formatting cannot apply", () => {
		render(<InteractiveAnswer part={completed} streaming={false} />);
		workers[0].reply(parseFrame(JSON.stringify({
			tree: { tag: "box", children: [
				{ tag: "value", label: "Converted", currency: "USD", children: ["$12.50"] },
				{ tag: "value", label: "Unit", currency: "$", children: ["9.25"] },
				{ tag: "value", label: "Estimate", currency: "GBP", children: ["10", "–20"] },
			] },
			state: "[]",
		})));
		expect(screen.getAllByRole("definition").map((node) => node.textContent))
			.toEqual(["$12.50", "9.25", "10–20"]);
	});

	it("restores the last edit when a pending worker scrolls out and back into view", () => {
		const show = vi.fn<(visible: boolean) => void>();
		const disconnect = vi.fn();
		vi.stubGlobal(
			"IntersectionObserver",
			class {
				observe = vi.fn();
				disconnect = disconnect;
				constructor(notify: (entries: { isIntersecting: boolean }[]) => void) {
					show.mockImplementation((isIntersecting) =>
						act(() => notify([{ isIntersecting }])),
					);
				}
			},
		);
		const { unmount } = render(<InteractiveAnswer part={completed} streaming={false} />);
		show(false);
		expect(workers).toHaveLength(0);
		show(true);
		workers[0].reply(frame(4));
		fireEvent.change(screen.getByRole("slider"), { target: { value: "7" } });
		show(false);
		expect(workers[0].terminate).not.toHaveBeenCalled();
		workers[0].reply(frame(7));
		expect(workers[0].terminate).toHaveBeenCalledOnce();
		show(true);
		expect(workers[1].messages).toStrictEqual([
			{ program: { setup, view: answer.view }, state: "[7]" },
		]);
		workers[1].reply(frame(7));
		expect(screen.getByRole("slider")).toHaveProperty("value", "7");
		unmount();
		expect(disconnect).toHaveBeenCalledOnce();
	});

	it("times out only when the worker stops making progress", () => {
		vi.useFakeTimers();
		render(<InteractiveAnswer part={completed} streaming={false} />);
		const worker = workers[0];
		worker.reply(frame(4));
		const slider = screen.getByRole("slider");
		fireEvent.change(slider, { target: { value: "5" } });
		fireEvent.change(slider, { target: { value: "6" } });
		act(() => {
			vi.advanceTimersByTime(8_000);
		});
		worker.reply(frame(5));
		act(() => {
			vi.advanceTimersByTime(3_000);
		});
		expect(worker.terminate).not.toHaveBeenCalled();
		expect(slider).toHaveProperty("value", "6");
		act(() => {
			vi.advanceTimersByTime(7_000);
		});
		expect(worker.terminate).toHaveBeenCalledOnce();
		expect(screen.getByRole("status").textContent).toContain("couldn’t load");
	});

	it("preserves focus and the draft when an earlier box appears before a keyed input group", () => {
		render(<InteractiveAnswer part={completed} streaming={false} />);
		const update = (value: number) => {
			const input = { ...frame(value).tree, tag: "number" };
			const group = { tag: "box", key: "group", children: [input] };
			const notice = { tag: "box", children: ["Large group"] };
			const children = value > 7 ? [notice, group] : [group];
			const tree = { tag: "box", children };
			workers[0].reply(parseFrame(JSON.stringify({ tree, state: "[]" })));
		};
		update(7);
		const input = screen.getByRole("spinbutton");
		input.focus();
		fireEvent.change(input, { target: { value: "08" } });
		update(8);
		expect(screen.getByText("Large group")).toBeTruthy();
		expect(document.activeElement).toBe(input);
		expect(screen.getByRole("spinbutton")).toHaveProperty("value", "08");
	});

	it("preserves chart selection when a sibling appears and nests headings under the answer", () => {
		render(<InteractiveAnswer part={completed} streaming={false} />);
		const worker = workers[0];
		const chart: AnswerFrame["tree"] = {
			tag: "chart",
			type: "line",
			data: [
				{ label: "May", value: 4 },
				{ label: "June", value: 8 },
			],
			children: [],
		};
		worker.reply({ tree: { tag: "box", children: [chart] }, state: "[]" });
		const input = screen.getByRole("slider", { name: "Inspect chart values" });
		fireEvent.change(input, { target: { value: "0" } });
		worker.reply({
			tree: { tag: "box", children: [{ tag: "heading", children: ["Totals"] }, chart] },
			state: "[]",
		});
		expect(screen.getByRole("slider")).toHaveProperty("value", "0");
		expect(screen.getByRole("heading", { level: 2 }).textContent).toBe(answer.title);
		expect(screen.getByRole("heading", { level: 3 }).textContent).toBe("Totals");
	});

	it("keeps controls mounted as tokens arrive and never rolls back a more recent edit", () => {
		const partial: ToolUIPart = {
			type: "tool-render_ui",
			toolCallId: "dinner",
			state: "input-streaming",
			input: { ...answer, view: [slider, "<v"] },
		};
		const { rerender } = render(<InteractiveAnswer part={partial} streaming />);
		const worker = workers[0];
		worker.reply(frame(4));
		const input = screen.getByRole("slider", { name: "Guests" });
		fireEvent.change(input, { target: { value: "5" } });
		fireEvent.change(input, { target: { value: "6" } });
		worker.reply(frame(5));
		expect(input).toHaveProperty("value", "6");
		rerender(
			<InteractiveAnswer
				part={{ ...partial, input: { ...answer, view: [slider, "<value"] } }}
				streaming
			/>,
		);
		rerender(<InteractiveAnswer part={completed} streaming={false} />);
		expect(workers).toHaveLength(1);
		expect(worker.messages).toMatchObject([
			{ program: { setup, view: [slider] } },
			{ handler: "guests", value: 5 },
			{ handler: "guests", value: 6 },
			{ program: { setup, view: answer.view } },
		]);
		worker.reply(frame(6));
		worker.reply(frame(6));
		expect(screen.getByRole("slider")).toBe(input);
		expect(input).toHaveProperty("value", "6");
	});

	it("waits until completion if setup arrives after the JSX", () => {
		const { title, summary, view } = answer;
		const { rerender } = render(
			<InteractiveAnswer
				streaming
				part={{
					type: "tool-render_ui",
					toolCallId: "dinner",
					state: "input-streaming",
					input: { title, summary, view, setup: "const [n," },
				}}
			/>,
		);
		expect(workers).toHaveLength(0);
		rerender(
			<InteractiveAnswer
				part={{ ...completed, input: { title, summary, view, setup } }}
				streaming={false}
			/>,
		);
		expect(workers[0].messages).toMatchObject([{ program: { setup, view } }]);
	});

	it("keeps the text alternative on worker failure and can reset to a clean runtime", () => {
		const { unmount } = render(<InteractiveAnswer part={completed} streaming={false} />);
		workers[0].reply(null);
		expect(screen.getByText(answer.summary)).toBeTruthy();
		expect(screen.getByRole("status").textContent).toContain("couldn’t load");
		expect(workers[0].terminate).toHaveBeenCalledOnce();
		fireEvent.click(screen.getByRole("button", { name: "Reset interactive answer" }));
		workers[1].reply(frame(4));
		expect(screen.getByRole("slider")).toHaveProperty("value", "4");
		unmount();
		expect(workers[1].terminate).toHaveBeenCalledOnce();
	});

	it("never runs interrupted or damaged tool input from history", () => {
		const { rerender } = render(
			<InteractiveAnswer
				part={{
					type: "tool-render_ui",
					toolCallId: "call",
					state: "input-available",
					input: answer,
				}}
				streaming={false}
			/>,
		);
		expect(screen.getByText(answer.summary)).toBeTruthy();
		rerender(
			<InteractiveAnswer
				part={{ ...completed, input: { ...answer, view: [] } }}
				streaming={false}
			/>,
		);
		expect(screen.getByRole("status").textContent).toContain("couldn’t load");
		expect(workers).toHaveLength(0);
	});
});
