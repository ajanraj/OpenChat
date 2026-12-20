import { setTimeout as sleep } from "node:timers/promises";

import {
  createMemoryHistory,
  createRootRoute,
  createRoute,
  createRouter,
  Outlet,
  RouterProvider,
  useBlocker,
} from "@tanstack/react-router";
import {
  act,
  fireEvent,
  render,
  screen,
  waitFor,
} from "@testing-library/react";
import { useSyncExternalStore } from "react";
import { beforeEach, describe, expect, it, vi } from "vitest";
import { z } from "zod";

import { HeaderGoBack } from "@/components/header-go-back";
import type { toast } from "@/components/ui/toast";
import type { UserProfile } from "@/providers/user-provider";

import type { Id } from "../../../convex/_generated/dataModel";
import { useRequireSignedIn } from "../use-require-signed-in";

interface AuthState {
  user: UserProfile | null;
  isLoading: boolean;
}

// A tiny session store, so the mocked useUser re-renders when the session changes.
const auth = vi.hoisted(() => {
  let state: AuthState = { user: null, isLoading: false };
  const listeners = new Set<() => void>();
  return {
    get: () => state,
    set: (next: AuthState) => {
      state = next;
      for (const listener of listeners) {
        listener();
      }
    },
    subscribe: (listener: () => void) => {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    signOut: vi.fn<() => Promise<void>>(),
    unsaved: { value: false },
  };
});

const noop = () => {
  // The header's theme controls are not exercised here
};
const noopAsync = async () => {
  // Never called by these tests
};

vi.mock(import("@/providers/user-provider"), () => ({
  useUser: () => ({
    ...useSyncExternalStore(auth.subscribe, auth.get),
    chatScope: null,
    signOut: auth.signOut,
    updateUser: noopAsync,
    hasPremium: false,
    rateLimitStatus: undefined,
    apiKeys: [],
    hasApiKey: new Map(),
    hasOpenAI: false,
    hasAnthropic: false,
    hasGemini: false,
    isApiKeysLoading: false,
    connectors: [],
    isConnectorsLoading: false,
  }),
}));
vi.mock(import("@/components/theme-provider"), () => ({
  useTheme: () => ({
    theme: "light",
    setTheme: noop,
    toggleTheme: noop,
    currentPreset: "default",
    applyPreset: noop,
  }),
}));
vi.mock(import("@/components/ui/toast"), () => ({
  toast: vi.fn<typeof toast>(),
}));

// Like the Customization section: blocks navigation while it has unsaved edits.
const UnsavedChangesSection = () => {
  useBlocker({ shouldBlockFn: () => auth.unsaved.value });
  return null;
};

// Stand-in for the /settings layout: the real header above a section that can block navigation.
const GuardedPage = () => {
  const isSignedIn = useRequireSignedIn();
  if (!isSignedIn) {
    return null;
  }
  return (
    <>
      <HeaderGoBack />
      <UnsavedChangesSection />
    </>
  );
};

const renderAt = (path: string) => {
  const root = createRootRoute({ component: Outlet });
  const routeTree = root.addChildren([
    createRoute({
      getParentRoute: () => root,
      path: "/",
      component: () => <p>home</p>,
      // Like the app's code-split home chunk: the move home takes a moment to land.
      loader: async () => {
        await sleep(20);
      },
    }),
    createRoute({
      getParentRoute: () => root,
      path: "/auth",
      component: () => <p>auth</p>,
    }),
    createRoute({
      getParentRoute: () => root,
      path: "/settings",
      component: GuardedPage,
    }),
  ]);
  const router = createRouter({
    routeTree,
    history: createMemoryHistory({ initialEntries: [path] }),
  });
  render(<RouterProvider router={router} />);
  return router;
};

const user = (isAnonymous: boolean): UserProfile => ({
  // Convex ids are branded strings, so any string can stand in for one.
  _id: z
    .custom<Id<"users">>((value) => typeof value === "string")
    .parse("users:1"),
  _creationTime: 1,
  isAnonymous,
});
const signedIn: AuthState = { user: user(false), isLoading: false };
const signedOut: AuthState = { user: null, isLoading: false };

describe(useRequireSignedIn, () => {
  beforeEach(() => {
    auth.set(signedIn);
    auth.unsaved.value = false;
    auth.signOut.mockReset();
    // Like Convex Auth: signOut resolves, then the client notices the cleared session a tick later.
    auth.signOut.mockImplementation(async () => {
      await Promise.resolve();
      setTimeout(() => {
        auth.set(signedOut);
      }, 0);
    });
  });

  it("sends a signed-out visitor to the sign-in page", async () => {
    auth.set(signedOut);
    const router = renderAt("/settings");

    await screen.findByText("auth");
    expect(router.state.location.pathname).toBe("/auth");
  });

  it("sends an anonymous user to the sign-in page", async () => {
    auth.set({ user: user(true), isLoading: false });
    const router = renderAt("/settings");

    await screen.findByText("auth");
    expect(router.state.location.pathname).toBe("/auth");
  });

  it("waits for the session to load before deciding", async () => {
    auth.set({ user: null, isLoading: true });
    const router = renderAt("/settings");

    await waitFor(() => {
      expect(router.state.status).toBe("idle");
    });
    expect(screen.queryByRole("button", { name: "Log out" })).toBeNull();

    act(() => {
      auth.set(signedIn);
    });
    await screen.findByRole("button", { name: "Log out" });
    expect(router.state.location.pathname).toBe("/settings");
  });

  it("lands on home, not /auth, after Log out on the page", async () => {
    const router = renderAt("/settings");

    fireEvent.click(await screen.findByRole("button", { name: "Log out" }));

    await screen.findByText("home");
    expect(auth.signOut).toHaveBeenCalledOnce();
    expect(router.state.location.pathname).toBe("/");
  });

  it("goes home when the session ends without a click, even with unsaved changes", async () => {
    const router = renderAt("/settings");
    await screen.findByRole("button", { name: "Log out" });
    auth.unsaved.value = true;

    // For example Delete account, the avatar menu on /tasks, or a sign-out in another tab.
    act(() => {
      auth.set(signedOut);
    });

    await screen.findByText("home");
    expect(router.state.location.pathname).toBe("/");
  });
});
