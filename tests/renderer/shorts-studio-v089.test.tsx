// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { ShortsStudio } from "../../src/renderer/components/ShortsStudio";
import type { ProjectManifest } from "../../src/shared/domain";

afterEach(cleanup);

const projectWithClips = (count: number, seconds = 5) =>
  ({
    id: "fixture",
    sources: [],
    bgmTracks: [],
    introSegments: Array.from({ length: count }, (_, index) => ({
      id: `clip-${index}`,
      assetId: `asset-${index}`,
      fileName: `clip-${index}.mp4`,
      inMs: 0,
      outMs: seconds * 1000,
    })),
  }) as unknown as ProjectManifest;

const install = (api: object) =>
  Object.defineProperty(window, "sourceApp", {
    configurable: true,
    value: {
      prepareConcatOutput: vi.fn(async () => ({ token: "output", displayPath: "output.mp4" })),
      getUserPreferences: async () => ({ renderDefaults: {} }),
      ...api,
    },
  });

describe("Shorts studio v0.89", () => {
  it("explains why export is blocked when the selection is over the limit, and can trim to fit", async () => {
    install({});
    render(<ShortsStudio project={projectWithClips(14)} onClose={vi.fn()} onProjectUpdated={vi.fn()} />);
    const exportButton = await screen.findByRole("button", { name: /輸出 Shorts/ });
    await waitFor(() => expect(screen.getByRole("status")).toHaveTextContent(/超過 60 秒上限/));
    expect(exportButton).toBeDisabled();

    fireEvent.click(screen.getByRole("button", { name: "自動排除最後片段至上限內" }));
    await waitFor(() => expect(screen.getByRole("button", { name: /輸出 Shorts/ })).toBeEnabled());
    expect(screen.queryByRole("status")).not.toBeInTheDocument();
    expect(screen.getAllByRole("article")).toHaveLength(12);
  });

  it("sends the per-clip framing chosen in the editor with the render request", async () => {
    const startConcatRender = vi.fn(async () => ({ jobId: "done", outputPath: "out.mp4", sizeBytes: 10 }));
    install({ startConcatRender });
    render(<ShortsStudio project={projectWithClips(2)} onClose={vi.fn()} onProjectUpdated={vi.fn()} />);
    await waitFor(() => expect(screen.getByRole("button", { name: /輸出 Shorts/ })).toBeEnabled());

    fireEvent.click(screen.getAllByRole("button", { name: "調整畫面" })[0]);
    const slider = screen.getByRole("slider", { name: /^$|大小/ });
    fireEvent.change(slider, { target: { value: "150" } });
    expect(screen.getByRole("button", { name: "畫面已調整" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: /輸出 Shorts/ }));
    await waitFor(() => expect(startConcatRender).toHaveBeenCalledOnce());
    const request = (
      startConcatRender.mock.calls[0] as unknown as [{ clipSelections: Array<Record<string, unknown>> }]
    )[0];
    expect(request.clipSelections[0].shortsFraming).toEqual({
      scalePercent: 150,
      offsetXPercent: 0,
      offsetYPercent: 0,
    });
    expect(request.clipSelections[1]).not.toHaveProperty("shortsFraming");
  });
});
