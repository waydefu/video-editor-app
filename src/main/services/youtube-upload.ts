import { createHash, randomBytes, randomUUID } from "node:crypto";
import { access, mkdir, open, readFile, rm, stat, writeFile } from "node:fs/promises";
import { createServer, type Server } from "node:http";
import path from "node:path";
import { spawn } from "node:child_process";
import type {
  YoutubeBrowser,
  YoutubeBrowserOption,
  YoutubeSettingsSnapshot,
  YoutubeSettingsUpdate,
  YoutubeUploadProgress,
  YoutubeUploadRequest,
  YoutubeUploadResult,
} from "../../shared/domain";

/** Main-process view of an upload: the renderer's `thumbnailToken` has already been resolved to a trusted local path. */
export type YoutubeUploadServiceRequest = Omit<YoutubeUploadRequest, "thumbnailToken"> & { thumbnailPath?: string };
import type { CredentialProtector } from "./ai-settings";
import { finalizePartialOutput } from "./atomic-output";
import { SettingsTransaction } from "./settings-transaction";
import { validateYoutubeDescription, validateYoutubeTitle } from "../../shared/publish-rules";
import { fileVersion, sameFileVersion } from "./file-version";

const YOUTUBE_UPLOAD_SCOPE = "https://www.googleapis.com/auth/youtube.upload";
const YOUTUBE_READ_SCOPE = "https://www.googleapis.com/auth/youtube.readonly";
const AUTH_ENDPOINT = "https://accounts.google.com/o/oauth2/v2/auth";
const TOKEN_ENDPOINT = "https://oauth2.googleapis.com/token";
const REVOKE_ENDPOINT = "https://oauth2.googleapis.com/revoke";
const CHANNEL_ENDPOINT = "https://www.googleapis.com/youtube/v3/channels?part=id%2Csnippet&mine=true&maxResults=50";
const UPLOAD_ENDPOINT =
  "https://www.googleapis.com/upload/youtube/v3/videos?uploadType=resumable&part=snippet%2Cstatus&notifySubscribers=false";
const THUMBNAIL_ENDPOINT = "https://www.googleapis.com/upload/youtube/v3/thumbnails/set";
const UPLOAD_CHUNK_BYTES = 8 * 1024 * 1024;

interface YoutubeSettingsFile {
  schemaVersion: 1;
  preferredBrowser: YoutubeBrowser;
  targetChannelName: string;
  clientId?: string;
  channelId?: string;
  channelTitle?: string;
  connectedAt?: string;
}

interface YoutubeCredentialFile {
  schemaVersion: 1;
  encryptedClientSecret?: string;
  encryptedRefreshToken?: string;
}

interface TokenResponse {
  access_token?: string;
  refresh_token?: string;
  expires_in?: number;
  scope?: string;
  error?: string;
  error_description?: string;
}

interface UploadedVideoResponse {
  id?: string;
  snippet?: { title?: string; channelId?: string; channelTitle?: string };
  status?: { privacyStatus?: string };
  error?: { message?: string };
}

export interface BrowserLauncher {
  discover(): Promise<YoutubeBrowserOption[]>;
  open(preferredBrowser: YoutubeBrowser, url: string): Promise<{ browserLabel: string; usedFallback: boolean }>;
}

type FetchLike = typeof fetch;
type DelayLike = (milliseconds: number, signal?: AbortSignal) => Promise<void>;

/** Bound each network operation, not the total duration of a multi-GB upload. */
function networkSignal(signal?: AbortSignal, timeoutMs = 60_000): AbortSignal {
  const timeout = AbortSignal.timeout(timeoutMs);
  return signal ? AbortSignal.any([signal, timeout]) : timeout;
}

function defaultSettings(): YoutubeSettingsFile {
  return { schemaVersion: 1, preferredBrowser: "CHROME", targetChannelName: "漫步風光" };
}

function defaultCredentials(): YoutubeCredentialFile {
  return { schemaVersion: 1 };
}

function normalizeTargetChannelName(value: string): string {
  const normalized = value.trim();
  if (!normalized || normalized.length > 100) throw new Error("YouTube 目標頻道名稱必須介於 1 到 100 個字元。");
  return normalized;
}

function isBrowser(value: unknown): value is YoutubeBrowser {
  return value === "CHROME" || value === "EDGE";
}

function looksLikeSettings(value: unknown): value is YoutubeSettingsFile {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<YoutubeSettingsFile>;
  return item.schemaVersion === 1 && isBrowser(item.preferredBrowser) && typeof item.targetChannelName === "string";
}

function looksLikeCredentials(value: unknown): value is YoutubeCredentialFile {
  if (!value || typeof value !== "object") return false;
  const item = value as Partial<YoutubeCredentialFile>;
  return (
    item.schemaVersion === 1 &&
    (item.encryptedClientSecret === undefined || typeof item.encryptedClientSecret === "string") &&
    (item.encryptedRefreshToken === undefined || typeof item.encryptedRefreshToken === "string")
  );
}

