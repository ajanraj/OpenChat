import { act, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { Markdown } from "./markdown";

const renderMarkdown = (markdown: string) => {
	const { container } = render(<Markdown>{markdown}</Markdown>);
	return container;
};

describe("Markdown", () => {
	afterEach(() => {
		vi.useRealTimers();
		vi.unstubAllGlobals();
	});

	it("applies wrapper id and className", () => {
		const { container } = render(
			<Markdown className="extra-markdown" id="assistant-markdown">
				{"Hello world"}
			</Markdown>,
		);

		const wrapper = container.querySelector("#assistant-markdown");
		expect(wrapper?.className).toContain("markdown-body");
		expect(wrapper?.className).toContain("extra-markdown");
		expect(wrapper?.textContent).toContain("Hello world");
	});

	it("highlights code with light and dark theme colors", () => {
		const container = renderMarkdown("```ts\nconst value = 1;\n```");

		const styled = container.querySelector("code span[style]");
		expect(styled?.getAttribute("style")).toContain("light-dark(");
		expect(container.textContent).toContain("const value = 1;");
	});

	it("renders unknown code languages as plain code", () => {
		const container = renderMarkdown("```nosuchlang\nplain text\n```");

		expect(container.querySelector("code span[style]")).toBeNull();
		expect(container.querySelector("code")?.textContent).toContain("plain text");
	});

	it("draws mermaid diagrams and shows invalid ones as code", () => {
		const valid = renderMarkdown("```mermaid\nflowchart LR\n  A --> B\n```");
		expect(valid.querySelector('[data-markdown="mermaid"] svg')).not.toBeNull();

		const invalid = renderMarkdown("```mermaid\nnot a diagram\n```");
		expect(invalid.querySelector('[data-markdown="mermaid"] svg')).toBeNull();
		expect(invalid.querySelector("code")?.textContent).toContain("not a diagram");
	});

	it("shows and copies dollars in indented and multi-line inline code as written", () => {
		const writeText = vi.fn<(text: string) => Promise<void>>(() => Promise.resolve());
		vi.stubGlobal("navigator", { ...navigator, clipboard: { writeText } });
		const container = renderMarkdown(
			"Costs $5 and $foo=$bar, run `echo\n$PATH`:\n\n    echo $HOME",
		);

		const codes = [...container.querySelectorAll("code")].map((code) => code.textContent);
		expect(codes).toStrictEqual(["echo $PATH", "echo $HOME\n"]);
		expect(container.querySelector("p")?.textContent).toContain("Costs $5 and $foo=$bar");
		expect(container.querySelector("svg")).toBeNull();

		fireEvent.click(screen.getByRole("button", { name: "Copy code" }));
		expect(writeText).toHaveBeenCalledWith("echo $HOME\n");
	});

	it("keeps allowed raw HTML and drops scripts", () => {
		const container = renderMarkdown(
			"| a | b |\n|---|---|\n| x<br>y | H<sub>2</sub>O |\n\n<script>alert(1)</script>",
		);

		expect(container.querySelector("td br")).not.toBeNull();
		expect(container.querySelector("td sub")?.textContent).toBe("2");
		expect(container.querySelector("script")).toBeNull();
	});

	it("completes unfinished markdown only while streaming", () => {
		const { container, rerender } = render(
			<Markdown isAnimating={true}>{"Some **bold"}</Markdown>,
		);
		expect(container.querySelector("strong")?.textContent).toBe("bold");

		rerender(<Markdown isAnimating={false}>{"Some **bold"}</Markdown>);
		expect(container.querySelector("strong")).toBeNull();
	});

	it("opens a hover card for a citation pill after a short delay", () => {
		vi.useFakeTimers();
		const container = renderMarkdown("Read [Release notes](https://example.com/notes)");
		const pill = container.querySelector<HTMLAnchorElement>("a[data-source]");
		expect(pill).not.toBeNull();

		fireEvent.pointerOver(pill as HTMLAnchorElement);
		expect(screen.queryByText("Release notes")).toBeNull();

		act(() => {
			vi.advanceTimersByTime(150);
		});
		expect(screen.getByText("Release notes").closest("a")?.href).toBe(
			"https://example.com/notes",
		);

		fireEvent.pointerOut(pill as HTMLAnchorElement, { relatedTarget: document.body });
		act(() => {
			vi.advanceTimersByTime(100);
		});
		expect(screen.queryByText("Release notes")).toBeNull();
	});

	it("keeps the hover card open while the pointer is on it", () => {
		vi.useFakeTimers();
		const container = renderMarkdown("Read [Release notes](https://example.com/notes)");
		const pill = container.querySelector<HTMLAnchorElement>("a[data-source]") as HTMLAnchorElement;
		fireEvent.pointerOver(pill);
		act(() => {
			vi.advanceTimersByTime(150);
		});
		const card = screen.getByText("Release notes");

		fireEvent.pointerOut(pill, { relatedTarget: document.body });
		fireEvent.pointerEnter(card);
		act(() => {
			vi.advanceTimersByTime(500);
		});
		expect(screen.getByText("Release notes")).toBeTruthy();

		fireEvent.pointerLeave(card);
		act(() => {
			vi.advanceTimersByTime(100);
		});
		expect(screen.queryByText("Release notes")).toBeNull();
	});

	it("keeps a focused pill's card open when the pointer leaves the pill", () => {
		vi.useFakeTimers();
		const container = renderMarkdown("Read [Release notes](https://example.com/notes)");
		const pill = container.querySelector<HTMLAnchorElement>("a[data-source]") as HTMLAnchorElement;
		act(() => pill.focus());

		fireEvent.pointerOver(pill);
		fireEvent.pointerOut(pill, { relatedTarget: document.body });
		act(() => {
			vi.advanceTimersByTime(500);
		});
		expect(screen.getByText("Release notes")).toBeTruthy();
	});

	it("moves the hover card when focus tabs to the next citation pill", () => {
		const container = renderMarkdown(
			"[First source](https://a.example.com) and [Second source](https://b.example.com)",
		);
		const [first, second] = container.querySelectorAll<HTMLAnchorElement>("a[data-source]");

		act(() => first?.focus());
		expect(screen.getByText("First source")).toBeTruthy();

		act(() => second?.focus());
		expect(screen.queryByText("First source")).toBeNull();
		const card = screen.getByRole("dialog", { name: "Second source" });
		// Pressing the card must not move focus off the pill, which would close it.
		expect(fireEvent.mouseDown(card.querySelector("a") as HTMLAnchorElement)).toBe(false);
	});
});
