import { exportReport } from '../src/reportingActions';

function setup(result: boolean | 'not-saved' | Error = true) {
  const reportingDataService = {
    exportStructured: jest.fn(async () => {
      if (result instanceof Error) throw result;
      return result;
    }),
    exportHtml: jest.fn(async () => true),
    exportPdf: jest.fn(async () => true),
    printReport: jest.fn(async () => true),
  };
  const uiNotificationService = { show: jest.fn() };
  const servicesManager = { services: { reportingDataService, uiNotificationService } };
  return { servicesManager, reportingDataService, uiNotificationService };
}

describe('exportReport with JSON and CSV', () => {
  it.each(['json', 'csv'] as const)('%s goes to exportStructured, not to Print', async kind => {
    const { servicesManager, reportingDataService } = setup(true);
    await expect(exportReport(servicesManager, kind)).resolves.toBe(true);
    expect(reportingDataService.exportStructured).toHaveBeenCalledWith(kind);
    expect(reportingDataService.printReport).not.toHaveBeenCalled();
  });

  it('warns when there is nothing to export', async () => {
    const { servicesManager, uiNotificationService } = setup(false);
    await expect(exportReport(servicesManager, 'csv')).resolves.toBe(false);
    expect(uiNotificationService.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'There is nothing to export yet.' }));
  });

  it('shows an error when saving fails', async () => {
    const { servicesManager, uiNotificationService } = setup(new Error('disk'));
    await expect(exportReport(servicesManager, 'json')).resolves.toBe(false);
    expect(uiNotificationService.show).toHaveBeenCalledWith(expect.objectContaining({ message: 'The report could not be exported.' }));
  });

  it('a dismissed phone Save button is not reported as a success or an error', async () => {
    const { servicesManager, uiNotificationService } = setup('not-saved');
    await expect(exportReport(servicesManager, 'json')).resolves.toBe(false);
    expect(uiNotificationService.show).not.toHaveBeenCalled();
  });
});