function abortError(message = "操作已取消。"): Error {
  const error = new Error(message);
  error.name = "AbortError";
  return error;
}

function assertNotAborted(signal?: AbortSignal): void {
  if (signal?.aborted) throw abortError();
}

export function defaultDelay(milliseconds: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(abortError());
      return;
    }
    const onAbort = () => {
      clearTimeout(timer);
      reject(abortError());
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener("abort", onAbort);
      resolve();
    }, milliseconds);
    signal?.addEventListener("abort", onAbort, { once: true });
  });
}

function browserCandidates(browser: YoutubeBrowser): string[] {
  const programFiles = process.env.ProgramFiles || process.env.PROGRAMFILES;
  const programFilesX86 = process.env["ProgramFiles(x86)"] || process.env["PROGRAMFILES(X86)"];
  const localAppData = process.env.LOCALAPPDATA;
  const relative =
    browser === "CHROME"
      ? path.join("Google", "Chrome", "Application", "chrome.exe")
      : path.join("Microsoft", "Edge", "Application", "msedge.exe");
  return [
    ...new Set(
      [programFiles, programFilesX86, localAppData]
        .filter((root): root is string => Boolean(root))
        .map((root) => path.join(root, relative)),
    ),
  ];
}

async function firstExisting(paths: string[]): Promise<string | undefined> {
  for (const candidate of paths) {
    try {
      await access(candidate);
      return candidate;
    } catch {
      /* try the next standard install location */
    }
  }
  return undefined;
}

export class WindowsYoutubeBrowserLauncher implements BrowserLauncher {
  constructor(private readonly systemOpen: (url: string) => Promise<void>) {}

  async discover(): Promise<YoutubeBrowserOption[]> {
    const [chrome, edge] = await Promise.all([
      firstExisting(browserCandidates("CHROME")),
      firstExisting(browserCandidates("EDGE")),
    ]);
    return [
      { id: "CHROME", label: "Google Chrome（預設）", available: Boolean(chrome), executablePath: chrome },
      { id: "EDGE", label: "Microsoft Edge（第二選項）", available: Boolean(edge), executablePath: edge },
    ];
  }

  async open(preferredBrowser: YoutubeBrowser, url: string): Promise<{ browserLabel: string; usedFallback: boolean }> {
    if (!/^https:\/\//i.test(url)) throw new Error("只允許以瀏覽器開啟 HTTPS 網址。");
    const options = await this.discover();
    const ordered = [
      options.find((item) => item.id === preferredBrowser),
      ...options.filter((item) => item.id !== preferredBrowser),
    ].filter((item): item is YoutubeBrowserOption => Boolean(item));
    for (const option of ordered) {
      if (!option.executablePath) continue;
      try {
        await new Promise<void>((resolve, reject) => {
          const child = spawn(option.executablePath!, [url], {
            shell: false,
            detached: true,
            stdio: "ignore",
            windowsHide: false,
          });
          child.once("error", reject);
          child.once("spawn", () => {
            child.unref();
            resolve();
          });
        });
        return { browserLabel: option.label, usedFallback: option.id !== preferredBrowser };
      } catch {
        /* try the second browser */
      }
    }
    await this.systemOpen(url);
    return { browserLabel: "Windows 系統預設瀏覽器", usedFallback: true };
  }
}

export class YoutubeSettingsStore {
  readonly settingsPath: string;
  readonly credentialsPath: string;
  private settings = defaultSettings();
  private credentials = defaultCredentials();
  private writeChain: Promise<void> = Promise.resolve();
  private readonly transaction: SettingsTransaction;

  constructor(
    dataRoot: string,
    private readonly protector: CredentialProtector,
    private readonly browsers: BrowserLauncher,
  ) {
    this.settingsPath = path.join(dataRoot, "settings", "youtube-upload.json");
    this.credentialsPath = path.join(dataRoot, "settings", "youtube-credentials.encrypted.json");
    this.transaction = new SettingsTransaction(
      this.settingsPath,
      this.credentialsPath,
      (settings, credentials) => looksLikeSettings(settings) && looksLikeCredentials(credentials),
      (filePath, value) => this.writeJson(filePath, value),
    );
  }

  async initialize(): Promise<void> {
    await mkdir(path.dirname(this.settingsPath), { recursive: true });
    await this.transaction.recover();
    try {
      const parsed: unknown = JSON.parse(await readFile(this.settingsPath, "utf8"));
      if (!looksLikeSettings(parsed)) throw new Error("YouTube 設定格式不相容");
      this.settings = { ...parsed, targetChannelName: normalizeTargetChannelName(parsed.targetChannelName) };
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== "ENOENT" &&
        !(error instanceof SyntaxError) &&
        !String(error).includes("不相容")
      )
        throw error;
      this.settings = defaultSettings();
      await this.writeJson(this.settingsPath, this.settings);
    }
    try {
      const parsed: unknown = JSON.parse(await readFile(this.credentialsPath, "utf8"));
      if (!looksLikeCredentials(parsed)) throw new Error("YouTube 憑證格式不相容");
      this.credentials = parsed;
    } catch (error) {
      if (
        (error as NodeJS.ErrnoException).code !== "ENOENT" &&
        !(error instanceof SyntaxError) &&
        !String(error).includes("不相容")
      )
        throw error;
      this.credentials = defaultCredentials();
      await this.writeJson(this.credentialsPath, this.credentials);
    }
  }

