import { fireEvent, render, screen, waitFor } from "@testing-library/react";
import { beforeEach, describe, expect, it, vi } from "vitest";

import { HeaderGoBack } from "../header-go-back";

const mocks = vi.hoisted(() => ({
  navigate: vi.fn(),
  signOut: vi.fn(),
  toast: vi.fn(),
}));

vi.mock("@tanstack/react-router", () => ({
  Link: ({
    to,
    children,
    className,
  }: {
    to: string;
    children: React.ReactNode;
    className?: string;
  }) => (
    <a className={className} href={to}>
      {children}
    </a>
  ),
  useRouter: () => ({ navigate: mocks.navigate }),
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

describe("HeaderGoBack sign out", () => {
  beforeEach(() => {
    vi.clearAllMocks();
    mocks.navigate.mockResolvedValue(undefined);
    mocks.signOut.mockResolvedValue(undefined);
  });

  it("goes home before signing out, so Settings never redirects to /auth", async () => {
    render(<HeaderGoBack />);
    fireEvent.click(screen.getByRole("button", { name: /log out/i }));

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        title: "Logged out",
        status: "success",
      })
    );
    expect(mocks.navigate).toHaveBeenCalledWith({ to: "/" });
    expect(mocks.navigate.mock.invocationCallOrder[0]).toBeLessThan(
      mocks.signOut.mock.invocationCallOrder[0]
    );
  });

  it("reports a failed sign-out", async () => {
    mocks.signOut.mockRejectedValueOnce(new Error("network"));
    render(<HeaderGoBack />);
    fireEvent.click(screen.getByRole("button", { name: /log out/i }));

    await waitFor(() =>
      expect(mocks.toast).toHaveBeenCalledWith({
        title: "Failed to sign out",
        status: "error",
      })
    );
  });
});
