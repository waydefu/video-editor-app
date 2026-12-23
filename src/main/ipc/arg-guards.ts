import type { IpcChannel } from "../../shared/ipc-contract";

/**
 * Cheap boundary checks for IPC arguments. They only verify the primitive shape of each argument (string, finite
 * number, boolean, object, array, enum) before a handler or service sees it. Handlers that already validate their
 * input deeper (provider, sort mode, preview variant, thumbnail format, job ids that map to a friendly message, ...)
 * are intentionally left out so their existing error messages are unchanged.
 */
interface ArgGuard {
  readonly label: string;
  readonly optional: boolean;
  readonly accepts: (value: unknown) => boolean;
}

const guard = (label: string, accepts: (value: unknown) => boolean): ArgGuard => ({ label, optional: false, accepts });
const text = guard("文字", (value) => typeof value === "string");
const finite = guard("數字", (value) => typeof value === "number" && Number.isFinite(value));
const flag = guard("布林值", (value) => typeof value === "boolean");
const record = guard("物件", (value) => typeof value === "object" && value !== null && !Array.isArray(value));
const list = guard("陣列", (value) => Array.isArray(value));
const optional = (inner: ArgGuard): ArgGuard => ({
  label: inner.label,
  optional: true,
  accepts: (value) => value === undefined || inner.accepts(value),
});
const oneOf = (...allowed: string[]): ArgGuard =>
  guard(`其中之一（${allowed.join("、")}）`, (value) => typeof value === "string" && allowed.includes(value));

const platform = oneOf("BILIBILI", "TIKTOK");

/** Argument guards by position. A channel missing from this table has no boundary check beyond its handler. */
export const IPC_ARG_GUARDS: Partial<Record<IpcChannel, readonly ArgGuard[]>> = {
  "preferences:update": [record],
  "agent-control:set-enabled": [flag],
  "remote-control:set-remember": [flag],
  "render-temp:validate": [text],
  "render-temp:set-locations": [list],
  "render-temp:reveal-registered": [text],
  "main:remove-asset": [text],
  "main:restore-asset": [text],
  "intro:set-segments": [list],
  "intro:set-target-duration": [finite],
  "intro:set-segment-max-duration": [finite],
  "project:set-color-settings": [record],
  "project:set-watermark-settings": [record],
  "project:set-shorts-framing": [record],
  "intro:remove-segment": [text],
  "intro:restore-segment": [text],
  "source:set-preview-range": [text, finite, finite],
  "source:set-image-duration": [text, finite],
  "source:set-photo-sound": [text, flag],
  "project:set-photo-sound-delay": [finite],
  "source:set-dub-with-bgm": [text, flag],
  "main:set-audio-gates": [text, record],
  "main:set-start-cue": [record],
  "main:preview-start-card": [record],
  "main:add-media-insertion": [text, text, finite, optional(record)],
  "main:update-media-insertion": [text, finite, record],
  "insertion-audio:set": [oneOf("INTRO", "MAIN"), text, record],
  "main:remove-media-insertion": [text],
  "main:move-media-insertion": [text, finite],
  "source:set-volume-segments": [text, list],
  "source:import-dropped": [list],
  "main:set-exclusion-ranges": [text, list],
  "main:set-zoom-segments": [text, list],
  "project:place-asset": [text, record],
  "project:move-asset": [text, finite],
  "project:copy-asset": [text, optional(finite)],
  "project:set-timeline-transition": [finite],
  "subtitle:force-re-review": [list],
  "source:metadata": [text],
  "source:relink": [optional(text)],
  "preview:ensure": [text],
  "preview:cancel": [text, text],
  "preview:ensure-clip": [text, finite, finite],
  "preview:cancel-clip": [text, finite, finite],
  "preview:ensure-intro-thumbnail": [text, finite, finite],
  "audio-preview:create": [record],
  "concat:choose-output": [text],
  "concat:prepare-output": [text],
  "concat:estimate": [record],
  "render-hardware:get": [optional(flag)],
  "concat:start": [record],
  "remote-control:prepare-render": [record],
  "concat:analyze-resume": [text],
  "concat:analyze-resume-storage": [text],
  "concat:execute-resume-storage-plan": [record],
  "concat:scan-remap-artifacts": [text],
  "render-temp:execute-artifact-actions": [record],
  "concat:discard-resume": [text],
  "concat:remap-resume": [record],
  "concat:resume": [text],
  "concat:reveal": [text],
  "concat:play": [text],
  "output-history:copy-path": [text],
  "output-history:remove-record": [text],
  "output-history:confirm-identity": [text],
  "intro:analyze": [list, finite, finite],
  "ai:save-account": [record],
  "ai:save-gemini-review": [record],
  "ai:set-active-account": [text],
  "ai:remove-account": [text],
  "ai:test-account": [text],
  "translation:update-settings": [record],
  "ai:transcribe-voice-input": [record],
  "project:set-ai-story-context": [record],
  "publish:set-assets": [record],
  "publish:generate": [record],
  "publish:thumbnail:render": [record],
  "external-player:update-settings": [record],
  "external-player:remove-custom": [text],
  "external-player:open": [text, oneOf("PROXY", "ORIGINAL")],
  "bgm:add-youtube-references": [list],
  "bgm:resolve-reference": [text, flag],
  "project:set-source-audio-volume": [finite],
  "bgm:update": [record],
  "bgm:remove": [text],
  "bgm:move": [text, finite],
  "bgm:play": [text],
  "bgm:reveal": [text],
  "bgm:copy-path": [text],
  "bgm:ai-suggest": [record],
  "bgm:open-suggestion": [text],
  "subtitle:set-cues": [list, optional(text)],
  "subtitle:visual-preflight": [record],
  "subtitle:workspace:save": [text, list],
  "subtitle:workspace:export": [text, text],
  "subtitle:workspace:frame": [text, finite],
  "subtitle:ai-check:start": [record],
  "subtitle:ai-check:action": [record],
  "subtitle:visual-job:start": [record],
  "subtitle:visual-cue:regenerate": [record],
  "subtitle:ai-generate": [record],
  "subtitle:material-analyze": [record],
  "subtitle:build-intro-preview": [optional(flag)],
  "subtitle:choose-output": [text],
  "subtitle:export": [text, optional(list)],
  "subtitle:save-ai-draft": [text, optional(list)],
  "youtube:update-settings": [record],
  "youtube:upload": [record],
  "youtube:retry-thumbnail": [text, text],
  "youtube:open-video": [text],
  "platform-upload:open": [text, platform],
  "platform-upload:open-portal": [platform],
};

/** Throws a Traditional Chinese error naming the first argument that does not have the expected shape. */
export function validateIpcArgs(channel: string, args: readonly unknown[]): void {
  const guards = IPC_ARG_GUARDS[channel as IpcChannel];
  if (!guards) return;
  guards.forEach((expected, index) => {
    if (!expected.accepts(args[index]))
      throw new Error(`IPC 參數無效：${channel} 的第 ${index + 1} 個參數必須是${expected.label}。`);
  });
}
