import { createPublicKey, verify } from "node:crypto";
import { versionParts } from "./version-number";

export const COMPLETE_PACKAGE = "scenerywalker-portable-win-x64.zip";
/** Only the app itself, for installations whose other files did not change. */
export const APP_PACKAGE = "scenerywalker-portable-app-win-x64.asar";
const MAX_ARCHIVE_BYTES = 1024 ** 3;

export interface PortableManifest {
  schemaVersion: 1;
  version: string;
  file: string;
  bytes: number;
  sha256: string;
  app?: { file: string; bytes: number; sha256: string; runtimeHash: string };
}

const isFileInfo = (info: { file: string; bytes: number; sha256: string }, name: string) =>
  info.file === name &&
  Number.isSafeInteger(info.bytes) &&
  info.bytes > 0 &&
  info.bytes <= MAX_ARCHIVE_BYTES &&
  typeof info.sha256 === "string" &&
  /^[a-f0-9]{64}$/.test(info.sha256);

export function verifyPortableManifest(raw: string, publicKey: string, expectedVersion: string): PortableManifest {
  const envelope = JSON.parse(raw) as { payload?: unknown; signature?: unknown };
  if (typeof envelope.payload !== "string" || typeof envelope.signature !== "string")
    throw new Error("更新簽章格式無效。");
  const payload = Buffer.from(envelope.payload, "base64");
  const signature = Buffer.from(envelope.signature, "base64");
  const key = createPublicKey(publicKey);
  if (key.asymmetricKeyType !== "ed25519" || signature.length !== 64 || !verify(null, payload, key, signature))
    throw new Error("更新簽章驗證失敗。");
  const manifest = JSON.parse(payload.toString("utf8")) as PortableManifest;
  if (
    manifest.schemaVersion !== 1 ||
    manifest.version !== expectedVersion ||
    !isFileInfo(manifest, COMPLETE_PACKAGE) ||
    (manifest.app !== undefined && !isFileInfo(manifest.app, APP_PACKAGE))
  )
    throw new Error("更新資訊與預期版本不符。");
  versionParts(manifest.version);
  return manifest;
}
