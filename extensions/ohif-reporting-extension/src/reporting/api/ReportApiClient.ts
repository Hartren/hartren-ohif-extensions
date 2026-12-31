import { camelizeKeys } from '../utils/camelizeKeys';
import type { LetterAction } from '../letter';
import { priorReportErrorFor } from '../priorReport';
import type { ExtractedText } from '../priorReport';
import type { GenerateReportResult, Report, ReportItem, ReportTemplate } from '../types';
import type { TemplateDefaults } from '../template/templateOwner';
import { parseOrderMatch } from '../orders/orderMatch';
import type { OrderKey, OrderMatch } from '../orders/orderMatch';
import { parseOrderQuery, parseOrderSettings } from '../orders/orderQuery';
import type { OrderQueryResult, OrderSettings } from '../orders/orderQuery';
import { parseOrderPriors, parseSmartPriors } from '../autoLoadPriors';
import type { OrderPriorsResult, SmartPriorsRequest, SmartPriorsResult } from '../autoLoadPriors';
import { ReportApiError } from './ReportApiError';
import type { PriorLesionLinkRequest } from '../priorComparison';
import type { DicomSrExportResponse, DicomSrMetadataPayload, DicomSrStowRsResponse } from '../dicomSrDisplaySet';
import { isSavedTemplateResponse, savedTemplateOwner, templateRequestId } from '../template/templateOwner';

export interface ReportApiClientOptions {
  /** Base URL of the API, e.g. `https://host/api`. Read on every call so a config change is picked up. */
  baseUrl: () => string;
  /** Returns a bearer token. Called again once after a `401`, so it should re-resolve rather than cache. */
  getAccessToken: () => Promise<string | null | undefined>;
  fetchImpl?: typeof fetch;
  /** Normal calls. Default 30 s. */
  requestTimeoutMs?: number;
  /** The render call waits for the model. Default 3 min. */
  renderTimeoutMs?: number;
}

const DEFAULT_TIMEOUT_MS = 30_000;
const DEFAULT_RENDER_TIMEOUT_MS = 180_000;

const query = (params: Record<string, string>) => new URLSearchParams(params).toString();

/**
 * The calls the Reporting panel makes to the Hartren API.
 *
 * Every failure is thrown as a {@link ReportApiError} (non-2xx, unreachable, timed out, unexpected
 * answer). Nothing here swallows an error or returns a failed answer as if it were data.
 */
export class ReportApiClient {
  private readonly fetchImpl: typeof fetch;
  private readonly requestTimeoutMs: number;
  private readonly renderTimeoutMs: number;

  constructor(private readonly options: ReportApiClientOptions) {
    this.fetchImpl = options.fetchImpl ?? ((input, init) => fetch(input, init));
    this.requestTimeoutMs = options.requestTimeoutMs ?? DEFAULT_TIMEOUT_MS;
    this.renderTimeoutMs = options.renderTimeoutMs ?? DEFAULT_RENDER_TIMEOUT_MS;
  }

  // ---- report -------------------------------------------------------------------------------

  async getReport(session: string, reportId: string): Promise<Report> {
    const response = await this.send(
      `/StructuredReport?${query({ session, structuredReportId: reportId })}`,
      { method: 'GET' }
    );
    return this.toReport(await this.readJson(response));
  }

  /** Creates an empty report. Only used when the session has no report yet. */
  async createReport(session: string): Promise<Report> {
    const response = await this.send(`/StructuredReport?${query({ session })}`, {
      method: 'POST',
      body: JSON.stringify({ items: [] }),
    });
    return this.toReport(await this.readJson(response));
  }

  // ---- the letter ---------------------------------------------------------------------------

