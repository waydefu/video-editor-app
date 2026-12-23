import { AsyncLocalStorage } from "node:async_hooks";
import { spawnSync, type ChildProcess } from "node:child_process";

/**
 * Registry of long-running child processes (ffmpeg etc.) so a non-graceful app exit
 * cannot leave orphaned encoders running. Children unregister themselves on exit.
 */
const registered = new Set<ChildProcess>();

/** The registered children that are thumbnail/preview/probe jobs rather than real renders. */
const background = new Set<ChildProcess>();
const backgroundScope = new AsyncLocalStorage<true>();
const backgroundPidWatchers = new Set<Set<number>>();

/** Children registered while `run` executes count as background jobs, not as renders. */
export function asBackgroundChild<T>(run: () => T): T {
  return backgroundScope.run(true, run);
}

/**
 * Collects the PID of every background child alive at any moment until `stop()`. A process listing
 * takes a while, and short jobs may start or finish meanwhile, so one snapshot would miss some.
 */
export function watchBackgroundChildPids(): { pids: ReadonlySet<number>; stop: () => void } {
  const pids = new Set<number>();
  for (const child of background) if (child.pid) pids.add(child.pid);
  backgroundPidWatchers.add(pids);
  return { pids, stop: () => void backgroundPidWatchers.delete(pids) };
}

export function registerChild<T extends ChildProcess>(child: T): T {
  registered.add(child);
  if (backgroundScope.getStore()) {
    background.add(child);
    if (child.pid) for (const pids of backgroundPidWatchers) pids.add(child.pid);
  }
  const remove = () => {
    registered.delete(child);
    background.delete(child);
  };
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
