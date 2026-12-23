import { useEffect, useState } from "react";
import { AUDIO_PROTECTION_RANGES, type AudioProtectionOptions, type VoiceModelStatus } from "../../shared/domain";
import { userErrorMessage } from "../user-error";

interface Props {
  value: AudioProtectionOptions;
  disabled?: boolean;
  stepLabel?: string;
  compact?: boolean;
  onChange(next: AudioProtectionOptions): void;
}

/** Keeps what is being typed, so "12" does not turn into the minimum after its first digit. */
function DecibelInput({
  label,
  value,
  range,
  disabled,
  onCommit,
}: {
  label: string;
  value: number;
  range: { min: number; max: number };
  disabled?: boolean;
  onCommit(next: number): void;
}) {
  const [draft, setDraft] = useState<string>();
  const commit = (next: number) => {
    if (next !== value) onCommit(next);
  };
  const finish = () => {
    if (draft === undefined) return;
    setDraft(undefined);
    const typed = Number(draft);
    if (draft.trim() && Number.isFinite(typed))
      commit(Math.max(range.min, Math.min(range.max, Math.round(typed * 2) / 2)));
  };
  return (
    <input
      aria-label={label}
      type="number"
      min={range.min}
      max={range.max}
      step="0.5"
      value={draft ?? value}
      disabled={disabled}
      onChange={(event) => {
        setDraft(event.target.value);
        const typed = Number(event.target.value);
        // Anything else waits for blur or Enter: it may be half of a longer number.
        if (typed >= range.min && typed <= range.max && Number.isInteger(typed * 2)) commit(typed);
      }}
      onBlur={finish}
      onKeyDown={(event) => {
        if (event.key === "Enter") finish();
      }}
    />
  );
}

const megabytes = (bytes: number) => Math.round(bytes / 1024 ** 2);

/** The choice between lowering the speech band and lowering only the voice, with the download of the model it needs. */
function VoiceMethod({ ai, disabled, onChange }: { ai: boolean; disabled: boolean; onChange(ai: boolean): void }) {
  const [model, setModel] = useState<VoiceModelStatus>();
  const [error, setError] = useState("");
  const downloading = model?.state === "DOWNLOADING";
  const load = (request?: Promise<VoiceModelStatus>) =>
    request?.then(
      (next) => {
        setModel(next);
        setError(next.error ? userErrorMessage(next.error) : "");
      },
      (reason: unknown) => setError(userErrorMessage(reason)),
    );
  useEffect(() => {
    // Again after a render: it may have found the model damaged and removed it.
    void load(window.sourceApp?.getVoiceModelStatus?.());
  }, [disabled]);
  useEffect(() => {
    if (!downloading) return;
    const timer = setInterval(() => void load(window.sourceApp.getVoiceModelStatus?.()), 500);
    return () => clearInterval(timer);
  }, [downloading]);
  const ready = model?.state === "READY";
  return (
    <div className="voice-method" role="radiogroup" aria-label="壓低人聲的方式">
      <label>
        <input type="radio" name="voice-method" checked={!ai} disabled={disabled} onChange={() => onChange(false)} />
        一般：壓低整個人聲頻段，不需要下載
      </label>
      <label>
        <input
          type="radio"
          name="voice-method"
          checked={ai}
          disabled={disabled || (!ready && !ai)}
          onChange={() => onChange(true)}
        />
        AI 降低人聲：只降低人聲，環境聲保留較多，輸出會久一點
      </label>
      {model?.state === "UNSUPPORTED" && <small>這個版本沒有附上 AI 降低人聲的執行元件。</small>}
      {(model?.state === "NOT_INSTALLED" || downloading) && (
        <small>
          第一次使用要先下載模型（{megabytes(model.totalBytes)} MB，Hugging Face 上的
          Spleeter）。聲音只在這台電腦處理，不會上傳。{" "}
          <button
            type="button"
            className="secondary-button"
            disabled={downloading}
            onClick={() => void load(window.sourceApp.installVoiceModel?.())}
          >
            {downloading ? `下載中 ${megabytes(model.receivedBytes)}／${megabytes(model.totalBytes)} MB` : "下載模型"}
          </button>
        </small>
      )}
      {error && (
        <small className="inline-error" role="alert">
          {error}
        </small>
      )}
    </div>
  );
}

