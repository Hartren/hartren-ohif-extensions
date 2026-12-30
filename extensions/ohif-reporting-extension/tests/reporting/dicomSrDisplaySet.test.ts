import {
  COMPREHENSIVE_3D_SR_SOP_CLASS_UID,
  SANDBOX_WATERMARK,
  SR_DISPLAY_SET_PREFIX,
  buildClientDicomSrDisplaySet,
  buildDicomSrMetadataFromStudy,
  isValidDicomPart10,
  jumpToDicomSrMeasurement,
  readStowRsConfig,
  readUserDelegatedAuthorizationHeader,
} from '../../src/reporting/dicomSrDisplaySet';
import { exportReport, stowDicomSrAfterSign, signReport } from '../../src/reportingActions';

/** Mirrors OHIF's DisplaySetService, whose addDisplaySets is variadic. */
function fakeDisplaySetService() {
  const active: unknown[] = [{ displaySetInstanceUID: 'ct-1', Modality: 'CT' }];
  return {
    active,
    getActiveDisplaySets: jest.fn(() => [...active]),
    deleteDisplaySet: jest.fn(),
    makeDisplaySets: jest.fn(),
    addDisplaySets: jest.fn((...displaySets: unknown[]) => {
      active.push(...displaySets);
      return displaySets;
    }),
  };
}

function expectDisplaySetsUntouched(service: ReturnType<typeof fakeDisplaySetService>) {
  expect(service.addDisplaySets).not.toHaveBeenCalled();
  expect(service.makeDisplaySets).not.toHaveBeenCalled();
  expect(service.deleteDisplaySet).not.toHaveBeenCalled();
  expect(service.active).toHaveLength(1);
}

function syntheticPart10Bytes(): ArrayBuffer {
  const buf = new Uint8Array(160);
  buf[128] = 0x44; // D
  buf[129] = 0x49; // I
  buf[130] = 0x43; // C
  buf[131] = 0x4d; // M
  return buf.buffer;
}

