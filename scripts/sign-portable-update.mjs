import { createHash, createPrivateKey, createPublicKey, sign } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";

const [archive, manifestPath, privateKeyPath, publicKeyPath, tag, packageDirectory, appArchive] = process.argv.slice(2);
if (!archive || !manifestPath || !privateKeyPath || !publicKeyPath || !/^v\d+\.\d+\.\d+$/.test(tag ?? ""))
  throw new Error(
    "Usage: sign-portable-update.mjs archive manifest private-key public-key vX.Y.Z [package-directory app.asar]",
  );
const version = tag.slice(1);
const packageMeta = JSON.parse(await readFile("package.json", "utf8"));
if (packageMeta.version !== version || path.basename(archive) !== "scenerywalker-portable-win-x64.zip")
  throw new Error("Release tag, version or archive name mismatch.");
const privateKey = createPrivateKey(await readFile(privateKeyPath));
const publicKey = createPublicKey(await readFile(publicKeyPath));
if (
  privateKey.asymmetricKeyType !== "ed25519" ||
  !createPublicKey(privateKey)
    .export({ type: "spki", format: "der" })
    .equals(publicKey.export({ type: "spki", format: "der" }))
)
  throw new Error("Release signing key does not match the pinned public key.");
async function fileInfo(filePath) {
  const bytes = (await stat(filePath)).size;
  if (!Number.isSafeInteger(bytes) || bytes <= 0 || bytes > 1024 ** 3) throw new Error("Invalid archive size.");
  const hash = createHash("sha256");
  for await (const chunk of createReadStream(filePath)) hash.update(chunk);
  return { file: path.basename(filePath), bytes, sha256: hash.digest("hex") };
}
// The small download: only the app, for installations whose Electron and bundled files are the same. The app
// compares with the same function, so it comes from the build.
let app;
if (packageDirectory && appArchive) {
  const { hashRuntime } = await import("../dist-electron/main/services/portable-update-install.js");
  app = { ...(await fileInfo(appArchive)), runtimeHash: await hashRuntime(path.resolve(packageDirectory)) };
}
const payload = Buffer.from(
  JSON.stringify({
    schemaVersion: 1,
    version,
    ...(await fileInfo(archive)),
    ...(app ? { app } : {}),
  }),
);
await writeFile(
  manifestPath,
  JSON.stringify({
    payload: payload.toString("base64"),
    signature: sign(null, payload, privateKey).toString("base64"),
  }),
  { flag: "wx" },
);
