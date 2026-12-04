import { createHtmlRenderer } from "@pierre/words/html";
import { describe, expect, it } from "vitest";

import {
  normalizeMath,
  softBreaksToBr,
  sourceLinkHtml,
} from "../markdown-render";

// Renders through Words with the same hooks and math handling as the chat.
const render = (markdown: string): string => {
  const renderer = createHtmlRenderer({
    components: { a: sourceLinkHtml, p: softBreaksToBr, li: softBreaksToBr },
    controls: false,
    math: true,
  });
  try {
    return renderer.render(normalizeMath(markdown), false).html;
  } finally {
    renderer.dispose();
  }
};

const svgCount = (html: string): number => html.split("<svg").length - 1;

describe(normalizeMath, () => {
  it("returns text without dollars unchanged", () => {
    const text = "No math here\n```ts\nconst a = 1;\n```";
    expect(normalizeMath(text)).toBe(text);
  });

  it("turns $$ math inside a sentence into inline math", () => {
    expect(normalizeMath("Energy $$ E = mc^2 $$ holds")).toBe(
      "Energy $E = mc^2$ holds"
    );
  });

  it("keeps a line of only $$ math and multi-line $$ blocks as display math", () => {
    const source = "$$x^2$$\n\n$$\na = $b$\n$$";
    expect(normalizeMath(source)).toBe(source);
  });

  it("escapes lone dollars outside math", () => {
    expect(normalizeMath("It costs $5, and $foo=$bar")).toBe(
      "It costs \\$5, and \\$foo=\\$bar"
    );
  });

  it("leaves code fences, inline code and escaped dollars alone", () => {
    const source = "```sh\necho $HOME\n```\nRun `echo $PATH` or \\$x";
    expect(normalizeMath(source)).toBe(source);
  });

  it("keeps an unclosed $$ as text while it streams", () => {
    expect(normalizeMath("Partial $$x^")).toBe("Partial \\$\\$x^");
  });

  it("resumes escaping after an unclosed display block meets a blank line", () => {
    expect(normalizeMath("$$\nx\n\nPay $5 now")).toBe("$$\nx\n\nPay \\$5 now");
  });

  it("ends an unclosed display block when its quote or list item ends", () => {
    expect(normalizeMath("> $$\n> x\nCosts $5 and $10")).toBe(
      "> $$\n> x\nCosts \\$5 and \\$10"
    );
    expect(normalizeMath("- $$\n  x\nCosts $5 and $10")).toBe(
      "- $$\n  x\nCosts \\$5 and \\$10"
    );
  });

  it("leaves fences inside quotes and list items alone", () => {
    const quoted = "> ```sh\n> echo $HOME\n> ```";
    const listed = "1. Run:\n\n    ```sh\n    echo $HOME\n    ```";
    const nested = "- > ```sh\n  > echo $HOME\n  > ```";
    expect(normalizeMath(quoted)).toBe(quoted);
    expect(normalizeMath(listed)).toBe(listed);
    expect(normalizeMath(nested)).toBe(nested);
  });

  it("leaves inline code that is still streaming alone", () => {
    expect(normalizeMath("Run `echo $HO")).toBe("Run `echo $HO");
  });

  it("keeps escaping dollars after an escaped backtick", () => {
    expect(normalizeMath("A literal \\` and $x$ here")).toBe(
      "A literal \\` and \\$x\\$ here"
    );
  });

  it("does not close $$ math inside inline code", () => {
    expect(normalizeMath("A literal $$ precedes `echo $$` here")).toBe(
      "A literal \\$\\$ precedes `echo $$` here"
    );
  });

  it("keeps a URL inside $$ math within the formula", () => {
    expect(normalizeMath("Use $$\\text{https://example.com}$$ here")).toBe(
      "Use $\\text{https://example.com}$ here"
    );
  });

  it("leaves autolink destinations alone", () => {
    const source = "See https://example.com/$docs and <https://example.com/$x>";
    expect(normalizeMath(source)).toBe(source);
  });

  it("keeps quoted and listed display math as display math", () => {
    const source = "> $$x^2$$\n\n- $$y^2$$\n\n- > $$w^2$$\n\n> $$\n> z^2\n> $$";
    expect(normalizeMath(source)).toBe(source);
  });
});

