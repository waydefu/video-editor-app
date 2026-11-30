import { useCallback, useEffect, useRef, useState } from "react";
import { ExternalLink, Upload } from "lucide-react";
import type { BrowserUploadPlatform, PreviewOutputPurpose, PreviewOutputRecord } from "../../shared/domain";
import { formatBytes } from "../format";
import { userErrorMessage } from "../user-error";

export interface OutputLibraryState {
  outputs: PreviewOutputRecord[];
  loading: boolean;
  error?: string;
  refresh(): Promise<void>;
  setOutputs(outputs: PreviewOutputRecord[]): void;
  setError(error?: string): void;
}

export function useOutputLibrary(refreshKey = 0): OutputLibraryState {
  const [outputs, updateOutputs] = useState<PreviewOutputRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string>();
  const requestId = useRef(0);
  const setOutputs = useCallback((next: PreviewOutputRecord[]) => {
    requestId.current += 1;
    updateOutputs(next);
    setLoading(false);
  }, []);
  const refresh = useCallback(async () => {
    const id = ++requestId.current;
    setLoading(true);
    setError(undefined);
    try {
      const result = await window.sourceApp.getPreviewOutputHistory();
      if (id === requestId.current) updateOutputs(result.outputs);
    } catch (reason) {
      if (id === requestId.current) setError(userErrorMessage(reason));
    } finally {
      if (id === requestId.current) setLoading(false);
    }
  }, []);
  useEffect(() => {
    void refresh();
    return () => {
      requestId.current += 1;
    };
  }, [refresh, refreshKey]);
  return { outputs, loading, error, refresh, setOutputs, setError };
}

export function outputPurposeMatches(
  output: PreviewOutputRecord,
  purpose?: PreviewOutputPurpose | PreviewOutputPurpose[],
) {
  if (!purpose) return true;
  const allowed = Array.isArray(purpose) ? purpose : [purpose];
  return allowed.includes(output.purpose);
}

interface OutputRecordActionsProps {
  output: PreviewOutputRecord;
  onError?(message?: string): void;
  onCopySuccess?(): void;
  onYoutube?(): void;
  onYoutubeApi?(): void;
  onPlatform?(platform: BrowserUploadPlatform): Promise<void>;
  showPublish?: boolean;
}

/** One shared implementation of playback, reveal, copy and optional publish actions. */
export function OutputRecordActions({
  output,
  onError,
  onCopySuccess,
  onYoutube,
  onYoutubeApi,
  onPlatform,
  showPublish = false,
}: OutputRecordActionsProps) {
  const [busy, setBusy] = useState(false);
  const run = async (action: "PLAY" | "REVEAL" | "COPY" | BrowserUploadPlatform) => {
    setBusy(true);
    onError?.(undefined);
    try {
      if (action === "PLAY") await window.sourceApp.playConcatOutput(output.jobId);
      else if (action === "REVEAL") await window.sourceApp.revealConcatOutput(output.jobId);
      else if (action === "COPY") {
        await window.sourceApp.copyPreviewOutputPath(output.jobId);
        onCopySuccess?.();
      } else if (onPlatform) await onPlatform(action);
    } catch (reason) {
      onError?.(userErrorMessage(reason));
    } finally {
      setBusy(false);
    }
  };
  const disabled = !output.exists || busy;
  return (
    <div className="output-record-actions">
      <button className="btn btn--secondary btn--md" type="button" disabled={disabled} onClick={() => void run("PLAY")}>
        ▶ 播放
      </button>
      <button
        className="btn btn--secondary btn--md"
        type="button"
        disabled={disabled}
        onClick={() => void run("REVEAL")}
      >
        開啟位置
      </button>
      <button className="btn btn--secondary btn--md" type="button" disabled={disabled} onClick={() => void run("COPY")}>
        複製路徑
      </button>
      {showPublish && onYoutube && (
        <button className="btn btn--secondary btn--md" type="button" disabled={disabled} onClick={onYoutube}>
          <Upload size={16} strokeWidth={1.5} aria-hidden="true" /> 上傳 YouTube（Chrome）
        </button>
      )}
      {showPublish && onYoutubeApi && (
        <button className="btn btn--secondary btn--md" type="button" disabled={disabled} onClick={onYoutubeApi}>
          <Upload size={16} strokeWidth={1.5} aria-hidden="true" /> YouTube API
        </button>
      )}
      {showPublish && onPlatform && (
        <>
          <button
            className="btn btn--secondary btn--md"
            type="button"
            disabled={disabled}
            onClick={() => void run("BILIBILI")}
          >
            <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" /> BiliBili
          </button>
          <button
            className="btn btn--secondary btn--md"
            type="button"
            disabled={disabled}
            onClick={() => void run("TIKTOK")}
          >
            <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" /> TikTok
          </button>
        </>
      )}
    </div>
  );
}

interface Props {
  purpose?: PreviewOutputPurpose | PreviewOutputPurpose[];
  title: string;
  refreshKey?: number;
  recentOnly?: boolean;
  emptyText?: string;
}

/** Shared compact output query/actions used by Intro, Subtitle, Concat and output pages. */
export function OutputLibrary({
  purpose,
  title,
  refreshKey = 0,
  recentOnly = true,
  emptyText = "尚無仍存在的預覽檔。",
}: Props) {
  const { outputs, loading, error, setError, refresh } = useOutputLibrary(refreshKey);
  const [notice, setNotice] = useState<string>();
  const visible = outputs
    .filter((item) => item.exists && outputPurposeMatches(item, purpose))
    .sort((a, b) => b.createdAt.localeCompare(a.createdAt))
    .slice(0, recentOnly ? 3 : undefined);
  return (
    <section className="output-library-compact" aria-label={title} aria-busy={loading}>
      <header>
        <h3>{title}</h3>
        <small>播放、開啟位置與複製路徑使用同一成品庫。</small>
      </header>
      {!visible.length && loading ? (
        <p className="inline-history-empty" role="status">
          正在讀取預覽成品紀錄…
        </p>
      ) : !visible.length && error ? (
        <button type="button" onClick={() => void refresh()}>
          重新讀取成品紀錄
        </button>
      ) : !visible.length ? (
        <p className="inline-history-empty">{emptyText}</p>
      ) : (
        <ol>
          {visible.map((output) => (
            <li key={output.jobId}>
              <div>
                <button
                  type="button"
                  title={output.outputPath}
                  onClick={() =>
                    void window.sourceApp
                      .playConcatOutput(output.jobId)
                      .catch((reason: unknown) => setError(userErrorMessage(reason)))
                  }
                >
                  {output.fileName}
                </button>
                <small>
                  {new Date(output.createdAt).toLocaleString("zh-TW")} · {formatBytes(output.sizeBytes)}
                  {output.resolution ? ` · ${output.resolution}` : ""}
                </small>
              </div>
              <OutputRecordActions
                output={output}
                onError={setError}
                onCopySuccess={() => setNotice("已複製完整檔案路徑。")}
              />
            </li>
          ))}
        </ol>
      )}
      {notice && (
        <p className="inline-notice" role="status">
          {notice}
        </p>
      )}
      {error && (
        <p className="inline-error" role="alert">
          {error}
        </p>
      )}
    </section>
  );
}
