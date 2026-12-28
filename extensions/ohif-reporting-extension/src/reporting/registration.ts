import { ReportApiClient } from './api/ReportApiClient';
import ReportingDataService from './service/ReportingDataService';
import { getActiveStudyMetadata } from './studyMetadata';
import { templateHintFor } from './template/templateHint';
import { resolveHartrenReportApiUrl } from '../utils/hartrenApiUrl';
import { resolveHartrenConfig } from '../sdk/hartrenConfig';
import { resolveSmartPriorsContext } from './autoLoadPriors';

/** The signed-in user's token from `ohifAssistantService`, or null when signed out. */
export function accessTokenFor(servicesManager: any): () => Promise<string | null> {
  return async () => {
    try {
      return (await servicesManager.services.ohifAssistantService?.getAccessToken?.()) || null;
    } catch {
      // no token (signed out or the token could not be read): the caller gets null and decides what to do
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

/**
 * Registers `reportingDataService`. The token and the session come from the Assistant extension's
 * `ohifAssistantService`, which is looked up when needed (it may be registered after this one).
 */
export const reportingDataServiceRegistration = {
  name: 'reportingDataService',
  create: ({ servicesManager }: { servicesManager: any }) => {
    const api = createReportApiClient(servicesManager);
    return new ReportingDataService({
      api,
      getStudyMetadata: () => getActiveStudyMetadata(servicesManager),
      getDisplaySets: () => {
        const displaySetService =
          servicesManager?.services?.displaySetService ?? servicesManager?.services?.DisplaySetService;
        const sets = displaySetService?.getActiveDisplaySets?.();
        return Array.isArray(sets) ? sets : [];
      },
      // `template=<uid>` from the viewer's address, only for the study it came with.
      getPreferredTemplateId: () => {
        const study = servicesManager.services.ohifAssistantService?.getClientId?.();
        return templateHintFor(study && study !== 'unknown-study-instance-uid' ? study : null);
      },
      // The confirmed order's exam reason becomes the Assistant's Study context indication. Best effort.
      onOrderExamReason: (reason, reportId) => servicesManager.services.ohifAssistantService?.setOrderIndication?.(reason, reportId),
      // FHIR prior auto-load: the host's reporting.getSmartPriorsContext (fresh or refreshed token, also for
      // cross-origin embeds), otherwise a non-expired SMART launch in this viewer's own sessionStorage.
      getSmartPriorsContext: () => resolveSmartPriorsContext(resolveHartrenConfig().reporting.getSmartPriorsContext),
    });
  },
};