describe("math through Words", () => {
  it("renders inline $$ math inline and a lone $$ line as display", () => {
    const html = render("Energy $$E = mc^2$$ holds\n\n$$x^2$$");
    expect(html.match(/data-markdown="math"/gu)).toHaveLength(1);
    expect(html.match(/data-markdown="math-display"/gu)).toHaveLength(1);
    expect(render("> $$x^2$$")).toContain('data-markdown="math-display"');
  });

  it("keeps prices and shell variables as text", () => {
    const html = render("It costs $5 and $10, set $foo=$bar");
    expect(svgCount(html)).toBe(0);
    expect(html).toContain("$foo=$bar");
  });
});

describe(softBreaksToBr, () => {
  it("turns a soft line break into <br>", () => {
    expect(render("Line one\nLine two")).toContain("Line one<br />\nLine two");
  });

  it("does not double a hard line break", () => {
    expect(render("one  \ntwo").match(/<br/gu)).toHaveLength(1);
  });

  it("breaks lines in tight list items without breaking list layout", () => {
    const html = render("- item one\n  continued\n- item two\n  - nested");
    expect(html.match(/<br/gu)).toHaveLength(1);
    expect(html).toContain("item one<br />\ncontinued");
  });

  it("leaves code blocks and math drawings untouched", () => {
    const html = render(
      "- step\n  ```py\n  a = 1\n  b = 2\n  ```\n\nSee $$\\frac{a}{b}$$\nnext"
    );
    expect(html).toContain("a = 1\nb = 2");
    expect(html.match(/<br/gu)).toHaveLength(1);
  });
});

describe(sourceLinkHtml, () => {
  it("turns an http link into a citation pill", () => {
    const html = render(
      "See [OpenAI blog](https://www.openai.com/blog?a=1&b=2)"
    );
    const link = new DOMParser()
      .parseFromString(html, "text/html")
      .querySelector("a");
    expect(link?.dataset.source).toBe("");
    expect(link?.dataset.title).toBe("OpenAI blog");
    expect(link?.getAttribute("aria-label")).toBe("OpenAI blog (openai.com)");
    expect(link?.getAttribute("href")).toBe(
      "https://www.openai.com/blog?a=1&b=2"
    );
    expect(link?.target).toBe("_blank");
  });

  it("labels the pill with the domain and its favicon", () => {
    const link = new DOMParser()
      .parseFromString(
        render("See [docs](https://www.openai.com/docs)"),
        "text/html"
      )
      .querySelector("a");
    expect(link?.textContent).toBe("openai.com");
    expect(link?.querySelector("img")?.getAttribute("src")).toBe(
      "https://www.google.com/s2/favicons?domain=www.openai.com&sz=14"
    );
  });

  it("escapes link text without injecting elements", () => {
    const html = render('[say "hi" & <b>bye</b>](https://example.com)');
    const doc = new DOMParser().parseFromString(html, "text/html");
    expect(doc.querySelector("a")?.dataset.title).toBe('say "hi" & bye');
    expect(doc.querySelector("b")).toBeNull();
  });

  it("opens other absolute links in a new tab and keeps in-page links", () => {
    const doc = new DOMParser().parseFromString(
      render("[mail](mailto:a@b.co) and [top](#top)"),
      "text/html"
    );
    const [mail, top] = doc.querySelectorAll("a");
    expect(mail?.dataset.source).toBeUndefined();
    expect(mail?.target).toBe("_blank");
    expect(top?.target).toBe("");
  });
});
