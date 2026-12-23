import { useState, type CSSProperties } from "react";
import type {
  IntroSuggestion,
  MainStartCardOptions,
  MainStartCardTransition,
  MainStartCueSettings,
  SourceAsset,
} from "../../shared/domain";
import { formatDuration } from "../format";
import { Modal } from "../ui/Modal";
import { playMainStartCue } from "../film/start-cue";
import { StartCardPicture, useStartCardLayer } from "../film/StartCardPicture";
import {
  cleanMainStartLineFonts,
  DEFAULT_MAIN_START_CHINESE_FONT,
  DEFAULT_MAIN_START_ENGLISH_FONT,
  MAIN_START_CHINESE_FONTS,
  MAIN_START_ENGLISH_FONTS,
  MAIN_START_EXTRA_LINE_SIZE,
  MAIN_START_FONTS,
  MAIN_START_LINE_COUNT,
  MAIN_START_LINE_MAX_CHARS,
  startCardShrinkNotes,
} from "../../shared/main-start-card";

interface MainStartCardModalProps {
  value: MainStartCardOptions;
  cue: MainStartCueSettings;
  /** The clip that opens the main film; it is the background unless an intro clip is chosen. */
  mainBackground?: { assetId: string; fileName: string; inMs: number };
  introClips: IntroSuggestion[];
  assets: SourceAsset[];
  /** X / Esc: only closes; the explicit 不加片頭 button uses onCancel. */
  onDismiss: () => void;
  onCancel: () => void;
  onSave: (value: MainStartCardOptions, cue: MainStartCueSettings) => void;
}

const TRANSITIONS: Array<{ value: MainStartCardTransition; label: string; detail: string }> = [
  { value: "DISSOLVE", label: "柔和疊化", detail: "沿用沙丘前案，推薦" },
  { value: "FADE_BLACK", label: "淡至黑", detail: "較明確的章節分隔" },
  { value: "HARD_CUT", label: "直接切換", detail: "不重疊畫面與聲音" },
];

type LineFonts = NonNullable<MainStartCardOptions["lineFonts"]>[number];

const LINES = [
  { name: "第一行", text: "line1", size: "line1FontSize1080p", minimum: 36, maximum: 180, optional: false },
  { name: "第二行", text: "line2", size: "line2FontSize1080p", minimum: 30, maximum: 160, optional: false },
  { name: "第三行", text: "line3", size: "line3FontSize1080p", ...MAIN_START_EXTRA_LINE_SIZE, optional: true },
  { name: "第四行", text: "line4", size: "line4FontSize1080p", ...MAIN_START_EXTRA_LINE_SIZE, optional: true },
] as const;

/** Shows a font by its own letters. */
const fontSample = (id: keyof typeof MAIN_START_FONTS): CSSProperties => ({
  fontFamily: `"${MAIN_START_FONTS[id].family}", sans-serif`,
  fontWeight: MAIN_START_FONTS[id].bold ? 700 : 400,
});

/** A number that may be out of range while it is being typed; leaving the field brings it back into range. */
function NumberField({
  label,
  value,
  minimum,
  maximum,
  onChange,
}: {
  label: string;
  value: number;
  minimum: number;
  maximum: number;
  onChange: (value: number) => void;
}) {
  const [typed, setTyped] = useState<string>();
  return (
    <input
      type="number"
      aria-label={label}
      min={minimum}
      max={maximum}
      value={typed ?? value}
      onChange={(event) => {
        setTyped(event.target.value);
        const parsed = Math.round(Number(event.target.value));
        if (event.target.value && parsed >= minimum && parsed <= maximum) onChange(parsed);
      }}
      onBlur={() => {
        if (typed) onChange(Math.max(minimum, Math.min(maximum, Math.round(Number(typed)))));
        setTyped(undefined);
      }}
    />
  );
}

function FontSelect<Id extends keyof typeof MAIN_START_FONTS>({
  label,
  options,
  value,
  onChange,
}: {
  label: string;
  options: readonly Id[];
  value: Id;
  onChange: (value: Id) => void;
}) {
  return (
    <select
      aria-label={label}
      style={fontSample(value)}
      value={value}
      onChange={(event) => onChange(event.target.value as Id)}
    >
      {options.map((id) => (
        <option key={id} value={id} style={fontSample(id)}>
          {MAIN_START_FONTS[id].label}
        </option>
      ))}
    </select>
  );
}

