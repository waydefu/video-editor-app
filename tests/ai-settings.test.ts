import { mkdtemp, readFile, readdir, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { AiSettingsStore, DEFAULT_AI_ACCOUNT_ID, GEMINI_REVIEW_CREDENTIAL_ID } from "../src/main/services/ai-settings";

const roots: string[] = [];
const protector = {
  isAvailable: () => true,
  protect: (value: string) => Buffer.from(`protected:${value}`, "utf8").toString("base64"),
  unprotect: (value: string) =>
    Buffer.from(value, "base64")
      .toString("utf8")
      .replace(/^protected:/, ""),
};

async function root(): Promise<string> {
  const value = await mkdtemp(path.join(os.tmpdir(), "source-app-ai-settings-"));
  roots.push(value);
  return value;
}
afterEach(async () => {
  await Promise.all(roots.splice(0).map((item) => rm(item, { recursive: true, force: true })));
});

describe("AI settings", () => {
  it("encrypts API keys separately, restores profiles, and never writes plaintext", async () => {
    const dataRoot = await root();
    const store = new AiSettingsStore(dataRoot, protector);
    await store.initialize();
    const apiKey = "fixture-test-1234567890123456789012345";
    const saved = await store.saveAccount({
      name: "河內 API 帳號",
      provider: "OPENAI",
      visionModel: "gpt-5.6-terra",
      transcriptionModel: "gpt-4o-transcribe-diarize",
      apiKey,
      makeActive: true,
    });
    const account = saved.accounts.find((item) => item.name === "河內 API 帳號")!;
    expect(account.credentialStatus).toBe("SAVED_ENCRYPTED");
    expect(store.getRuntimeAccount(account.id).apiKey).toBe(apiKey);
    expect(await readFile(store.settingsPath, "utf8")).not.toContain(apiKey);
    expect(await readFile(store.credentialsPath, "utf8")).not.toContain(apiKey);
    expect((await readdir(path.dirname(store.settingsPath))).filter((name) => name.includes(".partial"))).toEqual([]);

    const restored = new AiSettingsStore(dataRoot, protector);
    await restored.initialize();
    expect(restored.getSnapshot().activeAccountId).toBe(account.id);
    expect(restored.getRuntimeAccount().apiKey).toBe(apiKey);
  });

  it("uses OPENAI_API_KEY only for the default profile and reports Codex fallback availability separately", async () => {
    const store = new AiSettingsStore(await root(), protector, "fixture-env-1234567890123456789012345", false);
    await store.initialize();
    expect(store.getSnapshot()).toMatchObject({
      activeAccountId: DEFAULT_AI_ACCOUNT_ID,
      codexLoginReusable: false,
      accounts: [{ credentialStatus: "ENVIRONMENT" }],
    });
    expect(store.getRuntimeAccount().apiKey).toContain("fixture-env");
    const other = await store.saveAccount({
      name: "沒有金鑰",
      provider: "OPENAI",
      visionModel: "gpt-5.6-luna",
      transcriptionModel: "gpt-4o-transcribe",
      makeActive: true,
    });
    await expect(async () => store.getRuntimeAccount(other.activeAccountId)).rejects.toThrow(/Codex／ChatGPT 登入/);
  });

  it("supports account switching and refuses plaintext storage when encryption is unavailable", async () => {
    const dataRoot = await root();
    const store = new AiSettingsStore(dataRoot, protector);
    await store.initialize();
    const first = await store.saveAccount({
      name: "A 帳號",
      provider: "OPENAI",
      visionModel: "gpt-5.6-terra",
      transcriptionModel: "whisper-1",
      apiKey: "test-key-a-123456789012345678901234",
    });
    const id = first.accounts.find((item) => item.name === "A 帳號")!.id;
    expect((await store.setActiveAccount(id)).activeAccountId).toBe(id);
    expect((await store.removeAccount(id)).activeAccountId).toBe(DEFAULT_AI_ACCOUNT_ID);
    const unsafe = new AiSettingsStore(await root(), {
      isAvailable: () => false,
      protect: () => "",
      unprotect: () => "",
    });
    await unsafe.initialize();
    await expect(
      unsafe.saveAccount({
        name: "拒絕明文",
        provider: "OPENAI",
        visionModel: "gpt-5.6-terra",
        transcriptionModel: "gpt-4o-transcribe",
        apiKey: "test-key-no-123456789012345678901234",
      }),
    ).rejects.toThrow(/拒絕保存/);
  });

  it("stores the optional Gemini publish reviewer separately and never exposes its key", async () => {
    const dataRoot = await root();
    const store = new AiSettingsStore(dataRoot, protector);
    await store.initialize();
    const apiKey = "fixture-gemini-review-1234567890123456";
    const saved = await store.saveGeminiReviewSettings({ enabled: true, model: "gemini-2.5-flash", apiKey });
    expect(saved.geminiReview).toMatchObject({
      enabled: true,
      model: "gemini-2.5-flash",
      credentialStatus: "SAVED_ENCRYPTED",
    });
    expect(store.getRuntimeGeminiReview()).toMatchObject({ enabled: true, model: "gemini-2.5-flash", apiKey });
    expect(await readFile(store.settingsPath, "utf8")).not.toContain(apiKey);
    expect(await readFile(store.credentialsPath, "utf8")).not.toContain(apiKey);
  });
});

it("does not allow an OpenAI account to share the reserved Gemini credential ID", async () => {
  const store = new AiSettingsStore(await root(), protector, "", false, "");
  await store.initialize();
  const secret = "fixture-openai-abcdefghijklmnop";
  await store.saveGeminiReviewSettings({ enabled: true, model: "auto" });
  await expect(
    store.saveAccount({
      id: GEMINI_REVIEW_CREDENTIAL_ID,
      name: "OpenAI",
      provider: "OPENAI",
      visionModel: "auto",
      transcriptionModel: "whisper-1",
      apiKey: secret,
    }),
  ).rejects.toThrow(/保留|無效/);
  expect(store.getRuntimeGeminiReview().apiKey).toBeUndefined();
});

it("discards an ambiguous legacy credential instead of routing it to the wrong AI provider", async () => {
  const dataRoot = await root();
  const original = new AiSettingsStore(dataRoot, protector, "", false, "");
  await original.initialize();
  const settings = JSON.parse(await readFile(original.settingsPath, "utf8"));
  settings.accounts.push({ ...settings.accounts[0], id: GEMINI_REVIEW_CREDENTIAL_ID });
  settings.geminiReview = { enabled: true, model: "auto" };
  const credential = "fixture-ambiguous-abcdefghijklmnop";
  await writeFile(original.settingsPath, JSON.stringify(settings));
  await writeFile(
    original.credentialsPath,
    JSON.stringify({
      schemaVersion: 1,
      encryptedKeys: { [GEMINI_REVIEW_CREDENTIAL_ID]: protector.protect(credential) },
    }),
  );
  const reopened = new AiSettingsStore(dataRoot, protector, "", false, "");
  await reopened.initialize();
  expect(reopened.getSnapshot().accounts.map((a) => a.id)).not.toContain(GEMINI_REVIEW_CREDENTIAL_ID);
  expect(reopened.getRuntimeGeminiReview().apiKey).toBeUndefined();
});

it("validates active account existence within the same write queue as removal", async () => {
  const store = new AiSettingsStore(await root(), protector);
  await store.initialize();
  await store.saveAccount({
    id: "added-account",
    name: "A",
    provider: "OPENAI",
    visionModel: "auto",
    transcriptionModel: "whisper-1",
  });
  const remove = store.removeAccount("added-account");
  const activate = store.setActiveAccount("added-account");
  await expect(activate).rejects.toThrow(/找不到/);
  await remove;
  expect(store.getSnapshot().activeAccountId).toBe(DEFAULT_AI_ACCOUNT_ID);
});

it("keeps a byte-for-byte copy of corrupt or incompatible settings and credentials before resetting them", async () => {
  const dataRoot = await root();
  const first = new AiSettingsStore(dataRoot, protector, "", false, "");
  await first.initialize();
  const corruptSettings = "{ not json";
  const incompatibleCredentials = JSON.stringify({ schemaVersion: 99, encryptedKeys: { a: "fake-key-for-test" } });
  await writeFile(first.settingsPath, corruptSettings);
  await writeFile(first.credentialsPath, incompatibleCredentials);
  const reopened = new AiSettingsStore(dataRoot, protector, "", false, "");
  await reopened.initialize();
  const files = await readdir(path.dirname(first.settingsPath));
  const settingsCopy = files.find((name) => name.startsWith("ai-providers.json.corrupt-"));
  const credentialsCopy = files.find((name) => name.startsWith("ai-credentials.encrypted.json.corrupt-"));
  expect(settingsCopy).toBeDefined();
  expect(credentialsCopy).toBeDefined();
  expect(await readFile(path.join(path.dirname(first.settingsPath), settingsCopy!), "utf8")).toBe(corruptSettings);
  expect(await readFile(path.join(path.dirname(first.settingsPath), credentialsCopy!), "utf8")).toBe(
    incompatibleCredentials,
  );
  expect(JSON.parse(await readFile(first.settingsPath, "utf8")).schemaVersion).toBe(1);
});