  /**
   * Saves the letter with a status: `SaveDraft`, `Prelim` or `Sign`. The answer is the report as the
   * server stored it, so `letterHtml` is the sanitised text with the status line it added, and
   * `letterStatus` / `letterUpdatedAt` are the server's.
   *
   * A signed report refuses every later save with a 409, and a letter over the size limit with a 413.
   */
  async saveLetter(
    session: string,
    reportId: string,
    action: LetterAction,
    letter: { letterHtml: string; templateId?: string; handEdited?: boolean }
  ): Promise<Report> {
    const response = await this.send(`/StructuredReport/${action}?${query({ session })}`, {
      method: 'POST',
      body: JSON.stringify({
        structuredReportId: reportId,
        letterHtml: letter.letterHtml,
        ...(letter.templateId ? { templateId: letter.templateId } : {}),
        ...(typeof letter.handEdited === 'boolean' ? { handEdited: letter.handEdited } : {}),
      }),
    });
    return this.toReport(await this.readJson(response));
  }

  // ---- templates and user data -------------------------------------------------------------

  async listTemplates(): Promise<ReportTemplate[]> {
    const response = await this.send('/StructuredReportTemplate', { method: 'GET' });
    const data = await this.readJson(response);
    if (!Array.isArray(data)) {
      throw this.unexpected('The template list has an unexpected format.');
    }
    return data as ReportTemplate[];
  }

  /**
   * One template by id, including DRAFT and RETIRED, so a saved report can reopen the template it was written
   * in when that template is not in the list (GET /StructuredReportTemplate/{uid}).
   * The route takes the bare uid; `owner` says which one ("{userId}/{uid}" is personal, a bare id is the org's).
   * Returns null on 404 and when another template came back (its templateId is not the saved id: the server
   * resolves personal first). Other failures are thrown.
   */
  async getTemplate(templateId: string): Promise<ReportTemplate | null> {
    const id = templateRequestId(templateId);
    if (!id) return null;
    const owner = savedTemplateOwner(templateId);
    try {
      const response = await this.send(`/StructuredReportTemplate/${encodeURIComponent(id)}?owner=${owner}`, { method: 'GET' });
      const data = await this.readJson(response);
      if (!data || typeof data !== 'object') {
        throw this.unexpected('The template has an unexpected format.');
      }
      if (!isSavedTemplateResponse(data, templateId)) {
        return null;
      }
      return data as ReportTemplate;
    } catch (error) {
      if (error instanceof ReportApiError && error.status === 404) {
        return null;
      }
      throw error;
    }
  }

  // ---- template defaults (/api/TemplateDefaults) -------------------------------------------
  // The tenant and the user come from the token; nothing here sends them.

  /** The organization default, the user's own default (null = inherit), the effective one and a one-time notice. */
  async getTemplateDefaults(): Promise<TemplateDefaults> {
    const response = await this.send('/TemplateDefaults', { method: 'GET' });
    return this.toDefaults(await this.readJson(response));
  }

  // A personal default is set in Template Builder (PUT/DELETE /TemplateDefaults/user), not here.

  /** The one-time fallback notice was shown: do not show it again. */
  async acknowledgeTemplateNotice(key: string): Promise<TemplateDefaults> {
    const response = await this.send('/TemplateDefaults/notice/acknowledge', {
      method: 'POST',
      body: JSON.stringify({ key }),
    });
    return this.toDefaults(await this.readJson(response));
  }

  /** Values for `{{U:...}}` placeholders. */
  async getUserData(): Promise<Record<string, unknown>> {
    const response = await this.send('/userData/', { method: 'GET' });
    const data = await this.readJson(response);
    return data && typeof data === 'object' ? (data as Record<string, unknown>) : {};
  }

  /** Canonical report merge context (confirmed HL7 / FHIR fallback + user/tenant merge fields). */
  async getReportMergeContext(reportId: string): Promise<Record<string, unknown> | null> {
    if (!reportId) return null;
    try {
      const response = await this.send(`/reports/${encodeURIComponent(reportId)}/merge-context`, {
        method: 'GET',
        cache: 'no-store',
      });
      const data = await this.readJson(response);
      return data && typeof data === 'object' ? (data as Record<string, unknown>) : null;
    } catch {
      return null;
    }
  }

  // ---- report items -------------------------------------------------------------------------

