import { useId, type ReactNode } from "react";

export interface WorkspacePageProps {
  /** Page title (h1, also the region's accessible name). */
  title: ReactNode;
  /** Small caption next to the title (counts, status). */
  subtitle?: ReactNode;
  /** Header actions, right-aligned; at most one primary button. */
  actions?: ReactNode;
  /** Optional right drawer / inspector column. */
  aside?: ReactNode;
  asideLabel?: string;
  className?: string;
  children: ReactNode;
}

/**
 * Layout of a full-page workspace: header (title + actions), scrolling body, optional right
 * inspector. Direct children of the body are panels; they are separated by 8px.
 * No backdrop, no modal frame; the top bar and step bar stay visible above it.
 */
export function WorkspacePage({
  title,
  subtitle,
  actions,
  aside,
  asideLabel = "側欄",
  className,
  children,
}: WorkspacePageProps) {
  const titleId = useId();
  return (
    <section className={`ws-page${className ? ` ${className}` : ""}`} aria-labelledby={titleId}>
      <header className="ws-page__header">
        <div className="ws-page__heading">
          <h1 id={titleId}>{title}</h1>
          {subtitle && <div className="ws-page__subtitle">{subtitle}</div>}
        </div>
        {actions && <div className="ws-page__actions">{actions}</div>}
      </header>
      <div className={`ws-page__main${aside ? " ws-page__main--aside" : ""}`}>
        <div className="ws-page__body">{children}</div>
        {aside && (
          <aside className="ws-page__aside" aria-label={asideLabel}>
            {aside}
          </aside>
        )}
      </div>
    </section>
  );
}
