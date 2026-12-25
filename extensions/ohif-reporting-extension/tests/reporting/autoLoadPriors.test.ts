import ReportingDataService from '../../src/reporting/service/ReportingDataService';
import { ReportApiError } from '../../src/reporting/api/ReportApiError';
import type { ReportApiClient } from '../../src/reporting/api/ReportApiClient';
import type { OrderKey, OrderMatch } from '../../src/reporting/orders/orderMatch';
import {
  FHIR_PRIOR_SOURCE,
  HL7_PRIOR_SOURCE,
  classifySmartPriorsError,
  filterAndDeduplicatePriors,
  parseOrderPriors,
  parseSmartPriors,
  priorReportSourceLabel,
  priorReportSourceMark,
  readStoredSmartPriorsContext,
  resolveSmartPriorsContext,
  studyPriorFilterOf,
} from '../../src/reporting/autoLoadPriors';
import { resolveHartrenConfig } from '../../src/sdk/hartrenConfig';

/** Builds an unsigned synthetic JWT (header.payload.signature) at run time, so no token-shaped literal sits in the tree. */
function syntheticJwt(payload: Record<string, unknown>): string {
  const part = (value: unknown) => btoa(JSON.stringify(value)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  return [part({ alg: 'none', typ: 'JWT' }), part(payload), 'sig'].join('.');
}

function matchedOrder(orderKey = 'ord-1', accession = 'ACC-100'): OrderMatch {
  return {
    status: 'matched',
    source: 'accession',
    frozen: false,
    canConfirm: false,
    examReason: null,
    orders: [
      {
        orderKey: orderKey as OrderKey,
        placerOrderNumber: 'PL-1',
        fillerOrderNumber: 'FL-1',
        accession,
        procedureCode: 'CT-CHEST',
        procedureText: 'CT Chest',
        orderingProviderName: 'Dr. Ordering',
        orderedUtc: '2026-12-20T10:00:00Z',
        orderStatus: 'active',
        confirmed: true,
        worklistStatus: 'inProgress',
        signedReportId: null,
        signedSessionId: null,
      },
    ],
  };
}

function flush(): Promise<void> {
  return new Promise(resolve => setTimeout(resolve, 0));
}

function makeMockApi(overrides: Partial<ReportApiClient> = {}): ReportApiClient {
  let nextId = 1;
  return {
    getReport: jest.fn(async () => ({
      reportID: 'rep-1',
      items: [],
      letterStatus: 'Draft',
    })),
    createReport: jest.fn(async () => ({ reportID: 'rep-1', items: [] })),
    listTemplates: jest.fn(async () => [
      { templateId: 'tpl-1', name: 'CT Chest', sections: [{ sectionName: 'Findings', fields: [{ name: 'findings', template: '' }] }] },
    ]),
    getUserData: jest.fn(async () => ({})),
    getTemplateDefaults: jest.fn(async () => null),
    getReportMergeContext: jest.fn(async () => null),
    createItem: jest.fn(async (_session: string, _reportId: string, payload: Record<string, unknown>) => ({
      itemID: `item-${nextId++}`,
      itemType: String(payload.itemType ?? 'PriorReport'),
      itemText: String(payload.itemText ?? ''),
      ...(payload.source ? { source: String(payload.source) } : {}),
    })),
    orderSettings: jest.fn(async () => ({ status: 'ok' as const, defaultTab: 'reports' as const })),
    matchOrders: jest.fn(async () => matchedOrder()),
    confirmOrders: jest.fn(async () => matchedOrder()),
    getOrderPriors: jest.fn(async () => ({ status: 'ok' as const, priors: [] })),
    fetchSmartPriors: jest.fn(async () => ({ priors: [] })),
    ...overrides,
  } as unknown as ReportApiClient;
}

describe('autoLoadPriors helpers', () => {
  it('parses HL7 order priors and normalizes keys', () => {
    const parsed = parseOrderPriors({
      Status: 'ok',
      Priors: [
        {
          Accession: 'ACC-099',
          StudyInstanceUid: '1.2.3.4',
          ReportDate: '2025-11-01T00:00:00Z',
          Modality: 'CT',
          BodyPart: 'CHEST',
          ProcedureText: 'CT Chest',
          ResultStatus: 'F',
          Source: 'hl7',
          Text: '  CT Chest 2025\r\nStable 5 mm nodule.  ',
          IsHartrenEcho: false,
          HartrenReportId: null,
        },
        {
          Text: '   ',
        },
      ],
    });
    expect(parsed).not.toBeNull();
    expect(parsed?.status).toBe('ok');
    expect(parsed?.priors).toHaveLength(1);
    expect(parsed?.priors[0].text).toBe('CT Chest 2025\nStable 5 mm nodule.');
    expect(parsed?.priors[0].accession).toBe('ACC-099');
  });

  it('parses FHIR SMART priors', () => {
    const parsed = parseSmartPriors({
      priors: [
        {
          accession: 'ACC-088',
          studyInstanceUid: null,
          imagingStudyId: 'ImagingStudy/1',
          reportDate: '2025-05-01T00:00:00Z',
          modality: 'CT',
          bodyPart: 'CHEST',
          procedureText: 'CT Chest',
          resultStatus: 'final',
          source: 'fhir',
          text: 'Prior CT Chest: no acute abnormality.',
          isHartrenEcho: false,
          hartrenReportId: null,
        },
      ],
    });
    expect(parsed?.priors).toHaveLength(1);
    expect(parsed?.priors[0].imagingStudyId).toBe('ImagingStudy/1');
  });

  it('filters Hartren echoes and deduplicates against existing priors and within batch', () => {
    const incoming = [
      {
        accession: 'ACC-1',
        studyInstanceUid: null,
        reportDate: null,
        modality: 'CT',
        bodyPart: 'CHEST',
        procedureText: null,
        resultStatus: 'F',
        source: 'hl7',
        text: 'Echo report text',
        isHartrenEcho: true,
        hartrenReportId: 'hr-1',
      },
      {
        accession: 'ACC-2',
        studyInstanceUid: null,
        reportDate: null,
        modality: 'CT',
        bodyPart: 'CHEST',
        procedureText: null,
        resultStatus: 'F',
        source: 'hl7',
        text: 'Manual prior already on report',
        isHartrenEcho: false,
        hartrenReportId: null,
      },
      {
        accession: 'ACC-3',
        studyInstanceUid: null,
        reportDate: null,
        modality: 'CT',
        bodyPart: 'CHEST',
        procedureText: null,
        resultStatus: 'F',
        source: 'hl7',
        text: 'New prior report A',
        isHartrenEcho: false,
        hartrenReportId: null,
      },
      {
        accession: 'ACC-3',
        studyInstanceUid: null,
        reportDate: null,
        modality: 'CT',
        bodyPart: 'CHEST',
        procedureText: null,
        resultStatus: 'F',
        source: 'hl7',
        text: 'Duplicate accession text',
        isHartrenEcho: false,
        hartrenReportId: null,
      },
    ];
    const existing = [
      { itemType: 'PriorReport', itemText: '  manual prior already on report  ' },
      { itemType: 'Finding', itemText: 'New prior report A' },
    ];
    const result = filterAndDeduplicatePriors(incoming, existing);
    expect(result.map(p => p.accession)).toEqual(['ACC-3']);
  });

  it('maps prior source marks and labels cleanly', () => {
    expect(priorReportSourceMark('HL7')).toBe('HL7');
    expect(priorReportSourceMark('FHIR')).toBe('FHIR');
    expect(priorReportSourceMark('DicomSr')).toBe('SR');
    expect(priorReportSourceMark(null)).toBe('TXT');
    expect(priorReportSourceLabel('HL7')).toBe('HL7');
    expect(priorReportSourceLabel('FHIR')).toBe('FHIR');
    expect(priorReportSourceLabel('DicomSr')).toBe('DICOM SR');
    expect(priorReportSourceLabel(undefined)).toBeNull();
  });

  it('classifies SMART 401/403 and 502 errors into non-blocking notices', () => {
    expect(classifySmartPriorsError(new ReportApiError('Unauthorized', 401, 'Unauthorized', [], 'fhir_unauthorized')).kind).toBe('unauthorized');
    expect(classifySmartPriorsError(new ReportApiError('Forbidden', 403, 'Forbidden', [], 'fhir_unauthorized')).kind).toBe('unauthorized');
    expect(classifySmartPriorsError(new ReportApiError('Bad Gateway', 502, 'Bad Gateway', [], 'fhir_unavailable')).kind).toBe('unavailable');
  });

  it('extracts modality, bodyPart, and stored SMART credentials', () => {
    expect(studyPriorFilterOf({ Modality: 'CT', BodyPartExamined: 'CHEST' })).toEqual({ modality: 'CT', bodyPart: 'CHEST' });
    const fakeStorage = {
      getItem: () => JSON.stringify({ hubId: 'hub-1', patientId: 'pat-9', result: { accessToken: 'tok-xyz' } }),
    };
    expect(readStoredSmartPriorsContext(fakeStorage)).toEqual({ hubId: 'hub-1', accessToken: 'tok-xyz', patientId: 'pat-9' });
  });

  it('ignores a stored SMART token that has expired (expiresAt, grantedAt + expiresIn, or JWT exp)', () => {
    const store = (value: unknown) => ({ getItem: () => JSON.stringify(value) });
    const now = Date.parse('2026-12-23T10:00:00Z');
    const base = { hubId: 'hub-1', patientId: 'pat-9' };

    // expiresAt in the past (ISO string or epoch ms)
    expect(readStoredSmartPriorsContext(store({ ...base, expiresAt: '2026-12-23T09:00:00Z', result: { accessToken: 'tok' } }), now)).toBeNull();
    expect(readStoredSmartPriorsContext(store({ ...base, result: { accessToken: 'tok', expiresAt: now - 1000 } }), now)).toBeNull();
    // expiresAt in the future
    expect(readStoredSmartPriorsContext(store({ ...base, expiresAt: now + 60_000, result: { accessToken: 'tok' } }), now)).toEqual({
      hubId: 'hub-1',
      accessToken: 'tok',
      patientId: 'pat-9',
    });

    // grantedAt + expiresIn (seconds)
    expect(
      readStoredSmartPriorsContext(store({ ...base, grantedAt: now - 3600_000, result: { accessToken: 'tok', expiresIn: 300 } }), now)
    ).toBeNull();
    expect(
      readStoredSmartPriorsContext(store({ ...base, grantedAt: now - 60_000, result: { accessToken: 'tok', expiresIn: 300 } }), now)
    ).toMatchObject({ accessToken: 'tok' });

    // JWT exp claim
    const expiredJwt = syntheticJwt({ exp: Math.floor(now / 1000) - 3600 });
    const freshJwt = syntheticJwt({ exp: Math.floor(now / 1000) + 3600 });
    expect(readStoredSmartPriorsContext(store({ ...base, result: { accessToken: expiredJwt } }), now)).toBeNull();
    expect(readStoredSmartPriorsContext(store({ ...base, result: { accessToken: freshJwt } }), now)).toMatchObject({ accessToken: freshJwt });
  });

  it('prefers a host-supplied async getSmartPriorsContext over session storage', async () => {
    const host = jest.fn(async () => ({ hubId: 'hub-host', accessToken: 'fresh-token', patientId: 'pat-host' }));
    await expect(resolveSmartPriorsContext(host)).resolves.toEqual({ hubId: 'hub-host', accessToken: 'fresh-token', patientId: 'pat-host' });
    expect(host).toHaveBeenCalledTimes(1);
    // A host that reports no launch, fails, or returns an incomplete context means no SMART context.
    await expect(resolveSmartPriorsContext(async () => null)).resolves.toBeNull();
    await expect(resolveSmartPriorsContext(() => Promise.reject(new Error('refresh failed')))).resolves.toBeNull();
    await expect(resolveSmartPriorsContext(() => ({ accessToken: '', patientId: 'pat' }))).resolves.toBeNull();
    expect(resolveHartrenConfig({ config: { reporting: { getSmartPriorsContext: host } } }).reporting.getSmartPriorsContext).toBe(host);
    expect(
      resolveHartrenConfig({ config: { hartren: { reporting: { getSmartPriorsContext: host } } } }).reporting.getSmartPriorsContext
    ).toBe(host);
    expect(resolveHartrenConfig({ config: { hartren: {} } }).reporting.getSmartPriorsContext).toBeUndefined();
  });

  it('resolves autoLoadPriors config option (default true, supports opt-out)', () => {
    expect(resolveHartrenConfig({ config: { hartren: {} } }).reporting.autoLoadPriors).toBe(true);
    expect(resolveHartrenConfig({ config: { hartren: { reporting: { autoLoadPriors: false, priorLookbackYears: 3 } } } }).reporting).toMatchObject({
      autoLoadPriors: false,
      priorLookbackYears: 3,
    });
  });
});

describe('ReportingDataService automatic prior loading', () => {
  it('auto-loads HL7 order priors when a study matches an order, skipping echoes and existing duplicates', async () => {
    const api = makeMockApi({
      getReport: jest.fn(async () => ({
        reportID: 'rep-1',
        items: [{ itemID: 'manual-1', itemType: 'PriorReport', itemText: 'Existing manual prior' }],
        letterStatus: 'Draft',
      })),
      getOrderPriors: jest.fn(async () => ({
        status: 'ok' as const,
        priors: [
          {
            accession: 'ACC-OLD-1',
            studyInstanceUid: null,
            reportDate: '2025-10-01T00:00:00Z',
            modality: 'CT',
            bodyPart: 'CHEST',
            procedureText: 'CT Chest',
            resultStatus: 'F',
            source: 'hl7',
            text: 'Existing manual prior',
            isHartrenEcho: false,
            hartrenReportId: null,
          },
          {
            accession: 'ACC-ECHO',
            studyInstanceUid: null,
            reportDate: '2025-09-01T00:00:00Z',
            modality: 'CT',
            bodyPart: 'CHEST',
            procedureText: 'CT Chest',
            resultStatus: 'F',
            source: 'hl7',
            text: 'Hartren echo text',
            isHartrenEcho: true,
            hartrenReportId: 'rep-old',
          },
          {
            accession: 'ACC-OLD-2',
            studyInstanceUid: null,
            reportDate: '2025-08-01T00:00:00Z',
            modality: 'CT',
            bodyPart: 'CHEST',
            procedureText: 'CT Chest',
            resultStatus: 'F',
            source: 'hl7',
            text: 'Prior CT chest 2025: stable 6 mm nodule.',
            isHartrenEcho: false,
            hartrenReportId: null,
          },
        ],
      })),
    });

    const service = new ReportingDataService({
      api,
      getSmartPriorsContext: () => null,
    });
    service.setSession({ sessionId: 'sess-1', reportId: 'rep-1' });
    await service.initialize();
    await service.getOrders().check();
    await flush();

    expect(api.getOrderPriors).toHaveBeenCalledWith('ord-1');
    expect(api.createItem).toHaveBeenCalledTimes(1);
    expect(api.createItem).toHaveBeenCalledWith('sess-1', 'rep-1', {
      itemType: 'PriorReport',
      itemText: 'Prior CT chest 2025: stable 6 mm nodule.',
      source: HL7_PRIOR_SOURCE,
    });

    // Re-checking the same order does not re-fetch or duplicate
    await service.getOrders().check();
    await flush();
    expect(api.getOrderPriors).toHaveBeenCalledTimes(1);
    expect(api.createItem).toHaveBeenCalledTimes(1);
  });

  it('fails silently when HL7 priors are disabled, empty, or forbidden', async () => {
    const disabledApi = makeMockApi({
      getOrderPriors: jest.fn(async () => ({ status: 'disabled' as const, priors: [] })),
    });
    const svc1 = new ReportingDataService({ api: disabledApi, getSmartPriorsContext: () => null });
    svc1.setSession({ sessionId: 'sess-1', reportId: 'rep-1' });
    await svc1.initialize();
    await svc1.getOrders().check();
    await flush();
    expect(disabledApi.createItem).not.toHaveBeenCalled();
    expect(svc1.getPriorNotice()).toBeNull();

    const forbiddenApi = makeMockApi({
      getOrderPriors: jest.fn(async () => {
        throw new ReportApiError('Forbidden', 403);
      }),
    });
    const svc2 = new ReportingDataService({ api: forbiddenApi, getSmartPriorsContext: () => null });
    svc2.setSession({ sessionId: 'sess-2', reportId: 'rep-1' });
    await svc2.initialize();
    await svc2.getOrders().check();
    await flush();
    expect(forbiddenApi.createItem).not.toHaveBeenCalled();
    expect(svc2.getPriorNotice()).toBeNull();
  });

  it('auto-loads FHIR SMART priors with study modality, bodyPart, excludeAccession, and lookbackYears, deduplicating against HL7/manual priors', async () => {
    const api = makeMockApi({
      getReport: jest.fn(async () => ({
        reportID: 'rep-1',
        items: [{ itemID: 'hl7-1', itemType: 'PriorReport', itemText: 'Shared prior text', source: 'HL7' }],
        letterStatus: 'Draft',
      })),
      fetchSmartPriors: jest.fn(async () => ({
        priors: [
          {
            accession: 'ACC-SHARED',
            studyInstanceUid: null,
            reportDate: '2025-07-01T00:00:00Z',
            modality: 'CT',
            bodyPart: 'CHEST',
            procedureText: 'CT Chest',
            resultStatus: 'final',
            source: 'fhir',
            text: 'Shared prior text',
            isHartrenEcho: false,
            hartrenReportId: null,
          },
          {
            accession: 'ACC-FHIR-1',
            studyInstanceUid: null,
            reportDate: '2024-06-01T00:00:00Z',
            modality: 'CT',
            bodyPart: 'CHEST',
            procedureText: 'CT Chest',
            resultStatus: 'final',
            source: 'fhir',
            text: 'FHIR prior CT chest 2024: no acute cardiopulmonary disease.',
            isHartrenEcho: false,
            hartrenReportId: null,
          },
        ],
      })),
    });

    const service = new ReportingDataService({
      api,
      priorLookbackYears: 5,
      getStudyMetadata: () => ({
        studyInstanceUID: '1.2.840.1',
        instance: { AccessionNumber: 'ACC-CURRENT', Modality: 'CT', BodyPartExamined: 'CHEST' },
      }),
      getSmartPriorsContext: () => ({ hubId: 'hub-ehr', accessToken: 'smart-token-1', patientId: 'pat-42' }),
    });
    service.setSession({ sessionId: 'sess-1', reportId: 'rep-1' });
    await service.initialize();
    await flush();

    expect(api.fetchSmartPriors).toHaveBeenCalledWith({
      hubId: 'hub-ehr',
      accessToken: 'smart-token-1',
      patientId: 'pat-42',
      modality: 'CT',
      bodyPart: 'CHEST',
      lookbackYears: 5,
      excludeAccession: 'ACC-CURRENT',
    });
    expect(api.createItem).toHaveBeenCalledTimes(1);
    expect(api.createItem).toHaveBeenCalledWith('sess-1', 'rep-1', {
      itemType: 'PriorReport',
      itemText: 'FHIR prior CT chest 2024: no acute cardiopulmonary disease.',
      source: FHIR_PRIOR_SOURCE,
    });
    expect(service.getPriorNotice()).toBeNull();
  });

  it('sets a non-blocking notice on FHIR SMART 401/403 and 502 errors without stalling reporting', async () => {
    const unauthApi = makeMockApi({
      fetchSmartPriors: jest.fn(async () => {
        throw new ReportApiError('Unauthorized', 401, 'Unauthorized', [], 'fhir_unauthorized');
      }),
    });
    const svc1 = new ReportingDataService({
      api: unauthApi,
      getSmartPriorsContext: () => ({ hubId: 'hub-1', accessToken: 'expired', patientId: 'pat-1' }),
    });
    svc1.setSession({ sessionId: 'sess-1', reportId: 'rep-1' });
    await svc1.initialize();
    await flush();
    expect(svc1.getInitState()).toBe('ready');
    expect(svc1.getPriorNotice()).toMatch(/authorization/i);

    const unavailableApi = makeMockApi({
      fetchSmartPriors: jest.fn(async () => {
        throw new ReportApiError('Bad Gateway', 502, 'Bad Gateway', [], 'fhir_unavailable');
      }),
    });
    const svc2 = new ReportingDataService({
      api: unavailableApi,
      getSmartPriorsContext: () => ({ hubId: 'hub-1', accessToken: 'tok', patientId: 'pat-1' }),
    });
    svc2.setSession({ sessionId: 'sess-2', reportId: 'rep-1' });
    await svc2.initialize();
    await flush();
    expect(svc2.getInitState()).toBe('ready');
    expect(svc2.getPriorNotice()).toMatch(/temporarily unavailable/i);
  });

  it('respects autoLoadPriors: false opt-out for both HL7 and FHIR SMART priors', async () => {
    const api = makeMockApi();
    const service = new ReportingDataService({
      api,
      autoLoadPriors: false,
      getSmartPriorsContext: () => ({ hubId: 'hub-1', accessToken: 'tok', patientId: 'pat-1' }),
    });
    service.setSession({ sessionId: 'sess-1', reportId: 'rep-1' });
    await service.initialize();
    await service.getOrders().check();
    await service.loadSmartPriors({ hubId: 'hub-1', accessToken: 'tok', patientId: 'pat-1' });
    await flush();

    expect(api.getOrderPriors).not.toHaveBeenCalled();
    expect(api.fetchSmartPriors).not.toHaveBeenCalled();
    expect(api.createItem).not.toHaveBeenCalled();
  });

  it('uses a host-supplied async SMART context and ignores an expired token in session storage', async () => {
    const expired = JSON.stringify({
      hubId: 'hub-stored',
      patientId: 'pat-stored',
      expiresAt: '2000-01-01T00:00:00Z',
      result: { accessToken: 'stored-expired' },
    });
    window.sessionStorage.setItem('hartren.fhircast.smart', expired);
    try {
      // Same-origin fallback: the expired stored token is not used, so no request is sent.
      const fallbackApi = makeMockApi();
      const fallback = new ReportingDataService({ api: fallbackApi });
      fallback.setSession({ sessionId: 'sess-1', reportId: 'rep-1' });
      await fallback.initialize();
      await flush();
      await flush();
      expect(fallbackApi.fetchSmartPriors).not.toHaveBeenCalled();

      // Host provider (for example a cross-origin embed) returns a refreshed token asynchronously.
      const hostApi = makeMockApi();
      const host = jest.fn(async () => ({ hubId: 'hub-host', accessToken: 'refreshed-token', patientId: 'pat-host' }));
      const service = new ReportingDataService({ api: hostApi, getSmartPriorsContext: () => resolveSmartPriorsContext(host) });
      service.setSession({ sessionId: 'sess-1', reportId: 'rep-1' });
      await service.initialize();
      await flush();
      await flush();
      expect(host).toHaveBeenCalledTimes(1);
      expect(hostApi.fetchSmartPriors).toHaveBeenCalledTimes(1);
      expect(hostApi.fetchSmartPriors).toHaveBeenCalledWith(expect.objectContaining({ accessToken: 'refreshed-token', patientId: 'pat-host' }));
    } finally {
      window.sessionStorage.removeItem('hartren.fhircast.smart');
    }
  });

  it('retries HL7 and FHIR prior lookups after a transient failure instead of marking them loaded', async () => {
    let hl7Calls = 0;
    const api = makeMockApi({
      getOrderPriors: jest.fn(async () => {
        hl7Calls += 1;
        if (hl7Calls === 1) {
          throw new ReportApiError('Service Unavailable', 503);
        }
        return {
          status: 'ok' as const,
          priors: [
            {
              accession: 'ACC-OLD-2',
              studyInstanceUid: null,
              reportDate: '2025-08-01T00:00:00Z',
              modality: 'CT',
              bodyPart: 'CHEST',
              procedureText: 'CT Chest',
              resultStatus: 'F',
              source: 'hl7',
              text: 'Prior CT chest 2025: stable 6 mm nodule.',
              isHartrenEcho: false,
              hartrenReportId: null,
            },
          ],
        };
      }),
    });
    const service = new ReportingDataService({ api, getSmartPriorsContext: () => null });
    service.setSession({ sessionId: 'sess-1', reportId: 'rep-1' });
    await service.initialize();
    await service.getOrders().check();
    await flush();
    expect(api.getOrderPriors).toHaveBeenCalledTimes(1);
    expect(api.createItem).not.toHaveBeenCalled();

    await service.getOrders().check();
    await flush();
    expect(api.getOrderPriors).toHaveBeenCalledTimes(2);
    expect(api.createItem).toHaveBeenCalledTimes(1);

    // Loaded after success: a further check does not fetch again.
    await service.getOrders().check();
    await flush();
    expect(api.getOrderPriors).toHaveBeenCalledTimes(2);

    let fhirCalls = 0;
    const fhirApi = makeMockApi({
      fetchSmartPriors: jest.fn(async () => {
        fhirCalls += 1;
        if (fhirCalls === 1) {
          throw new ReportApiError('Bad Gateway', 502, 'Bad Gateway', [], 'fhir_unavailable');
        }
        return { priors: [] };
      }),
    });
    const fhir = new ReportingDataService({ api: fhirApi, getSmartPriorsContext: () => null });
    fhir.setSession({ sessionId: 'sess-2', reportId: 'rep-1' });
    await fhir.initialize();
    const context = { hubId: 'hub-1', accessToken: 'tok', patientId: 'pat-1' };
    await fhir.loadSmartPriors(context);
    expect(fhirApi.fetchSmartPriors).toHaveBeenCalledTimes(1);
    expect(fhir.getPriorNotice()).toMatch(/temporarily unavailable/i);
    await fhir.loadSmartPriors(context);
    expect(fhirApi.fetchSmartPriors).toHaveBeenCalledTimes(2);
    expect(fhir.getPriorNotice()).toBeNull();
    await fhir.loadSmartPriors(context);
    expect(fhirApi.fetchSmartPriors).toHaveBeenCalledTimes(2);
  });

  it('does not send a second HL7 or FHIR prior lookup while the first is still in flight', async () => {
    let releaseHl7: (value: { status: 'ok'; priors: [] }) => void = () => undefined;
    const api = makeMockApi({
      getOrderPriors: jest.fn(() => new Promise<{ status: 'ok'; priors: [] }>(resolve => (releaseHl7 = resolve))),
      fetchSmartPriors: jest.fn(() => new Promise<{ priors: [] }>(() => undefined)),
    });
    const service = new ReportingDataService({ api, getSmartPriorsContext: () => null });
    service.setSession({ sessionId: 'sess-1', reportId: 'rep-1' });
    await service.initialize();
    await service.getOrders().check();
    await service.getOrders().check();
    await flush();
    expect(api.getOrderPriors).toHaveBeenCalledTimes(1);
    releaseHl7({ status: 'ok', priors: [] });
    await flush();

    const context = { hubId: 'hub-1', accessToken: 'tok', patientId: 'pat-1' };
    void service.loadSmartPriors(context);
    void service.loadSmartPriors(context);
    await flush();
    expect(api.fetchSmartPriors).toHaveBeenCalledTimes(1);
  });

  it('discards HL7 and FHIR prior responses that arrive after switching to another report', async () => {
    let releaseHl7: (value: unknown) => void = () => undefined;
    let releaseFhir: (value: unknown) => void = () => undefined;
    const prior = {
      accession: 'ACC-OLD-2',
      studyInstanceUid: null,
      reportDate: '2025-08-01T00:00:00Z',
      modality: 'CT',
      bodyPart: 'CHEST',
      procedureText: 'CT Chest',
      resultStatus: 'F',
      source: 'hl7',
      text: 'Prior from the previous report.',
      isHartrenEcho: false,
      hartrenReportId: null,
    };
    const api = makeMockApi({
      getReport: jest.fn(async (_session: string, reportId: string) => ({ reportID: reportId, items: [], letterStatus: 'Draft' })),
      matchOrders: jest.fn(async (request: { reportId: string }) =>
        request.reportId === 'rep-1' ? matchedOrder() : { ...matchedOrder(), status: 'none' as const, orders: [] }
      ),
      getOrderPriors: jest.fn(() => new Promise(resolve => (releaseHl7 = resolve))),
      fetchSmartPriors: jest.fn(() => new Promise(resolve => (releaseFhir = resolve))),
    });
    const service = new ReportingDataService({ api, getSmartPriorsContext: () => null });
    service.setSession({ sessionId: 'sess-1', reportId: 'rep-1' });
    await service.initialize();
    await service.getOrders().check();
    void service.loadSmartPriors({ hubId: 'hub-1', accessToken: 'tok', patientId: 'pat-1' });
    await flush();
    expect(api.getOrderPriors).toHaveBeenCalledTimes(1);
    expect(api.fetchSmartPriors).toHaveBeenCalledTimes(1);

    // Switch to another report before either lookup answers.
    service.setSession({ sessionId: 'sess-1', reportId: 'rep-2' });
    await service.initialize();
    releaseHl7({ status: 'ok', priors: [prior] });
    releaseFhir({ priors: [{ ...prior, source: 'fhir' }] });
    await flush();
    await flush();

    expect(api.createItem).not.toHaveBeenCalled();
    expect(service.getPriorNotice()).toBeNull();
  });

  it('skips cancelled orders (orderStatus Cancelled) when no order is confirmed', async () => {
    const order = (orderKey: string, orderStatus: 'Active' | 'Changed' | 'Cancelled') => ({
      ...matchedOrder(orderKey).orders[0],
      orderKey: orderKey as OrderKey,
      orderStatus,
      confirmed: false,
    });
    const api = makeMockApi({
      matchOrders: jest.fn(async () => ({
        ...matchedOrder(),
        orders: [order('ord-cancelled', 'Cancelled'), order('ord-changed', 'Changed')],
      })),
    });
    const service = new ReportingDataService({ api, getSmartPriorsContext: () => null });
    service.setSession({ sessionId: 'sess-1', reportId: 'rep-1' });
    await service.initialize();
    await service.getOrders().check();
    await flush();
    expect(api.getOrderPriors).not.toHaveBeenCalledWith('ord-cancelled');
    expect(api.getOrderPriors).toHaveBeenCalledWith('ord-changed');
  });
});
