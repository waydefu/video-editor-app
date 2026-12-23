import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it, vi } from "vitest";
import type { ConcatRenderRequest } from "../src/shared/domain";
import { mainRenderSelections } from "../src/shared/editing-rules";
import {
  ConcatRenderService,
  pictureBaseRenderSignature,
  runFfmpegWithProgress,
} from "../src/main/services/concat-render";
import { MediaProbe } from "../src/main/services/media-probe";
import { runProcess } from "../src/main/services/process-runner";
import { ProjectStore } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";
import { requiresFfmpeg7 } from "./helpers/platform";

let root: string;
const photo = (name: string) => path.join(root, name);
const ffmpeg = (...args: string[]) => runProcess("ffmpeg", ["-v", "error", "-y", ...args]);

async function isMagenta(file: string): Promise<boolean> {
  const { stdout } = await runProcess("ffmpeg", [
    ...["-v", "info", "-ss", "1", "-i", file, "-frames:v", "1"],
    ...["-vf", "crop=64:64,signalstats,metadata=print:key=lavfi.signalstats.SATAVG:file=-", "-f", "null", "-"],
  ]);
  return Number(/SATAVG=([\d.]+)/.exec(stdout)![1]) > 60;
}

/** A project as the previous version left it: it measured photos differently and read every original directly. */
async function previousVersion(name: string, files: string[], unused?: string) {
  const store = new ProjectStore(path.join(root, name));
  await store.initialize();
  const sources = new SourceService(store, new MediaProbe());
  expect((await sources.importSelected(files.map(photo))).errors).toEqual([]);
  for (const { id } of store.getProject().sources) {
    await sources.ensureMetadata(id);
    await store.setImageDuration(id, 3_000);
    await store.setPhotoSoundEnabled(id, false);
  }
  const old = store.getProject().sources.find((asset) => asset.fileName === unused);
  if (old) {
    await store.removeMainAsset(old.id);
    await measureBefore(store, old.id);
  }
  vi.spyOn(sources, "readablePath").mockImplementation(async (asset) => asset.sourcePath);
  const clipSelections = mainRenderSelections(store.getProject());
  const request: ConcatRenderRequest = {
    outputToken: name,
    orderedAssetIds: clipSelections.map((clip) => clip.assetId),
    clipSelections,
    transitionSeconds: 0.3,
    resolution: "360P",
    // Without voice protection the finished picture is found by the picture alone.
    audioProtection: {
      enabled: false,
      autoDuckVoiceAndSuddenSounds: false,
      preserveDistantCrowdAmbience: true,
      preserveSceneMatchedSounds: true,
      eqEnabled: false,
      maxDuckingDb: 6,
      eqReductionDb: 2,
      peakCeilingDb: -1,
    },
  };
  const update = () => vi.mocked(sources.readablePath).mockRestore();
  return { store, sources, request, update, unusedId: old?.id };
}

/** Lying on its side, as before the rotation of photos was read. */
const measureBefore = (store: ProjectStore, id: string) =>
  store.patchSourceTechnical(
    store.getProjectContext(),
    id,
    { sourcePath: store.getAsset(id)!.sourcePath },
    {
      metadataState: "READY",
      photoInfoVersion: undefined,
      mediaInfo: {
        width: 180,
        height: 320,
        displayWidth: 180,
        displayHeight: 320,
        rotationDegrees: 0,
        isPortrait: true,
      },
    },
  );

describe.runIf(requiresFfmpeg7)("films of the previous version that hold photos", () => {
  beforeAll(async () => {
    root = await mkdtemp(path.join(os.tmpdir(), "photo-resume-"));
    await ffmpeg(
      ...["-f", "lavfi", "-i", "color=c=magenta:s=320x180,format=rgba,colorchannelmixer=aa=0"],
      ...["-frames:v", "1", photo("a.png")],
    );
    for (const index of [1, 2, 3, 4, 5, 6])
      await ffmpeg(
        ...["-f", "lavfi", "-i", `testsrc=s=320x180:r=1,hue=h=${index * 40}`, "-frames:v", "1", photo(`b${index}.jpg`)],
      );
  }, 60_000);

  afterAll(async () => {
    await rm(root, { recursive: true, force: true });
  });

  it("does not reuse a finished picture that shows the colour hidden in a transparent photo", async () => {
    const { store, sources, request, update } = await previousVersion("finished", ["a.png", "b1.jpg"]);
    const render = (name: string) => new ConcatRenderService(store, sources).render({ ...request }, photo(name));
    await render("old.mp4");
    expect(await isMagenta(photo("old.mp4"))).toBe(true);
    // An unchanged film is still not encoded twice.
    expect((await render("again.mp4")).videoBaseMasterReused).toBe(true);
    update();
    expect((await render("new.mp4")).videoBaseMasterReused).toBeFalsy();
    expect(await isMagenta(photo("new.mp4"))).toBe(false);
    expect((await render("new-again.mp4")).videoBaseMasterReused).toBe(true);
  }, 90_000);

  it("continues an unfinished film after a photo outside it was measured again", async () => {
    const files = [1, 2, 3, 4, 5, 6].map((index) => `b${index}.jpg`);
    const { store, sources, request, update, unusedId } = await previousVersion("unfinished", files, "b6.jpg");
    Object.assign(request, {
      segmentedSinglePass: true,
      runtimePolicy: {
        ...{ maxVisualInputsPerStage: 3, initialParallelJobs: 1, maximumParallelJobs: 1 },
        // The free RAM of the moment must not decide this test.
        ...{ systemSafetyReserveBytes: 1024 ** 3, pauseNewStageBelowAvailableBytes: 1024 ** 2 },
      },
    });
    let jobs = 0;
    const crashing: typeof runFfmpegWithProgress = async (...args) => {
      jobs += 1;
      if (jobs > 2) throw new Error("simulated crash");
      return runFfmpegWithProgress(...args);
    };
    await expect(
      new ConcatRenderService(store, sources, undefined, crashing).render({ ...request }, photo("crash.mp4")),
    ).rejects.toThrow("simulated crash");
    update();
    // The photo that the film does not use is measured again in the background.
    const signature = pictureBaseRenderSignature(store.getProject(), request);
    await sources.ensureMetadata(unusedId!);
    expect(store.getAsset(unusedId!)!.mediaInfo).toMatchObject({ width: 320, height: 180 });
    expect(pictureBaseRenderSignature(store.getProject(), request)).toBe(signature);
    expect(await new ConcatRenderService(store, sources).getResumeOffer()).toMatchObject({ completedSegmentCount: 2 });

    const result = await new ConcatRenderService(store, sources).render({ ...request }, photo("continued.mp4"));
    expect(result.resumedSegmentCount).toBe(2);
  }, 90_000);
});
