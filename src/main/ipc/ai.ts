import type {
  AiAccountSaveInput,
  AiStoryContext,
  GeminiReviewSettingsUpdate,
  TranslationSettingsUpdate,
  VoiceInputRequest,
} from "../../shared/domain";
import type { AiModelCatalogService } from "../services/ai-model-catalog";
import type { AiSettingsStore } from "../services/ai-settings";
import type { AiStoryAnalysisService } from "../services/ai-story-analysis";
import type { ProjectStore } from "../services/project-store";
import type { SubtitleTranslationService } from "../services/subtitle-translation";
import type { TranslationSettingsStore } from "../services/translation-settings";
import type { TypedIpcMain } from "./typed";

/** Resolves the API key and model for an AI provider (throws a Traditional Chinese error when not configured). */
export type AiRuntimeResolver = (provider: "OPENAI" | "GEMINI", accountId?: string) => { key: string; model: string };

export interface AiIpcDeps {
  ipcMain: TypedIpcMain;
  store: ProjectStore;
  aiSettings: AiSettingsStore;
  aiStory: AiStoryAnalysisService;
  aiModels: AiModelCatalogService;
  aiRuntime: AiRuntimeResolver;
  translationSettings: TranslationSettingsStore;
  subtitleTranslation: SubtitleTranslationService;
}

export interface AiIpcStatus {
  hasActiveVoiceInput: () => boolean;
}

/** AI account/model settings, translation settings, voice input and the AI story context. */
export function registerAiIpc(deps: AiIpcDeps): AiIpcStatus {
  const { ipcMain, store, aiSettings, aiStory, aiModels, aiRuntime, translationSettings, subtitleTranslation } = deps;

  ipcMain.handle("ai:models:refresh", (_event, provider: "OPENAI" | "GEMINI", accountId?: string) => {
    if (provider !== "OPENAI" && provider !== "GEMINI") throw new Error("模型服務無效。");
    const runtime = aiRuntime(provider, accountId);
    return aiModels.refresh(provider, runtime.key, runtime.model);
  });
  ipcMain.handle(
    "ai:vision:test",
    async (_event, provider: "OPENAI" | "GEMINI", accountId?: string, modelId?: string) => {
      if (provider !== "OPENAI" && provider !== "GEMINI") throw new Error("模型服務無效。");
      const runtime = aiRuntime(provider, accountId);
      if (modelId && !/^[a-zA-Z0-9][a-zA-Z0-9._:-]{1,150}$/.test(modelId)) throw new Error("模型名稱格式無效。");
      return aiModels.test(provider, runtime.key, modelId ?? runtime.model);
    },
  );
  let voiceInputController: AbortController | undefined;
  ipcMain.handle("ai:get-settings", () => aiSettings.getSnapshot());
  ipcMain.handle("ai:save-account", (_event, input: AiAccountSaveInput) => aiSettings.saveAccount(input));
  ipcMain.handle("ai:save-gemini-review", (_event, input: GeminiReviewSettingsUpdate) =>
    aiSettings.saveGeminiReviewSettings(input),
  );
  ipcMain.handle("ai:set-active-account", (_event, accountId: string) => aiSettings.setActiveAccount(accountId));
  ipcMain.handle("ai:remove-account", (_event, accountId: string) => aiSettings.removeAccount(accountId));
  ipcMain.handle("ai:test-account", async (_event, accountId: string) => {
    const diagnostic = await aiStory.testAccount(accountId);
    const account = aiSettings.getSnapshot().accounts.find((item) => item.id === accountId);
    const usingCodex = diagnostic.providerLabel === "CODEX_CHATGPT";
    return {
      ok: true,
      accountId,
      providerLabel: usingCodex ? "Codex／ChatGPT 登入" : "OpenAI API",
      message: usingCodex
        ? "OpenAI API 目前不可用，但已確認這台電腦的 Codex／ChatGPT 登入可產生知識型字幕。語音辨識仍需可用的 OpenAI API。"
        : `完整測試成功：${account?.name ?? accountId} 的 Key、故事模型與語音模型都可實際呼叫。`,
      checks: diagnostic.checks,
      requestIds: diagnostic.requestIds,
    };
  });
  ipcMain.handle("translation:get-settings", () => translationSettings.snapshot());
  ipcMain.handle("translation:update-settings", (_event, update: TranslationSettingsUpdate) =>
    translationSettings.update(update),
  );
  ipcMain.handle("translation:test-google", async () => {
    await subtitleTranslation.testGoogle();
    return { ok: true, message: "Google Cloud Translation 實際翻譯測試成功；OpenAI 不可用時可安全切換為後援。" };
  });
  ipcMain.handleProject("ai:transcribe-voice-input", async (event, request: VoiceInputRequest) => {
    voiceInputController?.abort();
    const controller = new AbortController();
    voiceInputController = controller;
    const cancelIfRendererCloses = () => controller.abort();
    event.sender.once("destroyed", cancelIfRendererCloses);
    try {
      return await aiStory.transcribeVoiceInput(request, controller.signal);
    } finally {
      event.sender.removeListener("destroyed", cancelIfRendererCloses);
      if (voiceInputController === controller) voiceInputController = undefined;
    }
  });
  ipcMain.handleProject("project:set-ai-story-context", (_event, context: AiStoryContext) =>
    store.setAiStoryContext(context),
  );
  return { hasActiveVoiceInput: () => Boolean(voiceInputController) };
}
