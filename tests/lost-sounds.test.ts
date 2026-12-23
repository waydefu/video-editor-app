import { createHash } from "node:crypto";
import { mkdir, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, expect, it, vi } from "vitest";
import type { IntroSuggestion } from "../src/shared/domain";
import { BgmService } from "../src/main/services/bgm-service";
import { localRealpath } from "../src/main/services/local-realpath";
import { MediaProbe } from "../src/main/services/media-probe";
import { MediaRelink } from "../src/main/services/media-relink";
import { PhotoSound } from "../src/main/services/photo-sound";
import { ProjectStore } from "../src/main/services/project-store";
import { SourceService } from "../src/main/services/source-service";

const fakeShutter = "stand-in shutter bytes";
vi.mock("../src/shared/domain", async (original) => ({
  ...(await original<typeof import("../src/shared/domain")>()),
  DUNES_SHUTTER_EFFECT_SHA256: createHash("sha256").update("stand-in shutter bytes").digest("hex").toUpperCase(),
}));

const roots: string[] = [];
afterEach(async () => {
  await Promise.all(roots.splice(0).map((root) => rm(root, { recursive: true, force: true })));
});

/** A photo in the intro that uses song.mp3. */
async function introWithMusic() {
  const root = await realpath(await mkdtemp(path.join(os.tmpdir(), "sw-sounds-")));
  roots.push(root);
  await mkdir(path.join(root, "music"));
  const song = path.join(root, "music", "song.mp3");
  const photo = path.join(root, "photo.jpg");
  await writeFile(song, "song bytes");
  await writeFile(photo, "photo bytes");
  const store = new ProjectStore(path.join(root, "data"));
  await store.initialize();
  const probe = new MediaProbe();
  vi.spyOn(probe, "probe").mockResolvedValue({ durationMs: 10_000, audioCodec: "mp3" });
  await new SourceService(store, probe).importSelected([photo]);
  const music = new BgmService(store, probe);
  await music.importSelected([song]);
  const trackId = store.getProject().bgmTracks[0].id;
  const segment = { id: "i1", assetId: store.getProject().sources[0].id, inMs: 0, outMs: 3_000, origin: "MANUAL" };
  await store.setIntroSegments([
    { ...segment, insertionAudio: { bgmTrackId: trackId, bgmVolumePercent: 40 } } as unknown as IntroSuggestion,
  ]);
  const introTrack = () => store.getProject().introSegments[0].insertionAudio?.bgmTrackId;
  return { root, song, store, music, trackId, introTrack };
}

it("puts a moved song back in its place when it is added again", async () => {
  const { root, store, music, trackId, introTrack } = await introWithMusic();
  await rename(path.join(root, "music"), path.join(root, "moved"));
  const moved = path.join(root, "moved", "song.mp3");
  expect(await music.importSelected([moved])).toMatchObject({ addedCount: 0, relinkedCount: 1, errors: [] });
  expect(store.getProject().bgmTracks).toMatchObject([{ id: trackId, sourcePath: moved }]);
  expect(introTrack()).toBe(trackId);
  // The song is there now, so adding it once more is a real second one.
  expect(await music.importSelected([moved])).toMatchObject({ addedCount: 1, relinkedCount: 0 });
});

it("gives a removed song back to the clips that used it, also after reopening the project", async () => {
  const { root, song, store, music, trackId, introTrack } = await introWithMusic();
  await store.removeBgmTrack(trackId);
  expect(introTrack()).toBeUndefined();
  const file = path.join(root, "p.swproj");
  await store.saveProjectAs(file, "p");
  await store.openProject(file);
  expect(await music.importSelected([song])).toMatchObject({ addedCount: 1, restoredUseCount: 1 });
  expect(introTrack()).toBe(store.getProject().bgmTracks[0].id);
  expect(store.getProject().introSegments[0].insertionAudio?.bgmVolumePercent).toBe(40);
  expect(store.getProject().recentBgmRemovals).toEqual([]);
});