describe('dicomSrDisplaySet', () => {
  const STUDY_UID = '1.2.826.0.1.3680043.8.498.200001';
  const SERIES_UID = '1.2.826.0.1.3680043.8.498.200002';
  const SOP_UID = '1.2.826.0.1.3680043.8.498.200003';
  const TRACK_UID = '1.2.826.0.1.3680043.8.498.200004';

  it('validates DICOM Part 10 preamble and magic bytes', () => {
    expect(isValidDicomPart10(syntheticPart10Bytes())).toBe(true);
    expect(isValidDicomPart10(new ArrayBuffer(64))).toBe(false);
    expect(isValidDicomPart10(new Uint8Array(140))).toBe(false);
  });

  it('builds an OHIF client-side TID 1500 SR displaySet with measurements, confirmed links, and sandbox marker', () => {
    const items: any[] = [
      {
        itemID: 'm1',
        itemType: 'Measurement',
        itemText: JSON.stringify({
          name: 'Liver lesion',
          value: '14.2',
          unit: 'mm',
          sourceUid: 'viewer-meas-1',
          studyUid: STUDY_UID,
          seriesUid: SERIES_UID,
          sopUid: SOP_UID,
          frame: 2,
          trackingId: 'Lesion-1',
          trackingUid: TRACK_UID,
          coordinates: [
            [12.5, 44.1, -80.0],
            [26.7, 44.1, -80.0],
          ],
        }),
      },
      {
        itemID: 'f1',
        itemType: 'Finding',
        itemText: '14.2 mm hypodense hepatic lesion.',
        links: [
          { linkId: 'l1', measurementItemId: 'm1', state: 'linked' },
          { linkId: 'l2', measurementItemId: 'm2', state: 'rejected' },
        ],
      },
    ];

    const ds = buildClientDicomSrDisplaySet({
      reportId: 'rep-syn-1',
      studyInstanceUid: STUDY_UID,
      items,
      letterStatus: 'Signed',
      exported: {
        bytes: syntheticPart10Bytes(),
        fileName: 'hartren-sandbox-sr.dcm',
        sopInstanceUid: '2.25.1001',
        seriesInstanceUid: '2.25.1002',
        sandbox: true,
      },
    });

    expect(ds.displaySetInstanceUID).toBe(`${SR_DISPLAY_SET_PREFIX}rep-syn-1`);
    expect(ds.Modality).toBe('SR');
    expect(ds.SOPClassUID).toBe(COMPREHENSIVE_3D_SR_SOP_CLASS_UID);
    expect(ds.StudyInstanceUID).toBe(STUDY_UID);
    expect(ds.SeriesDescription).toContain(SANDBOX_WATERMARK);
    expect(ds.isHydratable).toBe(true);
    expect(ds.isClientGenerated).toBe(true);
    expect(ds.sandbox).toBe(true);
    expect(ds.measurements).toHaveLength(1);
    expect(ds.measurements[0]).toMatchObject({
      uid: 'm1',
      sourceUid: 'viewer-meas-1',
      label: 'Liver lesion',
      displayText: ['14.2 mm'],
      SOPInstanceUID: SOP_UID,
      referenceSeriesUID: SERIES_UID,
      referenceStudyUID: STUDY_UID,
      frameNumber: 2,
      trackingIdentifier: 'Lesion-1',
      trackingUniqueIdentifier: TRACK_UID,
      finding: '14.2 mm hypodense hepatic lesion.',
    });
  });

  it('navigates interactively to the referenced slice via measurementService or SOPInstanceUID fallback', () => {
    const jumpToMeasurement = jest.fn();
    const okLive = jumpToDicomSrMeasurement(
      {
        viewportGridService: { getActiveViewportId: () => 'vp-1' },
        measurementService: {
          getMeasurement: uid => (uid === 'viewer-meas-1' ? { uid } : undefined),
          jumpToMeasurement,
        },
      },
      { uid: 'm1', sourceUid: 'viewer-meas-1', label: 'Nodule', displayText: ['12 mm'] }
    );
    expect(okLive).toBe(true);
    expect(jumpToMeasurement).toHaveBeenCalledWith('vp-1', 'viewer-meas-1');

    const setImageIdIndex = jest.fn();
    const okFallback = jumpToDicomSrMeasurement(
      {
        viewportGridService: { getActiveViewportId: () => 'vp-2' },
        displaySetService: {
          getDisplaySetsForSeries: () => [{ instances: [{ SOPInstanceUID: 'other' }, { SOPInstanceUID: SOP_UID }] }],
        },
        cornerstoneViewportService: {
          getCornerstoneViewport: () => ({ setImageIdIndex }),
        },
      },
      {
        uid: 'm2',
        label: 'Nodule',
        displayText: ['12 mm'],
        SOPInstanceUID: SOP_UID,
        referenceSeriesUID: SERIES_UID,
      }
    );
    expect(okFallback).toBe(true);
    expect(setImageIdIndex).toHaveBeenCalledWith(1);
  });

  it('extracts optional study metadata without inventing missing fields', () => {
    const meta = buildDicomSrMetadataFromStudy(
      { instance: { StudyInstanceUID: STUDY_UID, StudyDescription: 'CT CHEST' } },
      { patientName: 'SYNTHETIC^ONE', patientId: 'SYN-1', accessionNumber: 'ACC-1' },
      { getActiveDisplaySets: () => [{ instances: [{ SOPInstanceUID: SOP_UID, SOPClassUID: '1.2.840.10008.5.1.4.1.1.2' }] }] }
    );
    expect(meta.studyInstanceUid).toBe(STUDY_UID);
    expect(meta.accessionNumber).toBe('ACC-1');
    expect(meta.sopClassUids?.[SOP_UID]).toBe('1.2.840.10008.5.1.4.1.1.2');
    expect(meta.frameOfReferenceUid).toBeUndefined();
  });

  it('exportReport("dicom-sr") downloads without signing or adding a display set', async () => {
    const displaySet = buildClientDicomSrDisplaySet({
      reportId: 'rep-2',
      studyInstanceUid: STUDY_UID,
      items: [],
      exported: {
        bytes: syntheticPart10Bytes(),
        fileName: 'sr.dcm',
        sopInstanceUid: '2.25.10',
        seriesInstanceUid: '2.25.11',
        sandbox: false,
      },
    });
    const displaySetService = fakeDisplaySetService();
    const reportingDataService = {
      sign: jest.fn(),
      exportDicomSr: jest.fn(async () => ({ exported: { bytes: displaySet.dicomSrBytes, fileName: 'sr.dcm', sopInstanceUid: '2.25.10', seriesInstanceUid: '2.25.11', sandbox: false }, displaySet })),
    };
    const servicesManager = {
      services: {
        reportingDataService,
        displaySetService,
        uiNotificationService: { show: jest.fn() },
      },
    };

    const ok = await exportReport(servicesManager, 'dicom-sr');
    expect(ok).toBe(true);
    expect(reportingDataService.exportDicomSr).toHaveBeenCalledWith({ download: true, displaySetService });
    expectDisplaySetsUntouched(displaySetService);
    expect(reportingDataService.sign).not.toHaveBeenCalled();
  });

  it('stowDicomSrAfterSign surfaces STOW-RS error cleanly without un-signing', async () => {
    const prevConfig = (window as any).config;
    (window as any).config = { reporting: { dicomSr: { stowRsUrl: 'https://pacs.example.test/dicom-web' } } };
    try {
      expect(readStowRsConfig()).toEqual({ stowRsUrl: 'https://pacs.example.test/dicom-web' });

      const show = jest.fn();
      const displaySetService = fakeDisplaySetService();
      const reportingDataService = {
        sign: jest.fn(async () => true),
        exportDicomSr: jest.fn(),
        stowDicomSr: jest.fn(async () => ({ stored: false, statusCode: 403, sopInstanceUid: '2.25.20', seriesInstanceUid: '2.25.21', sandbox: false, error: 'Archive denied write-back' })),
      };
      const servicesManager = {
        services: {
          reportingDataService,
          displaySetService,
          uiNotificationService: { show },
        },
      };

      const signed = await signReport(servicesManager);
      expect(signed).toBe(true);
      expect(reportingDataService.stowDicomSr).toHaveBeenCalledTimes(1);
      expect(await stowDicomSrAfterSign(servicesManager)).toBe(false);

      expect(reportingDataService.exportDicomSr).not.toHaveBeenCalled();
      expectDisplaySetsUntouched(displaySetService);
      expect(show).toHaveBeenCalledWith(expect.objectContaining({
        type: 'warning',
        message: expect.stringContaining('The report remains signed'),
      }));
    } finally {
      (window as any).config = prevConfig;
    }
  });
  it('does no DICOM SR work after Sign when STOW-RS is not configured', async () => {
    const prevConfig = (window as any).config;
    (window as any).config = {};
    try {
      const show = jest.fn();
      const displaySetService = fakeDisplaySetService();
      const reportingDataService = { sign: jest.fn(async () => true), exportDicomSr: jest.fn(), stowDicomSr: jest.fn() };
      const servicesManager = { services: { reportingDataService, displaySetService, uiNotificationService: { show } } };

      expect(await signReport(servicesManager)).toBe(true);
      expect(await stowDicomSrAfterSign(servicesManager)).toBe(false);

      expect(reportingDataService.exportDicomSr).not.toHaveBeenCalled();
      expect(reportingDataService.stowDicomSr).not.toHaveBeenCalled();
      expectDisplaySetsUntouched(displaySetService);
      expect(show).toHaveBeenCalledTimes(1);
      expect(show).toHaveBeenCalledWith(expect.objectContaining({ type: 'success' }));
    } finally {
      (window as any).config = prevConfig;
    }
  });

  it('never reads STOW-RS credentials from window.config, and uses the viewer user auth header when present', async () => {
    const prevConfig = (window as any).config;
    (window as any).config = {
      reporting: { dicomSr: { stowRsUrl: 'https://pacs.example.test/dicom-web', authorizationHeader: 'Bearer from-config' } },
    };
    try {
      expect(readStowRsConfig()).toEqual({ stowRsUrl: 'https://pacs.example.test/dicom-web' });
      expect(COMPREHENSIVE_3D_SR_SOP_CLASS_UID).toBe('1.2.840.10008.5.1.4.1.1.88.34');

      const displaySet = buildClientDicomSrDisplaySet({
        reportId: 'rep-signed',
        studyInstanceUid: STUDY_UID,
        items: [],
        letterStatus: 'Signed',
        exported: {
          bytes: syntheticPart10Bytes(),
          fileName: 'sr.dcm',
          sopInstanceUid: '2.25.30',
          seriesInstanceUid: '2.25.31',
          sandbox: false,
        },
      });
      expect(displaySet.SOPClassUID).toBe('1.2.840.10008.5.1.4.1.1.88.34');

      const run = async (userAuthenticationService?: any) => {
        const reportingDataService = {
          sign: jest.fn(async () => true),
          exportDicomSr: jest.fn(),
          stowDicomSr: jest.fn(async () => ({ stored: true, statusCode: 200, sopInstanceUid: '2.25.30', seriesInstanceUid: '2.25.31', sandbox: false })),
        };
        const servicesManager: any = {
          services: {
            reportingDataService,
            displaySetService: fakeDisplaySetService(),
            uiNotificationService: { show: jest.fn() },
            ...(userAuthenticationService ? { userAuthenticationService } : {}),
          },
        };
        expect(await stowDicomSrAfterSign(servicesManager)).toBe(true);
        expect(reportingDataService.exportDicomSr).not.toHaveBeenCalled();
        expectDisplaySetsUntouched(servicesManager.services.displaySetService);
        expect(reportingDataService.stowDicomSr).toHaveBeenCalledTimes(1);
        return (reportingDataService.stowDicomSr.mock.calls[0] as any[])[1]?.authorizationHeader;
      };

      // No user auth: no header, so the server uses its per-tenant STOW-RS credentials.
      expect(await run()).toBeUndefined();
      // OHIF OpenID Connect shape.
      expect(await run({ getAuthorizationHeader: () => ({ Authorization: 'Bearer user-delegated' }) })).toBe('Bearer user-delegated');
      // Plain string shape.
      expect(await run({ getAuthorizationHeader: () => 'Bearer string-token' })).toBe('Bearer string-token');
      // Signed out: implementation returns undefined.
      expect(await run({ getAuthorizationHeader: () => undefined })).toBeUndefined();

      expect(readUserDelegatedAuthorizationHeader({})).toBeUndefined();
    } finally {
      (window as any).config = prevConfig;
    }
  });
});
