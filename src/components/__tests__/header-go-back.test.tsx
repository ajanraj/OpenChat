import { createMemoryHistory } from "@tanstack/history";
import {
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useBlocker,
} from "@tanstack/react-router";
import { act, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { HeaderGoBack } from "../header-go-back";

const mocks = vi.hoisted(() => ({
  signOut: vi.fn(),
  toast: vi.fn(),
  unsaved: { value: false },
}));

vi.mock("@/components/theme-provider", () => ({
  useTheme: () => ({ theme: "light", setTheme: vi.fn() }),
}) as never);
vi.mock("@/providers/user-provider", () => ({
  useUser: () => ({ signOut: mocks.signOut }),
}) as never);
vi.mock(import("@/components/ui/toast"), () => ({
  toast: mocks.toast,
}));

// Settings page stand-in: an unsaved-changes blocker like personalization-section's.
function SettingsPage() {
  const blocker = useBlocker({
    shouldBlockFn: () => mocks.unsaved.value,
    withResolver: true,
  });
  return (
    <div>
      <HeaderGoBack />
      {blocker.status === "blocked" ? (
        <>
          <button onClick={blocker.reset} type="button">
            Cancel
          </button>
          <button onClick={blocker.proceed} type="button">
            Leave
          </button>
        </>
      ) : null}
    </div>
  );
}

function makeRouter() {
  const root = createRootRoute({ component: () => <Outlet /> });
  const settings = createRoute({
    getParentRoute: () => root,
    path: "/settings",
    component: SettingsPage,
  });
  const home = createRoute({
    getParentRoute: () => root,
    path: "/",
    component: () => <div>home</div>,
  });
  const routeTree = root.addChildren([settings, home]);
  const history = createMemoryHistory({ initialEntries: ["/settings"] });
  return createRouter({ routeTree, history });
}

async function renderSettings(router: ReturnType<typeof makeRouter>) {
  await router.load();
  render(<RouterProvider router={router} />);
  await screen.findByRole("button", { name: /log out/i });
}

describe("HeaderGoBack sign out", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.unsaved.value = false;
    mocks.signOut.mockResolvedValue(undefined);
  });

  it("signs out once, after the move to home has finished", async () => {
    const router = makeRouter();
    const pathSeenBySignOut: string[] = [];
    mocks.signOut.mockImplementation(async () => {
      pathSeenBySignOut.push(router.state.location.pathname);
    });
    await renderSettings(router);

    fireEvent.click(screen.getByRole("button", { name: /log out/i }));

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        title: "Logged out",
        status: "success",
      })
    );
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(pathSeenBySignOut).toEqual(["/"]);
    expect(router.state.location.pathname).toBe("/");
  });

  it("never signs out after a cancelled logout, even when a later move reaches home", async () => {
    const router = makeRouter();
    await renderSettings(router);

    mocks.unsaved.value = true;
    fireEvent.click(screen.getByRole("button", { name: /log out/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Cancel" }));
    mocks.unsaved.value = false;

    // A separate move home (for example "Back to Chat") after the cancel.
    await act(async () => {
      await router.navigate({ to: "/" });
      await new Promise((resolve) => setTimeout(resolve, 10));
    });

    expect(router.state.location.pathname).toBe("/");
    expect(mocks.signOut).not.toHaveBeenCalled();
    expect(mocks.toast).not.toHaveBeenCalled();
  });

  it("signs out once when the user chooses to leave through the blocker", async () => {
    const router = makeRouter();
    const pathSeenBySignOut: string[] = [];
    mocks.signOut.mockImplementation(async () => {
      pathSeenBySignOut.push(router.state.location.pathname);
    });
    await renderSettings(router);

    mocks.unsaved.value = true;
    fireEvent.click(screen.getByRole("button", { name: /log out/i }));
    fireEvent.click(await screen.findByRole("button", { name: "Leave" }));

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        title: "Logged out",
        status: "success",
      })
    );
    expect(mocks.signOut).toHaveBeenCalledTimes(1);
    expect(pathSeenBySignOut).toEqual(["/"]);
  });

  it("still signs out and goes home when crypto.randomUUID is unavailable", async () => {
    const router = makeRouter();
    const original = Object.getOwnPropertyDescriptor(crypto, "randomUUID");
    Object.defineProperty(crypto, "randomUUID", {
      configurable: true,
      value: undefined,
    });
    try {
      await renderSettings(router);

      fireEvent.click(screen.getByRole("button", { name: /log out/i }));

      await waitFor(() =>
        expect(mocks.toast).toHaveBeenCalledWith({
          title: "Logged out",
          status: "success",
        })
      );
      expect(mocks.signOut).toHaveBeenCalledTimes(1);
      expect(router.state.location.pathname).toBe("/");
    } finally {
      if (original) {
        Object.defineProperty(crypto, "randomUUID", original);
      } else {
        delete (crypto as { randomUUID?: unknown }).randomUUID;
      }
    }
  });

  it("reports a failed sign-out", async () => {
    const router = makeRouter();
    mocks.signOut.mockRejectedValueOnce(new Error("network"));
    await renderSettings(router);

    fireEvent.click(screen.getByRole("button", { name: /log out/i }));

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        title: "Failed to sign out",
        status: "error",
      })
    );
  });
});
