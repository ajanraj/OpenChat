import { plainAnswerPart } from "../../src/lib/interactive-answer/schema";

/**
 * Sanitization utilities for public sharing and data export
 *
 * This module provides centralized sanitization logic to ensure consistent
 * data protection across all public-facing endpoints and operations.
 */

export interface SanitizationOptions {
  /** Whether to redact file URLs and replace with 'redacted' placeholder */
  hideFiles: boolean;
}

// Any non-null object, arrays included
const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === "object" && value !== null;

// Provider metadata can repeat the arguments of *other* calls in the same
// batch. Copy only the fields the public renderer and fork history need.
const TOOL_FIELDS = new Set(["toolCallId", "callId", "toolName", "state"]);
const TOOL_PAYLOADS = new Set(["input", "output", "error", "errorText"]);
const publicTool = (part: Record<string, unknown>, type: string) => {
  const visible: Record<string, unknown> = { type };
  for (const [key, value] of Object.entries(part)) {
    if (TOOL_FIELDS.has(key) && typeof value === "string") {
      visible[key] = value;
    } else if (TOOL_PAYLOADS.has(key)) {
      const search =
        type === "tool-search" && (key === "input" || key === "output");
      visible[key] = search ? value : "REDACTED";
    }
  }
  return visible;
};

/** Sanitizes one message part; see sanitizeMessageParts. */
const sanitizePart = <Part>(
  p: Part,
  options: SanitizationOptions
): Part | Record<string, unknown> => {
  try {
    if (!isObject(p)) {
      return p;
    }
    const { type } = p;

    // Only the visible text travels to public links and forks. A program may
    // contain private data that the user never saw in the rendered interface.
    if (type === "tool-render_ui") {
      return plainAnswerPart(p) ?? { type: "redacted" };
    }

    // Forks can use a different provider account. Stored item IDs and encrypted
    // reasoning refer to the original conversation, including removed calls.
    if (type === "text" || type === "reasoning") {
      const { providerMetadata: _private, ...visible } = p;
      return visible;
    }

    if (type === "dynamic-tool") {
      return { type: "redacted" };
    }
    if (typeof type === "string" && type.startsWith("tool-")) {
      return publicTool(p, type);
    }

    // Hide files/images if requested
    if (options.hideFiles && (type === "file" || type === "reasoning-file")) {
      return { ...p, url: "redacted" };
    }

    return p;
  } catch (error) {
    console.error("Content sanitization failed:", error);
    return { type: "redacted", error: "Content sanitization failed" };
  }
};

/**
 * Sanitizes message parts for public sharing by redacting sensitive information
 *
 * This function handles:
 * - Only search results, search queries and completed answer summaries are shared from tools.
 * - Text and reasoning keep their visible content without provider metadata.
 * - File URL redaction: URLs replaced with 'redacted' when hideFiles is true
 * - Error handling: fails closed with safe placeholder on processing errors
 *
 * @param parts Array of message parts to sanitize; null or undefined sanitize as no parts
 * @param options Sanitization configuration options
 * @returns Array of sanitized message parts, typed like the input's (`any` for untyped stored
 * parts)
 */
export const sanitizeMessageParts = <
  Parts extends readonly unknown[] | null | undefined,
>(
  parts: Parts,
  options: SanitizationOptions
): (NonNullable<Parts>[number] | Record<string, unknown>)[] => {
  const sanitized: (NonNullable<Parts>[number] | Record<string, unknown>)[] =
    [];
  if (parts === null || parts === undefined) {
    return sanitized;
  }
  for (const p of parts) {
    sanitized.push(sanitizePart(p, options));
  }
  return sanitized;
};