  async getSnapshot(): Promise<YoutubeSettingsSnapshot> {
    const browserOptions = await this.browsers.discover();
    return {
      schemaVersion: 1,
      preferredBrowser: this.settings.preferredBrowser,
      targetChannelName: this.settings.targetChannelName,
      clientConfigured: Boolean(this.settings.clientId && this.credentials.encryptedClientSecret),
      connected: Boolean(this.credentials.encryptedRefreshToken && this.settings.channelId),
      clientIdHint: this.settings.clientId
        ? `${this.settings.clientId.slice(0, 8)}…${this.settings.clientId.slice(-12)}`
        : undefined,
      channelId: this.settings.channelId,
      channelTitle: this.settings.channelTitle,
      connectedAt: this.settings.connectedAt,
      encryptionAvailable: this.protector.isAvailable(),
      browsers: browserOptions,
    };
  }

  async update(update: YoutubeSettingsUpdate): Promise<YoutubeSettingsSnapshot> {
    if (!update || !isBrowser(update.preferredBrowser)) throw new Error("YouTube 瀏覽器選項無效。");
    const targetChannelName = normalizeTargetChannelName(update.targetChannelName);
    await this.mutate(() => {
      this.settings.preferredBrowser = update.preferredBrowser;
      this.settings.targetChannelName = targetChannelName;
    });
    return this.getSnapshot();
  }

  async importOAuthClient(filePath: string): Promise<YoutubeSettingsSnapshot> {
    if (!this.protector.isAvailable())
      throw new Error("Windows 安全儲存目前不可用；為避免明文憑證落盤，無法匯入 Google OAuth client。");
    let parsed: unknown;
    try {
      parsed = JSON.parse(await readFile(filePath, "utf8"));
    } catch (error) {
      throw new Error(`無法讀取 OAuth client JSON：${error instanceof Error ? error.message : String(error)}`);
    }
    const installed =
      parsed && typeof parsed === "object" ? (parsed as { installed?: Record<string, unknown> }).installed : undefined;
    const clientId = typeof installed?.client_id === "string" ? installed.client_id.trim() : "";
    const clientSecret = typeof installed?.client_secret === "string" ? installed.client_secret.trim() : "";
    if (
      !clientId.endsWith(".apps.googleusercontent.com") ||
      clientId.length > 300 ||
      clientSecret.length < 6 ||
      clientSecret.length > 500
    ) {
      throw new Error("請選擇 Google Cloud 建立的「Desktop app」OAuth client JSON；Web／Chrome app 憑證不適用。");
    }
    await this.mutate(() => {
      this.settings.clientId = clientId;
      delete this.settings.channelId;
      delete this.settings.channelTitle;
      delete this.settings.connectedAt;
      this.credentials.encryptedClientSecret = this.protector.protect(clientSecret);
      delete this.credentials.encryptedRefreshToken;
    });
    return this.getSnapshot();
  }

  getRuntimeClient(): { clientId: string; clientSecret: string; refreshToken?: string; settings: YoutubeSettingsFile } {
    if (!this.settings.clientId || !this.credentials.encryptedClientSecret)
      throw new Error("尚未匯入 Google Desktop app OAuth client JSON。");
    if (!this.protector.isAvailable()) throw new Error("Windows 安全儲存目前不可用，無法解密 YouTube 憑證。");
    try {
      return {
        clientId: this.settings.clientId,
        clientSecret: this.protector.unprotect(this.credentials.encryptedClientSecret),
        refreshToken: this.credentials.encryptedRefreshToken
          ? this.protector.unprotect(this.credentials.encryptedRefreshToken)
          : undefined,
        settings: structuredClone(this.settings),
      };
    } catch {
      throw new Error("YouTube 憑證無法解密，請重新匯入 OAuth client 並連結頻道。");
    }
  }

  async saveConnection(
    refreshToken: string,
    channelId: string,
    channelTitle: string,
  ): Promise<YoutubeSettingsSnapshot> {
    if (!refreshToken || !channelId || !channelTitle) throw new Error("YouTube 連結結果不完整。");
    await this.mutate(() => {
      this.credentials.encryptedRefreshToken = this.protector.protect(refreshToken);
      this.settings.channelId = channelId;
      this.settings.channelTitle = channelTitle;
      this.settings.connectedAt = new Date().toISOString();
    });
    return this.getSnapshot();
  }

  async clearConnection(): Promise<YoutubeSettingsSnapshot> {
    await this.mutate(() => {
      delete this.credentials.encryptedRefreshToken;
      delete this.settings.channelId;
      delete this.settings.channelTitle;
      delete this.settings.connectedAt;
    });
    return this.getSnapshot();
  }

