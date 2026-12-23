import { useEffect, useRef, useState } from "react";
import type { KeyboardEvent as ReactKeyboardEvent, PointerEvent as ReactPointerEvent } from "react";
import type { IntroSuggestion, ShortsFraming, SourceAsset } from "../../shared/domain";
import {
  DEFAULT_SHORTS_FRAMING,
  dragShortsFrame,
  keepUnseenCentre,
  resizeShortsFrame,
  shortsCropRect,
  type ShortsCropRect,
  type ShortsFrameHandle,
} from "../../shared/shorts-framing";
import { userErrorMessage } from "../user-error";

interface Props {
  asset?: SourceAsset;
  /** The part of the clip that goes into the Shorts; the still is taken from it. */
  range?: Pick<IntroSuggestion, "inMs" | "outMs">;
  value: ShortsFraming;
  disabled?: boolean;
  /** Every step of a drag. */
  onChange(next: ShortsFraming): void;
  /** Once per finished change: each one is saved and becomes an undo step. */
  onCommit(next: ShortsFraming): void;
}

const ARROWS: Record<string, [number, number]> = {
  ArrowLeft: [-1, 0],
  ArrowRight: [1, 0],
  ArrowUp: [0, -1],
  ArrowDown: [0, 1],
};

const percent = (part: number, whole: number) => `${(part / whole) * 100}%`;

