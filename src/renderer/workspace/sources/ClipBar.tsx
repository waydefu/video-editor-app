import { useEffect, useRef, useState } from "react";
import { SplitSquareHorizontal } from "lucide-react";
import {
  DEFAULT_IMAGE_DURATION_MS,
  IMAGE_DURATION_CHOICES_SECONDS,
  type ProjectManifest,
  type SourceAsset,
} from "../../../shared/domain";
import { retainedDurationMs } from "../../../shared/editing-rules";
import { DualRange, moveEdge } from "../../components/ClipRangeControl";
import { formatMinuteSecondInput, parseMinuteSecondInput } from "../../format";
import { FrameAt } from "../../film/FrameAt";
import type { FilmClock } from "../../film/film-clock";
import { shortcutKey } from "../../film/shortcuts";
import { useProxyUrl } from "../../film/media-urls";
import {
  IconArrowLeft,
  IconArrowRight,
  IconChevronLeft,
  IconChevronRight,
  IconCopy,
  IconPanelRight,
  IconScissors,
  IconTrash,
  IconVolume,
} from "../../ui/icons";
import { userErrorMessage } from "../../user-error";
import type { ClipEditing } from "./useClipEditing";

const STEP_MS = 100;

/** Type a time like 1:05.3; Enter or leaving the field applies it, Esc puts the old value back. */
function EdgeTime({ label, valueMs, onCommit }: { label: string; valueMs: number; onCommit(valueMs: number): void }) {
  const shown = formatMinuteSecondInput(valueMs);
  const [text, setText] = useState(shown);
  useEffect(() => setText(shown), [shown]);
  const apply = () => {
    const typed = text.trim();
    // Plain seconds are fine too: "5" or "5.3".
    const parsed = /^\d+([.,]\d+)?$/.test(typed)
      ? Number(typed.replace(",", ".")) * 1000
      : parseMinuteSecondInput(typed);
    if (parsed === undefined) setText(shown);
    else if (text !== shown) {
      onCommit(parsed);
      // The clip decides what is possible; its new time then replaces this one.
      setText(shown);
    }
  };
  return (
    <input
      type="text"
      inputMode="decimal"
      aria-label={`${label}時間`}
      value={text}
      onChange={(event) => setText(event.target.value)}
      onFocus={(event) => event.target.select()}
      onBlur={apply}
      onKeyDown={(event) => {
        if (event.key === "Enter") apply();
        else if (event.key === "Escape") setText(shown);
      }}
    />
  );
}

interface ClipBarProps {
  asset: SourceAsset;
  editing: ClipEditing;
  clock: FilmClock;
  canMoveUp: boolean;
  canMoveDown: boolean;
  moreOpen: boolean;
  /** Playhead position inside this clip's source, when it is over this clip. */
  playheadSourceMs(): number | undefined;
  onToggleMore(): void;
  onMove(assetId: string, delta: -1 | 1): void;
  onRemove(asset: SourceAsset): void;
  onOpenVolume(asset: SourceAsset): void;
  onAssetUpdated(asset: SourceAsset): void;
  onCopied(project: ProjectManifest, assetId: string): void;
}