  async createItem(
    session: string,
    reportId: string,
    item: {
      itemType: string;
      itemText: string;
      organ?: string;
      imageId?: string;
      source?: string;
      toolName?: string;
      provenance?: Record<string, unknown>;
      review?: Record<string, unknown>;
      tracking?: Record<string, unknown>;
      image?: Record<string, unknown>;
      geometry?: Record<string, unknown>;
    }
  ): Promise<ReportItem> {
    const { organ, imageId, ...rest } = item;
    const body: Record<string, unknown> = { ...rest };
    if (organ !== undefined) {
      body.Organ = organ;
    }
    if (imageId !== undefined) {
      body.imageId = imageId;
    }
    const response = await this.send(
      `/StructuredReport/StructuredReportItem?${query({ session, structuredReportId: reportId })}`,
      { method: 'POST', body: JSON.stringify(body) }
    );
    return this.toItem(await this.readJson(response));
  }

  async updateItem(session: string, reportId: string, item: Partial<ReportItem> & { itemID: string }): Promise<ReportItem> {
    const response = await this.send(
      `/StructuredReport/StructuredReportItem?${query({ session, structuredReportId: reportId })}`,
      { method: 'PATCH', body: JSON.stringify(item) }
    );
    return this.toItem(await this.readJson(response));
  }

  async deleteItem(session: string, reportId: string, itemId: string): Promise<void> {
    await this.send(
      `/StructuredReport/StructuredReportItem?${query({
        session,
        structuredReportId: reportId,
        reportItemId: itemId,
      })}`,
      { method: 'DELETE' }
    );
  }

  /** The server's answer to a question about the saved letter. Allowed after Sign. */
  async askReportExpert(session: string, reportId: string, question: string): Promise<string> {
    const response = await this.send(
      `/StructuredReport/AskReportExpert?${query({ session, structuredReportId: reportId })}`,
      { method: 'POST', body: JSON.stringify({ question }) }
    );
    const data = await this.readJson(response);
    const answer = data?.answer ?? data?.Answer;
    if (typeof answer !== 'string') {
      throw this.unexpected('No answer came back for the question about the report.');
    }
    return answer;
  }

