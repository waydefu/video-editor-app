import { FolderOpen, Plus, Upload } from "lucide-react";
import type { ProjectManifest } from "../../shared/domain";
import { formatBytes } from "../format";

interface ProjectHeroProps {
  project: ProjectManifest;
  totalBytes: number;
  busy: boolean;
  onImport(mode: "FILES" | "FOLDER"): void;
  onCancelImport(): void;
}

export function ProjectHero({ project, totalBytes, busy, onImport, onCancelImport }: ProjectHeroProps) {
  const cancel = busy && (
    <button className="btn btn--quiet btn--md" type="button" onClick={onCancelImport}>
      取消載入
    </button>
  );

  // No assets yet: one large import zone, one primary action, no all-zero statistics.
  if (project.sources.length === 0) {
    return (
      <section className="project-hero project-hero--empty">
        <div className="import-zone">
          <span className="import-zone-icon" aria-hidden="true">
            <Upload size={28} strokeWidth={1.5} />
          </span>
          <h1>匯入影片與照片</h1>
          <p>把檔案或資料夾直接拖進視窗，或按下面的按鈕選擇。</p>
          <div className="import-zone-actions">
            <button
              className="btn btn--primary btn--lg"
              type="button"
              disabled={busy}
              onClick={() => onImport("FILES")}
            >
              <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
              選擇多個檔案
            </button>
            {cancel}
          </div>
          <p className="import-zone-alt">
            或
            <button
              className="btn btn--quiet btn--sm"
              type="button"
              title="選擇來源資料夾"
              disabled={busy}
              onClick={() => onImport("FOLDER")}
            >
              <FolderOpen size={16} strokeWidth={1.5} aria-hidden="true" />
              選擇來源資料夾
            </button>
          </p>
        </div>
      </section>
    );
  }

  const videoCount = project.sources.filter((asset) => asset.kind === "VIDEO").length;
  const imageCount = project.sources.filter((asset) => asset.kind === "IMAGE").length;
  return (
    <section className="project-hero project-hero--loaded">
      <div className="project-hero-main">
        <h1>素材</h1>
        <p className="stats-line">
          <span>{project.sources.length} 個素材</span>
          <span>影片 {videoCount}</span>
          <span>照片 {imageCount}</span>
          <span>{formatBytes(totalBytes)}</span>
        </p>
      </div>
      <div className="hero-actions">
        <button
          className="btn btn--primary btn--sm"
          type="button"
          title="選擇影片和照片；也可以直接拖進視窗"
          disabled={busy}
          onClick={() => onImport("FILES")}
        >
          <Plus size={16} strokeWidth={1.5} aria-hidden="true" />
          加入影片
        </button>
        <button
          className="btn btn--quiet btn--sm"
          type="button"
          title="加入整個資料夾"
          disabled={busy}
          onClick={() => onImport("FOLDER")}
        >
          <FolderOpen size={16} strokeWidth={1.5} aria-hidden="true" />
          資料夾
        </button>
        {cancel}
      </div>
    </section>
  );
}
