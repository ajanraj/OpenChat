// Helpers that adapt model markdown to @pierre/words, which renders chat messages.

// Indentation and nested blockquote and list markers before a line's content.
const CONTAINER_PREFIX =
  /^(?:[ \t]*(?:>|(?:[-*+]|\d{1,9}[.)])(?=[ \t])))*[ \t]*/u;
const FENCE_OPEN = /^(?<fence>`{3,}|~{3,})/u;
// Spans found in source order: inline code (an unescaped backtick run up to the
// next run of the same length), closed `$$tex$$` math, and autolinks. Code and
// autolinks keep their dollars; math is rewritten as a whole and never spans a
// backtick, so `$$` inside inline code cannot close it.
const SPANS =
  /(?<![\\`])(?<ticks>`+)(?!`)[\s\S]*?(?<!`)\k<ticks>(?!`)|\$\$(?:\\\$|[^$`])+?\$\$|<[a-z][a-z\d+.-]*:[^\s<>]*>|\bhttps?:\/\/[^\s<]+/giu;
const UNESCAPED_TICK = /(?<!\\)`/u;
// An escaped dollar, a closed `$$tex$$`, or a lone dollar.
const DOLLAR = /\\\$|\$\$(?<tex>(?:\\\$|[^$])+?)\$\$|\$/gu;
const WHOLE_LINE_DISPLAY = /^\$\$(?:\\\$|[^$])+\$\$$/u;

const rewriteDollars = (text: string): string =>
  text.replaceAll(DOLLAR, (match, tex: string | undefined) => {
    if (match === "\\$") {
      return match;
    }
    if (tex === undefined) {
      return "\\$";
    }
    const trimmed = tex.trim();
    return trimmed ? `$${trimmed}$` : "\\$\\$";
  });

const rewriteLine = (line: string): string => {
  if (WHOLE_LINE_DISPLAY.test(line.trim())) {
    return line;
  }
  let result = "";
  let last = 0;
  for (const span of line.matchAll(SPANS)) {
    const [text] = span;
    const kept = text.startsWith("$") ? rewriteDollars(text) : text;
    result += rewriteDollars(line.slice(last, span.index)) + kept;
    last = span.index + text.length;
  }
  // An unclosed backtick starts inline code that is still streaming.
  const tail = line.slice(last);
  const tick = tail.search(UNESCAPED_TICK);
  return tick === -1
    ? result + rewriteDollars(tail)
    : result + rewriteDollars(tail.slice(0, tick)) + tail.slice(tick);
};

/**
 * Keeps the app's math syntax under Words: only `$$` marks math, as the system
 * prompt asks. A `$$tex$$` that shares its line with text becomes Words' inline
 * `$tex$`; a line holding only `$$tex$$`, or a multi-line `$$` block, stays
 * display math. Every other `$` is escaped so prices and shell variables stay
 * text. Code fences, inline code and autolinks are left untouched. Lines are
 * classified by their content after any quote or list-item prefix.
 */
export const normalizeMath = (source: string): string => {
  if (!source.includes("$")) {
    return source;
  }
  let fence: string | undefined;
  let inDisplay = false;
  // Prefix length of the line that opened the display block; a shorter prefix
  // means the block's quote or list item has ended.
  let displayIndent = 0;
  const lines = source.split("\n");
  for (const [index, line] of lines.entries()) {
    const prefix = CONTAINER_PREFIX.exec(line)?.[0] ?? "";
    const content = line.slice(prefix.length);
    const trimmed = content.trim();
    if (fence !== undefined) {
      if (
        trimmed.startsWith(fence) &&
        trimmed.replaceAll(fence.charAt(0), "") === ""
      ) {
        fence = undefined;
      }
      continue;
    }
    if (inDisplay && prefix.length < displayIndent) {
      inDisplay = false;
    }
    if (inDisplay) {
      // A blank line ends an unclosed block, and Words shows its opening line as text.
      const closes =
        trimmed === "" || (trimmed.endsWith("$$") && !trimmed.endsWith("\\$$"));
      inDisplay = !closes;
      continue;
    }
    const open = FENCE_OPEN.exec(content)?.groups?.fence;
    if (open !== undefined) {
      fence = open;
      continue;
    }
    // Words opens a display block on a line that starts with `$$` and holds no other `$`.
    if (trimmed.startsWith("$$") && trimmed.split("$").length === 3) {
      inDisplay = true;
      displayIndent = prefix.length;
      continue;
    }
    lines[index] = prefix + rewriteLine(content);
  }
  return lines.join("\n");
};

// Opaque units (SVG drawings, code blocks, tags) or a run of text.
const HTML_TOKEN = /<svg[\s\S]*?<\/svg>|<pre[\s\S]*?<\/pre>|<[^>]*>|[^<]+/gu;
const BLOCK_TOKEN =
  /^<\/?(?:p|ul|ol|li|div|pre|blockquote|table|thead|tbody|tr|td|th|h[1-6]|hr|br|details|summary)\b|^<svg[^>]*display:block/u;

const isInline = (token: string | undefined): boolean =>
  token !== undefined && !BLOCK_TOKEN.test(token);

/**
 * Element hook for `p` and `li`: shows single newlines as line breaks, as
 * remark-breaks did. A newline between a block and anything else is markup
 * layout, not a soft break, so it stays as is.
 */
export const softBreaksToBr = (html: string): string => {
  const tokens = html.match(HTML_TOKEN) ?? [];
  return tokens
    .map((token, index) => {
      if (token.startsWith("<")) {
        return token;
      }
      return token.replaceAll("\n", (_match, offset: number) => {
        const before = offset > 0 ? token : tokens[index - 1];
        const after = offset < token.length - 1 ? token : tokens[index + 1];
        return isInline(before) && isInline(after) ? "<br />\n" : "\n";
      });
    })
    .join("");
};

const HREF = /\shref="(?<href>[^"]*)"/u;
const HTTP_URL = /^https?:\/\//iu;
const ABSOLUTE_URL = /^[a-z][a-z\d+.-]*:/iu;
const TAG = /<[^>]*>/gu;
const SOURCE_PILL_CLASS =
  "inline-flex h-5 max-w-32 items-center gap-1 overflow-hidden rounded-full bg-muted py-0 pr-2 pl-1 text-muted-foreground text-xs leading-none no-underline transition-colors duration-150 hover:bg-muted-foreground/30 hover:text-primary";