  /** Exports the report as a DICOM Comprehensive 3D SR (TID 1500) .dcm binary. Read-only; never signs. */
  async exportDicomSr(
    session: string,
    reportId: string,
    metadata?: DicomSrMetadataPayload
  ): Promise<DicomSrExportResponse> {
    const response = await this.send(
      `/StructuredReport/DicomSr?${query({ session })}`,
      {
        method: 'POST',
        body: JSON.stringify({ structuredReportId: reportId, metadata }),
      }
    );
    const bytes = await response.arrayBuffer();
    const sopInstanceUid = response.headers.get('X-Hartren-DicomSr-SopInstanceUid') ?? '';
    const seriesInstanceUid = response.headers.get('X-Hartren-DicomSr-SeriesInstanceUid') ?? '';
    const sandbox = (response.headers.get('X-Hartren-Sandbox') ?? '').toLowerCase() === 'true';
    const disposition = response.headers.get('Content-Disposition') ?? '';
    const match = /filename="?([^";]+)"?/i.exec(disposition);
    const fileName = match?.[1] ?? (sandbox ? 'hartren-sandbox-sr.dcm' : 'hartren-sr.dcm');
    return { bytes, fileName, sopInstanceUid, seriesInstanceUid, sandbox };
  }

  /** Stores a generated TID 1500 DICOM SR to a configured STOW-RS archive (Paid plans only). */
  async stowDicomSr(
    session: string,
    reportId: string,
    stowRsUrl: string,
    options?: { authorizationHeader?: string; metadata?: DicomSrMetadataPayload }
  ): Promise<DicomSrStowRsResponse> {
    const response = await this.send(
      `/StructuredReport/DicomSr/StowRs?${query({ session })}`,
      {
        method: 'POST',
        body: JSON.stringify({
          structuredReportId: reportId,
          stowRsUrl,
          authorizationHeader: options?.authorizationHeader,
          metadata: options?.metadata,
        }),
      }
    );
    const data = await this.readJson(response);
    return {
      stored: Boolean(data?.stored ?? data?.Stored),
      statusCode: Number(data?.statusCode ?? data?.StatusCode ?? response.status),
      sopInstanceUid: String(data?.sopInstanceUid ?? data?.SopInstanceUid ?? ''),
      seriesInstanceUid: String(data?.seriesInstanceUid ?? data?.SeriesInstanceUid ?? ''),
      sandbox: Boolean(data?.sandbox ?? data?.Sandbox),
      error: data?.error ?? data?.Error ?? null,
    };
  }

  /** The bytes of a stored image item. The address in the item's text needs the bearer token. */
  async fetchImage(session: string, reportId: string, itemId: string): Promise<Blob> {
    const response = await this.send(
      `/StructuredReport/Image?${query({ session, structuredReportId: reportId, itemId })}`,
      { method: 'GET' }
    );
    return response.blob();
  }

  // ---- documents ----------------------------------------------------------------------------

  /**
   * The text of a PDF (`POST /Document/ExtractText`). Nothing is stored by the server. A failure the
   * server explains (scanned PDF, password, too large, ...) is thrown as a {@link PriorReportError}.
   */
  async extractText(file: Blob & { name?: string }): Promise<ExtractedText> {
    const form = new FormData();
    form.append('file', file, file.name || 'document.pdf');
    try {
      const response = await this.send('/Document/ExtractText', { method: 'POST', body: form });
      const data = await this.readJson(response);
      return {
        text: typeof data?.text === 'string' ? data.text : '',
        pageCount: typeof data?.pageCount === 'number' ? data.pageCount : undefined,
        truncated: data?.truncated === true,
      };
    } catch (error) {
      // A 401 stays a sign-in problem; the network errors keep their own message.
      if (error instanceof ReportApiError && error.status !== undefined && error.status !== 401) {
        throw priorReportErrorFor(error.status, error.code);
      }
      throw error;
    }
  }

  // ---- prior lesion comparison ---------------------------------------------------------------

  /**
   * POST /StructuredReport/prior-comparison with only the current report id: the server compares the
   * report's reviewed current lesions with the prior lesions on the same report (prior-timepoint
   * candidates and attached prior reports).
   */
  async comparePriorLesions(reportId: string): Promise<unknown> {
    const response = await this.send('/StructuredReport/prior-comparison', {
      method: 'POST',
      body: JSON.stringify({ currentReportId: reportId }),
    });
    return await this.readJson(response);
  }

  /**
   * POST /StructuredReport/prior-comparison/link: records a reader's prior-link decision for one current
   * lesion (linked, notAMatch or unlink) and returns the report's prior comparison after the change.
   * Failures are thrown as ReportApiError with the HTTP status (400 refused, 404, 409 signed report).
   */
  async setPriorLesionLink(session: string, request: PriorLesionLinkRequest): Promise<unknown> {
    const response = await this.send('/StructuredReport/prior-comparison/link?' + query({ session }), {
      method: 'POST',
      body: JSON.stringify(request),
    });
    return await this.readJson(response);
  }

  // ---- generate -----------------------------------------------------------------------------

  /** `POST /StructuredReport/Generate`: the whole template in, one suggestion per AI field out. */
  async render(
    session: string,
    reportId: string,
    template: ReportTemplate,
    signal?: AbortSignal,
    options: { allowZeroFindings?: boolean; comparisonFacts?: string[] } = {}
  ): Promise<GenerateReportResult[]> {
    const response = await this.send(
      `/StructuredReport/Generate?${query({ session, structuredReportId: reportId })}`,
      {
        method: 'POST',
        // allowZeroFindings is sent only after the radiologist confirmed generating with no findings.
        body: JSON.stringify({
          reportItemsIds: [],
          template,
          analysisMode: 'Full',
          ...(options.allowZeroFindings === true ? { allowZeroFindings: true } : {}),
          ...(options.comparisonFacts && options.comparisonFacts.length > 0 ? { comparisonFacts: options.comparisonFacts } : {}),
        }),
        signal,
      },
      this.renderTimeoutMs
    );
    const data = await this.readJson(response);
    if (!Array.isArray(data)) {
      throw this.unexpected('The server answered with an unexpected format.');
    }
    return data as GenerateReportResult[];
  }

  // ---- HL7 orders (/api/orders) -------------------------------------------------------------
  // The tenant and the user come from the token. Identifiers go in the body, never the URL. Never cached.

  /** The report's order(s), matched from the study's Study Instance UID and accession. */
  async matchOrders(request: { reportId: string; studyInstanceUid: string | null; accessionNumber: string | null }): Promise<OrderMatch> {
    const response = await this.send('/orders/match', {
      method: 'POST',
      cache: 'no-store',
      body: JSON.stringify(request),
    });
    return this.toOrderMatch(await this.readJson(response));
  }

  /** Records which orders this report answers. 409: the orders changed, or the report is signed. */
  async confirmOrders(request: { reportId: string; orderKeys: OrderKey[] }): Promise<OrderMatch> {
    const response = await this.send('/orders/links', {
      method: 'PUT',
      cache: 'no-store',
      body: JSON.stringify(request),
    });
    return this.toOrderMatch(await this.readJson(response));
  }

  /**
   * Whether HL7 orders are on for the signed-in user's tenant: `GET /api/orders/settings`, the existing tenant orders
   * settings read. Settings only, no order rows.
   */
  async orderSettings(): Promise<OrderSettings> {
    const response = await this.send('/orders/settings', { method: 'GET', cache: 'no-store' });
    const result = parseOrderSettings(await this.readJson(response));
    if (!result) {
      throw this.unexpected('The orders settings have an unexpected format.');
    }
    return result;
  }

  /** The tenant's orders for these accessions (at most 100), with image availability when asked. */
  async queryOrders(request: { accessions: string[]; includeImages?: boolean }, signal?: AbortSignal): Promise<OrderQueryResult> {
    const response = await this.send('/orders/query', {
      method: 'POST',
      cache: 'no-store',
      body: JSON.stringify({ accessions: request.accessions, includeImages: request.includeImages === true, sinceDays: 90 }),
      signal,
    });
    const result = parseOrderQuery(await this.readJson(response));
    if (!result) {
      throw this.unexpected('The orders list has an unexpected format.');
    }
    return result;
  }

  /** Prior reports associated with an HL7 order (`GET /api/orders/{orderKey}/priors`). Never cached. */
  async getOrderPriors(orderKey: OrderKey, signal?: AbortSignal): Promise<OrderPriorsResult> {
    const response = await this.send(`/orders/${encodeURIComponent(orderKey)}/priors`, {
      method: 'GET',
      cache: 'no-store',
      signal,
    });
    const result = parseOrderPriors(await this.readJson(response));
    if (!result) {
      throw this.unexpected('The order priors have an unexpected format.');
    }
    return result;
  }

  /** Prior radiology reports fetched from the EHR FHIR server on a SMART launch (`POST /api/Fhircast/Smart/Priors`). Never cached. */
  async fetchSmartPriors(request: SmartPriorsRequest, signal?: AbortSignal): Promise<SmartPriorsResult> {
    const payload: Record<string, unknown> = {
      accessToken: request.accessToken,
      patientId: request.patientId,
      ...(request.hubId ? { hubId: request.hubId } : {}),
      ...(request.modality ? { modality: request.modality } : {}),
      ...(request.bodyPart ? { bodyPart: request.bodyPart } : {}),
      ...(typeof request.lookbackYears === 'number' && request.lookbackYears > 0 ? { lookbackYears: request.lookbackYears } : {}),
      ...(request.excludeAccession ? { excludeAccession: request.excludeAccession } : {}),
    };
    const response = await this.send('/Fhircast/Smart/Priors', {
      method: 'POST',
      cache: 'no-store',
      body: JSON.stringify(payload),
      signal,
    });
    const result = parseSmartPriors(await this.readJson(response));
    if (!result) {
      throw this.unexpected('The FHIR prior reports have an unexpected format.');
    }
    return result;
  }

  // ---- plumbing -----------------------------------------------------------------------------

  /**
   * One request with the bearer token. A `401` asks for a token once more and retries once; any
   * non-2xx answer after that is thrown. Unreachable and timed-out requests are thrown too.
   */
  private async send(
    path: string,
    init: RequestInit & { signal?: AbortSignal },
    timeoutMs: number = this.requestTimeoutMs
  ): Promise<Response> {
    const url = `${this.options.baseUrl().replace(/\/+$/, '')}${path}`;

    const attempt = async (): Promise<Response> => {
      const token = await this.options.getAccessToken();
      if (init.signal?.aborted) {
        // cancelled while the token was being resolved: do not start the request
        throw new DOMException('The request was cancelled.', 'AbortError');
      }
      const headers = new Headers(init.headers);
      // A JSON body gets its type here; a file upload (FormData) must not, or the boundary is lost.
      if (typeof init.body === 'string' && !headers.has('Content-Type')) {
        headers.set('Content-Type', 'application/json');
      }
      if (token) {
        headers.set('Authorization', `Bearer ${token}`);
      }

      const timeout = new AbortController();
      const timer = setTimeout(() => timeout.abort(), timeoutMs);
      const onCallerAbort = () => timeout.abort();
      init.signal?.addEventListener('abort', onCallerAbort);

      try {
        return await this.fetchImpl(url, { ...init, headers, signal: timeout.signal });
      } catch (error) {
        if (init.signal?.aborted) {
          throw error;
        }
        if (timeout.signal.aborted) {
          throw ReportApiError.timedOut();
        }
        throw ReportApiError.unreachable();
      } finally {
        clearTimeout(timer);
        init.signal?.removeEventListener('abort', onCallerAbort);
      }
    };

    let response = await attempt();
    if (response.status === 401) {
      response = await attempt();
    }
    if (!response.ok) {
      throw await ReportApiError.fromResponse(response);
    }
    return response;
  }

  private async readJson(response: Response): Promise<any> {
    try {
      return await response.json();
    } catch {
      throw this.unexpected('The server answered with something that is not JSON.');
    }
  }

  private unexpected(message: string): ReportApiError {
    return new ReportApiError(message, undefined, 'Something went wrong', [message]);
  }

  private toDefaults(raw: any): TemplateDefaults {
    const defaults = camelizeKeys<TemplateDefaults>(raw);
    if (!defaults || typeof defaults !== 'object') {
      throw this.unexpected('The template defaults have an unexpected format.');
    }
    return defaults;
  }

  private toOrderMatch(raw: unknown): OrderMatch {
    const match = parseOrderMatch(raw);
    if (!match) {
      throw this.unexpected('The order status has an unexpected format.');
    }
    return match;
  }

  private toItem(raw: any): ReportItem {
    const item = camelizeKeys<ReportItem>(raw);
    if (!item || typeof item !== 'object' || !item.itemID) {
      throw this.unexpected('The server did not return the saved item.');
    }
    return item;
  }

  private toReport(raw: any): Report {
    const report = camelizeKeys<Report>(raw) ?? ({} as Report);
    // The study context is ordinary typed items (PatientInfo, ClinicalInfo, Technique with a source): every item is listed.
    report.items = Array.isArray(report.items) ? report.items.filter(item => item && typeof item === 'object') : [];
    return report;
  }

  // ---- report check & template recommendation ----------------------------------------------

  /** Advisory AI check of the stored report for contradictions, laterality, missed findings/measurements, and impression gaps. */
  async checkReport(session: string, reportId: string): Promise<unknown> {
    const response = await this.send(
      `/StructuredReport/CheckReport?${query({ session, structuredReportId: reportId })}`,
      { method: 'POST' }
    );
    return this.readJson(response);
  }

  /** Persists the draft's selected template and typed choice state (PUT /StructuredReport/Template). */
  async saveTemplateChoice(
    session: string,
    reportId: string,
    templateId: string | null | undefined,
    choiceState: 'manual' | 'accepted' | 'dismissed' | 'automatic',
  ): Promise<Report> {
    const response = await this.send(
      `/StructuredReport/Template?${query({ session, structuredReportId: reportId })}`,
      {
        method: 'PUT',
        body: JSON.stringify({
          ...(templateId ? { templateId } : {}),
          choiceState,
        }),
      },
    );
    return this.toReport(await this.readJson(response));
  }

  /** Recommends up to 3 published templates matching non-PHI study metadata and/or technique text. */
  async recommendTemplates(payload: Record<string, unknown>): Promise<unknown> {
    const response = await this.send('/StructuredReportTemplate/Recommend', {
      method: 'POST',
      body: JSON.stringify(payload),
    });
    return this.readJson(response);
  }
}
