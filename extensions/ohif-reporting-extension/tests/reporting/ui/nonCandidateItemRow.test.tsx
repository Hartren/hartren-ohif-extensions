import React from 'react';
import { render } from '@testing-library/react';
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
  return { service };
}

describe('ReportDataView non-candidate ItemRow', () => {
  it('renders non-candidate rows with their source tooltips', () => {
    const { service } = makeService([
      { itemID: 'dicom-1', itemType: 'Finding', itemText: 'Axial chest image', source: 'Dicom' },
      { itemID: 'order-1', itemType: 'Finding', itemText: 'Chest pain', source: 'Order' },
      { itemID: 'manual-1', itemType: 'Finding', itemText: 'No pleural effusion', source: 'Manual' },
    ]);

    const { container, getByText, queryByTestId } = render(<ReportDataView service={service} />);

    expect(getByText('Axial chest image')).toBeTruthy();
    expect(getByText('Chest pain')).toBeTruthy();
    expect(getByText('No pleural effusion')).toBeTruthy();
    expect(container.querySelector('[data-item-id="dicom-1"] .rr-source-tag')?.getAttribute('title'))
      .toBe("From the images' DICOM header");
    expect(container.querySelector('[data-item-id="order-1"] .rr-source-tag')?.getAttribute('title'))
      .toBe('From the confirmed HL7 order');
    expect(queryByTestId('accept-dicom-sr')).toBeNull();
  });
});
