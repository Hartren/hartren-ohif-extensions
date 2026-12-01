/**
 * Tracks whether the rendered report is older than the captured data.
 *
 * Every change to captured data (not images) bumps `dataRevision`. A render remembers the revision
 * **when it started** and, if it finishes, marks that revision as rendered. A change that arrives
 * while the render is running therefore keeps the report stale: the render did not include it.
 */
export class StaleTracker {
  private dataRevision = 0;
  private renderedRevision = 0;
  private rendered = false;

  /** `dataItemCount`: items that count as captured data right now (everything except images). */
  isStale(dataItemCount: number): boolean {
    if (this.dataRevision > this.renderedRevision) {
      return true;
    }
    // Data loaded with the session but never rendered in this page session.
    return !this.rendered && dataItemCount > 0;
  }

  hasRendered(): boolean {
    return this.rendered;
  }

  markDataChanged(): void {
    this.dataRevision += 1;
  }

  /** The current data revision: it changes with every change to captured data. */
  revision(): number {
    return this.dataRevision;
  }

  /** Call when a render starts. Pass the returned value to {@link markRendered}. */
  beginRender(): number {
    return this.dataRevision;
  }

  /** Call when a render finished and its result was used. */
  markRendered(revisionAtStart: number): void {
    this.rendered = true;
    this.renderedRevision = Math.max(this.renderedRevision, revisionAtStart);
  }

  /** A different template shows a skeleton that holds no captured data yet. */
  invalidateRendered(): void {
    this.rendered = false;
  }

  reset(): void {
    this.dataRevision = 0;
    this.renderedRevision = 0;
    this.rendered = false;
  }
}
