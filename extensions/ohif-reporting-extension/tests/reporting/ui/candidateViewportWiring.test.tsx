import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';
import ReportDataView from '../../../src/reporting/ui/ReportDataView';
import { CandidateViewportBridge } from '../../../src/sdk/CandidateViewportBridge';
import { OhifViewerAdapter } from '../../../src/sdk/OhifViewerAdapter';

function makeService(items: any[]) {
  const acceptCandidateItem = jest.fn().mockResolvedValue(undefined);
  const rejectCandidateItem = jest.fn().mockResolvedValue(undefined);
  const restoreCandidateItem = jest.fn().mockResolvedValue(undefined);
  const acceptDicomSrItem = jest.fn().mockResolvedValue(undefined);
  const service: any = {
    getInitState: () => 'ready',
    getState: () => 'ready',
    getBusy: () => ({ creating: false }),
    isLocked: () => false,
    isReportLocked: () => false,
    isLoading: () => false,
    getItems: () => items,
    getDirtyItemIds: () => [],
    getDirtyTypes: () => [],
    getCitedItemIds: () => [],
    getFindingLinks: () => [],
    getMeasurementLinks: () => [],
    getPriorReports: () => [],
    getPriorReportsLoaded: () => true,
    getGuidelineSuggestions: () => [],
    getGuidelinesEnabled: () => false,
    subscribe: () => ({ unsubscribe: () => {} }),
    acceptDicomSrItem,
    acceptCandidateItem,
    rejectCandidateItem,
    restoreCandidateItem,
    addItem: jest.fn(),
    updateItem: jest.fn(),
    removeItem: jest.fn(),
  };
  return { service, acceptCandidateItem, rejectCandidateItem, restoreCandidateItem };
}

