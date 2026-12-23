// @vitest-environment jsdom
import "@testing-library/jest-dom/vitest";
import { cleanup, fireEvent, render, screen, waitFor } from "@testing-library/react";
import { useState } from "react";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AudioProtectionSettings } from "../../src/renderer/components/AudioProtectionSettings";
import {
  DEFAULT_AUDIO_PROTECTION_OPTIONS,
  type AudioProtectionOptions,
  type VoiceModelStatus,
} from "../../src/shared/domain";

function setup() {
  const saved = vi.fn<(next: AudioProtectionOptions) => void>();
  function Harness() {
    const [value, setValue] = useState(DEFAULT_AUDIO_PROTECTION_OPTIONS);
    return (
      <AudioProtectionSettings
        value={value}
        onChange={(next) => {
          saved(next);
          setValue(next);
        }}
      />
    );
  }
  render(<Harness />);
  return saved;
}
const ducking = () => screen.getByLabelText<HTMLInputElement>("人聲最大壓低分貝");
const eq = () => screen.getByLabelText<HTMLInputElement>("人聲頻段等化器衰減分貝");
const type = (input: HTMLInputElement, value: string) => fireEvent.change(input, { target: { value } });

afterEach(() => {
  cleanup();
  Reflect.deleteProperty(window, "sourceApp");
});

describe("AudioProtectionSettings decibel inputs", () => {
  it("lets a two-digit value be typed and never saves the digits before it", () => {
    const saved = setup();
    type(ducking(), "1");
    expect(ducking()).toHaveDisplayValue("1");
    type(ducking(), "12");
    expect(ducking()).toHaveDisplayValue("12");
    expect(saved.mock.calls.map(([next]) => next.maxDuckingDb)).toEqual([12]);
    fireEvent.blur(ducking());
    expect(saved).toHaveBeenCalledTimes(1);
  });

  it("bounds an out-of-range value only when typing is finished", () => {
    const saved = setup();
    type(ducking(), "40");
    expect(saved).not.toHaveBeenCalled();
    fireEvent.keyDown(ducking(), { key: "Enter" });
    expect(saved).toHaveBeenLastCalledWith(expect.objectContaining({ maxDuckingDb: 24 }));
    expect(ducking()).toHaveDisplayValue("24");
    type(eq(), "0.7");
    fireEvent.blur(eq());
    expect(saved).toHaveBeenLastCalledWith(expect.objectContaining({ eqReductionDb: 0.5 }));
    type(eq(), "20");
    fireEvent.blur(eq());
    expect(eq()).toHaveDisplayValue("12");
  });

  it("puts the saved value back when the field is left empty", () => {
    const saved = setup();
    type(ducking(), "");
    expect(ducking()).toHaveDisplayValue("");
    fireEvent.blur(ducking());
    expect(ducking()).toHaveDisplayValue("6");
    expect(saved).not.toHaveBeenCalled();
  });

  it("offers the full range and says what high values do", () => {
    setup();
    expect(ducking()).toHaveAttribute("min", "3");
    expect(ducking()).toHaveAttribute("max", "24");
    expect(eq()).toHaveAttribute("min", "0.5");
    expect(eq()).toHaveAttribute("max", "12");
    expect(screen.getByText(/不會消除人聲/)).toBeInTheDocument();
    expect(screen.getByText(/環境聲和音樂夠大聲時，沒有人說話也會一起變小/)).toBeInTheDocument();
  });
});

describe("AudioProtectionSettings voice method", () => {
  const status = (state: VoiceModelStatus["state"], receivedBytes = 0): VoiceModelStatus => ({
    state,
    receivedBytes,
    totalBytes: 38 * 1024 ** 2,
  });
  const ai = () => screen.getByRole<HTMLInputElement>("radio", { name: /AI 降低人聲/ });

  it("offers the download first, follows it, and only then lets the AI option be chosen", async () => {
    let current = status("NOT_INSTALLED");
    window.sourceApp = {
      getVoiceModelStatus: vi.fn(async () => current),
      installVoiceModel: vi.fn(async () => (current = status("DOWNLOADING", 19 * 1024 ** 2))),
    } as unknown as typeof window.sourceApp;
    const saved = setup();
    fireEvent.click(await screen.findByRole("button", { name: "下載模型" }));
    expect(ai()).toBeDisabled();
    expect(await screen.findByRole("button", { name: /下載中 19／38 MB/ })).toBeDisabled();
    current = status("READY");
    await waitFor(() => expect(ai()).toBeEnabled(), { timeout: 3_000 });
    fireEvent.click(ai());
    expect(saved.mock.calls.at(-1)![0].aiVoiceSeparation).toBe(true);
    expect(screen.getByLabelText("保留遠處人群與市集氛圍")).toBeDisabled();
    expect(screen.queryByText(/偵測 1–4 kHz|不使用 AI/)).toBeNull();
    expect(screen.getByText(/不會上傳。AI 不會判斷/)).toBeInTheDocument();
    fireEvent.click(screen.getByRole("radio", { name: /一般/ }));
    expect(saved.mock.calls.at(-1)![0].aiVoiceSeparation).toBeUndefined();
  });

  it("offers the download again after a render found the model damaged", async () => {
    let current = status("READY");
    window.sourceApp = { getVoiceModelStatus: async () => current } as unknown as typeof window.sourceApp;
    const panel = (disabled: boolean) => (
      <AudioProtectionSettings value={DEFAULT_AUDIO_PROTECTION_OPTIONS} disabled={disabled} onChange={vi.fn()} />
    );
    const { rerender } = render(panel(false));
    await waitFor(() => expect(ai()).toBeEnabled());
    rerender(panel(true));
    current = status("NOT_INSTALLED");
    rerender(panel(false));
    expect(await screen.findByRole("button", { name: "下載模型" })).toBeEnabled();
  });

  it("explains a system error in Chinese", async () => {
    window.sourceApp = {
      getVoiceModelStatus: async () => ({
        ...status("NOT_INSTALLED"),
        error: "ENOSPC: no space left on device, write",
      }),
    } as unknown as typeof window.sourceApp;
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("磁碟空間不足");
  });

  it("shows why a download failed and allows another try", async () => {
    window.sourceApp = {
      getVoiceModelStatus: async () => ({ ...status("NOT_INSTALLED"), error: "無法連線下載模型" }),
    } as unknown as typeof window.sourceApp;
    setup();
    expect(await screen.findByRole("alert")).toHaveTextContent("無法連線下載模型");
    expect(screen.getByRole("button", { name: "下載模型" })).toBeEnabled();
  });
});
