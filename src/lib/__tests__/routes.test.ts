import { afterEach, describe, expect, it, vi } from "vitest";

import { API_ROUTE_CHAT, API_ROUTE_CREATE_CHAT, chatShareUrl } from "../routes";

describe("conversation links", () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  it.each([
    "https://www.oschat.ai",
    "https://chat.example.org:8443",
    "http://localhost:5173",
  ])("shares from %s without copying the private page URL", (origin) => {
    vi.stubGlobal("window", {
      location: new URL("/c/chat123?model=example#message", origin),
    });
    expect(chatShareUrl("chat123")).toBe(`${origin}/share/chat123`);
  });
});

describe("API Routes", () => {
  describe("API_ROUTE_CHAT constant", () => {
    it("is defined as a string", () => {
      expect(API_ROUTE_CHAT).toBeTypeOf("string");
    });

    it("starts with /api/", () => {
      expect(API_ROUTE_CHAT.startsWith("/api/")).toBeTruthy();
    });

    it("equals the expected value", () => {
      expect(API_ROUTE_CHAT).toBe("/api/chat");
    });
  });

  describe("API_ROUTE_CREATE_CHAT constant", () => {
    it("is defined as a string", () => {
      expect(API_ROUTE_CREATE_CHAT).toBeTypeOf("string");
    });

    it("starts with /api/", () => {
      expect(API_ROUTE_CREATE_CHAT.startsWith("/api/")).toBeTruthy();
    });

    it("equals the expected value", () => {
      expect(API_ROUTE_CREATE_CHAT).toBe("/api/create-chat");
    });
  });
});
