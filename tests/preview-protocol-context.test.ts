import { mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { ProjectStore } from "../src/main/services/project-store";
import type { PreviewCache } from "../src/main/services/preview-cache";
import { registerPreviewProtocol } from "../src/main/services/preview-protocol";
import { authorizeSubtitleVideo, clearAuthorizedSubtitleVideos } from "../src/main/services/standalone-subtitle-store";

const protocolHandlers = vi.hoisted(() => new Map<string, (request: Request) => Promise<Response>>());
vi.mock("electron", () => ({
  protocol: {
    handle: (scheme: string, handler: (request: Request) => Promise<Response>) => {
      protocolHandlers.set(scheme, handler);
    },
  },
}));
const roots: string[] = [];

afterEach(async () => {
  protocolHandlers.clear();
  clearAuthorizedSubtitleVideos();
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

function projectFixture() {
  let generation = 1;
  const projectId = "same-project-id";
  let notify: (event: { projectId: string }) => void;
  const store = {
    getProject: () => ({ id: projectId }),
    getProjectContext: () => ({ projectId, generation }),
    isCurrentProjectContext: (context: { projectId: string; generation: number }) =>
      context.projectId === projectId && context.generation === generation,
    subscribe: (listener: (event: { projectId: string }) => void) => {
      notify = listener;
    },
  } as unknown as ProjectStore;
  return {
    store,
    reopen: () => {
      generation += 1;
      notify({ projectId });
    },
  };
}

async function mediaFixture() {
  const root = await mkdtemp(path.join(os.tmpdir(), "preview-protocol-"));
  roots.push(root);
  const file = path.join(root, "video.mp4");
  await writeFile(file, "isolated video bytes");
  return file;
}

it("revokes standalone subtitle video URLs on a same-ID project reopen", async () => {
  const fixture = projectFixture();
  const video = await mediaFixture();
  registerPreviewProtocol({} as PreviewCache, fixture.store);
  const url = authorizeSubtitleVideo(video);
  const handler = protocolHandlers.get("source-media")!;
  const before = await handler(new Request(url));
  expect(before.status).toBe(200);
  expect(await before.text()).toBe("isolated video bytes");
  fixture.reopen();
  const after = await handler(new Request(url));
  expect(after.status).toBe(404);
  await after.text();
});

it("rejects a preview whose async cache resolution spans a project reopen", async () => {
  const fixture = projectFixture();
  const video = await mediaFixture();
  let resolveCache!: (value: string) => void;
  const cache = {
    resolveExisting: () => new Promise<string>((resolve) => (resolveCache = resolve)),
  } as unknown as PreviewCache;
  registerPreviewProtocol(cache, fixture.store);
  const handler = protocolHandlers.get("preview-media")!;
  const pending = handler(new Request("preview-media://cache/" + "a".repeat(64) + "/video_proxy"));
  fixture.reopen();
  resolveCache(video);
  const response = await pending;
  expect(response.status).toBe(404);
  await response.text();
});
