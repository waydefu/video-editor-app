import { spawn } from "node:child_process";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { asBackgroundChild, killAllRegisteredChildren, registerChild } from "../src/main/services/child-registry";
import { ProcessFailure } from "../src/main/services/process-runner";
import { RenderHardwareService } from "../src/main/services/render-hardware";
import type { RenderHardwareCapabilities } from "../src/shared/domain";

const roots: string[] = [];

afterEach(async () => {
  killAllRegisteredChildren();
  await Promise.all(roots.splice(0).map((item) => rm(item, { recursive: true, force: true })));
});

/** Fake FFmpeg/PowerShell; `ffmpegPids` is what the running-process listing prints. */
function fakeRunner(ffmpegPids: () => string | Promise<string> = () => "") {
  return async (executable: string, args: string[]) => {
    const joined = args.join(" ");
    if (args.includes("-version")) return { stdout: "ffmpeg version 8.1.2-full_build\n", stderr: "" };
    if (args.includes("-encoders"))
      return {
        stdout:
          " V....D h264_nvenc NVIDIA\n V....D hevc_nvenc NVIDIA\n V..... h264_qsv Intel\n V..... hevc_qsv Intel\n V..... libx264 CPU\n V..... libx265 CPU\n",
        stderr: "",
      };
    if (args.includes("-decoders"))
      return {
        stdout:
          " V..... h264_cuvid NVIDIA\n V..... hevc_cuvid NVIDIA\n V..... h264_qsv Intel\n V..... hevc_qsv Intel\n V..... h264 CPU\n V..... hevc CPU\n",
        stderr: "",
      };
    if (args.includes("-filters")) return { stdout: " ... scale_qsv\n ... overlay_qsv\n", stderr: "" };
    if (executable === "powershell.exe" && joined.includes("Win32_VideoController"))
      return {
        stdout: '[{"Name":"Intel HD Graphics 530"},{"Name":"NVIDIA Quadro M2000M","DriverVersion":"32.0.15.7371"}]',
        stderr: "",
      };
    if (executable === "powershell.exe") return { stdout: `${await ffmpegPids()}\n`, stderr: "" };
    if (joined.includes("h264_nvenc") || joined.includes("hevc_nvenc"))
      throw new ProcessFailure("probe failed", 1, "Driver does not support the required nvenc API version");
    if (joined.includes("-hwaccel cuda")) throw new ProcessFailure("probe failed", 1, "CUDA device creation failed");
    return { stdout: "", stderr: "" };
  };
}

describe("render hardware runtime capability probe", () => {
  it("recommends verified H.264 QSV when listed NVENC encoders fail to start", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "render-hardware-test-"));
    roots.push(root);
    const service = new RenderHardwareService(root, "ffmpeg-test", fakeRunner() as never);
    const capabilities = await service.getCapabilities(true);
    expect(capabilities.recommendedVideoCodec).toBe("H264_QSV");
    expect(capabilities.encoders.find((item) => item.videoCodec === "H264_NVENC")).toMatchObject({
      listed: true,
      runtimeVerified: true,
      available: false,
    });
    expect(capabilities.encoders.find((item) => item.videoCodec === "H264_QSV")?.available).toBe(true);
    await expect(service.assertCodecAvailable("H265_NVENC")).rejects.toThrow(/CPU Software Encoding.*顯著較慢/);
  });

  it("does not save an encoder as unavailable because its check ran out of time on a busy computer", async () => {
    const root = await mkdtemp(path.join(os.tmpdir(), "render-hardware-test-"));
    roots.push(root);
    const normal = fakeRunner();
    let busy = true;
    const runner = async (executable: string, args: string[]) => {
      if (busy && args.includes("h264_qsv") && args.includes("nv12"))
        throw new DOMException("工作已取消。", "AbortError");
      return normal(executable, args);
    };
    const available = async () =>
      (await new RenderHardwareService(root, "ffmpeg-test", runner as never).getCapabilities()).encoders.find(
        (item) => item.videoCodec === "H264_QSV",
      )?.available;
    expect(await available()).toBe(false);
    busy = false;
    expect(await available()).toBe(true);
  });

  const start = (script = "setTimeout(() => {}, 30000)") =>
    registerChild(spawn(process.execPath, ["-e", script], { stdio: "ignore" }));
  const capabilitiesWhile = async (ffmpegPids: () => string | Promise<string>) => {
    const root = await mkdtemp(path.join(os.tmpdir(), "render-hardware-test-"));
    roots.push(root);
    const service = new RenderHardwareService(root, "ffmpeg-test", fakeRunner(ffmpegPids) as never);
    return { service, capabilities: await service.getCapabilities() };
  };
  const qsv = (value: RenderHardwareCapabilities) => value.encoders.find((item) => item.videoCodec === "H264_QSV")!;

  // The running-process check exists on Windows only.
  describe.runIf(process.platform === "win32")("while FFmpeg processes are running", () => {
    it("ignores the App's own thumbnail jobs, including one that starts and ends during the check", async () => {
      const running = asBackgroundChild(() => start());
      const { capabilities } = await capabilitiesWhile(async () => {
        const brief = asBackgroundChild(() => start(""));
        await new Promise((resolve) => brief.once("exit", resolve));
        return `${running.pid},${brief.pid}`;
      });
      expect(qsv(capabilities)).toMatchObject({ available: true, runtimeVerified: true });
      expect(capabilities.probeDeferredReason).toBeUndefined();
    });

    it.each(["foreign process", "own render"])("defers the probe for a %s and does not cache that", async (kind) => {
      const thumbnail = asBackgroundChild(() => start());
      const other = kind === "own render" ? start().pid : process.pid;
      let listing = `${thumbnail.pid},${other}`;
      const { service, capabilities } = await capabilitiesWhile(() => listing);
      expect(qsv(capabilities)).toMatchObject({ available: false, runtimeVerified: false });
      expect(qsv(capabilities).failureReason).toContain("偵測到其他 FFmpeg 正在轉檔");
      expect(capabilities.probeDeferredReason).toBeTruthy();
      listing = "";
      expect(qsv(await service.getCapabilities()).available).toBe(true);
    });
  });
});
