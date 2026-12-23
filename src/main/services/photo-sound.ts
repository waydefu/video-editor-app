import { createHash, randomUUID } from "node:crypto";
import { copyFile, mkdir, readdir, readFile, rename, rm, stat } from "node:fs/promises";
import path from "node:path";
import { DUNES_SHUTTER_EFFECT_SHA256, type InsertionAudioPlan, type PhotoSoundState } from "../../shared/domain";
import { usesPhotoSound } from "../../shared/insertion-audio-plan";
import { isLocalAbsolutePath } from "../../shared/local-path";
import { writeFileAtomically } from "./atomic-output";
import { MediaProbe } from "./media-probe";
import { ProcessFailure, runProcess } from "./process-runner";

export const PHOTO_SOUND_FILE_NAME = "camera-shutter-click-14671.mp3";
const DUNES_SHUTTER_LEGACY_PATH =
  "C:\\草漯沙丘地質公園 YT長片\\camera shutter sound\\freesound_community-camera-shutter-click-14671.mp3";

/** The original is about 30 KB; nothing larger needs to be read to know it is another file. */
const LARGEST_ORIGINAL_BYTES = 1024 ** 2;
const CONVERT_LIMIT_MS = 60_000;
const CHOICE_FILE_NAME = "photo-sound.json";

export const PHOTO_SOUND_EXTENSIONS = ["mp3", "wav", "m4a", "aac", "ogg", "flac"];

export interface PhotoSoundFile {
  path: string;
  /** Content hash of the file at `path`, in upper case. */
  sha256: string;
}

export interface PhotoSoundSource {
  readonly path?: string;
  find(): Promise<PhotoSoundFile | undefined>;
}

/** The user's own sound, as remembered in the keep folder. */
interface ChosenSound {
  name: string;
  sha256: string;
  durationMs: number;
}

async function sha256Of(filePath: string): Promise<string | undefined> {
  return readFile(filePath).then(
    (bytes) => createHash("sha256").update(bytes).digest("hex").toUpperCase(),
    () => undefined,
  );
}

async function isVerifiedShutterFile(filePath: string): Promise<boolean> {
  const file = await stat(filePath).catch(() => undefined);
  if (!file?.isFile() || file.size > LARGEST_ORIGINAL_BYTES) return false;
  return (await sha256Of(filePath)) === DUNES_SHUTTER_EFFECT_SHA256;
}

/**
 * Key fields for saved files that hold the photo sound; empty when they hold none, or the original one, so everything
 * made before the sound could be chosen stays usable.
 */
export function photoSoundKey(plan: Pick<InsertionAudioPlan, "sfxEvents">, sound: PhotoSoundFile | undefined) {
  if (!usesPhotoSound(plan) || sound?.sha256 === DUNES_SHUTTER_EFFECT_SHA256) return {};
  return { photoSound: sound?.sha256 ?? "NONE" };
}

/**
 * The camera sound is not part of a project: it comes with the packaged app, or from a file the user points at.
 * A file of the user's own choice comes first.
 */
export class PhotoSound implements PhotoSoundSource {
  private current?: PhotoSoundFile;

  constructor(
    private readonly folders: string[],
    /** Where a file chosen by the user is kept, so the original may move. */
    private readonly keepFolder: string,
    private readonly ffmpeg = process.env.FFMPEG_PATH || "ffmpeg",
  ) {}

  get path(): string | undefined {
    return this.current?.path;
  }

  /** Looks again only while nothing was found. */
  async find(): Promise<PhotoSoundFile | undefined> {
    if (this.current && (await stat(this.current.path).catch(() => undefined))?.isFile()) return this.current;
    this.current = undefined;
    const chosen = await this.readChoice();
    if (chosen && (await sha256Of(this.keptPath(chosen.sha256))) === chosen.sha256)
      return (this.current = { path: this.keptPath(chosen.sha256), sha256: chosen.sha256 });
    const original = await this.findOriginal();
    return (this.current = original ? { path: original, sha256: DUNES_SHUTTER_EFFECT_SHA256 } : undefined);
  }

  async state(): Promise<PhotoSoundState> {
    const sound = await this.find();
    const chosen = await this.readChoice();
    const usesChoice = Boolean(chosen && sound?.sha256 === chosen.sha256);
    return {
      kind: !sound ? "NONE" : usesChoice ? "CHOSEN" : "DEFAULT",
      ...(usesChoice ? { name: chosen!.name, durationMs: chosen!.durationMs } : {}),
      choiceLost: Boolean(chosen) && !usesChoice,
      defaultAvailable: Boolean(await this.findOriginal()),
    };
  }

