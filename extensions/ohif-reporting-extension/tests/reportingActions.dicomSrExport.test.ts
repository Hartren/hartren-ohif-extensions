import { exportReport } from '../src/reportingActions';
import { ReportApiError } from '../src/reporting/api/ReportApiError';

function setup(error?: unknown) {
  const reportingDataService = {
    exportDicomSr: jest.fn(async () => {
      if (error) throw error;
      return { exported: {}, displaySet: {} };
    }),
  };
  const uiNotificationService = { show: jest.fn() };
  const servicesManager = { services: { reportingDataService, uiNotificationService } };
  return { servicesManager, uiNotificationService };
}

describe('exportReport with DICOM SR', () => {
  it('explains that the report has no DICOM study', async () => {
    const error = new ReportApiError('bad request', 400, 'Bad request', ['bad request'], 'study_instance_uid_required');
    const { servicesManager, uiNotificationService } = setup(error);
    await expect(exportReport(servicesManager, 'dicom-sr')).resolves.toBe(false);
    expect(uiNotificationService.show).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'DICOM SR export needs a DICOM study. This report has no valid Study Instance UID.' })
    );
  });

  it('keeps the generic message for other failures', async () => {
    const { servicesManager, uiNotificationService } = setup(new ReportApiError('x', 500, 'x', ['x']));
    await expect(exportReport(servicesManager, 'dicom-sr')).resolves.toBe(false);
    expect(uiNotificationService.show).toHaveBeenCalledWith(
      expect.objectContaining({ message: 'The DICOM SR could not be exported.' })
    );
  });
});