  private async mutate(mutator: () => void): Promise<void> {
    const operation = this.writeChain.then(async () => {
      const previousSettings = structuredClone(this.settings);
      const previousCredentials = structuredClone(this.credentials);
      let nextSettings: typeof this.settings;
      let nextCredentials: typeof this.credentials;
      try {
        mutator();
        nextSettings = this.settings;
        nextCredentials = this.credentials;
      } finally {
        this.settings = previousSettings;
        this.credentials = previousCredentials;
      }
      await this.transaction.commit(nextSettings, nextCredentials);
      this.settings = nextSettings;
      this.credentials = nextCredentials;
    });
    this.writeChain = operation.catch(() => undefined);
    await operation;
  }

  private async writeJson(filePath: string, value: unknown): Promise<void> {
    const partial = `${filePath}.${process.pid}.${randomUUID()}.partial`;
    try {
      await writeFile(partial, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", flag: "wx" });
      await finalizePartialOutput(partial, filePath);
    } catch (error) {
      await rm(partial, { force: true });
      throw error;
    }
  }
}

export class YoutubeUploadService {
  constructor(
    private readonly settingsStore: YoutubeSettingsStore,
    private readonly browsers: BrowserLauncher,
    private readonly fetcher: FetchLike = fetch,
    private readonly delay: DelayLike = defaultDelay,
  ) {}

  async connect(signal?: AbortSignal): Promise<YoutubeSettingsSnapshot> {
    const runtime = this.settingsStore.getRuntimeClient();
    const verifier = randomBytes(64).toString("base64url");
    const challenge = createHash("sha256").update(verifier).digest("base64url");
    const state = randomBytes(32).toString("base64url");
    const { server, redirectUri, code, dispose } = await this.createAuthorizationReceiver(state, signal);
    try {
      const authUrl = new URL(AUTH_ENDPOINT);
      authUrl.search = new URLSearchParams({
        client_id: runtime.clientId,
        redirect_uri: redirectUri,
        response_type: "code",
        scope: `${YOUTUBE_UPLOAD_SCOPE} ${YOUTUBE_READ_SCOPE}`,
        access_type: "offline",
        prompt: "consent",
        state,
        code_challenge: challenge,
        code_challenge_method: "S256",
      }).toString();
      await this.browsers.open(runtime.settings.preferredBrowser, authUrl.toString());
      const authorizationCode = await code;
      assertNotAborted(signal);
      const token = await this.exchangeAuthorizationCode(
        runtime.clientId,
        runtime.clientSecret,
        redirectUri,
        authorizationCode,
        verifier,
        signal,
      );
      if (!token.refresh_token) throw new Error("Google 未回傳 refresh token；請撤銷舊授權後重新連結。");
      const scopes = new Set((token.scope ?? "").split(/\s+/).filter(Boolean));
      if (token.scope && (!scopes.has(YOUTUBE_UPLOAD_SCOPE) || !scopes.has(YOUTUBE_READ_SCOPE)))
        throw new Error("Google 未授予完整的 YouTube 上傳與頻道確認權限。");
      const channel = await this.fetchChannel(token.access_token!, signal, runtime.settings.targetChannelName);
      return this.settingsStore.saveConnection(token.refresh_token, channel.id, channel.title);
    } finally {
      void code.catch(() => undefined);
      dispose();
      await new Promise<void>((resolve) => {
        server.close(() => resolve());
        server.closeAllConnections();
      });
    }
  }

  async disconnect(signal?: AbortSignal): Promise<YoutubeSettingsSnapshot> {
    let refreshToken: string | undefined;
    try {
      refreshToken = this.settingsStore.getRuntimeClient().refreshToken;
    } catch {
      /* local cleanup remains available */
    }
    if (refreshToken) {
      try {
        await this.fetcher(REVOKE_ENDPOINT, {
          method: "POST",
          headers: { "content-type": "application/x-www-form-urlencoded" },
          body: new URLSearchParams({ token: refreshToken }),
          signal: networkSignal(signal, 30_000),
          redirect: "error",
        });
      } catch {
        /* revoke is best effort; encrypted local token is always removed */
      }
    }
    return this.settingsStore.clearConnection();
  }

