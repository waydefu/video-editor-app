import { createHash, randomUUID } from "node:crypto";
import { createReadStream } from "node:fs";
import { mkdir, open, readFile, rm, stat } from "node:fs/promises";
import path from "node:path";
import type { AppUpdateStatus } from "../../shared/domain";
import { finalizePartialOutput } from "./atomic-output";
import { onlyPageDiffers } from "./app-archive";
import {
  hashPortableTree,
  hashRuntime,
  preparePortableVersion,
  type PortableInstallAdapter,
  type PreparedPortableVersion,
} from "./portable-update-install";
import { APP_PACKAGE, COMPLETE_PACKAGE, type PortableManifest, verifyPortableManifest } from "./portable-manifest";
import { compareVersions, versionParts } from "./version-number";

const REPOSITORY = "waydefu/video-editor-app";
const RELEASES = `https://github.com/${REPOSITORY}/releases`;
const API = `https://api.github.com/repos/${REPOSITORY}/releases/latest`;
const MANIFEST = "scenerywalker-portable-update.json";
const MAX_METADATA_BYTES = 256 * 1024;
const ALLOWED_HOSTS = new Set([
  "api.github.com",
  "github.com",
  "release-assets.githubusercontent.com",
  "objects.githubusercontent.com",
]);

interface Staged {
  filePath: string;
  bytes: number;
  sha256: string;
  manifest: PortableManifest;
  /** The download is only the app itself. */
  appOnly: boolean;
}

function assetUrl(version: string, name: string): string {
  versionParts(version);
  return `${RELEASES}/download/v${version}/${name}`;
}

async function getResponse(fetcher: typeof fetch, initialUrl: string, timeoutMs: number): Promise<Response> {
  let url = new URL(initialUrl);
  const signal = AbortSignal.timeout(timeoutMs);
  for (let redirects = 0; redirects <= 4; redirects++) {
    if (url.protocol !== "https:" || url.port || url.username || url.password || !ALLOWED_HOSTS.has(url.hostname))
      throw new Error("拒絕不可信的更新下載來源。");
    const response = await fetcher(url, { redirect: "manual", signal, headers: { Accept: "*/*" } });
    if ([301, 302, 303, 307, 308].includes(response.status)) {
      const location = response.headers.get("location");
      await response.body?.cancel();
      if (!location) throw new Error("更新下載重新導向無效。");
      url = new URL(location, url);
      continue;
    }
    return response;
  }
  throw new Error("更新下載重新導向過多。");
}

async function* chunks(response: Response, limit: number): AsyncGenerator<Uint8Array> {
  if (!response.ok || !response.body) throw new Error(`更新服務回傳 HTTP ${response.status}。`);
  const reader = response.body.getReader();
  let total = 0;
  try {
    while (true) {
      const next = await reader.read();
      if (next.done) break;
      total += next.value.byteLength;
      if (total > limit) throw new Error("更新資料超過允許大小。");
      yield next.value;
    }
  } finally {
    await reader.cancel().catch(() => undefined);
    reader.releaseLock();
  }
}

async function metadata(response: Response): Promise<string> {
  const buffers: Buffer[] = [];
  for await (const chunk of chunks(response, MAX_METADATA_BYTES)) buffers.push(Buffer.from(chunk));
  return Buffer.concat(buffers).toString("utf8");
}

async function fileDigest(filePath: string): Promise<string> {
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return hash.digest("hex");
}

const appArchive = (directory: string) => path.join(directory, "resources", "app.asar");

/** Only signed stable packages may be downloaded and prepared for explicit activation. */
export class PortableUpdateService {
  private busy = false;
  private staged?: Staged;
  private prepared?: PreparedPortableVersion;
  private armed = false;
  private last?: AppUpdateStatus;
  private runtimeHash?: Promise<string>;
  private canOpenPage = false;

  constructor(
    private currentVersion: string,
    private readonly enabled: boolean,
    private readonly root: string,
    private readonly publicKeyPath: string,
    private readonly fetcher: typeof fetch = fetch,
    /** The folder this program runs from; without it only complete packages are used. */
    private readonly installed?: string,
    private readonly adapter?: PortableInstallAdapter,
  ) {}

  private result(state: AppUpdateStatus["state"], message: string, version?: string): AppUpdateStatus {
    return { state, currentVersion: this.currentVersion, latestVersion: version, message };
  }

  private ready(message: string, { manifest, appOnly }: Staged): AppUpdateStatus {
    return { ...this.result("READY", message, manifest.version), ...(appOnly ? {} : { completePackage: true }) };
  }

  /** Whether this installation needs only the new app, not Electron and the bundled files again. */
  private async appIsEnough(manifest: PortableManifest): Promise<boolean> {
    if (!manifest.app || !this.installed) return false;
    this.runtimeHash ??= hashRuntime(this.installed);
    return (await this.runtimeHash.catch(() => undefined)) === manifest.app.runtimeHash;
  }

