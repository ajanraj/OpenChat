import { createHtmlRenderer } from "@pierre/words/html";
import { describe, expect, it } from "vitest";

import {
  MARKDOWN_COMPONENTS,
  normalizeMath,
  softBreaksToBr,
  sourceLinkHtml,
} from "../markdown-render";

// Renders through Words with the same hooks and math handling as the chat.
const render = (markdown: string, streaming = false): string => {
  const renderer = createHtmlRenderer({
    components: MARKDOWN_COMPONENTS,
    controls: false,
    math: true,
  });
  try {
    return renderer.render(normalizeMath(markdown), streaming).html;
  } finally {
    renderer.dispose();
  }
};

const svgCount = (html: string): number => html.split("<svg").length - 1;

// The text of each code element, as the copy button reads it.
const codeTexts = (html: string): string[] =>
  [
    ...new DOMParser()
      .parseFromString(html, "text/html")
      .querySelectorAll("code"),
  ].map((code) => code.textContent);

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
      "It costs &#0036;5, and &#0036;foo=&#0036;bar"
    );
  });

  it("leaves code fences and escaped dollars alone", () => {
    const source = "```sh\necho $HOME\n```\nRun it or \\$x";
    expect(normalizeMath(source)).toBe(source);
  });

  it("keeps an unclosed $$ as text while it streams", () => {
    expect(normalizeMath("Partial $$x^")).toBe("Partial &#0036;&#0036;x^");
  });

  it("resumes escaping after an unclosed display block meets a blank line", () => {
    expect(normalizeMath("$$\nx\n\nPay $5 now")).toBe(
      "$$\nx\n\nPay &#0036;5 now"
    );
  });

  it("ends an unclosed display block when its quote or list item ends", () => {
    expect(normalizeMath("> $$\n> x\nCosts $5 and $10")).toBe(
      "> $$\n> x\nCosts &#0036;5 and &#0036;10"
    );
    expect(normalizeMath("- $$\n  x\nCosts $5 and $10")).toBe(
      "- $$\n  x\nCosts &#0036;5 and &#0036;10"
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

  it("keeps escaping dollars after an escaped backtick", () => {
    expect(normalizeMath("A literal \\` and $x$ here")).toBe(
      "A literal \\` and &#0036;x&#0036; here"
    );
  });

  it("does not close $$ math inside inline code", () => {
    expect(normalizeMath("A literal $$ precedes `echo $$` here")).toBe(
      "A literal &#0036;&#0036; precedes `echo &#0036;&#0036;` here"
    );
  });

  it("keeps a URL inside $$ math within the formula", () => {
    expect(normalizeMath("Use $$\\text{https://example.com}$$ here")).toBe(
      "Use $\\text{https://example.com}$ here"
    );
  });

  it("leaves autolink destinations alone", () => {
    const source =
      "See https://example.com/$docs, <https://example.com/$x>, www.example.com/$q and ftp://x.org/$y";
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

  it("keeps dollars in indented code as written", () => {
    for (const source of [
      "Text\n\n    echo $HOME",
      "- item\n\n      echo $HOME",
      "> quote\n>\n>     echo $HOME",
    ]) {
      expect(codeTexts(render(source))).toStrictEqual(["echo $HOME\n"]);
    }
  });

  it("keeps an indented list continuation or lazy line as text", () => {
    for (const source of [
      "- item\n\n    costs $5 and $foo=$bar",
      "Para\n    lazy $5 and $foo=$bar",
    ]) {
      const html = render(source);
      expect(html).not.toContain("<code");
      expect(svgCount(html)).toBe(0);
      expect(html).toContain("$5 and $foo=$bar");
    }
  });

  it("keeps dollars in inline code that spans lines as written", () => {
    const html = render("Run `echo\n$HOME\n$PATH` for $5 and $foo=$bar");
    expect(codeTexts(html)).toStrictEqual(["echo $HOME $PATH"]);
    expect(svgCount(html)).toBe(0);
    expect(html).toContain("for $5 and $foo=$bar");
    expect(
      codeTexts(render("Run ``a ` b\n$X`` and `$Y` for $5"))
    ).toStrictEqual(["a ` b $X", "$Y"]);
  });

  it("keeps prose between a multi-line and a later inline code span as text", () => {
    const html = render("Run `echo\n$HOME` and keep $foo=$bar, then `pwd`.");
    expect(codeTexts(html)).toStrictEqual(["echo $HOME", "pwd"]);
    expect(svgCount(html)).toBe(0);
    expect(html).toContain("and keep $foo=$bar, then");
    for (const streaming of [false, true]) {
      const math = render(
        "Run `echo\n$HOME` and use $$x+y$$, then `pwd`.",
        streaming
      );
      expect(svgCount(math)).toBe(1);
    }
  });

  it("never pairs $$ across an inline code backtick", () => {
    for (const streaming of [false, true]) {
      const html = render("Print $$ with `echo $$\n$HOME`.", streaming);
      expect(codeTexts(html)).toStrictEqual(["echo $$ $HOME"]);
      expect(svgCount(html)).toBe(0);
    }
  });

  it("keeps dollars in inline code that is still streaming", () => {
    expect(codeTexts(render("Run `echo $HO", true))).toStrictEqual([
      "echo $HO",
    ]);
    expect(codeTexts(render("Run `echo\n$HOME", true))).toStrictEqual([
      "echo $HOME",
    ]);
  });

  it("titles a citation pill with the dollars in its inline code", () => {
    const link = new DOMParser()
      .parseFromString(
        render("See [`echo $HOME` docs](https://example.com)"),
        "text/html"
      )
      .querySelector("a");
    expect(link?.dataset.title).toBe("echo $HOME docs");
  });

  it("leaves authored escapes and entities in code alone", () => {
    const html = render(
      "Use `\\$x` or `&#36;`, pay \\$5\n\n```sh\necho \\$HOME\n```"
    );
    expect(codeTexts(html)).toStrictEqual(["\\$x", "&#36;", "echo \\$HOME\n"]);
    expect(html).toContain("pay $5");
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
