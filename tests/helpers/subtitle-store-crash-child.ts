// Child process driver: runs create + save and SIGKILLs itself before file operation number KILL_AT.
import { rm } from "node:fs/promises";
import { StandaloneSubtitleStore } from "../../src/main/services/standalone-subtitle-store";
import { writeFileAtomically } from "../../src/main/services/atomic-output";

const [root, killAtText] = process.argv.slice(2);
const killAt = Number(killAtText);
let step = 0;
const gate = (): void => {
  step += 1;
  if (step >= killAt) process.kill(process.pid, "SIGKILL");
};
const store = new StandaloneSubtitleStore(root, {
  writeAtomic: async (file, text) => {
    gate();
    await writeFileAtomically(file, text);
  },
  remove: async (file) => {
    gate();
    await rm(file, { force: true });
  },
});

async function main(): Promise<void> {
  const workspace = await store.create(
    "/videos/clip.mp4",
    "fingerprint",
    10000,
    [{ id: "c", startMs: 0, endMs: 500, text: "v1" }],
    undefined,
    "project-child",
  );
  await store.save(workspace.id, [{ id: "c", startMs: 0, endMs: 500, text: "v2" }]);
}
void main();
