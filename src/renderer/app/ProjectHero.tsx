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
  return (
    <section className={project.sources.length ? "hero hero--loaded" : "hero"}>
      <div>
        {project.sources.length > 0 ? (
          <h1>{project.name || "素材專案"}</h1>
        ) : (
          <>
            <h1>匯入影片與照片</h1>
            <p>依拍攝時間或檔名排序素材，預覽後再輸出。</p>
          </>
        )}
        <div className="hero-actions">
          <button className="primary-button" type="button" disabled={busy} onClick={() => onImport("FILES")}>
            <span>＋</span> 選擇多個檔案
          </button>
          <button className="secondary-button" type="button" disabled={busy} onClick={() => onImport("FOLDER")}>
            選擇來源資料夾
          </button>
          {busy && (
            <button className="cancel-button" type="button" onClick={onCancelImport}>
              取消載入
            </button>
          )}
        </div>
      </div>
      <div className="hero-summary">
        <div>
          <strong>{project.sources.length}</strong>
          <span>素材項目</span>
        </div>
        <div>
          <strong>{formatBytes(totalBytes)}</strong>
          <span>來源總大小</span>
        </div>
        <div>
          <strong>{project.sources.filter((asset) => asset.kind === "VIDEO").length}</strong>
          <span>影片</span>
        </div>
        <div>
          <strong>{project.sources.filter((asset) => asset.kind === "IMAGE").length}</strong>
          <span>照片</span>
        </div>
      </div>
    </section>
  );
}