  private async discover(): Promise<{ status: AppUpdateStatus; manifest?: PortableManifest; appOnly?: boolean }> {
    if (!this.enabled) return { status: this.result("DISABLED", "僅正式 Windows 封裝支援更新檢查。") };
    const response = await getResponse(this.fetcher, API, 30_000);
    if (response.status === 404) return { status: this.result("CURRENT", "目前尚無正式發布版本。") };
    const release = JSON.parse(await metadata(response)) as {
      tag_name?: string;
      draft?: boolean;
      prerelease?: boolean;
      assets?: Array<{ name?: string }>;
    };
    const version = release.tag_name?.replace(/^v/, "");
    if (!version || release.tag_name !== `v${version}` || release.draft || release.prerelease)
      throw new Error("未找到有效的正式版本。");
    if (compareVersions(version, this.currentVersion) <= 0)
      return { status: this.result("CURRENT", "目前已是最新正式版本。", version) };
    const names = release.assets?.map((asset) => asset.name) ?? [];
    if (!names.includes(COMPLETE_PACKAGE) || !names.includes(MANIFEST))
      return { status: this.result("MANUAL", "新版尚未提供已簽署的 Windows 可攜套件。", version) };
    const publicKey = await readFile(this.publicKeyPath, "utf8").catch((error: NodeJS.ErrnoException) => {
      if (error.code === "ENOENT") return undefined;
      throw error;
    });
    if (!publicKey) {
      const message = "本版本尚未內建更新驗證金鑰，請至官方發布頁手動更新。";
      return { status: this.result("MANUAL", message, version) };
    }
    const raw = await metadata(await getResponse(this.fetcher, assetUrl(version, MANIFEST), 30_000));
    const manifest = verifyPortableManifest(raw, publicKey, version);
    const appOnly = names.includes(APP_PACKAGE) && (await this.appIsEnough(manifest));
    const megabytes = Math.max(1, Math.round((appOnly ? manifest.app!.bytes : manifest.bytes) / 1024 ** 2));
    const message = `有新版可以更新，需要下載約 ${megabytes} MB。`;
    return { status: this.result("AVAILABLE", message, version), manifest, appOnly };
  }

  private preparedStatus(prepared: PreparedPortableVersion): AppUpdateStatus {
    const message = this.canOpenPage
      ? "新版已準備好。這次只有畫面不同，可以立即套用，不必重新啟動。"
      : "新版已準備好，並通過啟動檢查。重新啟動後就會使用新版，專案會照原樣開啟。";
    return { ...this.result("PREPARED", message, prepared.version), withoutRestart: this.canOpenPage };
  }

  private remember(status: AppUpdateStatus): AppUpdateStatus {
    this.last = status;
    return status;
  }

  private async stagedIsValid(): Promise<boolean> {
    return this.verifiedArchive().then(
      () => true,
      () => false,
    );
  }

  /**
   * State priority, highest first: ARMED > PREPARED > READY > AVAILABLE/MANUAL > CURRENT/DISABLED.
   * A verified staged package keeps READY across checks; a check never regresses the state
   * while an update operation is in flight.
   */
  async check(): Promise<AppUpdateStatus> {
    if (this.prepared)
      return this.remember(
        this.armed
          ? this.result("ARMED", "下次正常關閉時將切換新版。", this.prepared.version)
          : this.preparedStatus(this.prepared),
      );
    if (this.busy) return this.last ?? this.result("AVAILABLE", "更新作業進行中，請稍候。");
    // Checking may delete a corrupt staged package and await the network. Exclude
    // concurrent download/prepare operations until the checked state is published.
    this.busy = true;
    try {
      return await this.checkUnprepared();
    } finally {
      this.busy = false;
    }
  }

  private async checkUnprepared(): Promise<AppUpdateStatus> {
    const staged = this.staged;
    if (this.enabled && staged && compareVersions(staged.manifest.version, this.currentVersion) > 0) {
      if (await this.stagedIsValid()) {
        const newer = await this.discover().then(
          (next) => next.manifest?.version,
          () => undefined,
        );
        const message =
          newer && compareVersions(newer, staged.manifest.version) > 0
            ? `已驗證 v${staged.manifest.version} 更新套件可準備；已發現較新的 v${newer}，目前仍保留已驗證的套件。`
            : "更新套件已下載及驗證，可在完成工作後準備新版。";
        return this.remember(this.ready(message, staged));
      }
      this.staged = undefined;
      await rm(staged.filePath, { force: true }).catch(() => undefined);
      const next = await this.discover();
      const message = "先前下載的更新套件未通過重新驗證（大小或 SHA-256 不符或檔案遺失），已移除，請重新下載。";
      return this.remember(next.status.state === "AVAILABLE" ? { ...next.status, message } : next.status);
    }
    return this.remember((await this.discover()).status);
  }

