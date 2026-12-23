import { useCallback, useEffect, useRef, useState } from "react";
import type { MissingMedia, ProjectManifest } from "../../shared/domain";
import { Modal } from "../ui/Modal";
import { soundsChanged, useSoundsVersion } from "../film/sound-urls";
import { errorMessage } from "./types";

const PHOTO_SOUND_HELP =
  "任何 MP3、WAV、M4A、AAC、OGG、FLAC 音檔都可以。想用原本的快門聲，可到 pixabay.com 搜尋「Camera Shutter Click 14671」下載。";

interface MissingMediaBannerProps {
  project: ProjectManifest;
  setProject(project: ProjectManifest): void;
  setNotice(value: string | undefined): void;
}

/** Mount with `key={project.id}`. Says which files are gone (moved, renamed, drive unplugged) and lets the user point at them again. */
export function MissingMediaBanner({ project, setProject, setNotice }: MissingMediaBannerProps) {
  const [missing, setMissing] = useState<MissingMedia[]>([]);
  const [open, setOpen] = useState(false);
  const [busy, setBusy] = useState(false);
  const [message, setMessage] = useState<string>();
  const mounted = useRef(true);
  useEffect(() => {
    mounted.current = true;
    return () => {
      mounted.current = false;
    };
  }, []);
  const sounds = useSoundsVersion();
  const paths = [...project.sources, ...project.bgmTracks].map((item) => item.sourcePath).join("\n");

  const check = useCallback(() => {
    void window.sourceApp
      .listMissingMedia?.()
      ?.then((items) => mounted.current && setMissing(items ?? []))
      .catch(() => undefined);
  }, []);

  useEffect(() => {
    check();
    // Coming back from Explorer, or after plugging a drive in.
    window.addEventListener("focus", check);
    return () => window.removeEventListener("focus", check);
    // The sound may also have been chosen in a photo's settings.
  }, [check, paths, sounds]);

  const known = useRef(missing);
  useEffect(() => {
    if (known.current.some((item) => !missing.some((now) => now.id === item.id))) soundsChanged();
    known.current = missing;
  }, [missing]);

  const relink = async (mediaId?: string) => {
    setBusy(true);
    setMessage(undefined);
    try {
      const result = await window.sourceApp.relinkMedia(mediaId);
      if (!result || !mounted.current) return;
      setProject(result.project);
      setMissing(result.missing);
      if (!result.missing.length) {
        setOpen(false);
        setNotice(
          missing.find((item) => item.id === mediaId)?.type === "SFX"
            ? "已設定拍照音效，所有照片都會使用。"
            : `已找回全部 ${result.relinkedCount} 個檔案，剪輯內容都保留。`,
        );
      } else
        setMessage(
          result.relinkedCount
            ? `已找回 ${result.relinkedCount} 個，還有 ${result.missing.length} 個找不到。`
            : `這裡沒有找到名稱和大小都相同的檔案。${result.stoppedEarly ? "資料夾太大，還沒找完就停止了，請選更裡面的資料夾。" : ""}`,
        );
    } catch (reason) {
      if (mounted.current) setMessage(errorMessage(reason));
    } finally {
      if (mounted.current) setBusy(false);
    }
  };

  if (!missing.length) return null;
  const files = missing.filter((item) => item.type !== "SFX");
  return (
    <>
      {files.length > 0 && (
        <div className="notice warning notice-with-action" role="alert">
          <span>
            找不到 {files.length} 個檔案：{files[0].fileName}
            {files.length > 1 ? " 等" : ""}。可能是搬了位置，或硬碟還沒接上。
          </span>
          <button className="btn btn--secondary btn--sm" type="button" onClick={() => setOpen(true)}>
            重新連結…
          </button>
        </div>
      )}
      {files.length < missing.length && (
        <div className="notice warning notice-with-action" role="alert">
          <span>找不到照片的拍照音效檔。預覽和輸出照常，但照片不會有拍照聲。</span>
          <button className="btn btn--secondary btn--sm" type="button" onClick={() => setOpen(true)}>
            選擇音效檔…
          </button>
        </div>
      )}
      {open && (
        <Modal
          title={files.length ? "重新連結找不到的檔案" : "選擇拍照音效檔"}
          size="medium"
          busy={busy}
          closeDisabled={busy}
          onClose={() => setOpen(false)}
          onEscape={() => setOpen(false)}
          footer={
            files.length > 0 && (
              <button
                className="btn btn--primary btn--md"
                type="button"
                disabled={busy}
                aria-busy={busy}
                onClick={() => void relink()}
              >
                {busy ? "正在尋找…" : "選擇資料夾，一次找回…"}
              </button>
            )
          }
        >
          {files.length > 0 && <p>剪輯、字幕和配樂設定都會保留。選擇檔案現在所在的資料夾，會連同子資料夾一起找。</p>}
          {message && (
            <p className="notice warning" role="status">
              {message}
            </p>
          )}
          <ul className="missing-media-list">
            {missing.map((item) => (
              <li key={item.id}>
                <div>
                  <strong>{item.type === "SFX" ? "照片的拍照音效" : item.fileName}</strong>
                  <small>{item.type === "SFX" ? PHOTO_SOUND_HELP : item.filePath || "沒有可用的路徑"}</small>
                </div>
                <button
                  className="btn btn--secondary btn--sm"
                  type="button"
                  disabled={busy}
                  onClick={() => void relink(item.id)}
                >
                  {item.type === "SFX" ? "選擇音效檔…" : "指定這個檔案…"}
                </button>
              </li>
            ))}
          </ul>
        </Modal>
      )}
    </>
  );
}