export function AudioProtectionSettings({ value, disabled = false, stepLabel, compact = false, onChange }: Props) {
  const update = (patch: Partial<AudioProtectionOptions>) => onChange({ ...value, ...patch });
  const ai = value.aiVoiceSeparation === true;
  return (
    <section className={`setting-block audio-protection-setting ${compact ? "is-compact" : ""}`}>
      <div>
        {stepLabel && <span className="setting-step">{stepLabel}</span>}
        <div>
          <h3>人聲／突發聲音保護</h3>
          <p>
            {ai
              ? "用這台電腦上的 AI 模型分離出人聲，只降低人聲，再以 Limiter 防止爆音。人聲會變小聲，不保證完全消除。"
              : "在本機偵測 1–4 kHz 的說話聲與突然的大聲，出現時平滑壓低人聲頻段（約 180 Hz–8 kHz），再以 Limiter 防止爆音。只會變小聲，不會消除人聲。"}
          </p>
        </div>
      </div>
      <label className="subtitle-burn-toggle">
        <input
          aria-label="這次 MP4 啟用人聲與突發聲音保護"
          type="checkbox"
          checked={value.enabled}
          disabled={disabled}
          onChange={(event) => update({ enabled: event.target.checked })}
        />
        <span>
          <strong>自動壓低近身人聲、尖叫、哭鬧與刺耳笑聲（預設勾選）</strong>
          <small>只改新輸出檔的混音；來源音軌與手動音量區段完全不改寫。</small>
        </span>
      </label>
      <fieldset className="audio-protection-controls" disabled={disabled || !value.enabled}>
        <legend>自動化與保留策略</legend>
        <label>
          <input
            aria-label="自動建立人聲壓低包絡線"
            type="checkbox"
            checked={value.autoDuckVoiceAndSuddenSounds}
            onChange={(event) => update({ autoDuckVoiceAndSuddenSounds: event.target.checked })}
          />
          自動壓低人聲
        </label>
        <VoiceMethod
          ai={ai}
          disabled={disabled || !value.enabled || !value.autoDuckVoiceAndSuddenSounds}
          onChange={(next) => update({ aiVoiceSeparation: next ? true : undefined })}
        />
        <label>
          <input
            aria-label="保留遠處人群與市集氛圍"
            type="checkbox"
            checked={value.preserveDistantCrowdAmbience}
            disabled={ai}
            onChange={(event) => update({ preserveDistantCrowdAmbience: event.target.checked })}
          />
          保留遠處人群嗡嗡聲／市集叫賣氛圍（壓得比較少）
        </label>
        <label>
          <input
            aria-label="保留與畫面相符的自然聲"
            type="checkbox"
            checked={value.preserveSceneMatchedSounds}
            disabled={ai}
            onChange={(event) => update({ preserveSceneMatchedSounds: event.target.checked })}
          />
          保留腳步、微弱招呼等與畫面相符的自然聲（較柔和起落）
        </label>
        <label>
          <input
            aria-label="啟用一到四千赫茲等化器"
            type="checkbox"
            checked={value.eqEnabled}
            onChange={(event) => update({ eqEnabled: event.target.checked })}
          />
          EQ 全程衰減約 1–4 kHz，讓話語較不清楚
        </label>
        <div className="audio-protection-values">
          <label>
            最大自動壓低
            <DecibelInput
              label="人聲最大壓低分貝"
              value={value.maxDuckingDb}
              range={AUDIO_PROTECTION_RANGES.maxDuckingDb}
              onCommit={(maxDuckingDb) => update({ maxDuckingDb })}
            />
            <span>dB</span>
          </label>
          <label>
            EQ 衰減
            <DecibelInput
              label="人聲頻段等化器衰減分貝"
              value={value.eqReductionDb}
              range={AUDIO_PROTECTION_RANGES.eqReductionDb}
              disabled={!value.eqEnabled}
              onCommit={(eqReductionDb) => update({ eqReductionDb })}
            />
            <span>dB</span>
          </label>
          <label>
            Peak Ceiling
            <select
              aria-label="最大峰值上限"
              value={value.peakCeilingDb}
              onChange={(event) => update({ peakCeilingDb: Number(event.target.value) === -2 ? -2 : -1 })}
            >
              <option value={-1}>-1 dB</option>
              <option value={-2}>-2 dB</option>
            </select>
          </label>
        </div>
        <small>
          {ai
            ? "聲音只在這台電腦處理，不會上傳。AI 不會判斷談話內容是否私密，也可能漏掉部分人聲。完成後仍請播放人工複核。"
            : "這是純本機聲學偵測，不會上傳聲音，也不使用 AI；它能判斷清晰／強烈的人聲頻段與音量突變，但無法理解談話內容是否真的私密，也無法百分之百分辨笑聲、叫賣與其他同頻聲音。完成後仍請播放人工複核。"}
        </small>
        <small>
          AI 降低人聲不使用上面兩個「保留」選項；人聲壓低的量看「最大自動壓低」。只要環境聲、不要說話聲時，建議設 18–24
          dB。撞擊、喇叭等不是人聲的巨響不會壓低，像人聲的樂器偶爾會一起變小。
        </small>
        <small>
          一般方式的最大自動壓低可設 3–24 dB，EQ 可設 0.5–12
          dB，數字越大，人聲越小聲；說話本來就小聲時，降得比較少。還是太明顯時，先調到 12–18
          dB，再關閉「保留遠處人群」。影片原音裡同頻段的環境聲和音樂夠大聲時，沒有人說話也會一起變小；另外加的配樂和 180
          Hz 以下的低音不受自動壓低影響。編輯畫面的播放和 20 秒音效試聽不含這項處理，請用輸出檔確認。
        </small>
        <small>
          Enhanced Stereo 和 Virtual Surround 5.1
          會自動拉高整體音量，可能抵消大部分壓低效果；「保持原始多聲道」直接複製原音，不會套用這些設定。
        </small>
      </fieldset>
    </section>
  );
}
