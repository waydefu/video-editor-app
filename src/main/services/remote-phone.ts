import { createReadStream } from "node:fs";
import { stat } from "node:fs/promises";
import type { IncomingMessage, ServerResponse } from "node:http";
import { pipeline } from "node:stream/promises";
import type { PreviewVariant } from "../../shared/domain";
import { parseHttpByteRange } from "./http-byte-range";
import { redactLocalPaths } from "./render-command-state";

export type PhonePicture = Extract<PreviewVariant, "THUMBNAIL" | "IMAGE_PREVIEW" | "VIDEO_PROXY">;

/** What a paired phone can do besides watching the render; the app provides it, the server checks who is asking. */
export interface PhoneBackend {
  /** Runs a command from the shared catalog as the phone. */
  run(name: string, args: unknown): Promise<unknown>;
  /** The preview file of a clip, or undefined while it is still being made. */
  picture(clipId: string, variant: PhonePicture, signal?: AbortSignal): Promise<string | undefined>;
}

/** Longest a phone waits for a picture that is still being made before it is told to ask again. */
const PICTURE_WAIT_MS = 15_000;
/** How long a picture nobody waits for any more is still worked on; a phone asks again after three seconds. */
const PICTURE_GRACE_MS = 5_000;
/** Made for the phone at the same time, so scrolling through a long film does not slow down the computer. */
const JOB_LIMIT = { video: 1, stills: 2 };

export function createPhoneBackend(deps: {
  run: PhoneBackend["run"];
  find(clipId: string, variant: PhonePicture): Promise<string>;
  make(clipId: string, variant: PhonePicture): Promise<unknown>;
  /** Stops making it, unless the computer itself is waiting for it too. */
  cancel(clipId: string, variant: PhonePicture): unknown;
}): PhoneBackend {
  interface Job {
    kind: keyof typeof JOB_LIMIT;
    result: Promise<unknown>;
    waiting: number;
    abandoned?: ReturnType<typeof setTimeout>;
  }
  const jobs = new Map<string, Job>();
  return {
    run: deps.run,
    picture: async (clipId, variant, signal) => {
      const ready = await deps.find(clipId, variant).catch(() => undefined);
      if (ready || signal?.aborted) return ready;
      const key = `${clipId}:${variant}`;
      let job = jobs.get(key);
      if (!job) {
        const kind = variant === "VIDEO_PROXY" ? "video" : "stills";
        if ([...jobs.values()].filter((other) => other.kind === kind).length >= JOB_LIMIT[kind]) return undefined;
        const started: Job = {
          kind,
          waiting: 0,
          result: deps.make(clipId, variant).finally(() => {
            clearTimeout(started.abandoned);
            if (jobs.get(key) === started) jobs.delete(key);
          }),
        };
        started.result.catch(() => undefined);
        jobs.set(key, (job = started));
      }
      const current = job;
      clearTimeout(current.abandoned);
      current.waiting += 1;
      let timer: ReturnType<typeof setTimeout> | undefined;
      const patience = new Promise<void>((resolve) => {
        timer = setTimeout(resolve, PICTURE_WAIT_MS);
        signal?.addEventListener("abort", () => resolve(), { once: true });
      });
      await Promise.race([current.result, patience]).catch(() => undefined);
      clearTimeout(timer);
      current.waiting -= 1;
      // A long copy keeps the project from closing, so it must not go on for a phone that went elsewhere.
      if (!current.waiting && jobs.get(key) === current)
        current.abandoned = setTimeout(() => {
          jobs.delete(key);
          deps.cancel(clipId, variant);
        }, PICTURE_GRACE_MS);
      return deps.find(clipId, variant).catch(() => undefined);
    },
  };
}

/** Folder names on the computer are nobody's business on the phone. */
export function withoutLocalPaths(value: unknown): unknown {
  if (typeof value === "string") return redactLocalPaths(value);
  if (Array.isArray(value)) return value.map(withoutLocalPaths);
  if (typeof value !== "object" || value === null) return value;
  return Object.fromEntries(
    Object.entries(value).flatMap(([key, item]) =>
      key === "filePath" || key === "outputPath" ? [] : [[key, withoutLocalPaths(item)]],
    ),
  );
}

const PICTURES: Record<string, PhonePicture> = {
  thumbnail: "THUMBNAIL",
  photo: "IMAGE_PREVIEW",
  video: "VIDEO_PROXY",
};

export function pictureRequest(pathname: string): { clipId: string; variant: PhonePicture } | undefined {
  const match = /^\/media\/([a-f0-9]{64})\/([a-z]+)$/.exec(pathname);
  return match && Object.hasOwn(PICTURES, match[2]) ? { clipId: match[1], variant: PICTURES[match[2]] } : undefined;
}

export async function servePicture(
  backend: PhoneBackend,
  { clipId, variant }: { clipId: string; variant: PhonePicture },
  request: IncomingMessage,
  response: ServerResponse,
): Promise<void> {
  const gone = new AbortController();
  response.once("close", () => gone.abort());
  const filePath = await backend.picture(clipId, variant, gone.signal);
  if (gone.signal.aborted) return;
  if (!filePath) {
    response.writeHead(202, { "Cache-Control": "no-store", "Retry-After": "3" }).end();
    return;
  }
  const { size } = await stat(filePath);
  const range = parseHttpByteRange(request.headers.range ?? null, size);
  response.writeHead(range ? 206 : 200, {
    "Content-Type": variant === "VIDEO_PROXY" ? "video/mp4" : "image/jpeg",
    "Content-Length": range ? range.end - range.start + 1 : size,
    "Accept-Ranges": "bytes",
    ...(range ? { "Content-Range": `bytes ${range.start}-${range.end}/${size}` } : {}),
    "Cache-Control": "private, no-cache",
    "X-Content-Type-Options": "nosniff",
  });
  if (request.method === "HEAD") {
    response.end();
    return;
  }
  // A phone drops the connection whenever it seeks; that is not an error.
  await pipeline(createReadStream(filePath, range), response).catch(() => undefined);
}