  async upload(
    outputPath: string,
    request: YoutubeUploadServiceRequest,
    signal?: AbortSignal,
    onProgress: (progress: YoutubeUploadProgress) => void = () => undefined,
    validateSource?: () => Promise<void>,
  ): Promise<YoutubeUploadResult> {
    assertNotAborted(signal);
    const title = validateYoutubeTitle(request?.title ?? "").value;
    const description = validateYoutubeDescription(request?.description?.trim() ?? "");
    if (request.privacyStatus !== "unlisted" && request.privacyStatus !== "private")
      throw new Error("為避免意外公開，本版只允許不公開或私人影片。");
    if (typeof request.madeForKids !== "boolean") throw new Error("請確認這支影片是否為兒童內容。");
    const runtime = this.settingsStore.getRuntimeClient();
    if (!runtime.refreshToken || !runtime.settings.channelId || !runtime.settings.channelTitle)
      throw new Error("尚未連結 YouTube 頻道，請先完成 Google 授權。");
    if (
      runtime.settings.channelTitle.trim().toLocaleLowerCase() !==
      runtime.settings.targetChannelName.trim().toLocaleLowerCase()
    ) {
      throw new Error(
        `目前連結頻道是「${runtime.settings.channelTitle}」，不是目標「${runtime.settings.targetChannelName}」；已阻擋上傳。`,
      );
    }
    const file = await stat(outputPath);
    if (!file.isFile() || path.extname(outputPath).toLowerCase() !== ".mp4")
      throw new Error("只允許上傳本次 App 完成的 MP4 預覽檔。");
    const totalBytes = file.size;
    if (totalBytes <= 0) throw new Error("輸出影片是空檔案，無法上傳。");
    const expectedVersion = fileVersion(file);
    const handle = await open(outputPath, "r");
    const assertStableSource = async () => {
      assertNotAborted(signal);
      const [current, currentPath] = await Promise.all([handle.stat(), stat(outputPath).catch(() => undefined)]);
      if (
        !current.isFile() ||
        !currentPath?.isFile() ||
        !sameFileVersion(expectedVersion, current) ||
        !sameFileVersion(expectedVersion, currentPath)
      )
        throw new Error("上傳成品檔案已變更；已停止上傳以避免傳送錯誤資料。");
    };
    let offset = 0;
    let stalledAcknowledgements = 0;
    let uploaded: UploadedVideoResponse | undefined;
    let accessToken: string;
    try {
      await assertStableSource();
      await validateSource?.();
      await assertStableSource();
      onProgress({ phase: "AUTHORIZING", bytesUploaded: 0, totalBytes, percent: 0 });
      accessToken = await this.refreshAccessToken(runtime.clientId, runtime.clientSecret, runtime.refreshToken, signal);
      await assertStableSource();
      onProgress({ phase: "STARTING", bytesUploaded: 0, totalBytes, percent: 0 });
      const sessionResponse = await this.fetcher(UPLOAD_ENDPOINT, {
        method: "POST",
        headers: {
          authorization: `Bearer ${accessToken}`,
          "content-type": "application/json; charset=UTF-8",
          "x-upload-content-length": String(totalBytes),
          "x-upload-content-type": "video/mp4",
        },
        body: JSON.stringify({
          snippet: { title, description, categoryId: "22" },
          status: { privacyStatus: request.privacyStatus, selfDeclaredMadeForKids: request.madeForKids },
        }),
        signal: networkSignal(signal),
        redirect: "error",
      });
      if (!sessionResponse.ok)
        throw new Error(`YouTube 無法建立上傳工作：${await this.responseError(sessionResponse)}`);
      const uploadUrl = sessionResponse.headers.get("location");
      if (!uploadUrl?.startsWith("https://www.googleapis.com/"))
        throw new Error("YouTube 未回傳有效的可續傳上傳位置。");

      // A failed PUT may already have reached YouTube. Reconcile the remote
      // offset before sending any more bytes, including when the final reply
      // was lost. Keep all retries inside the existing upload session.
      const requestResumable = async (chunk?: Buffer<ArrayBuffer>): Promise<Response> => {
        let queryOnly = chunk === undefined;
        let refreshed = false;
        let lastError: unknown;
        for (let attempt = 0; attempt < 5; attempt += 1) {
          if (queryOnly) assertNotAborted(signal);
          else await assertStableSource();
          let response: Response | undefined;
          try {
            response = await this.fetcher(uploadUrl, {
              method: "PUT",
              headers: {
                authorization: `Bearer ${accessToken}`,
                ...(queryOnly ? {} : { "content-type": "video/mp4" }),
                "content-length": queryOnly ? "0" : String(chunk!.length),
                "content-range": queryOnly
                  ? `bytes */${totalBytes}`
                  : `bytes ${offset}-${offset + chunk!.length - 1}/${totalBytes}`,
              },
              body: queryOnly ? undefined : chunk,
              redirect: "manual",
              signal: networkSignal(signal, queryOnly ? 60_000 : 4 * 60_000),
            });
          } catch (error) {
            if (signal?.aborted) throw abortError("已取消 YouTube 上傳。");
            lastError = error;
          }
          if (response?.status === 401 && !refreshed && attempt < 4) {
            await response.body?.cancel().catch(() => undefined);
            accessToken = await this.refreshAccessToken(
              runtime.clientId,
              runtime.clientSecret,
              runtime.refreshToken!,
              signal,
            );
            refreshed = true;
            queryOnly = true;
            continue;
          }
          if (response && ![429, 500, 502, 503, 504].includes(response.status)) return response;
          if (response) {
            lastError = new Error(`YouTube 暫時錯誤 ${response.status}`);
            await response.body?.cancel().catch(() => undefined);
          }
          // Never retry an uncertain data PUT directly.
          queryOnly = true;
          if (attempt < 4) {
            const retryAfter = Number(response?.headers.get("retry-after"));
            await this.delay(
              Number.isFinite(retryAfter) && retryAfter > 0
                ? Math.min(60_000, retryAfter * 1_000)
                : Math.min(8_000, 500 * 2 ** attempt),
              signal,
            );
          }
        }
        throw new Error(
          `YouTube 上傳連線失敗：${lastError instanceof Error ? lastError.message : String(lastError)}；請至 YouTube Studio 確認是否已建立影片再重試。`,
        );
      };

      await assertStableSource();
      while (offset < totalBytes) {
        await assertStableSource();
        const length = Math.min(UPLOAD_CHUNK_BYTES, totalBytes - offset);
        const chunk = Buffer.allocUnsafe(length);
        let bytesRead = 0;
        while (bytesRead < length) {
          const read = await handle.read(chunk, bytesRead, length - bytesRead, offset + bytesRead);
          if (!read.bytesRead) throw new Error("讀取上傳影片時提早結束。");
          bytesRead += read.bytesRead;
        }
        await assertStableSource();
        const response = await requestResumable(chunk);
        if (response.status === 308) {
          // Google omits Range when *no bytes* were accepted. Never assume that
          // an attempted chunk was acknowledged just because the request returned 308.
          const rawRange = response.headers.get("range");
          const match = rawRange?.match(/^bytes=0-(\d+)$/i);
          if (rawRange && !match) throw new Error("YouTube 回傳無法辨識的續傳 Range，已停止以避免影片資料錯位。");
          const acknowledged = match ? Number(match[1]) + 1 : 0;
          if (
            !Number.isSafeInteger(acknowledged) ||
            acknowledged < offset ||
            acknowledged > offset + length ||
            acknowledged > totalBytes
          )
            throw new Error("YouTube 續傳位置超出本次上傳區間，已停止以避免覆寫或跳過資料。");
          if (acknowledged === offset) {
            stalledAcknowledgements += 1;
            if (stalledAcknowledgements >= 5) throw new Error("YouTube 多次未確認收到任何資料，已停止以避免無限重試。");
            await this.delay(Math.min(2_000, stalledAcknowledgements * 250), signal);
          } else {
            stalledAcknowledgements = 0;
          }
          offset = acknowledged;
          onProgress({
            phase: "UPLOADING",
            bytesUploaded: offset,
            totalBytes,
            percent: Math.min(99, (offset / totalBytes) * 100),
          });
          continue;
        }
        if (!response.ok) throw new Error(`YouTube 上傳失敗：${await this.responseError(response)}`);
        if (offset + length !== totalBytes) throw new Error("YouTube 在影片尚未傳送完畢時回傳完成，請檢查上傳工作。");
        uploaded = (await response.json()) as UploadedVideoResponse;
        offset = totalBytes;
        onProgress({ phase: "FINALIZING", bytesUploaded: totalBytes, totalBytes, percent: 100 });
      }
      // A final 308 may acknowledge the entire file before YouTube returns its
      // video ID. Query the existing session instead of claiming upload failure.
      if (!uploaded && offset === totalBytes) {
        for (let attempt = 0; attempt < 5; attempt += 1) {
          const statusResponse = await requestResumable();
          if (statusResponse.ok) {
            uploaded = (await statusResponse.json()) as UploadedVideoResponse;
            onProgress({ phase: "FINALIZING", bytesUploaded: totalBytes, totalBytes, percent: 100 });
            break;
          }
          if (statusResponse.status !== 308)
            throw new Error(`YouTube 上傳狀態查詢失敗：${await this.responseError(statusResponse)}`);
          const range = statusResponse.headers.get("range")?.match(/^bytes=0-(\d+)$/i);
          if (!range || Number(range[1]) + 1 !== totalBytes)
            throw new Error("YouTube 續傳狀態與已上傳位元組不一致，請檢查上傳工作狀態。");
          await this.delay(Math.min(2_000, (attempt + 1) * 400), signal);
        }
      }
    } finally {
      await handle.close();
    }

    if (!uploaded?.id || !/^[A-Za-z0-9_-]{6,20}$/.test(uploaded.id))
      throw new Error("YouTube 已接收檔案，但未回傳有效的影片 ID；請到 YouTube Studio 檢查。");
    if (uploaded.snippet?.channelId && uploaded.snippet.channelId !== runtime.settings.channelId)
      throw new Error(
        `YouTube 回傳了非預期的頻道 ID；請在 YouTube Studio 確認已建立的影片 ${uploaded.id}，勿直接重試上傳。`,
      );
    let thumbnailStatus: YoutubeUploadResult["thumbnailStatus"] = "NOT_REQUESTED";
    let thumbnailError: string | undefined;
    if (request.thumbnailPath) {
      try {
        await this.uploadThumbnailWithToken(uploaded.id, request.thumbnailPath, accessToken!, signal);
        thumbnailStatus = "UPLOADED";
      } catch (error) {
        thumbnailStatus = "FAILED";
        thumbnailError = error instanceof Error ? error.message : String(error);
      }
    }
    return {
      videoId: uploaded.id,
      videoUrl: `https://youtu.be/${uploaded.id}`,
      title: uploaded.snippet?.title ?? title,
      requestedPrivacyStatus: request.privacyStatus,
      channelId: uploaded.snippet?.channelId ?? runtime.settings.channelId,
      channelTitle: uploaded.snippet?.channelTitle ?? runtime.settings.channelTitle,
      thumbnailStatus,
      thumbnailError,
    };
  }

