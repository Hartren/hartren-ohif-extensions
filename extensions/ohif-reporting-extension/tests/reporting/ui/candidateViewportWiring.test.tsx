import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';
import ReportDataView from '../../../src/reporting/ui/ReportDataView';
import { CandidateViewportBridge } from '../../../src/sdk/CandidateViewportBridge';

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
});
