import { useAuthToken } from "@convex-dev/auth/react";
import {
  act,
  cleanup,
  fireEvent,
  render,
  renderHook,
  screen,
  waitFor,
} from "@testing-library/react";
import { ConvexReactClient, useConvexAuth } from "convex/react";
import { getFunctionName } from "convex/server";
import type { ReactNode } from "react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import { DialogAuth } from "@/components/chat/dialog-auth";

import { useGoogleSignIn } from "../auth-hooks";
import { AuthV2Provider, v2StorageNamespace } from "../auth-v2-provider";

const deployment = "https://openchat-fixture.convex.cloud";
const noop = () => {
  // No live connection in this fixture.
};

describe("Google sign-in entry points", () => {
  let client: ConvexReactClient;
  const Wrapper = ({ children }: { children: ReactNode }) => (
    <AuthV2Provider client={client}>{children}</AuthV2Provider>
  );

  beforeEach(() => {
    client = new ConvexReactClient(deployment, { logger: false });
    vi.spyOn(client, "setAuth").mockImplementation(noop);
    vi.spyOn(client, "clearAuth").mockImplementation(noop);
    vi.spyOn(globalThis, "fetch").mockRejectedValue(
      new Error("No live transport")
    );
  });

  afterEach(async () => {
    cleanup();
    await client.close();
    vi.restoreAllMocks();
    vi.unstubAllGlobals();
    window.history.replaceState({}, "", "/");
  });

  it("leaves a connector callback and old credentials untouched", async () => {
    window.history.replaceState(
      {},
      "",
      "/auth/callback?type=github&code=connector"
    );
    const request = vi
      .spyOn(client, "mutation")
      .mockRejectedValue(new Error("Unexpected request"));
    const legacyKey = "__convexAuthJWT_httpsopenchatfixtureconvexcloud";
    const getItem = vi.fn<Storage["getItem"]>((key) =>
      key === legacyKey ? "synthetic-old-token" : null
    );
    vi.stubGlobal("localStorage", { getItem, setItem: noop, removeItem: noop });

    const { result } = renderHook(
      () => ({
        loading: useConvexAuth().isLoading,
        token: useAuthToken(),
      }),
      { wrapper: Wrapper }
    );

    await waitFor(() => {
      expect(result.current.loading).toBeFalsy();
    });
    expect(result.current.token).toBeNull();
    expect(window.location.search).toBe("?type=github&code=connector");
    expect(getItem).not.toHaveBeenCalledWith(legacyKey);
    expect(request).not.toHaveBeenCalled();
    expect(v2StorageNamespace(deployment)).not.toBe(
      v2StorageNamespace("https://openchatfixture.convex.cloud")
    );
  });

  it("passes only the clean Google return path and allows retry on failed start", async () => {
    vi.spyOn(console, "warn").mockImplementation(noop);
    window.history.replaceState({}, "", "/?model=test&q=private");
    const request = vi
      .spyOn(client, "mutation")
      .mockRejectedValue(new Error("synthetic upstream detail"));
    render(<DialogAuth open setOpenAction={noop} />, { wrapper: Wrapper });
    const button = screen.getByRole("button", {
      name: /Continue with Google/u,
    });
    fireEvent.click(button);
    const alert = await screen.findByRole("alert");
    expect(alert.textContent).toBe(
      "Couldn't start Google sign-in. Please try again."
    );
    expect(button.hasAttribute("disabled")).toBeFalsy();
    fireEvent.click(button);
    await waitFor(() => {
      expect(request).toHaveBeenCalledTimes(2);
    });
    const [[fn, args]] = request.mock.calls;
    expect(getFunctionName(fn)).toBe("auth_v2:startSignInWithGoogle");
    expect(args).toStrictEqual({
      redirectTo: new URL("/auth", window.location.origin).href,
    });
  });

  it("reports only a fixed diagnostic when Google start fails", async () => {
    const warn = vi.spyOn(console, "warn").mockImplementation(noop);
    vi.spyOn(client, "mutation").mockRejectedValue(
      new Error("synthetic private OAuth payload, tokens and URLs")
    );
    render(<DialogAuth open setOpenAction={noop} />, { wrapper: Wrapper });
    fireEvent.click(
      screen.getByRole("button", { name: /Continue with Google/u })
    );
    const alert = await screen.findByRole("alert");

    expect(alert.textContent).toBe(
      "Couldn't start Google sign-in. Please try again."
    );
    expect(warn).toHaveBeenCalledExactlyOnceWith(
      "Google sign-in did not start.",
      "no_redirect"
    );
  });

  it("announces pending Google sign-in and allows retry on return from the page cache", async () => {
    const pending = Promise.withResolvers<{
      redirect: string;
      state: string;
    }>();
    vi.spyOn(client, "mutation").mockReturnValueOnce(pending.promise);
    render(<DialogAuth open setOpenAction={noop} />, { wrapper: Wrapper });
    const announcement = screen.getByRole("status");
    const button = screen.getByRole("button", {
      name: /Continue with Google/u,
    });
    expect(announcement.textContent).toBe("");

    fireEvent.click(button);
    expect({
      announcement: screen.getByRole("status"),
      message: announcement.textContent,
      disabled: button.hasAttribute("disabled"),
    }).toStrictEqual({
      announcement,
      message: "Connecting to Google…",
      disabled: true,
    });

    // Simulate a provider redirect without leaving the in-memory test document.
    await act(async () => {
      pending.resolve({
        redirect: new URL("#fixture", window.location.href).href,
        state: "synthetic",
      });
      await pending.promise;
    });
    fireEvent(
      window,
      new PageTransitionEvent("pageshow", { persisted: false })
    );
    expect(button.hasAttribute("disabled")).toBeTruthy();

    fireEvent(window, new PageTransitionEvent("pageshow", { persisted: true }));
    expect({
      message: announcement.textContent,
      disabled: button.hasAttribute("disabled"),
    }).toStrictEqual({
      message: "",
      disabled: false,
    });
  });

  it.each([
    ["convexAuthError=access_denied", "Google sign-in was cancelled."],
    [
      "convexAuthCode=missing-flow",
      "Google sign-in couldn't finish. Try again or go back.",
    ],
  ])(
    "handles a failed return without a session: %s",
    async (search, message) => {
      window.history.replaceState({}, "", `/auth?${search}`);
      const request = vi
        .spyOn(client, "mutation")
        .mockRejectedValue(new Error("Unexpected request"));
      const { result } = renderHook(
        () => ({
          auth: useGoogleSignIn(),
          token: useAuthToken(),
        }),
        { wrapper: Wrapper }
      );
      await waitFor(() => {
        expect(result.current.auth.error).toBe(message);
      });
      expect(window.location.search).toBe("");
      expect(result.current.token).toBeNull();
      expect(request).not.toHaveBeenCalled();
    }
  );
});
