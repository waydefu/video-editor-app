import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rm, writeFile } from "node:fs/promises";
import path from "node:path";
import { finalizePartialOutput } from "./atomic-output";
import type { SubtitleVisionCache, SubtitleVisionDraft } from "./subtitle-vision-orchestrator";

export class DiskSubtitleVisionCache implements SubtitleVisionCache {
  constructor(private readonly root: string) {}
  private file(key: string): string {
    return path.join(this.root, `${createHash("sha256").update(key).digest("hex")}.json`);
  }
  async get(key: string): Promise<SubtitleVisionDraft[] | undefined> {
    try {
      const parsed = JSON.parse(await readFile(this.file(key), "utf8"));
      return Array.isArray(parsed?.drafts) ? parsed.drafts : undefined;
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return undefined;
      return undefined;
    }
  }
  async set(key: string, drafts: readonly SubtitleVisionDraft[]): Promise<void> {
    await mkdir(this.root, { recursive: true });
    const target = this.file(key);
    const partial = `${target}.${randomUUID()}.partial`;
    try {
      await writeFile(partial, JSON.stringify({ schemaVersion: 1, drafts }), { encoding: "utf8", flag: "wx" });
      await finalizePartialOutput(partial, target);
    } finally {
      await rm(partial, { force: true }).catch(() => undefined);
    }
  }
}