  async download(): Promise<AppUpdateStatus> {
    if (this.busy || this.armed) throw new Error("已有更新作業正在進行或等待切換。");
    this.busy = true;
    let partial: string | undefined;
    try {
      const { status, manifest, appOnly = false } = await this.discover();
      if (!manifest) return this.remember(status);
      if (this.prepared) throw new Error("已有準備完成的新版，請先完成切換。");
      await mkdir(this.root, { recursive: true });
      const { file: asset, bytes: size, sha256 } = appOnly ? manifest.app! : manifest;
      // Not named .asar: Electron would treat the download as a folder.
      const name = `SceneryWalker-v${manifest.version}-${sha256.slice(0, 12)}.${appOnly ? "app" : "zip"}`;
      const filePath = path.join(this.root, name);
      const next: Staged = { filePath, bytes: size, sha256, manifest, appOnly };
      const existing = await stat(filePath).catch(() => undefined);
      if (existing?.isFile() && existing.size === size && (await fileDigest(filePath)) === sha256) {
        this.staged = next;
        return this.remember(this.ready("已驗證更新套件，可在完成工作後準備新版。", next));
      }
      partial = `${filePath}.${randomUUID()}.partial`;
      const response = await getResponse(this.fetcher, assetUrl(manifest.version, asset), 20 * 60_000);
      const file = await open(partial, "wx");
      const hash = createHash("sha256");
      let bytes = 0;
      try {
        for await (const chunk of chunks(response, size)) {
          hash.update(chunk);
          bytes += chunk.byteLength;
          await file.writeFile(chunk);
        }
        if (bytes !== size || hash.digest("hex") !== sha256)
          throw new Error("下載檔案大小或 SHA-256 不符，已拒絕更新。");
        await file.sync();
      } finally {
        await file.close();
      }
      await finalizePartialOutput(partial, filePath);
      this.staged = next;
      return this.remember(this.ready("更新套件已下載及驗證，可在完成工作後準備新版。", next));
    } finally {
      if (partial) await rm(partial, { force: true }).catch(() => undefined);
      this.busy = false;
    }
  }

  get isBusy(): boolean {
    return this.busy;
  }

  get isArmed(): boolean {
    return this.armed;
  }

  async prepare(): Promise<AppUpdateStatus> {
    if (!this.enabled || this.busy || this.armed) throw new Error("目前不能準備新版。");
    if (this.prepared) return this.check();
    this.busy = true;
    try {
      const archive = await this.verifiedArchive();
      const { manifest, appOnly } = this.staged!;
      const prepared = await preparePortableVersion(
        archive,
        manifest,
        path.join(this.root, "versions"),
        this.adapter,
        appOnly ? this.installed : undefined,
      );
      // Other bundled files (FFmpeg, for example) may also be new in a complete package; those need a restart.
      this.canOpenPage =
        appOnly && this.installed
          ? await onlyPageDiffers(appArchive(this.installed), appArchive(prepared.directory)).catch(() => false)
          : false;
      this.prepared = prepared;
      return this.remember(this.preparedStatus(prepared));
    } finally {
      this.busy = false;
    }
  }

  async arm(): Promise<AppUpdateStatus> {
    if (this.busy || !this.prepared) throw new Error("請先完成新版準備。");
    this.armed = true;
    return this.check();
  }

  async disarm(): Promise<AppUpdateStatus> {
    this.armed = false;
    return this.check();
  }

  /**
   * Checks the prepared version once more and lets `open` show its page in the running program. The caller remembers
   * the version, so the next start uses it completely.
   */
  async applyPage(open: (page: string, version: string) => Promise<void>): Promise<PreparedPortableVersion> {
    const prepared = this.prepared;
    if (this.busy || !prepared || !this.canOpenPage) throw new Error("這個新版需要重新啟動才能套用。");
    this.busy = true;
    try {
      if ((await hashPortableTree(prepared.directory)) !== prepared.treeHash)
        throw new Error("新版未通過啟動前完整性驗證，目前版本不變。");
      await open(path.join(appArchive(prepared.directory), "dist", "index.html"), prepared.version);
      this.currentVersion = prepared.version;
      this.prepared = undefined;
      this.staged = undefined;
      this.armed = false;
      this.remember(this.result("CURRENT", "已套用新版畫面。", prepared.version));
      return prepared;
    } finally {
      this.busy = false;
    }
  }

  async verifiedLaunch(): Promise<string> {
    const prepared = this.prepared;
    if (!this.armed || !prepared || this.busy || (await hashPortableTree(prepared.directory)) !== prepared.treeHash)
      throw new Error("新版未通過啟動前完整性驗證，舊版已保留。");
    if (!this.armed) throw new Error("已取消版本切換。");
    return prepared.executable;
  }

  async verifiedArchive(): Promise<string> {
    const staged = this.staged;
    if (
      !staged ||
      (await stat(staged.filePath)).size !== staged.bytes ||
      (await fileDigest(staged.filePath)) !== staged.sha256
    )
      throw new Error("找不到完整的已驗證套件，請重新下載。");
    return staged.filePath;
  }
}

export const officialReleasesUrl = RELEASES;
