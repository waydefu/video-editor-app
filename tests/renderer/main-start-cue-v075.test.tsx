// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { MainStartCardModal } from "../../src/renderer/components/MainStartCardModal";

const card = {
  durationSeconds: 4,
  line1: "漫步風光",
  line2: "正片即將開始",
  line1FontSize1080p: 114,
  line2FontSize1080p: 90,
  lineGap1080p: 122,
  overlayOpacityPercent: 62,
  transitionStyle: "DISSOLVE" as const,
};

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe("v0.75 Main-start cue UI", () => {
  it("classifies the cue as Main Audio and saves independent enabled/duration settings", () => {
    const onSave = vi.fn();
    render(
      <MainStartCardModal
        value={card}
        cue={{ enabled: true, durationMs: 650 }}
        introClips={[]}
        assets={[]}
        onDismiss={vi.fn()}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    const group = screen.getByRole("group", { name: "正片 Audio" });
    const toggle = screen.getByRole("checkbox", { name: "SFX · 正片開始提示音" });
    expect(group).toContainElement(toggle);
    expect(toggle).toBeChecked();
    const duration = screen.getByRole("spinbutton", { name: "正片開始提示音長度（秒）" });
    expect(duration).toHaveValue(0.65);
    fireEvent.change(duration, { target: { value: "1.2" } });
    fireEvent.click(screen.getByRole("button", { name: "儲存提示頁設定" }));
    expect(onSave).toHaveBeenCalledWith(expect.objectContaining({ line1: "漫步風光" }), {
      enabled: true,
      durationMs: 1_200,
    });
  });

  it("can turn the Main cue off without altering the visual card", () => {
    const onSave = vi.fn();
    render(
      <MainStartCardModal
        value={card}
        cue={{ enabled: true, durationMs: 650 }}
        introClips={[]}
        assets={[]}
        onDismiss={vi.fn()}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    fireEvent.click(screen.getByRole("checkbox", { name: "SFX · 正片開始提示音" }));
    expect(screen.getByRole("spinbutton", { name: "正片開始提示音長度（秒）" })).toBeDisabled();
    fireEvent.click(screen.getByRole("button", { name: "儲存提示頁設定" }));
    expect(onSave).toHaveBeenCalledWith(card, { enabled: false, durationMs: 650 });
  });

  it("saves four lines and a Chinese and an English font for each", () => {
    const onSave = vi.fn();
    render(
      <MainStartCardModal
        value={card}
        cue={{ enabled: true, durationMs: 650 }}
        introClips={[]}
        assets={[]}
        onDismiss={vi.fn()}
        onCancel={vi.fn()}
        onSave={onSave}
      />,
    );
    const change = (label: string, value: string) =>
      fireEvent.change(screen.getByLabelText(label), { target: { value } });
    change("第三行文字（可留空）", "第三天 Day 3 ");
    change("第四行文字（可留空）", "  ");
    change("第三行大小", "72");
    change("第一行中文字型", "KAI");
    change("第三行英文字型", "SCRIPT");
    for (const line of ["第一行", "第二行", "第三行", "第四行"]) {
      expect(within(screen.getByLabelText(`${line}中文字型`)).getAllByRole("option")).toHaveLength(4);
      expect(within(screen.getByLabelText(`${line}英文字型`)).getAllByRole("option")).toHaveLength(5);
    }
    fireEvent.click(screen.getByRole("button", { name: "儲存提示頁設定" }));
    expect(onSave.mock.calls[0][0]).toEqual({
      ...card,
      line3: "第三天 Day 3",
      line3FontSize1080p: 72,
      lineFonts: [{ chinese: "KAI" }, {}, { english: "SCRIPT" }, {}],
    });
  });

  it("shows the output's own text picture, and says what was changed to draw it", async () => {
    const previewMainStartCard = vi.fn(async () => ({
      url: "data:image/png;base64,AAAA",
      substituted: ["這台電腦沒有標楷體，改用正黑體（粗）。"],
    }));
    vi.stubGlobal("sourceApp", { previewMainStartCard });
    render(
      <MainStartCardModal
        value={{ ...card, line1: "從沙丘到海岸線的三天兩夜旅程開始了", lineFonts: [{ chinese: "KAI" }] }}
        cue={{ enabled: true, durationMs: 650 }}
        introClips={[]}
        assets={[]}
        onDismiss={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    const preview = screen.getByRole("group", { name: "16 比 9 提示頁預覽" });
    // Plain text until the picture is there.
    expect(within(preview).getByText("正片即將開始")).toBeInTheDocument();
    expect(await within(preview).findByRole("img")).toHaveAttribute("src", "data:image/png;base64,AAAA");
    expect(previewMainStartCard).toHaveBeenCalledTimes(1);
    expect(screen.getByText("第一行太長，已自動縮小 114 → 101。")).toBeInTheDocument();
    expect(screen.getByText("這台電腦沒有標楷體，改用正黑體（粗）。")).toBeInTheDocument();
  });

  it("lets a size be typed digit by digit and brings it into range afterwards", () => {
    render(
      <MainStartCardModal
        value={card}
        cue={{ enabled: true, durationMs: 650 }}
        introClips={[]}
        assets={[]}
        onDismiss={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    const size = screen.getByLabelText("第一行大小");
    fireEvent.change(size, { target: { value: "9" } });
    expect(size).toHaveValue(9);
    fireEvent.blur(size);
    expect(size).toHaveValue(36);
  });

  it("says beside the preview, where it is always in view, why an incomplete page cannot be saved", () => {
    render(
      <MainStartCardModal
        value={card}
        cue={{ enabled: true, durationMs: 650 }}
        introClips={[]}
        assets={[]}
        onDismiss={vi.fn()}
        onCancel={vi.fn()}
        onSave={vi.fn()}
      />,
    );
    fireEvent.change(screen.getByLabelText("第二行文字"), { target: { value: " " } });
    expect(screen.getByRole("button", { name: "儲存提示頁設定" })).toBeDisabled();
    const beside = screen.getByRole("group", { name: "16 比 9 提示頁預覽" }).parentElement!;
    expect(within(beside).getByRole("alert")).toHaveTextContent("第一行和第二行都要填寫");
  });

  it("only the explicit 不加片頭 button cancels; X and Esc just dismiss", () => {
    const onCancel = vi.fn();
    const onDismiss = vi.fn();
    render(
      <MainStartCardModal
        value={card}
        cue={{ enabled: true, durationMs: 650 }}
        introClips={[]}
        assets={[]}
        onDismiss={onDismiss}
        onCancel={onCancel}
        onSave={vi.fn()}
      />,
    );
    fireEvent.keyDown(document.body, { key: "Escape" });
    fireEvent.click(screen.getByRole("button", { name: "關閉" }));
    expect(onDismiss).toHaveBeenCalledTimes(2);
    expect(onCancel).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole("button", { name: "不加片頭" }));
    expect(onCancel).toHaveBeenCalledTimes(1);
  });
});
