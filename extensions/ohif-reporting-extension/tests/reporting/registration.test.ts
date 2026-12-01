/**
 * Reporting sends report requests to the same Hartren API as the Assistant, whatever Hartren keys
 * the viewer config has (none, only the sign-in `hartren` block, or `hartrenApiUrl`). A relative
 * URL would go to the viewer's own origin.
 */
const requested: string[] = [];
let client: any = null;

jest.mock('../../src/reporting/api/ReportApiClient', () => {
  const actual = jest.requireActual('../../src/reporting/api/ReportApiClient');
  return {
    ...actual,
    ReportApiClient: class extends actual.ReportApiClient {
      constructor(options: any) {
        const fetchImpl = jest.fn(async (url: string) => {
          requested.push(url);
          return {
            ok: true,
            status: 200,
            headers: { get: () => 'application/json' },
            json: async () => [],
            text: async () => '[]',
            clone() {
              return this;
            },
          } as any;
        });
        super({ ...options, fetchImpl });
        client = this;
      }
    },
  };
});

import { reportingDataServiceRegistration } from '../../src/reporting/registration';
import { resolveHartrenApiUrl } from '../../../ohif-assistant-extension/src/utils/hartrenApiUrl';

async function firstRequestWith(config: any): Promise<string> {
  (window as any).config = config;
  requested.length = 0;
  reportingDataServiceRegistration.create({
    servicesManager: { services: { ohifAssistantService: { getAccessToken: async () => 'token', getClientId: () => null } } },
  } as any);
  await client.listTemplates();
  return requested[0];
}

describe('Reporting API base', () => {
  it('uses the sign-in apiUrl when only `hartren` is set, the same base as the Assistant', async () => {
    const config = { hartren: { apiUrl: 'https://api.example.test/api', clientId: 'hartren-ohif' } };
    expect(await firstRequestWith(config)).toBe('https://api.example.test/api/StructuredReportTemplate');
    expect(resolveHartrenApiUrl(config)).toBe('https://api.example.test/api');
  });

  it('uses the Hartren API with no Hartren keys at all', async () => {
    expect(await firstRequestWith({})).toBe('https://api.hartren.com/api/StructuredReportTemplate');
  });

  it('lets hartrenApiUrl, then ohifBaseUrl, win', async () => {
    expect(await firstRequestWith({ hartrenApiUrl: 'https://a.example.test/api', hartren: { apiUrl: 'https://b.example.test/api' } })).toBe(
      'https://a.example.test/api/StructuredReportTemplate'
    );
    expect(await firstRequestWith({ ohifBaseUrl: 'https://r.example.test/api', hartrenApiUrl: 'https://a.example.test/api' })).toBe(
      'https://r.example.test/api/StructuredReportTemplate'
    );
  });
});
