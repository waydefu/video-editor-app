import { spawnSync, type ChildProcess } from "node:child_process";

/**
 * Registry of long-running child processes (ffmpeg etc.) so a non-graceful app exit
 * cannot leave orphaned encoders running. Children unregister themselves on exit.
 */
const registered = new Set<ChildProcess>();

export function registerChild<T extends ChildProcess>(child: T): T {
  registered.add(child);
  const remove = () => registered.delete(child);
  child.once("exit", remove);
  child.once("error", remove);
  return child;
}

export function registeredChildCount(): number {
  return registered.size;
}

function killOne(child: ChildProcess): void {
  const pid = child.pid;
  if (child.exitCode !== null || child.signalCode !== null) return;
  try {
    child.kill("SIGKILL");
  } catch {
    // Already gone.
  }
  if (process.platform === "win32" && pid) {
    // child.kill() only ends the direct process on Windows; /T also ends its descendants.
    try {
      spawnSync("taskkill", ["/T", "/F", "/PID", String(pid)], { shell: false, windowsHide: true, timeout: 5_000 });
    } catch {
      // Best effort during shutdown.
    }
  }
}

/** Synchronous so it can run inside process.on("exit"). Returns the number of children signalled. */
export function killAllRegisteredChildren(): number {
  const children = [...registered];
  registered.clear();
  for (const child of children) killOne(child);
  return children.length;
}
