import { createHash } from "node:crypto";
import { mkdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { runProcess } from "../../src/main/services/process-runner";
import { VoiceSeparation } from "../../src/main/services/voice-separation";

/** The real service and its real child process, with this script in place of the separation library. */
export async function voiceSeparationWith(root: string, library: string): Promise<VoiceSeparation> {
  const module = path.join(root, "node_modules", "sherpa-onnx-node");
  const model = path.join(root, "models", "spleeter-2stems-fp16");
  await Promise.all([module, model].map((folder) => mkdir(folder, { recursive: true })));
  await writeFile(path.join(module, "sherpa-onnx.js"), library);
  const files = ["a", "b"].map((name) => ({ name, bytes: 0, sha256: createHash("sha256").digest("hex") }));
  await Promise.all(files.map((file) => writeFile(path.join(model, file.name), "")));
  const source = path.resolve("src/main/services/voice-separation-worker.ts");
  await runProcess(process.execPath, [
    ...[path.resolve("node_modules/typescript/bin/tsc"), source, "--ignoreConfig", "--outDir", root],
    ...["--module", "node16", "--target", "es2022", "--types", "node", "--typeRoots", "node_modules/@types"],
  ]);
  return new VoiceSeparation({
    runtimeRoots: [root],
    modelRoots: [path.join(root, "models")],
    files,
    workerPath: path.join(root, "voice-separation-worker.js"),
  });
}