  async retryThumbnail(videoId: string, thumbnailPath: string, signal?: AbortSignal): Promise<{ status: "UPLOADED" }> {
    const runtime = this.settingsStore.getRuntimeClient();
    if (!runtime.refreshToken || !runtime.settings.channelId || !runtime.settings.channelTitle)
      throw new Error("YouTube 尚未連結頻道。");
    if (
      runtime.settings.channelTitle.trim().toLocaleLowerCase() !==
      runtime.settings.targetChannelName.trim().toLocaleLowerCase()
    )
      throw new Error("目前連結頻道不是目標頻道；已阻擋縮圖重試。");
    const accessToken = await this.refreshAccessToken(
      runtime.clientId,
      runtime.clientSecret,
      runtime.refreshToken,
      signal,
    );
    await this.uploadThumbnailWithToken(videoId, thumbnailPath, accessToken, signal);
    return { status: "UPLOADED" };
  }

  private async uploadThumbnailWithToken(
    videoId: string,
    thumbnailPath: string,
    accessToken: string,
    signal?: AbortSignal,
  ): Promise<void> {
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) throw new Error("YouTube 影片 ID 無效。");
    const extension = path.extname(thumbnailPath).toLowerCase();
    if (extension !== ".jpg" && extension !== ".jpeg" && extension !== ".png")
      throw new Error("YouTube 縮圖只支援 JPG 或 PNG。");
    const thumbnail = await open(thumbnailPath, "r");
    let body: Buffer;
    try {
      const file = await thumbnail.stat();
      if (!file.isFile() || file.size <= 0) throw new Error("縮圖檔案不存在或為空。");
      if (file.size > 2 * 1024 * 1024) throw new Error("縮圖超過 YouTube 2 MB 上限。");
      body = Buffer.allocUnsafe(file.size);
      let position = 0;
      while (position < body.length) {
        const { bytesRead } = await thumbnail.read(body, position, body.length - position, position);
        if (!bytesRead) throw new Error("縮圖檔案已變更。");
        position += bytesRead;
      }
      const [after, currentPath] = await Promise.all([thumbnail.stat(), stat(thumbnailPath)]);
      if (!sameFileVersion(file, after) || !sameFileVersion(file, currentPath)) throw new Error("縮圖檔案已變更。");
    } finally {
      await thumbnail.close();
    }
    const response = await this.fetcher(`${THUMBNAIL_ENDPOINT}?videoId=${encodeURIComponent(videoId)}`, {
      method: "POST",
      headers: {
        authorization: `Bearer ${accessToken}`,
        "content-type": extension === ".png" ? "image/png" : "image/jpeg",
        "content-length": String(body.length),
      },
      body: new Uint8Array(body),
      signal: networkSignal(signal),
      redirect: "error",
    });
    if (!response.ok) throw new Error(`YouTube 縮圖上傳失敗：${await this.responseError(response)}`);
  }

