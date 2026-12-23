import type { InsertionAudioPlan, MainStartCueSettings } from "../../../shared/domain";
import { usePhotoSound } from "../../film/sound-urls";
import { formatDuration } from "../../format";
import type { RenderItem } from "./render-plan";

export interface RenderOrderAsideProps {
  renderItems: RenderItem[];
  isIntro: boolean;
  isClip: boolean;
  introDurationWarningCount: number;
  isMain: boolean;
  prependIntro: boolean;
  introSegmentMaxDurationMs: number;
  insertionAudioPlan: InsertionAudioPlan | undefined;
  mainStartCue: MainStartCueSettings;
  totalEstimatedDurationMs: number | undefined;
}

export function RenderOrderAside({
  renderItems,
  isIntro,
  isClip,
  introDurationWarningCount,
  isMain,
  prependIntro,
  introSegmentMaxDurationMs,
  insertionAudioPlan,
  mainStartCue,
  totalEstimatedDurationMs,
}: RenderOrderAsideProps) {
  const photoSound = usePhotoSound();
  return (
    <aside className="concat-order">
      <span className="eyebrow">目前排序</span>
      <h3>{renderItems.length} 個片段</h3>
      <p>
        {isIntro
          ? "輸出依照精彩建議頁目前的片段順序與 IN／OUT。"
          : isClip
            ? "輸出這一個固定來源時間段，並套用重疊於此時間內的局部放大設定。"
            : "輸出依照目前素材順序、影片 IN／OUT 與每張照片設定的 3–7 秒顯示時間。"}
      </p>
      {introDurationWarningCount > 0 && (isIntro || (isMain && prependIntro)) && (
        <p className="inline-notice" role="status">
          有 {introDurationWarningCount} 段超過建議的 {formatDuration(introSegmentMaxDurationMs)}
          ；這次輸出仍會完整保留所選 IN／OUT，不會截短。
        </p>
      )}
      <ol>
        {renderItems.map((item, index) => (
          <li key={item.key}>
            <span>{String(index + 1).padStart(2, "0")}</span>
            <div>
              <strong title={item.fileName}>{item.fileName}</strong>
              <small>
                {item.section === "INTRO" && !isIntro ? "片頭 · " : ""}
                {formatDuration(item.inMs)} → {formatDuration(item.outMs)}
              </small>
            </div>
          </li>
        ))}
      </ol>
      {insertionAudioPlan && insertionAudioPlan.items.length > 0 && (
        <section className="insertion-audio-review" aria-label="插入素材音訊確認">
          <h4>片頭 Audio／正片 Audio</h4>
          <p>
            以下直接讀取與 Final FFmpeg 相同的 Audio
            Plan；時間已包含目前轉場重疊。配音目前無獨立音軌，開關只作為未來配音 gate，不會改變素材原音。
          </p>
          {(["INTRO", "MAIN"] as const).map((scope) => {
            const scoped = insertionAudioPlan.items.filter((item) => item.scope === scope);
            if (!scoped.length && scope === "INTRO") return null;
            return (
              <section
                className="audio-scope-summary"
                key={scope}
                aria-label={scope === "INTRO" ? "片頭 Audio" : "正片 Audio"}
              >
                <h5>{scope === "INTRO" ? "片頭 Audio" : "正片 Audio"}</h5>
                {scope === "MAIN" && prependIntro && (
                  <p>
                    正片開始提示音：
                    {mainStartCue.enabled ? `開啟 · ${(mainStartCue.durationMs / 1000).toFixed(2)} 秒` : "關閉"}
                  </p>
                )}
                <div className="insertion-audio-review-table" role="table">
                  {scoped.map((item, index) => (
                    <article key={`${item.scope}:${item.instanceId}`} role="row">
                      <strong>
                        {index + 1}. {item.fileName}
                      </strong>
                      <small>
                        {item.scope === "INTRO" ? "片頭" : "正片安插"} · {item.kind === "IMAGE" ? "照片" : "影片"}
                      </small>
                      <span>
                        開始 {formatDuration(item.timelineStartMs)} · 長度 {formatDuration(item.durationMs)}
                      </span>
                      <span>
                        原音 {item.gates.original ? "✓" : "–"}　配音 {item.gates.voice ? "✓" : "–"}　BGM{" "}
                        {item.gates.bgm ? "✓" : "–"}　SFX {item.gates.sfx ? "✓" : "–"}
                      </span>
                      <span>原始音軌：{item.hasSourceAudio ? "有" : "無"}</span>
                      <span>
                        SFX：
                        {!item.sfxEnabled
                          ? "關閉"
                          : photoSound?.kind === "NONE"
                            ? "找不到音效檔，沒有聲音"
                            : `${photoSound?.name ?? item.sfxName} · ${item.sfxVolumePercent}%${item.sfxDelayMs ? ` · 延後 ${(item.sfxDelayMs / 1000).toFixed(2)} 秒` : ""}`}
                      </span>
                      <span>
                        BGM：
                        {item.bgmEnabled
                          ? `#${item.bgmTrackIndex} ${item.bgmTrackName} · ${formatDuration(item.bgmTimelineStartMs)}–${formatDuration(item.bgmTimelineEndMs)} · 播放 ${formatDuration(item.bgmPlayDurationMs)} · ${item.bgmVolumePercent}% · ${item.continuousWithPrevious ? "延續前一素材" : "新範圍"}${item.usesLoop ? " · Loop" : ""}`
                          : "不使用"}
                      </span>
                    </article>
                  ))}
                </div>
              </section>
            );
          })}
          {insertionAudioPlan.bgmRanges.length > 0 && (
            <div className="insertion-bgm-ranges">
              <strong>合併後的連續 BGM Range</strong>
              {insertionAudioPlan.bgmRanges.map((range) => (
                <small key={range.id}>
                  BGM #{range.bgmTrackIndex}｜開始 {formatDuration(range.timelineStartMs)}｜長度{" "}
                  {formatDuration(range.durationMs)}｜{range.memberInstanceIds.length} 個連續素材｜
                  {range.usesLoop
                    ? range.loopStrategy === "CROSSFADE"
                      ? `交叉淡化循環 ${range.loopCrossfadeMs} ms`
                      : `有界接點平滑循環 ${range.loopCrossfadeMs} ms`
                    : "單次播放"}
                  ｜ 淡入／淡出 {range.fadeInMs}/{range.fadeOutMs} ms
                </small>
              ))}
            </div>
          )}
          {insertionAudioPlan.warnings.map((warning) => (
            <small className="inline-error" key={warning}>
              {warning}
            </small>
          ))}
        </section>
      )}
      {totalEstimatedDurationMs !== undefined && (
        <div className="estimate-line">
          <span>預估串連片長</span>
          <strong>{formatDuration(totalEstimatedDurationMs)}</strong>
        </div>
      )}
      <div className="readonly-note">
        <span>●</span>
        <div>
          <strong>來源唯讀</strong>
          <small>不改寫、不移動、不刪除來源</small>
        </div>
      </div>
      {!isClip && (
        <div className="readonly-note">
          <span>♫</span>
          <div>
            <strong>混音保護</strong>
            <small>片段原音＋BGM 分離控制；預設另套用人聲包絡線、Compressor 與 -1 dB Peak Ceiling</small>
          </div>
        </div>
      )}
    </aside>
  );
}
