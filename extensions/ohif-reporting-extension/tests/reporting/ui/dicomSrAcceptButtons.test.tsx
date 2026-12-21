import React from 'react';
import { fireEvent, render, waitFor } from '@testing-library/react';
import ReportDataView from '../../../src/reporting/ui/ReportDataView';

function makeService(items: any[]) {
  const acceptDicomSrItem = jest.fn().mockResolvedValue(undefined);
  const service: any = {
    getInitState: () => 'ready',
    getState: () => 'ready',
    getBusy: () => false,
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
    addItem: jest.fn(),
    updateItem: jest.fn(),
    removeItem: jest.fn(),
  };
  return { service, acceptDicomSrItem };
}

describe('ReportDataView DICOM SR Accept buttons', () => {
  it('calls service.acceptDicomSrItem when clicking Accept on a DICOM SR finding and measurement', async () => {
    const { service, acceptDicomSrItem } = makeService([
      {
        itemID: 'sr-finding-1',
        itemType: 'Finding',
        itemText: 'Pulmonary nodule 6 mm',
        source: 'DicomSr',
      },
      {
        itemID: 'sr-meas-1',
        itemType: 'Measurement',
        itemText: 'Length 6.0 mm',
        source: 'DicomSr',
      },
    ]);

    const { getAllByTestId } = render(<ReportDataView service={service} />);

    const buttons = getAllByTestId('accept-dicom-sr');
    expect(buttons.length).toBe(2);

    fireEvent.click(buttons[0]);
    fireEvent.click(buttons[1]);

    await waitFor(() => {
      expect(acceptDicomSrItem).toHaveBeenCalledWith('sr-finding-1');
      expect(acceptDicomSrItem).toHaveBeenCalledWith('sr-meas-1');
    });
  });
});
