// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { PlaylistModal } from "../../src/renderer/components/PlaylistModal";
import type { ProjectManifest, RenderClipSelection, SourceAsset } from "../../src/shared/domain";

afterEach(cleanup);

const image = (id: string): SourceAsset =>
  ({
    id,
    fileName: `${id}.jpg`,
    kind: "IMAGE",
    sourcePath: `${id}.jpg`,
    sizeBytes: 10,
    durationMs: 1_000,
    photoSoundEnabled: false,
  }) as unknown as SourceAsset;

const project = {
  id: "fixture",
  sources: [],
  bgmTracks: [],
  timelineOrder: [],
  mediaInsertions: [],
  introSegments: [],
  timelineTransitionSeconds: 0,
  introSegmentMaxDurationMs: 5_000,
} as unknown as ProjectManifest;

const assets = [image("a"), image("b")];
const clips: RenderClipSelection[] = [
  { assetId: "a", inMs: 0, outMs: 1_000 } as RenderClipSelection,
  { assetId: "b", inMs: 0, outMs: 1_000 } as RenderClipSelection,
];

function installSourceApp() {
  Object.defineProperty(window, "sourceApp", {
    configurable: true,
    value: {
      ensureMetadata: vi.fn(async (id: string) => assets.find((asset) => asset.id === id)),
      ensurePreview: vi.fn(() => new Promise(() => undefined)),
      cancelPreview: vi.fn(async () => undefined),
    },
  });
}

function renderModal(onClose = vi.fn()) {
  render(<PlaylistModal assets={assets} clips={clips} project={project} onClose={onClose} onAssetUpdated={vi.fn()} />);
  return { onClose };
}

describe("PlaylistModal keyboard navigation", () => {
  beforeEach(() => {
    installSourceApp();
  });

  it("advances with ArrowRight and closes with Escape when focus is not on an editable control", () => {
    const { onClose } = renderModal();
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "ArrowRight" });
    expect(screen.getByText("2 / 2")).toBeInTheDocument();
    fireEvent.keyDown(window, { key: "Escape" });
    expect(onClose).toHaveBeenCalledTimes(1);
  });

  it("ignores navigation keys while focus is inside an input", () => {
    const { onClose } = renderModal();
    const input = document.createElement("input");
    document.body.append(input);
    input.focus();
    fireEvent.keyDown(input, { key: "ArrowRight" });
    fireEvent.keyDown(input, { key: "Escape" });
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    input.remove();
  });

  it("ignores keys while focus is inside a textarea, select, or contenteditable element", () => {
    const { onClose } = renderModal();
    const textarea = document.createElement("textarea");
    const select = document.createElement("select");
    const editable = document.createElement("div");
    editable.setAttribute("contenteditable", "true");
    const inner = document.createElement("span");
    editable.append(inner);
    document.body.append(textarea, select, editable);
    for (const target of [textarea, select, inner]) {
      fireEvent.keyDown(target, { key: "ArrowLeft" });
      fireEvent.keyDown(target, { key: "Escape" });
    }
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
    textarea.remove();
    select.remove();
    editable.remove();
  });

  it("ignores events that were already handled (defaultPrevented)", () => {
    const { onClose } = renderModal();
    const event = new KeyboardEvent("keydown", { key: "ArrowRight", bubbles: true, cancelable: true });
    event.preventDefault();
    window.dispatchEvent(event);
    const escape = new KeyboardEvent("keydown", { key: "Escape", bubbles: true, cancelable: true });
    escape.preventDefault();
    window.dispatchEvent(escape);
    expect(screen.getByText("1 / 2")).toBeInTheDocument();
    expect(onClose).not.toHaveBeenCalled();
  });
});