/** 9:16 frame with four draggable corners over a still of one clip; the same frame is used for the whole Shorts. */
export function ShortsCropFrame({ asset, range, value, disabled, onChange, onCommit }: Props) {
  const [imageUrl, setImageUrl] = useState<string>();
  const [natural, setNatural] = useState<{ width: number; height: number }>();
  const [loadError, setLoadError] = useState<string>();
  const stageRef = useRef<HTMLDivElement>(null);
  const dragRef = useRef<
    { handle: ShortsFrameHandle; start: ShortsCropRect; pointerX: number; pointerY: number } | undefined
  >(undefined);
  const latestRef = useRef(value);
  latestRef.current = value;
  const uncommittedRef = useRef(false);

  useEffect(() => {
    let active = true;
    setImageUrl(undefined);
    setNatural(undefined);
    setLoadError(undefined);
    if (!asset) return;
    const still =
      asset.kind === "IMAGE"
        ? window.sourceApp.ensurePreview?.(asset.id, "IMAGE_PREVIEW")
        : range && window.sourceApp.ensureIntroThumbnail
          ? window.sourceApp.ensureIntroThumbnail(asset.id, range.inMs, range.outMs)
          : window.sourceApp.ensurePreview?.(asset.id, "THUMBNAIL");
    void still
      ?.then((result) => {
        if (active) setImageUrl(result.url);
      })
      .catch((reason: unknown) => {
        if (active) setLoadError(userErrorMessage(reason));
      });
    return () => {
      active = false;
    };
  }, [asset?.id, asset?.previewCacheKey, range?.inMs, range?.outMs]);

  const cropMode = value.mode === "CROP";
  const displayWidth = asset?.mediaInfo?.displayWidth ?? 0;
  const displayHeight = asset?.mediaInfo?.displayHeight ?? 0;
  const size =
    natural ?? (displayWidth > 0 && displayHeight > 0 ? { width: displayWidth, height: displayHeight } : undefined);
  const rect = size && imageUrl ? shortsCropRect(value, size.width, size.height) : undefined;

  const change = (next: ShortsFraming) => {
    latestRef.current = next;
    uncommittedRef.current = true;
    onChange(next);
  };
  /** A drag or key on this clip. */
  const adjust = (wanted: ShortsFraming) => {
    const saved = latestRef.current;
    const next = size ? keepUnseenCentre(wanted, saved, size.width, size.height) : wanted;
    if (
      next.centerXPercent !== saved.centerXPercent ||
      next.centerYPercent !== saved.centerYPercent ||
      next.sizePercent !== saved.sizePercent
    )
      change(next);
  };
  const commit = () => {
    if (!uncommittedRef.current) return;
    uncommittedRef.current = false;
    onCommit(latestRef.current);
  };
  const apply = (next: ShortsFraming) => {
    change(next);
    commit();
  };

  const beginDrag = (handle: ShortsFrameHandle) => (event: ReactPointerEvent<HTMLElement>) => {
    if (disabled || !rect || event.button > 0) return;
    event.stopPropagation();
    stageRef.current?.setPointerCapture?.(event.pointerId);
    dragRef.current = { handle, start: rect, pointerX: event.clientX, pointerY: event.clientY };
  };

  const onPointerMove = (event: ReactPointerEvent<HTMLDivElement>) => {
    const drag = dragRef.current;
    const box = stageRef.current?.getBoundingClientRect();
    if (!drag || !size || !box?.width || !box.height) return;
    const dx = ((event.clientX - drag.pointerX) / box.width) * size.width;
    const dy = ((event.clientY - drag.pointerY) / box.height) * size.height;
    if (dx || dy) adjust(dragShortsFrame(drag.start, drag.handle, dx, dy, size.width, size.height));
  };

  const endDrag = () => {
    if (!dragRef.current) return;
    dragRef.current = undefined;
    commit();
  };

  const onKeyDown = (event: ReactKeyboardEvent) => {
    if (disabled || !size || !rect || event.ctrlKey || event.altKey || event.metaKey) return;
    const arrow = ARROWS[event.key];
    const step = event.shiftKey ? 0.05 : 0.01;
    if (arrow)
      adjust(
        dragShortsFrame(
          rect,
          "move",
          arrow[0] * step * size.width,
          arrow[1] * step * size.height,
          size.width,
          size.height,
        ),
      );
    else if (event.key === "+" || event.key === "=") adjust(resizeShortsFrame(value, 2, size.width, size.height));
    else if (event.key === "-") adjust(resizeShortsFrame(value, -2, size.width, size.height));
    else return;
    event.preventDefault();
    event.stopPropagation();
  };

  return (
    <section className="shorts-crop" aria-label="Shorts 9:16 畫面範圍">
      <header>
        <h3>9:16 畫面範圍</h3>
        <div className="shorts-crop-modes" role="group" aria-label="Shorts 畫面模式">
          {(
            [
              ["FIT_BLUR", "完整畫面＋模糊背景"],
              ["CROP", "裁切成 9:16 滿版"],
            ] as const
          ).map(([mode, label]) => (
            <button
              key={mode}
              type="button"
              className={`btn btn--secondary btn--sm${value.mode === mode ? " is-selected" : ""}`}
              aria-pressed={value.mode === mode}
              disabled={disabled}
              onClick={() => value.mode !== mode && apply({ ...value, mode })}
            >
              {label}
            </button>
          ))}
          {cropMode && (
            <button
              type="button"
              className="btn btn--quiet btn--sm"
              disabled={disabled}
              onClick={() => apply({ ...DEFAULT_SHORTS_FRAMING, mode: "CROP" })}
            >
              重設置中
            </button>
          )}
        </div>
      </header>
      {loadError ? (
        <p className="inline-error">無法載入預覽畫面：{loadError}</p>
      ) : (
        asset && (
          <div className="shorts-crop-layout">
            <div
              ref={stageRef}
              className="shorts-crop-stage"
              onPointerMove={onPointerMove}
              onPointerUp={endDrag}
              onPointerCancel={endDrag}
            >
              {imageUrl && (
                <img
                  src={imageUrl}
                  alt={`${asset.fileName} 預覽`}
                  draggable={false}
                  onLoad={(event) => {
                    const { naturalWidth, naturalHeight } = event.currentTarget;
                    if (naturalWidth && naturalHeight) setNatural({ width: naturalWidth, height: naturalHeight });
                  }}
                  onError={() => setLoadError("畫面檔案無法讀取。")}
                />
              )}
              {cropMode && rect && size && (
                <div
                  className="shorts-crop-box"
                  role="group"
                  tabIndex={disabled ? -1 : 0}
                  aria-label="9:16 裁切框：拖曳或方向鍵移動，拖曳四角或加減鍵調整大小"
                  style={{
                    left: percent(rect.x, size.width),
                    top: percent(rect.y, size.height),
                    width: percent(rect.w, size.width),
                    height: percent(rect.h, size.height),
                  }}
                  onPointerDown={beginDrag("move")}
                  onKeyDown={onKeyDown}
                  onKeyUp={() => !dragRef.current && commit()}
                  onBlur={() => !dragRef.current && commit()}
                >
                  {(["nw", "ne", "sw", "se"] as const).map((handle) => (
                    <span
                      key={handle}
                      className={`shorts-crop-handle is-${handle}`}
                      aria-hidden="true"
                      onPointerDown={beginDrag(handle)}
                    />
                  ))}
                </div>
              )}
            </div>
            <figure className="shorts-crop-result" aria-label="Shorts 輸出畫面預覽">
              {imageUrl && cropMode && rect && size ? (
                <img
                  src={imageUrl}
                  alt=""
                  draggable={false}
                  style={{
                    width: percent(size.width, rect.w),
                    height: percent(size.height, rect.h),
                    left: `-${percent(rect.x, rect.w)}`,
                    top: `-${percent(rect.y, rect.h)}`,
                  }}
                />
              ) : (
                imageUrl && (
                  <>
                    <img className="is-blur-fill" src={imageUrl} alt="" draggable={false} />
                    <img className="is-fit" src={imageUrl} alt="" draggable={false} />
                  </>
                )
              )}
              <figcaption>輸出 9:16</figcaption>
            </figure>
          </div>
        )
      )}
      <p className="shorts-crop-hint">
        {cropMode
          ? "拖曳框內移動，拖曳四個角調整大小。同一個位置與比例會套用到所有片段；框越小，成品越不清晰。"
          : "每段都保留完整畫面，空白處以同一畫面的模糊背景補滿。"}
      </p>
    </section>
  );
}
