import type { ProjectManifest, SourceAsset } from "../../shared/domain";
import { projectScopeNeedsReview } from "./selectors";

interface PendingPlacementSectionProps {
  assets: SourceAsset[];
  onDecidePlacement(assetId: string): void;
  onRemove(asset: SourceAsset): void;
}

export function PendingPlacementSection({ assets, onDecidePlacement, onRemove }: PendingPlacementSectionProps) {
  if (assets.length === 0) return null;
  return (
    <section className="pending-section">
      <div>
        <span className="eyebrow">待安排</span>
        <h3>待決定區 · {assets.length} 項</h3>
        <p>此區素材尚未進入最終順序，也不會加入串連輸出。</p>
      </div>
      <div className="pending-list">
        {assets.map((asset) => (
          <div key={asset.id}>
            <strong>{asset.fileName}</strong>
            <span>{asset.kind === "VIDEO" ? "影片" : "照片"}</span>
            <button onClick={() => onDecidePlacement(asset.id)}>決定安插位置</button>
            <button aria-label={`從正片移除 ${asset.fileName}`} onClick={() => onRemove(asset)}>
              從正片移除
            </button>
          </div>
        ))}
      </div>
    </section>
  );
}

interface RecentRemovalsSectionProps {
  project: ProjectManifest;
  onRestore(assetId: string): void;
}

export function RecentRemovalsSection({ project, onRestore }: RecentRemovalsSectionProps) {
  if (project.recentMainRemovals.length === 0) return null;
  return (
    <section className="recent-removals" aria-label="最近從正片移除">
      <div>
        <span className="eyebrow">最近移除</span>
        <h3>最近從正片移除</h3>
        <p>只排除專案引用，磁碟來源與相關設定仍保留。</p>
      </div>
      <div>
        {[...project.recentMainRemovals].reverse().map((record) => {
          const asset = project.sources.find((item) => item.id === record.assetId);
          return asset ? (
            <article key={record.assetId}>
              <strong>{asset.fileName}</strong>
              <span>{record.wasPending ? "原本在待決定區" : `原順序 ${Number(record.previousTimelineIndex) + 1}`}</span>
              <button type="button" onClick={() => onRestore(record.assetId)}>
                恢復正片
              </button>
            </article>
          ) : null;
        })}
      </div>
    </section>
  );
}

export function SubtitleReviewBanner({ project, onOpen }: { project: ProjectManifest; onOpen(): void }) {
  if (
    project.subtitleCues.length === 0 ||
    !(projectScopeNeedsReview(project, "MAIN") || projectScopeNeedsReview(project, "INTRO"))
  )
    return null;
  return (
    <button className="subtitle-review-banner" onClick={onOpen}>
      ⚠ 片頭或正片時間線已改變，對應字幕需要複核
    </button>
  );
}

export function AppFooter({ project, projectFilePath }: { project: ProjectManifest; projectFilePath?: string }) {
  return (
    <footer className="app-footer">
      <span title={projectFilePath}>
        專案：{project.name}
        {projectFilePath ? " · 已連結專案檔" : " · App Data 自動恢復"}
      </span>
      {project.sources.length > 0 && (
        <>
          <span>預覽快取：可重建的衍生檔，不能當作正式成品</span>
          <span>串連預覽：低解析交接檢查，不是正式成品</span>
        </>
      )}
    </footer>
  );
}
