import { act, renderHook } from "@testing-library/react";
import type { useAction, useMutation } from "convex/react";
import { describe, expect, it, vi } from "vitest";

import { useFileHandling } from "../use-file-handling";

vi.mock(import("convex/react"), async (importOriginal) => ({
  ...(await importOriginal()),
  useAction: vi.fn<typeof useAction>(),
  useMutation: vi.fn<typeof useMutation>(),
}));

describe(useFileHandling, () => {
  it("restores a failed selection without dropping files added later or duplicating a reselected file", () => {
    const rejected = new File(["fixture A"], "first.txt");
    const reselected = new File(["fixture B"], "second.txt");
    const added = new File(["fixture C"], "third.txt");
    const { result } = renderHook(() => useFileHandling());
    act(() => {
      result.current.addFiles([rejected, reselected]);
    });
    const submitted = result.current.files;

    act(() => {
      result.current.clearFiles();
      result.current.addFiles([added, reselected]);
    });
    act(() => {
      result.current.restoreFiles(submitted);
    });

    expect(result.current.files).toStrictEqual([rejected, reselected, added]);
  });
});
