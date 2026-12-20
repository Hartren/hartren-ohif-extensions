import { ReportApiError } from '../api/ReportApiError';
import type { ReportApiClient } from '../api/ReportApiClient';
import type { StudyMetadata } from '../service/ReportingDataService';
import { accessionOf } from './orderMatch';
import type { MatchStatus, OrderKey, OrderMatch } from './orderMatch';

/**
 * What the Reporting panel shows about the report's order:
 * - `hidden`: HL7 is off for the tenant, this API has no orders endpoint, or this token may not use orders: show nothing;
 * - `checking`: the first answer is on its way;
 * - `ready`: the answer, plus a confirm in progress or its failure;
 * - `unavailable`: the check failed; Try again.
 */
export type OrderState =
  | { kind: 'idle' }
  | { kind: 'hidden' }
  | { kind: 'checking' }
  | { kind: 'ready'; reportId: string; match: OrderMatch; confirming: boolean; confirmError: string | null }
  | { kind: 'unavailable' };

export interface OrderStatusDeps {
  /** `orderSettings` is optional: without it the match answer alone decides (it says `disabled` when HL7 is off). */
  api: Pick<ReportApiClient, 'matchOrders' | 'confirmOrders'> & Partial<Pick<ReportApiClient, 'orderSettings'>>;
  getReportId: () => string | null;
  getStudyMetadata?: () => StudyMetadata | null | undefined;
  /**
   * The confirmed orders' exam reason (null when there is none) and the report it belongs to, for the Assistant's Study
   * context. Called on change only. The reason is only ever for that report: whoever uses it checks the report is the open one.
   */
  onExamReason?: (reason: string | null, reportId: string | null) => void;
}

type Listener = (state: OrderState) => void;

/**
 * Checks and confirms the open report's HL7 order(s). One answer per report: an answer for a report that is no longer
 * open is dropped. Failures are shown, never turned into "no order".
 */
export class OrderStatus {
  private state: OrderState = { kind: 'idle' };
  private readonly listeners = new Set<Listener>();
  private epoch = 0;
  private examReason: string | null = null;
  private examReportId: string | null = null;
  /** The tenant's HL7 switch, read once per open report; null until a read succeeds. */
  private hl7: 'ok' | 'disabled' | null = null;
  /** True once the settings read answered 403: this token may not use orders, so no order lookup is made. */
  private ordersNotAllowed = false;
  /** Per study, the status the user closed the banner on, for this viewer session. Another status shows it again. */
  private readonly dismissed = new Map<string, MatchStatus>();

  constructor(private readonly deps: OrderStatusDeps) {}

  getState(): OrderState {
    return this.state;
  }

  subscribe(listener: Listener): () => void {
    this.listeners.add(listener);
    return () => this.listeners.delete(listener);
  }

  /** A new report (or none) is open: forget the last one's orders. */
  reset(): void {
    this.epoch += 1;
    this.hl7 = null;
    this.ordersNotAllowed = false;
    this.setState({ kind: 'idle' });
  }

  /** The user closed the "No order yet" banner: hidden for this study until the answer changes (an order arrives). */
  dismiss(): void {
    const current = this.state;
    if (current.kind !== 'ready' || !isDismissible(current.match)) {
      return;
    }
    this.dismissed.set(this.studyKey(current.reportId), current.match.status);
    this.setState({ ...current });
  }

  /**
   * True while the shown answer is the one the user closed for this study, and it is still one that can be closed:
   * a study that later answers "No order yet" again but frozen (signed) shows its banner.
   */
  isDismissed(): boolean {
    const current = this.state;
    return (
      current.kind === 'ready' &&
      isDismissible(current.match) &&
      this.dismissed.get(this.studyKey(current.reportId)) === current.match.status
    );
  }