it("does not replace music chosen after the removal", async () => {
  const { root, song, store, music, trackId, introTrack } = await introWithMusic();
  await store.removeBgmTrack(trackId);
  const other = path.join(root, "other.mp3");
  await writeFile(other, "another song");
  await music.importSelected([other]);
  const otherId = store.getProject().bgmTracks[0].id;
  const [segment] = store.getProject().introSegments;
  await store.setIntroSegments([{ ...segment, insertionAudio: { ...segment.insertionAudio!, bgmTrackId: otherId } }]);
  expect(await music.importSelected([song])).toMatchObject({ addedCount: 1, restoredUseCount: 0 });
  expect(introTrack()).toBe(otherId);
});

it("lists a song on a network path as missing after reopening and links it to a local copy", async () => {
  const { root, song, store, trackId, introTrack } = await introWithMusic();
  const file = path.join(root, "p.swproj");
  await store.saveProjectAs(file, "p");
  const saved = JSON.parse(await readFile(file, "utf8"));
  saved.bgmTracks[0].sourcePath = "\\\\nas\\music\\song.mp3";
  await writeFile(file, JSON.stringify(saved));
  await store.openProject(file);
  const relink = new MediaRelink(store);
  expect(await relink.missing()).toMatchObject([{ id: trackId, type: "BGM", filePath: "\\\\nas\\music\\song.mp3" }]);
  await relink.relinkFile(trackId, song, store.getProjectContext());
  expect(await relink.missing()).toEqual([]);
  const [track] = store.getProject().bgmTracks;
  expect(track).toMatchObject({ sourcePath: song, resolutionStatus: "READY" });
  expect(track.blockedSourcePath).toBeUndefined();
  expect(introTrack()).toBe(trackId);
});

it("says when the camera sound is gone, refuses a file without sound and finds the original in a folder", async () => {
  const { root, store } = await introWithMusic();
  const keep = path.join(root, "keep");
  const sound = new PhotoSound([path.join(root, "resources")], keep);
  const relink = new MediaRelink(store, undefined, sound);
  const [missing] = await relink.missing();
  expect(missing).toMatchObject({ type: "SFX" });
  const context = store.getProjectContext();
  const wrong = path.join(root, "wrong.mp3");
  await writeFile(wrong, "something else");
  await expect(relink.relinkFile(missing.id, wrong, context)).rejects.toThrow(/讀不到聲音/);
  const downloads = path.join(root, "downloads", "deep");
  await mkdir(downloads, { recursive: true });
  // A folder search only takes the original: a file that merely has its name was not chosen by the user.
  await mkdir(path.join(root, "downloads", "a"));
  await writeFile(path.join(root, "downloads", "a", "camera-shutter-click-14671.mp3"), "not the original");
  await writeFile(path.join(downloads, "freesound_community-camera-shutter-click-14671.mp3"), fakeShutter);
  expect(await relink.relinkFolder(path.join(root, "downloads"), context)).toMatchObject({
    relinkedCount: 1,
    missing: [],
  });
  await rm(path.join(root, "downloads"), { recursive: true });
  expect(path.dirname((await new PhotoSound([], keep).find())!.path)).toBe(keep);
});

it("does not ask for the camera sound while no photo uses it", async () => {
  const { root, store } = await introWithMusic();
  const [photo] = store.getProject().sources;
  await store.removeMainAsset(photo.id);
  const [segment] = store.getProject().introSegments;
  await store.setIntroSegments([{ ...segment, insertionAudio: { ...segment.insertionAudio!, sfxEnabled: false } }]);
  expect(await new MediaRelink(store, undefined, new PhotoSound([], path.join(root, "keep"))).missing()).toEqual([]);
});

it("keeps the drive letter of a mapped network drive and refuses a bare network path", async () => {
  const toShare = async () => "\\\\nas\\music\\song.mp3";
  expect(await localRealpath("Z:\\music\\song.mp3", toShare, "win32")).toBe("Z:\\music\\song.mp3");
  expect(await localRealpath("C:\\a.mp3", async (item) => item, "win32")).toBe("C:\\a.mp3");
  await expect(localRealpath("\\\\nas\\music\\song.mp3", toShare, "win32")).rejects.toThrow(/網路路徑/);
});
