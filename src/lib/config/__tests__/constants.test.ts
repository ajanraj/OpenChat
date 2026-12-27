import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  APP_DESCRIPTION,
  APP_DOMAIN,
  APP_NAME,
  DAILY_FILE_UPLOAD_LIMIT,
  GITHUB_REPO_URL,
  MESSAGE_MAX_LENGTH,
  META_TITLE,
  MODEL_DEFAULT,
  RECOMMENDED_MODELS,
  REMAINING_QUERY_ALERT_THRESHOLD,
} from "../constants";

const URL_PATTERN = /^https?:\/\//u;
const GITHUB_URL_PATTERN = /^https:\/\/github\.com\//u;

describe("App Constants", () => {
  describe("Credits and Limits", () => {
    it("REMAINING_QUERY_ALERT_THRESHOLD is a positive number", () => {
      expect(REMAINING_QUERY_ALERT_THRESHOLD).toBeGreaterThan(0);
      expect(Number.isInteger(REMAINING_QUERY_ALERT_THRESHOLD)).toBeTruthy();
    });

    it("DAILY_FILE_UPLOAD_LIMIT is a positive number", () => {
      expect(DAILY_FILE_UPLOAD_LIMIT).toBeGreaterThan(0);
      expect(Number.isInteger(DAILY_FILE_UPLOAD_LIMIT)).toBeTruthy();
    });

    it("MESSAGE_MAX_LENGTH is a positive number", () => {
      expect(MESSAGE_MAX_LENGTH).toBeGreaterThan(0);
      expect(Number.isInteger(MESSAGE_MAX_LENGTH)).toBeTruthy();
    });
  });

  describe("App Branding", () => {
    it("APP_NAME is defined", () => {
      expect(APP_NAME).toBeDefined();
      expect(APP_NAME).toBeTypeOf("string");
      expect(APP_NAME.length).toBeGreaterThan(0);
    });

    it("META_TITLE includes APP_NAME", () => {
      expect(META_TITLE).toContain(APP_NAME);
    });

    it("APP_DOMAIN is a valid URL", () => {
      expect(APP_DOMAIN).toMatch(URL_PATTERN);
    });

    it("APP_DESCRIPTION is defined and not empty", () => {
      expect(APP_DESCRIPTION).toBeDefined();
      expect(APP_DESCRIPTION).toBeTypeOf("string");
      expect(APP_DESCRIPTION.length).toBeGreaterThan(0);
    });

    describe("canonical app URL", () => {
      beforeEach(() => {
        vi.resetModules();
      });

      afterEach(() => {
        vi.unstubAllGlobals();
        vi.unstubAllEnvs();
      });

      it("keeps the configured origin without doubling the share path slash", async () => {
        vi.stubEnv("VITE_APP_URL", "https://chat.example.org/");
        const { APP_BASE_URL } = await import("../constants");
        expect(APP_BASE_URL).toBe("https://chat.example.org");
      });

      it("does not advertise localhost in production without an app URL", async () => {
        vi.stubGlobal("window", undefined);
        vi.stubEnv("NODE_ENV", "production");
        vi.stubEnv("VITE_APP_URL", undefined);
        const { APP_BASE_URL } = await import("../constants");
        expect(APP_BASE_URL).toBe(APP_DOMAIN);
      });
    });

    it("GITHUB_REPO_URL is a valid GitHub URL", () => {
      expect(GITHUB_REPO_URL).toMatch(GITHUB_URL_PATTERN);
    });
  });

  describe("Model Configuration", () => {
    it("MODEL_DEFAULT is a non-empty string", () => {
      expect(MODEL_DEFAULT).toBeDefined();
      expect(MODEL_DEFAULT).toBeTypeOf("string");
      expect(MODEL_DEFAULT.length).toBeGreaterThan(0);
      expect(MODEL_DEFAULT).toBe("gpt-5.4-nano");
    });

    it("RECOMMENDED_MODELS is a non-empty array", () => {
      expect(Array.isArray(RECOMMENDED_MODELS)).toBeTruthy();
      expect(RECOMMENDED_MODELS.length).toBeGreaterThan(0);
    });

    it("RECOMMENDED_MODELS contains only strings", () => {
      for (const model of RECOMMENDED_MODELS) {
        expect(model).toBeTypeOf("string");
      }
    });

    it("prefers latest model versions in the curated recommendations", () => {
      expect(RECOMMENDED_MODELS).toContain("gpt-5.4-nano");
      expect(RECOMMENDED_MODELS).toContain("gpt-6.1-sol");
      expect(RECOMMENDED_MODELS).toContain("claude-sonnet-5-5");
      expect(RECOMMENDED_MODELS).toContain("gemini-3.8-flash");
      expect(RECOMMENDED_MODELS).toContain("gemini-3.1-pro-preview");
    });

    it("drops superseded model versions from the curated recommendations", () => {
      expect(RECOMMENDED_MODELS).not.toContain("gpt-5-mini");
      expect(RECOMMENDED_MODELS).not.toContain("gpt-5-nano");
      expect(RECOMMENDED_MODELS).not.toContain("claude-4-6-sonnet");
      expect(RECOMMENDED_MODELS).not.toContain("gemini-2.5-pro");
    });
  });
});