  async openVideo(videoId: string): Promise<void> {
    if (!/^[A-Za-z0-9_-]{6,20}$/.test(videoId)) throw new Error("YouTube 影片 ID 無效。");
    const snapshot = await this.settingsStore.getSnapshot();
    await this.browsers.open(snapshot.preferredBrowser, `https://youtu.be/${videoId}`);
  }

  private async exchangeAuthorizationCode(
    clientId: string,
    clientSecret: string,
    redirectUri: string,
    code: string,
    verifier: string,
    signal?: AbortSignal,
  ): Promise<TokenResponse> {
    const response = await this.fetcher(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        code,
        code_verifier: verifier,
        grant_type: "authorization_code",
        redirect_uri: redirectUri,
      }),
      signal: networkSignal(signal),
      redirect: "error",
    });
    const token = (await response.json()) as TokenResponse;
    if (!response.ok || typeof token.access_token !== "string" || !token.access_token)
      throw new Error(`Google 授權交換失敗：${token.error_description ?? token.error ?? response.status}`);
    return token;
  }

  private async refreshAccessToken(
    clientId: string,
    clientSecret: string,
    refreshToken: string,
    signal?: AbortSignal,
  ): Promise<string> {
    const response = await this.fetcher(TOKEN_ENDPOINT, {
      method: "POST",
      headers: { "content-type": "application/x-www-form-urlencoded" },
      body: new URLSearchParams({
        client_id: clientId,
        client_secret: clientSecret,
        refresh_token: refreshToken,
        grant_type: "refresh_token",
      }),
      signal: networkSignal(signal),
      redirect: "error",
    });
    const token = (await response.json()) as TokenResponse;
    if (!response.ok || typeof token.access_token !== "string" || !token.access_token)
      throw new Error(
        `YouTube 授權已失效：${token.error_description ?? token.error ?? response.status}。請重新連結頻道。`,
      );
    return token.access_token;
  }

  private async fetchChannel(
    accessToken: string,
    signal?: AbortSignal,
    preferredTitle?: string,
  ): Promise<{ id: string; title: string }> {
    const response = await this.fetcher(CHANNEL_ENDPOINT, {
      headers: { authorization: `Bearer ${accessToken}` },
      signal: networkSignal(signal),
      redirect: "error",
    });
    const body = (await response.json()) as {
      items?: Array<{ id?: string; snippet?: { title?: string } }>;
      error?: { message?: string };
    };
    if (!response.ok) throw new Error(`無法確認 YouTube 頻道：${body.error?.message ?? response.status}`);
    const channels = (body.items ?? []).filter((item): item is { id: string; snippet: { title: string } } =>
      Boolean(item.id && item.snippet?.title),
    );
    const selected =
      channels.find(
        (item) => item.snippet.title.trim().toLocaleLowerCase() === preferredTitle?.trim().toLocaleLowerCase(),
      ) ?? channels[0];
    if (!selected) throw new Error("這個 Google 帳號沒有可用的 YouTube 頻道。");
    return { id: selected.id, title: selected.snippet.title };
  }

  private async responseError(response: Response): Promise<string> {
    try {
      const body = (await response.json()) as { error?: { message?: string } };
      return body.error?.message ?? `HTTP ${response.status}`;
    } catch {
      return `HTTP ${response.status}`;
    }
  }

  private async createAuthorizationReceiver(
    expectedState: string,
    signal?: AbortSignal,
  ): Promise<{ server: Server; redirectUri: string; code: Promise<string>; dispose(): void }> {
    assertNotAborted(signal);
    let resolveCode!: (code: string) => void;
    let rejectCode!: (error: Error) => void;
    let settled = false;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let abortListener: (() => void) | undefined;
    const code = new Promise<string>((resolve, reject) => {
      resolveCode = resolve;
      rejectCode = reject;
    });
    // Cancellation may arrive before the browser-launch promise settles.
    void code.catch(() => undefined);
    const finish = (value: string | Error) => {
      if (settled) return;
      settled = true;
      if (timeout) clearTimeout(timeout);
      if (abortListener) signal?.removeEventListener("abort", abortListener);
      if (value instanceof Error) rejectCode(value);
      else resolveCode(value);
    };
    const server = createServer((request, response) => {
      const requestUrl = new URL(request.url ?? "/", "http://127.0.0.1");
      response.statusCode = 200;
      response.setHeader("content-type", "text/html; charset=utf-8");
      response.setHeader("cache-control", "no-store");
      response.setHeader("referrer-policy", "no-referrer");
      if (
        request.method !== "GET" ||
        requestUrl.pathname !== "/oauth2callback" ||
        requestUrl.searchParams.get("state") !== expectedState
      ) {
        response.statusCode = 400;
        response.end(
          "<!doctype html><meta charset=utf-8><title>授權失敗</title><h1>授權回應無效</h1><p>請關閉此頁並回到 SceneryWalker。</p>",
        );
        // Ignore unsolicited requests (e.g. browser probes) without terminating the real OAuth flow.
        return;
      }
      const oauthError = requestUrl.searchParams.get("error");
      const authorizationCode = requestUrl.searchParams.get("code");
      if (oauthError || !authorizationCode) {
        response.end(
          "<!doctype html><meta charset=utf-8><title>已取消</title><h1>未完成授權</h1><p>可以關閉此頁並回到 SceneryWalker。</p>",
        );
        finish(
          new Error(
            oauthError === "access_denied"
              ? "使用者取消 Google 授權。"
              : `Google 授權失敗：${oauthError ?? "沒有授權碼"}`,
          ),
        );
        return;
      }
      response.end(
        "<!doctype html><meta charset=utf-8><title>授權完成</title><h1>已連結 SceneryWalker</h1><p>可以關閉此頁並回到 App。</p>",
      );
      finish(authorizationCode);
    });
    await new Promise<void>((resolve, reject) => {
      server.once("error", reject);
      server.listen(0, "127.0.0.1", () => resolve());
    });
    const address = server.address();
    if (!address || typeof address === "string") {
      server.close();
      throw new Error("無法建立 Google OAuth 本機回呼。");
    }
    abortListener = () => finish(abortError("已取消 YouTube 頻道連結。"));
    timeout = setTimeout(() => finish(new Error("Google 授權等待逾時，請重新連結。")), 5 * 60 * 1000);
    signal?.addEventListener("abort", abortListener, { once: true });
    if (signal?.aborted) abortListener();
    return {
      server,
      redirectUri: `http://127.0.0.1:${address.port}/oauth2callback`,
      code,
      dispose: () => finish(abortError("YouTube 頻道連結已結束。")),
    };
  }
}
