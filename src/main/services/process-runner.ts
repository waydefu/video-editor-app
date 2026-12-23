import { spawn } from "node:child_process";
import { registerChild } from "./child-registry";

export class ProcessFailure extends Error {
  constructor(
    message: string,
    readonly exitCode: number | null,
    readonly stderr: string,
  ) {
    super(message);
    this.name = "ProcessFailure";
  }
}

const DEFAULT_MAX_STDOUT_BYTES = 16 * 1024 * 1024;

export function runProcess(
  executable: string,
  args: string[],
  callerSignal?: AbortSignal,
  options: {
    cwd?: string;
    input?: string;
    maxStdoutBytes?: number;
    /** Hard deadline in ms; combined with the caller's signal and enforced with SIGKILL. */
    timeoutMs?: number;
    env?: NodeJS.ProcessEnv;
    onStdout?: (chunk: string) => void;
  } = {},
): Promise<{ stdout: string; stderr: string }> {
  const maxStdoutBytes = options.maxStdoutBytes ?? DEFAULT_MAX_STDOUT_BYTES;
  const signal =
    options.timeoutMs !== undefined && options.timeoutMs > 0
      ? AbortSignal.any([...(callerSignal ? [callerSignal] : []), AbortSignal.timeout(options.timeoutMs)])
      : callerSignal;
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(new DOMException("工作已取消。", "AbortError"));
      return;
    }

    const child = registerChild(
      spawn(executable, args, {
        shell: false,
        windowsHide: true,
        cwd: options.cwd,
        env: options.env,
        stdio: [options.input === undefined ? "ignore" : "pipe", "pipe", "pipe"],
      }),
    );
    let stdout = "";
    let stderr = "";

    const stdoutStream = child.stdout!;
    const stderrStream = child.stderr!;
    stdoutStream.setEncoding("utf8");
    stderrStream.setEncoding("utf8");
    let stdoutBytes = 0;
    let overflowed = false;
    stdoutStream.on("data", (chunk: string) => {
      if (overflowed) return;
      stdoutBytes += Buffer.byteLength(chunk, "utf8");
      if (stdoutBytes > maxStdoutBytes) {
        overflowed = true;
        stdout = "";
        child.kill("SIGKILL");
        return;
      }
      stdout += chunk;
      options.onStdout?.(chunk);
    });
    stderrStream.on("data", (chunk) => {
      stderr = `${stderr}${chunk}`.slice(-16_000);
    });
    if (options.input !== undefined && child.stdin) {
      // The child may exit before reading its input; EPIPE then surfaces as an async stdin error.
      child.stdin.on("error", () => {});
      child.stdin.end(options.input, "utf8");
    }

    // This runner only publishes derived artifacts after successful exit. Force
    // termination on cancellation/deadline: a stalled media tool may ignore SIGTERM.
    const onAbort = () => child.kill("SIGKILL");
    signal?.addEventListener("abort", onAbort, { once: true });

    child.once("error", (error) => {
      signal?.removeEventListener("abort", onAbort);
      reject(error);
    });
    // 'exit' can fire before stdout/stderr have drained; 'close' waits for both pipes.
    child.once("close", (code) => {
      signal?.removeEventListener("abort", onAbort);
      if (signal?.aborted) {
        // A deadline expiry (caller not aborted) is a failure, not a user cancellation.
        if (options.timeoutMs !== undefined && !callerSignal?.aborted)
          reject(new ProcessFailure("媒體工具執行逾時，已停止。", null, stderr));
        else reject(new DOMException("工作已取消。", "AbortError"));
      } else if (overflowed) {
        reject(new ProcessFailure("媒體工具輸出過大。", null, stderr));
      } else if (code === 0) {
        resolve({ stdout, stderr });
      } else {
        reject(new ProcessFailure("媒體工具無法處理此檔案。", code, stderr));
      }
    });
  });
}
