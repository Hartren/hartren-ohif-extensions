import { ReportApiClient } from './api/ReportApiClient';
import ReportingDataService from './service/ReportingDataService';
import { getActiveStudyMetadata } from './studyMetadata';
import { templateHintFor } from './template/templateHint';
import { resolveHartrenReportApiUrl } from '../../../ohif-assistant-extension/src/utils/hartrenApiUrl';

/**
 * Registers `reportingDataService`. The token and the session come from the Assistant extension's
 * `ohifAssistantService`, which is looked up when needed (it may be registered after this one).
 */
/** The signed-in user's token from `ohifAssistantService`, or null when signed out. */
export function accessTokenFor(servicesManager: any): () => Promise<string | null> {
  return async () => {
    try {
      return (await servicesManager.services.ohifAssistantService?.getAccessToken?.()) || null;
    } catch {
      // no token: the request goes without one and the server answers 401, which the panel shows
      return null;
    }
  };
}

/** The API client with the signed-in user's token from `ohifAssistantService`. */
export function createReportApiClient(servicesManager: any): ReportApiClient {
  return new ReportApiClient({
    baseUrl: () => resolveHartrenReportApiUrl((window as any).config),
    getAccessToken: accessTokenFor(servicesManager),
  });
}

export const reportingDataServiceRegistration = {
  name: 'reportingDataService',
  create: ({ servicesManager }: { servicesManager: any }) => {
    const api = createReportApiClient(servicesManager);
    return new ReportingDataService({
      api,
      getStudyMetadata: () => getActiveStudyMetadata(servicesManager),
      // `template=<uid>` from the viewer's address, only for the study it came with.
      getPreferredTemplateId: () => {
        const study = servicesManager.services.ohifAssistantService?.getClientId?.();
        return templateHintFor(study && study !== 'unknown-study-instance-uid' ? study : null);
      },
      // The confirmed order's exam reason becomes the Assistant's Study context indication. Best effort.
      onOrderExamReason: (reason, reportId) => servicesManager.services.ohifAssistantService?.setOrderIndication?.(reason, reportId),
    });
  },
};
