import type { SourceAsset } from "../../shared/domain";
import type { ProjectStore } from "./project-store";
import { hasOutdatedPhotoInfo } from "./photo-decoder";
import type { SourceService } from "./source-service";

const RETRY_MS = 30_000;

/**
 * Reads the metadata of every imported clip in the background. Cards only probe when they scroll into view, and a
 * clip without a known duration is left out of the timeline, so an unseen clip used to be missing from the output.
 *
 * ponytail: one probe at a time and one project write per clip; batch the commits if large imports feel slow.
 */
export class MetadataIngest {
  private retry?: ReturnType<typeof setTimeout>;
  private readonly attempted = new Set<string>();
  private generation?: number;
  private running = false;
  private stopped = false;
  private unsubscribe?: () => void;

  constructor(
    private readonly store: ProjectStore,
    private readonly sources: Pick<SourceService, "ensureMetadata">,
  ) {}

  start(): void {
    this.unsubscribe ??= this.store.subscribe(() => void this.drain());
    void this.drain();
  }

  stop(): void {
    this.stopped = true;
    clearTimeout(this.retry);
    this.unsubscribe?.();
  }

  private next(): SourceAsset | undefined {
    const project = this.store.getProject();
    const inMain = new Set(project.timelineOrder);
    const pending = project.sources.filter(
      (asset) =>
        (asset.metadataState === "PENDING" || hasOutdatedPhotoInfo(asset)) &&
        !this.attempted.has(this.attemptKey(asset)),
    );
    return pending.find((asset) => inMain.has(asset.id)) ?? pending[0];
  }

  /** A replaced file gets a new attempt at once; one that cannot be reached is tried again after a while. */
  private attemptKey(asset: SourceAsset): string {
    return [asset.id, asset.sourcePath, asset.sizeBytes, asset.fileModifiedAt].join("|");
  }

  /** An unreadable file is recorded as such; an error here means it was gone, so its disk may come back. */
  private retryLater(): void {
    if (this.stopped) return;
    this.retry ??= setTimeout(() => {
      this.retry = undefined;
      this.attempted.clear();
      void this.drain();
    }, RETRY_MS);
    this.retry.unref?.();
  }

  private async drain(): Promise<void> {
    if (this.running) return;
    this.running = true;
    try {
      while (!this.stopped) {
        const context = this.store.getProjectContext();
        if (context.generation !== this.generation) {
          this.generation = context.generation;
          this.attempted.clear();
        }
        const asset = this.next();
        if (!asset) return;
        this.attempted.add(this.attemptKey(asset));
        // The card shows its own error and the output window names every clip that is still unread.
        await this.sources.ensureMetadata(asset.id, undefined, context).catch(() => this.retryLater());
      }
    } finally {
      this.running = false;
    }
  }
}