describe('ReportDataView external-AI candidate viewport bridge wiring', () => {
  const boxGeometry = {
    kind: 'box' as const,
    seriesInstanceUid: '1.2.840.10008.1.2.3.4',
    sopInstanceUid: '1.2.840.10008.1.2.3.5',
    frameNumber: 20,
    x: 120,
    y: 80,
    width: 44,
    height: 36,
  };

  it('jumps to image and shows overlay via CandidateViewportBridge when clicking a candidate finding or measurement', async () => {
    const showImage = jest.fn().mockResolvedValue(undefined);
    const showOverlay = jest.fn().mockResolvedValue(undefined);
    const clearOverlay = jest.fn();
    const bridge = new CandidateViewportBridge({
      capabilities: { showImage: true, showOverlay: true },
      showImage,
      showOverlay,
      clearOverlay,
    });

    const { service, acceptCandidateItem, rejectCandidateItem } = makeService([
      {
        itemID: 'cand-finding-1',
        itemType: 'Finding',
        itemText: 'Right upper lobe nodule',
        source: 'ExternalAi',
        provenance: { modelName: 'LungCAD', modelVersion: '2.1', source: 'ExternalAi' },
        review: { state: 'pending' },
        geometry: boxGeometry,
      },
      {
        itemID: 'cand-meas-1',
        itemType: 'Measurement',
        itemText: JSON.stringify({ name: 'Long Axis', value: 6.2, unit: 'mm' }),
        draftText: '6.2 mm right lung nodule',
        source: 'ExternalAi',
        provenance: { modelName: 'LungCAD', modelVersion: '2.1', source: 'ExternalAi' },
        review: { state: 'pending' },
        geometry: boxGeometry,
      },
    ]);

    const { getAllByTestId } = render(<ReportDataView service={service} candidateBridge={bridge} />);

    const jumpButtons = getAllByTestId('jump-candidate');
    expect(jumpButtons).toHaveLength(2);
    fireEvent.click(jumpButtons[0]);

    await waitFor(() => {
      expect(showImage).toHaveBeenCalledWith({
        seriesInstanceUid: boxGeometry.seriesInstanceUid,
        sopInstanceUid: boxGeometry.sopInstanceUid,
        frame: 20,
      });
      expect(showOverlay).toHaveBeenCalledWith(boxGeometry);
    });

    const acceptButtons = getAllByTestId('accept-candidate');
    expect(acceptButtons).toHaveLength(2);
    fireEvent.click(acceptButtons[0]);
    await waitFor(() => {
      expect(acceptCandidateItem).toHaveBeenCalledWith('cand-finding-1');
    });

    const rejectButtons = getAllByTestId('reject-candidate');
    expect(rejectButtons).toHaveLength(2);
    fireEvent.click(rejectButtons[1]);
    await waitFor(() => {
      expect(clearOverlay).toHaveBeenCalled();
      expect(rejectCandidateItem).toHaveBeenCalledWith('cand-meas-1');
    });
  });

  it('moves rejected candidates into a collapsible section with Restore', async () => {
    const { service, restoreCandidateItem } = makeService([
      {
        itemID: 'cand-rejected-1',
        itemType: 'Finding',
        itemText: 'Dismissed candidate',
        source: 'ExternalAi',
        provenance: { modelName: 'LungCAD', modelVersion: '2.1', source: 'ExternalAi' },
        review: { state: 'rejected' },
      },
    ]);

    const { getByTestId } = render(<ReportDataView service={service} />);
    expect(getByTestId('rejected-candidates-section')).toBeTruthy();

    fireEvent.click(getByTestId('restore-candidate'));
    await waitFor(() => {
      expect(restoreCandidateItem).toHaveBeenCalledWith('cand-rejected-1');
    });
  });

  describe('candidate finding text markup', () => {
    const geometry = {
      kind: 'box' as const,
      seriesInstanceUid: '1.2.840.10008.1.2.3.4',
      sopInstanceUid: '1.2.840.10008.1.2.3.5',
      frameNumber: 20,
      x: 120,
      y: 80,
      width: 44,
      height: 36,
    };
    const longText = 'Right upper lobe nodule. '.repeat(40);

    function candidate(extra: Record<string, unknown> = {}) {
      return {
        itemID: 'cand-finding-long',
        itemType: 'Finding',
        itemText: longText,
        source: 'ExternalAi',
        provenance: { modelName: 'LungCAD', modelVersion: '2.1', source: 'ExternalAi' },
        review: { state: 'pending' },
        geometry,
        ...extra,
      };
    }

    let scrollSpy: jest.SpyInstance;
    let clientSpy: jest.SpyInstance;
    beforeEach(() => {
      scrollSpy = jest.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(200);
      clientSpy = jest.spyOn(HTMLElement.prototype, 'clientHeight', 'get').mockReturnValue(40);
    });
    afterEach(() => {
      scrollSpy.mockRestore();
      clientSpy.mockRestore();
    });

    it('renders no nested button and clicking Show more does not jump the viewport', async () => {
      const showImage = jest.fn().mockResolvedValue(undefined);
      const showOverlay = jest.fn().mockResolvedValue(undefined);
      const bridge = new CandidateViewportBridge({
        capabilities: { showImage: true, showOverlay: true },
        showImage,
        showOverlay,
        clearOverlay: jest.fn(),
      });
      const onJump = jest.spyOn(bridge, 'onJump');
      const { service } = makeService([candidate()]);

      const { container, getByText, getByTestId } = render(<ReportDataView service={service} candidateBridge={bridge} />);

      expect(container.querySelectorAll('button button')).toHaveLength(0);
      expect(container.querySelectorAll('button div, button p')).toHaveLength(0);

      const showMore = getByText('Show more');
      expect(showMore.closest('button')).toBe(showMore);
      fireEvent.click(showMore);
      await waitFor(() => {
        expect(getByText('Show less')).toBeTruthy();
      });
      expect(onJump).not.toHaveBeenCalled();
      expect(showImage).not.toHaveBeenCalled();

      // The candidate badge still jumps to the candidate.
      fireEvent.click(getByTestId('jump-candidate'));
      await waitFor(() => {
        expect(onJump).toHaveBeenCalledTimes(1);
      });
    });
  });

  it('renders "Image N of M" on measurement and comparison rows and jumps both current and prior viewports on comparison click', async () => {
    const currentJumpToWorld = jest.fn();
    const priorJumpToWorld = jest.fn();
    const displaySets = [
      {
        displaySetInstanceUID: 'ds-ct-curr',
        StudyInstanceUID: 'study-curr',
        SeriesInstanceUID: 'ser-ct-curr',
        Modality: 'CT',
        FrameOfReferenceUID: 'for-curr',
        instances: [
          { SOPInstanceUID: 'sop-curr-1', InstanceNumber: 1, ImagePositionPatient: [0, 0, -10] },
          { SOPInstanceUID: 'sop-curr-2', InstanceNumber: 2, ImagePositionPatient: [1, 2, -20] },
        ],
      },
      {
        displaySetInstanceUID: 'ds-ct-prior',
        StudyInstanceUID: 'study-prior',
        SeriesInstanceUID: 'ser-ct-prior',
        Modality: 'CT',
        FrameOfReferenceUID: 'for-prior',
        instances: [
          { SOPInstanceUID: 'sop-prior-1', InstanceNumber: 1, ImagePositionPatient: [5, 6, -30] },
        ],
      },
    ];
    const viewports = new Map([
      ['vp-fused', { displaySetInstanceUIDs: ['ds-ct-curr', 'ds-pt-curr'] }],
      ['vp-prior', { displaySetInstanceUIDs: ['ds-ct-prior'] }],
    ]);
    const adapter = new OhifViewerAdapter({
      services: {
        displaySetService: { getActiveDisplaySets: () => displaySets },
        viewportGridService: {
          getActiveViewportId: () => 'vp-fused',
          setActiveViewportId: jest.fn(),
          getState: () => ({ activeViewportId: 'vp-fused', viewports }),
        },
        cornerstoneViewportService: {
          getCornerstoneViewport: (id: string) =>
            id === 'vp-prior'
              ? { setVolumes: jest.fn(), jumpToWorld: priorJumpToWorld, getFrameOfReferenceUID: () => 'for-prior', render: jest.fn() }
              : { setVolumes: jest.fn(), jumpToWorld: currentJumpToWorld, getFrameOfReferenceUID: () => 'for-curr', render: jest.fn() },
        },
      },
    } as any);
    const bridge = new CandidateViewportBridge(adapter);

    const { service } = makeService([
      {
        itemID: 'curr-1',
        itemType: 'Measurement',
        itemText: JSON.stringify({
          name: 'Long Axis',
          value: 14.2,
          unit: 'mm',
          studyUid: 'study-curr',
          seriesUid: 'ser-ct-curr',
          sopUid: 'sop-curr-2',
        }),
        source: 'ExternalAi',
        review: { state: 'accepted' },
        tracking: { trackingId: 'L1', trackingUniqueIdentifier: 'uid-L1' },
      },
      {
        itemID: 'prior-rep-1',
        itemType: 'PriorReport',
        itemText: 'Prior PET/CT',
        priorLesions: [
          {
            // Saved PriorLesion shape: trackingUid alone finds the lesion when the row names no prior candidate.
            trackingUid: 'uid-L1',
            studyInstanceUid: 'study-prior',
            seriesInstanceUid: 'ser-ct-prior',
            sopInstanceUid: 'sop-prior-1',
            frame: 1,
            measurements: [{ name: 'Long Axis', value: 18, unit: 'mm' }],
          },
        ],
      },
    ]);
    service.getPriorComparisonRows = () => [
      {
        currentCandidateId: 'curr-1',
        trackingId: 'L1',
        trackingUniqueIdentifier: 'uid-L1',
        label: 'L1',
        matchStatus: 'matched',
        matchLabel: 'Matched',
        imageReference: { studyUid: 'study-curr', seriesUid: 'ser-ct-curr', sopUid: 'sop-curr-2' },
        measurements: [{ name: 'Long Axis', unit: 'mm', priorValue: 18, currentValue: 14.2, changeValue: -3.8 }],
      },
    ];
    service.getPriorComparisonReportId = () => 'rep-1';

    const { getAllByText, getByTestId } = render(<ReportDataView service={service} candidateBridge={bridge} />);

    // Both the measurement row and the comparison row render "Image 2 of 2"
    const imagePosMatches = getAllByText(/Image 2 of 2/);
    expect(imagePosMatches.length).toBeGreaterThanOrEqual(2);

    // Clicking the comparison row jumps BOTH current fused viewport AND prior viewport
    fireEvent.click(getByTestId('lesion-comparison-row-curr-1'));
    await waitFor(() => {
      expect(currentJumpToWorld).toHaveBeenCalledWith([1, 2, -20]);
      expect(priorJumpToWorld).toHaveBeenCalledWith([5, 6, -30]);
    });
  });

  describe('comparison rows with an explicit prior candidate', () => {
    function setup(priorCandidateId: string | undefined, matchStatus: 'matched' | 'unmatched' | 'new' = 'matched') {
      const currentJumpToWorld = jest.fn();
      const priorSetImageIdIndex = jest.fn((_index: number) => undefined);
      const displaySets = [
        {
          displaySetInstanceUID: 'ds-ct-curr',
          StudyInstanceUID: 'study-curr',
          SeriesInstanceUID: 'ser-ct-curr',
          Modality: 'CT',
          instances: [{ SOPInstanceUID: 'sop-curr', InstanceNumber: 1, ImagePositionPatient: [1, 2, -20] }],
        },
        {
          displaySetInstanceUID: 'ds-mr-prior',
          StudyInstanceUID: 'study-prior',
          SeriesInstanceUID: 'ser-mr-prior',
          Modality: 'MR',
          instances: [{ SOPInstanceUID: 'sop-prior-multi', InstanceNumber: 1, NumberOfFrames: 5 }],
        },
      ];
      const viewports = new Map([
        ['vp-fused', { displaySetInstanceUIDs: ['ds-ct-curr', 'ds-pt-curr'] }],
        ['vp-prior', { displaySetInstanceUIDs: ['ds-mr-prior'] }],
      ]);
      const adapter = new OhifViewerAdapter({
        services: {
          displaySetService: { getActiveDisplaySets: () => displaySets },
          viewportGridService: {
            getActiveViewportId: () => 'vp-fused',
            setActiveViewportId: jest.fn(),
            getState: () => ({ activeViewportId: 'vp-fused', viewports }),
          },
          cornerstoneViewportService: {
            getCornerstoneViewport: (id: string) =>
              id === 'vp-prior'
                ? { setImageIdIndex: priorSetImageIdIndex, render: jest.fn() }
                : { setVolumes: jest.fn(), jumpToWorld: currentJumpToWorld, render: jest.fn() },
          },
        },
      } as any);
      const bridge = new CandidateViewportBridge(adapter);
      const jump = jest.spyOn(bridge, 'jumpToComparisonLesion');
      const { service } = makeService([
        {
          itemID: 'curr-1',
          itemType: 'Measurement',
          itemText: JSON.stringify({
            name: 'Long Axis',
            value: 14.2,
            unit: 'mm',
            studyUid: 'study-curr',
            seriesUid: 'ser-ct-curr',
            sopUid: 'sop-curr',
          }),
          source: 'ExternalAi',
          review: { state: 'accepted' },
          tracking: { trackingId: 'L1', trackingUniqueIdentifier: 'uid-current' },
        },
        {
          itemID: 'prior-rep-1',
          itemType: 'PriorReport',
          itemText: 'Prior MR',
          priorLesions: [
            {
              // Shares the current lesion's tracking ID, but is not the prior lesion the reader chose.
              trackingId: 'L1',
              trackingUid: 'uid-other',
              studyInstanceUid: 'study-prior',
              seriesInstanceUid: 'ser-mr-prior',
              sopInstanceUid: 'sop-prior-multi',
              frame: 1,
              measurements: [{ name: 'Long Axis', value: 9, unit: 'mm' }],
            },
            {
              trackingId: 'P7:a',
              trackingUid: 'uid-prior-7',
              studyInstanceUid: 'study-prior',
              seriesInstanceUid: 'ser-mr-prior',
              sopInstanceUid: 'sop-prior-multi',
              frame: 3,
              measurements: [{ name: 'Long Axis', value: 18, unit: 'mm' }],
            },
          ],
        },
        {
          itemID: 'prior-item-2',
          itemType: 'Measurement',
          itemText: JSON.stringify({
            name: 'Long Axis',
            value: 12,
            unit: 'mm',
            studyUid: 'study-prior',
            seriesUid: 'ser-mr-prior',
            sopUid: 'sop-prior-multi',
          }),
          source: 'ExternalAi',
          review: { state: 'accepted' },
        },
      ]);
      service.getPriorComparisonRows = () => [
        {
          currentCandidateId: 'curr-1',
          ...(priorCandidateId ? { priorCandidateId } : {}),
          trackingId: 'L1',
          trackingUniqueIdentifier: 'uid-current',
          label: 'L1',
          matchStatus,
          matchedBy: matchStatus === 'matched' ? 'manualLink' : undefined,
          matchLabel: matchStatus === 'matched' ? 'Linked to prior' : 'No prior match, confirm',
          measurements: [{ name: 'Long Axis', unit: 'mm', priorValue: 18, currentValue: 14.2 }],
        },
      ];
      service.getPriorComparisonReportId = () => 'rep-1';
      const view = render(<ReportDataView service={service} candidateBridge={bridge} />);
      fireEvent.click(view.getByTestId('lesion-comparison-row-curr-1'));
      return { jump, currentJumpToWorld, priorSetImageIdIndex };
    }

    afterEach(() => jest.restoreAllMocks());

    it.each([
      ['tracking ID', 'prior-rep-1:P7:a'],
      ['tracking UID', 'prior-rep-1:uid-prior-7'],
    ])('jumps to the linked lesion inside a PriorReport identified by its %s', async (_name, priorCandidateId) => {
      const { jump, currentJumpToWorld, priorSetImageIdIndex } = setup(priorCandidateId);
      await waitFor(() => {
        expect(currentJumpToWorld).toHaveBeenCalledWith([1, 2, -20]);
        // Frame 3 of the multi-frame prior image is index 2.
        expect(priorSetImageIdIndex).toHaveBeenCalledWith(2);
      });
      expect(jump).toHaveBeenCalledWith(
        expect.objectContaining({
          prior: {
            studyInstanceUid: 'study-prior',
            seriesInstanceUid: 'ser-mr-prior',
            sopInstanceUid: 'sop-prior-multi',
            frame: 3,
          },
        })
      );
    });

    it('still jumps to a prior candidate given as a plain report item ID', async () => {
      const { jump, priorSetImageIdIndex } = setup('prior-item-2');
      await waitFor(() => expect(priorSetImageIdIndex).toHaveBeenCalledWith(0));
      expect(jump.mock.calls[0][0].prior).toEqual(
        expect.objectContaining({
          studyInstanceUid: 'study-prior',
          seriesInstanceUid: 'ser-mr-prior',
          sopInstanceUid: 'sop-prior-multi',
        })
      );
    });

    it.each(['unmatched', 'new'] as const)('moves only the current viewport for a row marked %s', async status => {
      const { jump, currentJumpToWorld, priorSetImageIdIndex } = setup(undefined, status);
      await waitFor(() => expect(currentJumpToWorld).toHaveBeenCalledWith([1, 2, -20]));
      expect(jump.mock.calls[0][0].prior).toBeNull();
      expect(priorSetImageIdIndex).not.toHaveBeenCalled();
    });

    it('does not move the prior viewport when the only lesion with the same tracking ID has a different tracking UID', async () => {
      const { jump, currentJumpToWorld, priorSetImageIdIndex } = setup(undefined);
      await waitFor(() => expect(currentJumpToWorld).toHaveBeenCalledWith([1, 2, -20]));
      expect(jump.mock.calls[0][0].prior).toBeNull();
      expect(priorSetImageIdIndex).not.toHaveBeenCalled();
    });
  });
});