  /** Asks the server for the open report's order(s). */
  async check(): Promise<void> {
    const reportId = this.deps.getReportId();
    if (!reportId) {
      this.reset();
      return;
    }
    const epoch = ++this.epoch;
    // HL7 off for the tenant: no banner (not even "Checking") and no order lookup. A failed settings read is "unknown",
    // not "off": the match still runs and its own answer decides.
    // Only waits when the switch still has to be read, so a known answer (or no settings read) starts the lookup at once.
    const hl7 = this.hl7 !== null || !this.deps.api.orderSettings ? this.hl7 : await this.readHl7();
    if (epoch !== this.epoch) {
      return;
    }
    if (hl7 === 'disabled' || this.ordersNotAllowed) {
      // HL7 off, or this token may not use orders (403): nothing to show.
      this.setState({ kind: 'hidden' });
      return;
    }
    if (this.state.kind !== 'ready') {
      this.setState({ kind: 'checking' });
    }
    const study = this.deps.getStudyMetadata?.() ?? null;
    try {
      const match = await this.deps.api.matchOrders({
        reportId,
        studyInstanceUid: study?.studyInstanceUID ?? null,
        accessionNumber: accessionOf(study?.instance),
      });
      if (epoch === this.epoch) {
        this.setState(match.status === 'disabled' ? { kind: 'hidden' } : { kind: 'ready', reportId, match, confirming: false, confirmError: null });
      }
    } catch (error) {
      if (epoch === this.epoch) {
        // 404: this API has no orders endpoint yet, or the report is not ours: nothing to show.
        // 403: this token may not use orders (no orders scope): orders are simply not available here, not a failure.
        this.setState(isNotOffered(error) ? { kind: 'hidden' } : { kind: 'unavailable' });
      }
    }
  }

  /** Asks again, but only when the panel is showing an answer (or a failure): a tenant without orders is not asked. */
  async refreshIfShown(): Promise<void> {
    if (this.state.kind === 'ready' || this.state.kind === 'unavailable') {
      await this.check();
    }
  }

  /** Records the radiologist's choice. A 409 (orders changed) reloads the list. */
  async confirm(orderKeys: OrderKey[]): Promise<void> {
    const reportId = this.deps.getReportId();
    const current = this.state;
    if (!reportId || current.kind !== 'ready' || orderKeys.length === 0) {
      return;
    }
    const epoch = this.epoch;
    this.setState({ ...current, confirming: true, confirmError: null });
    try {
      const match = await this.deps.api.confirmOrders({ reportId, orderKeys });
      if (epoch === this.epoch) {
        this.setState({ kind: 'ready', reportId, match, confirming: false, confirmError: null });
      }
    } catch (error) {
      if (epoch !== this.epoch) {
        return;
      }
      const changed = error instanceof ReportApiError && error.status === 409;
      this.setState({
        ...current,
        confirming: false,
        confirmError: changed
          ? 'The orders changed, or the report is signed. The list was reloaded; check it and confirm again.'
          : 'The choice was not saved. Try again.',
      });
      if (changed) {
        await this.check();
        const after = this.state;
        if (epoch + 1 === this.epoch && after.kind === 'ready') {
          this.setState({ ...after, confirmError: 'The orders changed. Check the list and confirm again.' });
        }
      }
    }
  }

  private async readHl7(): Promise<'ok' | 'disabled' | null> {
    const read = this.deps.api.orderSettings;
    if (this.hl7 !== null || !read) {
      return this.hl7;
    }
    const epoch = this.epoch;
    try {
      const status = (await read.call(this.deps.api)).status;
      // A report opened meanwhile reads its own switch; this answer is dropped.
      if (epoch === this.epoch) {
        this.hl7 = status;
      }
      return status;
    } catch (error) {
      if (error instanceof ReportApiError && error.status === 403 && epoch === this.epoch) {
        this.ordersNotAllowed = true;
      }
      return null;
    }
  }

  private studyKey(reportId: string): string {
    const uid = this.deps.getStudyMetadata?.()?.studyInstanceUID;
    return uid ? `study:${uid}` : `report:${reportId}`;
  }

  private setState(state: OrderState): void {
    this.state = state;
    // A check in flight or a failed re-check keeps the last reason for this report; another report or "off" clears it.
    const reason =
      state.kind === 'ready' ? state.match.examReason : state.kind === 'checking' || state.kind === 'unavailable' ? this.examReason : null;
    const reportId = state.kind === 'ready' ? state.reportId : this.examReportId;
    if (reason !== this.examReason || (reason !== null && reportId !== this.examReportId)) {
      const previousReportId = this.examReportId;
      this.examReason = reason;
      this.examReportId = reason === null ? null : reportId;
      // Clearing names the report the reason was for, so the receiver drops exactly that one.
      this.deps.onExamReason?.(reason, reason === null ? previousReportId ?? reportId : reportId);
    }
    this.listeners.forEach(listener => listener(state));
  }
}

/** Only the "No order yet" banner can be closed; a mismatch, a choice to make or a cancelled order stays on screen. */
export function isDismissible(match: OrderMatch): boolean {
  return match.status === 'noOrder' && !match.frozen;
}

/** The orders API does not offer orders here: no endpoint (404), or this token may not use orders (403). */
function isNotOffered(error: unknown): boolean {
  return error instanceof ReportApiError && (error.status === 404 || error.status === 403);
}