export function MainStartCardModal({
  value,
  cue,
  mainBackground,
  introClips,
  assets,
  onDismiss,
  onCancel,
  onSave,
}: MainStartCardModalProps) {
  const [draft, setDraft] = useState<MainStartCardOptions>(() => ({
    ...value,
    backgroundIntroSegmentId: introClips.some((clip) => clip.id === value.backgroundIntroSegmentId)
      ? value.backgroundIntroSegmentId
      : undefined,
  }));
  const [cueDraft, setCueDraft] = useState(cue);
  const ready = Boolean(draft.line1.trim() && draft.line2.trim());
  const patch = (update: Partial<MainStartCardOptions>) => setDraft((current) => ({ ...current, ...update }));
  const selectedIntroIndex = introClips.findIndex((clip) => clip.id === draft.backgroundIntroSegmentId);
  const selectedIntro = selectedIntroIndex >= 0 ? introClips[selectedIntroIndex] : undefined;
  const selectedAsset = selectedIntro ? assets.find((asset) => asset.id === selectedIntro.assetId) : undefined;
  const background = selectedIntro ?? mainBackground;
  const backgroundAsset = assets.find((asset) => asset.id === background?.assetId);
  const layer = useStartCardLayer(draft);
  const notes = [...startCardShrinkNotes(draft), ...(layer.substituted ?? [])];
  const setFont = (index: number, font: LineFonts) =>
    patch({
      lineFonts: Array.from({ length: MAIN_START_LINE_COUNT }, (_, position) => ({
        ...draft.lineFonts?.[position],
        ...(position === index && font),
      })),
    });
  const save = () =>
    onSave(
      {
        ...draft,
        line1: draft.line1.trim(),
        line2: draft.line2.trim(),
        line3: draft.line3?.trim() || undefined,
        line4: draft.line4?.trim() || undefined,
        lineFonts: cleanMainStartLineFonts(draft.lineFonts),
      },
      cueDraft,
    );
  const previewCue = () => {
    if (cueDraft.enabled) playMainStartCue(cueDraft.durationMs);
  };

  return (
    <Modal
      size="medium"
      className="main-start-card-modal"
      nested
      ariaLabel="正片開始提示頁設定"
      title="設定「正片即將開始」提示頁"
      onClose={onDismiss}
      onEscape={onDismiss}
      footer={
        <>
          <button className="btn btn--secondary btn--md" type="button" onClick={onCancel}>
            不加片頭
          </button>
          <button className="btn btn--primary btn--md" type="button" disabled={!ready} onClick={save}>
            儲存提示頁設定
          </button>
        </>
      }
    >
      <div className="main-start-card-body">
        <div className="main-start-card-side">
          <div className="main-start-card-preview" role="group" aria-label="16 比 9 提示頁預覽">
            <StartCardPicture
              card={draft}
              layer={layer}
              background={backgroundAsset}
              backgroundMs={background?.inMs ?? 0}
            />
          </div>
          {!ready && (
            <p className="inline-error" role="alert">
              第一行和第二行都要填寫，才可串連提示頁。
            </p>
          )}
          {layer.error && (
            <p className="inline-error" role="alert">
              文字預覽無法產生：{layer.error}
            </p>
          )}
          {notes.length > 0 && (
            <ul className="main-start-card-notes" role="status">
              {notes.map((note) => (
                <li key={note}>{note}</li>
              ))}
            </ul>
          )}
          <p className="main-start-card-source-note">
            文字和暗色遮罩與輸出相同。背景在這裡是靜止畫面；輸出時會播放原始片段，並套用專案的色彩。
            {backgroundAsset?.mediaInfo?.isPortrait && "直式素材的兩側，輸出時會補上模糊背景。"}
          </p>
        </div>

        <div className="main-start-card-form">
          <fieldset className="main-start-background-source">
            <legend>背景來源</legend>
            <label>
              <span>從正片或片頭精選片段挑選</span>
              <select
                aria-label="提示頁背景來源"
                value={draft.backgroundIntroSegmentId ?? ""}
                onChange={(event) => patch({ backgroundIntroSegmentId: event.target.value || undefined })}
              >
                <option value="">正片第一個片段 · {mainBackground?.fileName ?? "正片開場"}</option>
                {introClips.map((clip, index) => (
                  <option key={clip.id} value={clip.id}>
                    片頭第 {index + 1} 段 · {clip.fileName} · {formatDuration(clip.inMs)}–{formatDuration(clip.outMs)}
                  </option>
                ))}
              </select>
            </label>
            {selectedIntro && (
              <small>
                已選片頭第 {selectedIntroIndex + 1} 段 ·{" "}
                {selectedAsset?.kind === "IMAGE"
                  ? "原始照片"
                  : `原始影片 ${formatDuration(selectedIntro.inMs)}–${formatDuration(selectedIntro.outMs)}`}
              </small>
            )}
          </fieldset>
          <fieldset>
            <legend>顯示時間（3–7 秒）</legend>
            <div className="main-start-duration-options">
              {[3, 4, 5, 6, 7].map((seconds) => (
                <button
                  key={seconds}
                  type="button"
                  aria-pressed={draft.durationSeconds === seconds}
                  className={draft.durationSeconds === seconds ? "is-selected" : ""}
                  onClick={() => patch({ durationSeconds: seconds })}
                >
                  {seconds} 秒
                </button>
              ))}
            </div>
          </fieldset>
          {LINES.map((line, index) => (
            <fieldset key={line.text} className="main-start-line" aria-label={line.name}>
              <label className="main-start-line__text">
                {line.name}文字{line.optional && "（可留空）"}
                <input
                  maxLength={MAIN_START_LINE_MAX_CHARS}
                  value={draft[line.text] ?? ""}
                  onChange={(event) => patch({ [line.text]: event.target.value.replace(/[\r\n]+/g, " ") })}
                />
              </label>
              <label>
                <span>大小</span>
                <NumberField
                  label={`${line.name}大小`}
                  minimum={line.minimum}
                  maximum={line.maximum}
                  value={draft[line.size] ?? MAIN_START_EXTRA_LINE_SIZE.fallback}
                  onChange={(size) => patch({ [line.size]: size })}
                />
              </label>
              <label>
                <span>中文字型</span>
                <FontSelect
                  label={`${line.name}中文字型`}
                  options={MAIN_START_CHINESE_FONTS}
                  value={draft.lineFonts?.[index]?.chinese ?? DEFAULT_MAIN_START_CHINESE_FONT}
                  onChange={(chinese) => setFont(index, { chinese })}
                />
              </label>
              <label>
                <span>英文字型</span>
                <FontSelect
                  label={`${line.name}英文字型`}
                  options={MAIN_START_ENGLISH_FONTS}
                  value={draft.lineFonts?.[index]?.english ?? DEFAULT_MAIN_START_ENGLISH_FONT}
                  onChange={(english) => setFont(index, { english })}
                />
              </label>
            </fieldset>
          ))}
          <div className="main-start-card-numbers">
            <label>
              <span>行距（1080p 的 px）</span>
              <NumberField
                label="行距"
                minimum={50}
                maximum={240}
                value={draft.lineGap1080p}
                onChange={(lineGap1080p) => patch({ lineGap1080p })}
              />
            </label>
            <label>
              <span>暗色遮罩（%）</span>
              <NumberField
                label="暗色遮罩"
                minimum={30}
                maximum={85}
                value={draft.overlayOpacityPercent}
                onChange={(overlayOpacityPercent) => patch({ overlayOpacityPercent })}
              />
            </label>
          </div>
          <fieldset>
            <legend>提示頁前後轉場</legend>
            <div className="main-start-transition-options">
              {TRANSITIONS.map((item) => (
                <button
                  key={item.value}
                  type="button"
                  aria-pressed={draft.transitionStyle === item.value}
                  className={draft.transitionStyle === item.value ? "is-selected" : ""}
                  onClick={() => patch({ transitionStyle: item.value })}
                >
                  <strong>{item.label}</strong>
                  <small>{item.detail}</small>
                </button>
              ))}
            </div>
          </fieldset>
          <fieldset className="main-start-cue-settings">
            <legend>正片 Audio</legend>
            <label>
              <input
                type="checkbox"
                checked={cueDraft.enabled}
                onChange={(event) => setCueDraft((current) => ({ ...current, enabled: event.target.checked }))}
              />
              SFX · 正片開始提示音
            </label>
            <label>
              <span>長度</span>
              <input
                aria-label="正片開始提示音長度（秒）"
                type="number"
                min="0.1"
                max="3"
                step="0.05"
                value={(cueDraft.durationMs / 1000).toFixed(2)}
                disabled={!cueDraft.enabled}
                onChange={(event) =>
                  setCueDraft((current) => ({
                    ...current,
                    durationMs: Math.max(100, Math.min(3_000, Math.round(Number(event.target.value) * 1000))),
                  }))
                }
              />
              秒
            </label>
            <small>這是正片 SFX，不歸類為片頭。以合成雙音提示，不使用品牌音效或外部授權素材。</small>
            <button
              type="button"
              className="btn btn--secondary btn--sm"
              disabled={!cueDraft.enabled}
              onClick={previewCue}
            >
              ▶ 試聽 SFX
            </button>
          </fieldset>
        </div>
      </div>
    </Modal>
  );
}
