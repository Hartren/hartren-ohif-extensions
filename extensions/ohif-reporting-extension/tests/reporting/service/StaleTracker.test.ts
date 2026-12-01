import { StaleTracker } from '../../../src/reporting/service/StaleTracker';

describe('StaleTracker (C1 to C4, A17)', () => {
  it('is not stale when nothing was captured', () => {
    expect(new StaleTracker().isStale(0)).toBe(false);
  });

  it('is stale when data exists that was never rendered (loaded with the session)', () => {
    expect(new StaleTracker().isStale(3)).toBe(true);
  });

  it('is stale after data changes, and clears after a render that started later', () => {
    const tracker = new StaleTracker();
    tracker.markDataChanged();
    expect(tracker.isStale(1)).toBe(true);
    tracker.markRendered(tracker.beginRender());
    expect(tracker.isStale(1)).toBe(false);
    expect(tracker.hasRendered()).toBe(true);
  });

  it('stays stale when data changes while a render is running', () => {
    const tracker = new StaleTracker();
    tracker.markDataChanged();
    const revision = tracker.beginRender();
    tracker.markDataChanged(); // an item arrives mid-request
    tracker.markRendered(revision);
    expect(tracker.isStale(2)).toBe(true);
  });

  it('a template switch makes the report stale again only when there is data', () => {
    const tracker = new StaleTracker();
    tracker.markRendered(tracker.beginRender());
    tracker.invalidateRendered();
    expect(tracker.isStale(0)).toBe(false);
    expect(tracker.isStale(2)).toBe(true);
  });

  it('reset forgets everything', () => {
    const tracker = new StaleTracker();
    tracker.markDataChanged();
    tracker.markRendered(tracker.beginRender());
    tracker.reset();
    expect(tracker.hasRendered()).toBe(false);
    expect(tracker.isStale(0)).toBe(false);
  });
});