/** Google's favicon service URL for a hostname, as used by the source pills. */
export const faviconUrl = (domain: string, size: number): string =>
  `https://www.google.com/s2/favicons?domain=${encodeURIComponent(domain)}&sz=${size}`;

const hostnameOf = (href: string): string | undefined => {
  try {
    return new URL(href.replaceAll("&amp;", "&")).hostname || undefined;
  } catch {
    return undefined;
  }
};

/**
 * Element hook for `a`: turns a titled http(s) link into a citation pill
 * (favicon and domain) and opens other absolute links in a new tab. The pill
 * keeps the link text in `data-title` for the hover card in `source.tsx`.
 * Words passes escaped HTML, so the reused href and text need no re-escaping.
 */
export const sourceLinkHtml = (html: string): string => {
  const href = HREF.exec(html)?.groups?.href ?? "";
  const text = html.replaceAll(TAG, "").trim();
  const domain = HTTP_URL.test(href) ? hostnameOf(href) : undefined;
  if (domain === undefined || !text) {
    return ABSOLUTE_URL.test(href)
      ? html.replace("<a ", '<a rel="noopener noreferrer" target="_blank" ')
      : html;
  }
  const favicon = faviconUrl(domain, 14).replaceAll("&", "&amp;");
  const label = domain.replace("www.", "");
  // The aria-label gives screen readers the title the hover card shows.
  return `<a aria-label="${text} (${label})" class="${SOURCE_PILL_CLASS}" data-source="" data-title="${text}" href="${href}" rel="noopener noreferrer" target="_blank"><img alt="" class="rounded-full" decoding="async" height="14" loading="lazy" referrerpolicy="no-referrer" src="${favicon}" width="14"><span class="truncate text-center font-normal">${label}</span></a>`;
};