  /** Uses this file from now on. Anything but the original is converted, which also proves that it can be decoded. */
  async adopt(filePath: string): Promise<void> {
    if (!isLocalAbsolutePath(filePath)) throw new Error("請選擇這台電腦上的檔案，不支援網路路徑。");
    if (await this.adoptOriginal(filePath)) return;
    if (!PHOTO_SOUND_EXTENSIONS.includes(path.extname(filePath).slice(1).toLowerCase()))
      throw new Error("拍照音效要用 MP3、WAV、M4A、AAC、OGG 或 FLAC 音檔。");
    await mkdir(this.keepFolder, { recursive: true });
    const partial = path.join(this.keepFolder, `photo-sound-${randomUUID()}.partial.flac`);
    try {
      await runProcess(
        this.ffmpeg,
        // One plain format plays everywhere; no tags, so the same sound always gets the same hash.
        // prettier-ignore
        [
          "-hide_banner", "-loglevel", "error", "-y", "-i", filePath, "-map", "0:a:0", "-map_metadata", "-1",
          "-fflags", "+bitexact", "-flags:a", "+bitexact", "-ar", "48000", "-ac", "2", "-sample_fmt", "s16",
          "-c:a", "flac", partial,
        ],
        undefined,
        { timeoutMs: CONVERT_LIMIT_MS },
      );
      const { durationMs } = await new MediaProbe().probe(partial);
      const sha256 = await sha256Of(partial);
      if (!durationMs || !sha256) throw new Error("這個檔案裡沒有聲音，請選擇別的音檔。");
      // A running render may be reading a copy, so every sound has its own file and an existing one is left alone.
      if ((await sha256Of(this.keptPath(sha256))) !== sha256) await rename(partial, this.keptPath(sha256));
      const choice: ChosenSound = { name: path.basename(filePath), sha256, durationMs };
      await writeFileAtomically(this.choicePath, `${JSON.stringify(choice, null, 2)}\n`);
      this.current = { path: this.keptPath(sha256), sha256 };
    } catch (error) {
      if (error instanceof ProcessFailure)
        throw new Error("這個檔案無法當成音效使用：讀不到聲音，或檔案已損壞。請選擇別的音檔。", { cause: error });
      throw error;
    } finally {
      await rm(partial, { force: true });
    }
  }

  /** True when the file is the original camera sound; it then replaces the user's own choice. */
  async adoptOriginal(filePath: string): Promise<boolean> {
    if (!(await isVerifiedShutterFile(filePath))) return false;
    await mkdir(this.keepFolder, { recursive: true });
    const kept = path.join(this.keepFolder, PHOTO_SOUND_FILE_NAME);
    if (path.resolve(filePath) !== path.resolve(kept)) await copyFile(filePath, kept);
    await this.useDefault();
    return true;
  }

  async useDefault(): Promise<void> {
    await rm(this.choicePath, { force: true });
    this.current = undefined;
    await this.find();
  }

  /** Deletes copies of earlier choices. Only at startup, when no render can still be reading one. */
  async removeUnused(): Promise<void> {
    const chosen = await this.readChoice();
    for (const name of await readdir(this.keepFolder).catch(() => []))
      if (/^photo-sound-[\w.-]+\.flac$/.test(name) && name !== (chosen && path.basename(this.keptPath(chosen.sha256))))
        await rm(path.join(this.keepFolder, name), { force: true }).catch(() => undefined);
  }

  private get choicePath(): string {
    return path.join(this.keepFolder, CHOICE_FILE_NAME);
  }

  private keptPath(sha256: string): string {
    return path.join(this.keepFolder, `photo-sound-${sha256}.flac`);
  }

  private async readChoice(): Promise<ChosenSound | undefined> {
    try {
      const choice = JSON.parse(await readFile(this.choicePath, "utf8")) as ChosenSound;
      return /^[0-9A-F]{64}$/.test(choice.sha256) && typeof choice.name === "string" ? choice : undefined;
    } catch {
      return undefined;
    }
  }

  private async findOriginal(): Promise<string | undefined> {
    const candidates = [
      ...[...this.folders, this.keepFolder].map((folder) => path.join(folder, PHOTO_SOUND_FILE_NAME)),
      DUNES_SHUTTER_LEGACY_PATH,
    ];
    for (const candidate of candidates) if (await isVerifiedShutterFile(candidate)) return candidate;
    return undefined;
  }
}