/** What people do most with a clip, always visible under the film. Everything else is behind 更多. */
export function ClipBar({
  asset,
  editing,
  clock,
  canMoveUp,
  canMoveDown,
  moreOpen,
  playheadSourceMs,
  onToggleMore,
  onMove,
  onRemove,
  onOpenVolume,
  onAssetUpdated,
  onCopied,
}: ClipBarProps) {
  const isVideo = asset.kind === "VIDEO";
  const { url } = useProxyUrl(isVideo ? asset : undefined);
  const [trimming, setTrimming] = useState(false);
  const [error, setError] = useState<string>();
  const [busy, setBusy] = useState(false);
  const { range } = editing;
  const durationMs = asset.mediaInfo?.durationMs;

  const segments = asset.volumeSegments ?? [];
  const whole = segments.length === 1 && range && segments[0].startMs <= range.inMs && segments[0].endMs >= range.outMs;
  const storedVolume = segments.length === 0 ? 100 : whole ? segments[0].volumePercent : undefined;
  const [volume, setVolume] = useState(storedVolume);
  useEffect(() => setVolume(storedVolume), [storedVolume]);

  const run = async (work: () => Promise<void>) => {
    setBusy(true);
    setError(undefined);
    try {
      await work();
    } catch (reason) {
      setError(userErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };
  const saveVolume = () => {
    if (volume === undefined || volume === storedVolume || !range) return;
    void run(async () => {
      const next =
        volume === 100
          ? []
          : [{ id: segments[0]?.id ?? "clip-volume", startMs: range.inMs, endMs: range.outMs, volumePercent: volume }];
      onAssetUpdated(await window.sourceApp.setVolumeSegments(asset.id, next));
    });
  };
  const copy = (splitAtMs?: number) =>
    run(async () => {
      const result = await window.sourceApp.copyTimelineAsset?.(asset.id, splitAtMs);
      if (result) onCopied(result.project, result.assetId);
    });
  const split = () => {
    const at = playheadSourceMs();
    if (at === undefined) setError("先把播放位置移到這個片段裡要切開的地方。");
    else void copy(at);
  };
  const setEdge = (edge: "IN" | "OUT", valueMs: number) => {
    if (!range || !durationMs || valueMs < 0) return;
    const value = Math.round(Math.max(0, Math.min(durationMs, valueMs)));
    const next = moveEdge(range, edge, value, STEP_MS);
    editing.updateRange(next, edge);
    void editing.commitRange(next);
  };
  const shortcuts = useRef<Record<string, () => void>>({});
  shortcuts.current = isVideo
    ? {
        s: split,
        "[": () => setEdge("IN", playheadSourceMs() ?? -1),
        "]": () => setEdge("OUT", playheadSourceMs() ?? -1),
      }
    : {};
  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      const action = shortcuts.current[shortcutKey(event) ?? ""];
      if (!action || event.repeat) return;
      event.preventDefault();
      action();
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);
  const edge = (kind: "IN" | "OUT", label: string, valueMs: number) => (
    <div className="clip-edge">
      <button
        className="clip-edge__frame"
        type="button"
        title={`${label}：按一下看這一格`}
        aria-label={`看「${label}」的畫面`}
        onClick={() => clock.showFrame({ assetId: asset.id, sourceMs: kind === "IN" ? valueMs : valueMs - STEP_MS })}
      >
        <FrameAt url={url} atMs={kind === "IN" ? valueMs : Math.max(0, valueMs - STEP_MS)} />
      </button>
      <div>
        <span>{label}</span>
        <div className="clip-edge__time">
          <button
            type="button"
            aria-label={`${label}往前 0.1 秒`}
            onClick={() => setEdge(kind, Math.max(0, valueMs - STEP_MS))}
          >
            <IconChevronLeft />
          </button>
          <EdgeTime label={label} valueMs={valueMs} onCommit={(value) => setEdge(kind, value)} />
          <button type="button" aria-label={`${label}往後 0.1 秒`} onClick={() => setEdge(kind, valueMs + STEP_MS)}>
            <IconChevronRight />
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="clip-bar" role="group" aria-label={`調整 ${asset.fileName}`}>
      {trimming && range && durationMs ? (
        <div className="clip-bar__trim">
          <DualRange
            durationMs={durationMs}
            range={range}
            minGap={STEP_MS}
            onChange={editing.updateRange}
            onCommit={(next) => void editing.commitRange(next)}
          />
        </div>
      ) : null}
      {(error || editing.error) && (
        <p className="clip-bar__error" role="alert">
          {error ?? editing.error}
        </p>
      )}
      {retainedDurationMs(asset) === 0 && asset.mainExclusionRanges?.length ? (
        <p className="clip-bar__notice is-warning">此素材有效範圍已全部排除，不參與正片輸出</p>
      ) : null}
      {editing.notice && !moreOpen && (
        <p className="clip-bar__notice" role="status">
          {editing.notice}
        </p>
      )}
      <div className="clip-bar__row">
        {isVideo ? (
          range && (
            <>
              {edge("IN", "從這裡開始", range.inMs)}
              {edge("OUT", "到這裡結束", range.outMs)}
              <button
                className={`clip-tool ${trimming ? "is-on" : ""}`}
                type="button"
                aria-pressed={trimming}
                title="拉兩個把手，剪掉開頭和結尾"
                onClick={() => setTrimming((value) => !value)}
              >
                <IconScissors />
                {trimming ? "完成" : "剪頭尾"}
              </button>
            </>
          )
        ) : (
          <div className="clip-bar__seconds" role="group" aria-label="照片顯示時間">
            {IMAGE_DURATION_CHOICES_SECONDS.map((seconds) => (
              <button
                key={seconds}
                type="button"
                aria-pressed={(asset.imageDurationMs ?? DEFAULT_IMAGE_DURATION_MS) === seconds * 1000}
                disabled={editing.imageDurationBusy}
                onClick={() => void editing.changeImageDuration(seconds * 1000)}
              >
                {seconds} 秒
              </button>
            ))}
          </div>
        )}
        <span className="clip-bar__gap" />
        {isVideo &&
          (volume === undefined ? (
            <button className="clip-tool" type="button" onClick={() => onOpenVolume(asset)}>
              <IconVolume />
              分段音量
            </button>
          ) : (
            <label className="clip-bar__volume">
              <span>音量 {volume}%</span>
              <input
                type="range"
                min={0}
                max={200}
                step={5}
                value={volume}
                onChange={(event) => setVolume(Number(event.target.value))}
                onPointerUp={saveVolume}
                onKeyUp={saveVolume}
                onBlur={saveVolume}
              />
            </label>
          ))}
        {isVideo && (
          <button
            className="clip-tool"
            type="button"
            disabled={busy}
            title="從播放位置把這段分成兩段（S）"
            onClick={split}
          >
            <SplitSquareHorizontal size={16} strokeWidth={1.5} aria-hidden="true" />
            分割
          </button>
        )}
        <button
          className="clip-tool"
          type="button"
          disabled={busy}
          title="在後面再放一段相同的片段，可以剪不同的地方"
          onClick={() => void copy()}
        >
          <IconCopy />
          再用一次
        </button>
        <button
          className="clip-tool"
          type="button"
          disabled={!canMoveUp}
          aria-label={`往前 ${asset.fileName}`}
          onClick={() => onMove(asset.id, -1)}
        >
          <IconArrowLeft />
          往前
        </button>
        <button
          className="clip-tool"
          type="button"
          disabled={!canMoveDown}
          aria-label={`往後 ${asset.fileName}`}
          onClick={() => onMove(asset.id, 1)}
        >
          <IconArrowRight />
          往後
        </button>
        <button
          className="clip-tool"
          type="button"
          title="只從影片移除，不會刪除原始檔"
          aria-label={`從正片移除 ${asset.fileName}`}
          onClick={() => onRemove(asset)}
        >
          <IconTrash />
          移除
        </button>
        <button
          className={`clip-tool ${moreOpen ? "is-on" : ""}`}
          type="button"
          aria-expanded={moreOpen}
          aria-controls="sw-inspector-pane"
          onClick={onToggleMore}
        >
          <IconPanelRight />
          更多
        </button>
      </div>
    </div>
  );
}
