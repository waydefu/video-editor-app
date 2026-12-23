import { spawn } from "node:child_process";
import { createRequire } from "node:module";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { createServer } from "vite";

const require = createRequire(import.meta.url);
const appRoot = fileURLToPath(new URL("..", import.meta.url));
const typescriptPackage = require.resolve("typescript/package.json");
const tscBin = join(dirname(typescriptPackage), require(typescriptPackage).bin.tsc);
// Keeps compiling the main process; `onBuilt` runs after every build without errors.
let onBuilt = () => undefined;
const compiler = spawn(process.execPath, [tscBin, "-p", "tsconfig.main.json", "--watch", "--preserveWatchOutput"], {
  cwd: appRoot,
  stdio: ["ignore", "pipe", "inherit"],
  windowsHide: true,
});
await new Promise((resolve, reject) => {
  let output = "";
  onBuilt = resolve;
  compiler.once("error", reject);
  compiler.stdout.on("data", (chunk) => {
    process.stdout.write(chunk);
    output = (output + chunk).slice(-200);
    if (!/Found \d+ errors?\. Watching/.test(output)) return;
    const clean = output.includes("Found 0 errors");
    output = "";
    if (clean) onBuilt();
  });
});

const host = "127.0.0.1";
const port = 5173;
const vite = await createServer({ root: appRoot, server: { host, port, strictPort: true } });
await vite.listen();
vite.printUrls();

let electronProcess;
function startElectron() {
  if (stopping) return;
  const started = spawn(require("electron"), [appRoot], {
    cwd: appRoot,
    env: { ...process.env, VITE_DEV_SERVER_URL: `http://${host}:${port}` },
    stdio: "inherit",
  });
  electronProcess = started;
  started.once("error", (error) => {
    console.error(error);
    void stop(1);
  });
  // Closed by the user, not by a restart below.
  started.once("exit", (code) => {
    if (electronProcess === started) void stop(code ?? 1);
  });
}

let stopping = false;
async function stop(exitCode = 0) {
  if (stopping) return;
  stopping = true;
  compiler.kill();
  if (electronProcess?.exitCode === null && electronProcess.signalCode === null) electronProcess.kill();
  try {
    await vite.close();
  } finally {
    process.exitCode = exitCode;
  }
}

process.on("SIGINT", () => void stop());
process.on("SIGTERM", () => void stop());

startElectron();
// The window updates itself through Vite; changes to the main process need a new one.
onBuilt = () => {
  // While the old program is still closing, the new one is on its way and will use this build.
  if (stopping || !electronProcess) return;
  const previous = electronProcess;
  electronProcess = undefined;
  previous.once("exit", startElectron);
  previous.kill();
};
