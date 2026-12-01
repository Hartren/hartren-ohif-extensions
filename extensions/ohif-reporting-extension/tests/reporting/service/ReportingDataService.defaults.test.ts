import { rawTemplate } from '../../__fixtures__/templates';
import ReportingDataService from '../../../src/reporting/service/ReportingDataService';

// Template defaults in the viewer (locked design, Nov 12 2026): a new report opens in the saved letter's
// template, then the site's preferredTemplateId, then the user's own default, then the organization default
// (each only while published), and only then the last used, then the first. Choosing a template for one
// report never changes a default.

const SESSION = { sessionId: 's1', reportId: 'r1' };
const ORG = rawTemplate({ templateId: 'org-chest', name: 'CT Chest', owner: 'tenant' } as any);
const ORG2 = rawTemplate({ templateId: 'org-brain', name: 'MR Brain', owner: 'tenant' } as any);
const MINE = rawTemplate({ templateId: 'u1/mine', name: 'My Chest', owner: 'user' } as any);

const orgDefault = { templateId: 'org-brain', owner: 'tenant', name: 'MR Brain', available: true };
const userDefault = { templateId: 'org-chest', owner: 'tenant', name: 'CT Chest', available: true };

function makeApi(defaults: any, overrides: Record<string, any> = {}) {
  const api: any = {
    getReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
    createReport: jest.fn(async () => ({ reportID: 'r1', items: [] })),
    listTemplates: jest.fn(async () => [MINE, ORG, ORG2]),
    getUserData: jest.fn(async () => ({})),
    getTemplateDefaults: jest.fn(async () => defaults),
    setMyDefaultTemplate: jest.fn(async () => ({ ...defaults, userDefault, effective: { ...userDefault, source: 'user' } })),
    useOrganizationDefault: jest.fn(async () => ({ ...defaults, userDefault: null, effective: { ...orgDefault, source: 'organization' } })),
    acknowledgeTemplateNotice: jest.fn(async () => defaults),
    ...overrides,
  };
  return api;
}

async function open(api: any, options: { preferred?: string; session?: any; service?: ReportingDataService } = {}) {
  const service =
    options.service ?? new ReportingDataService({ api, getPreferredTemplateId: () => options.preferred ?? null } as any);
  service.setSession(options.session ?? SESSION);
  await service.initialize();
  return service;
}

describe('template defaults in the viewer', () => {
  it('opens a new report in the user default, then the org default, then the first', async () => {
    expect((await open(makeApi({ organizationDefault: orgDefault, userDefault }))).getSelectedTemplate()?.templateId).toBe('org-chest');
    expect((await open(makeApi({ organizationDefault: orgDefault, userDefault: null }))).getSelectedTemplate()?.templateId).toBe('org-brain');
    expect((await open(makeApi({ organizationDefault: null, userDefault: null }))).getSelectedTemplate()?.templateId).toBe('u1/mine');
  });

  it('a saved letter and preferredTemplateId come before any default', async () => {
    const saved = makeApi(
      { organizationDefault: orgDefault, userDefault },
      { getReport: jest.fn(async () => ({ reportID: 'r1', items: [], templateId: 'u1/mine', letterHtml: '<p>x</p>' })) }
    );
    expect((await open(saved)).getSelectedTemplate()?.templateId).toBe('u1/mine');
    const preferred = await open(makeApi({ organizationDefault: orgDefault, userDefault }), { preferred: 'org-brain' });
    expect(preferred.getSelectedTemplate()?.templateId).toBe('org-brain');
  });

  it('a retired default is skipped: the user falls back to the org default', async () => {
    const service = await open(makeApi({ organizationDefault: orgDefault, userDefault: { ...userDefault, available: false } }));
    expect(service.getSelectedTemplate()?.templateId).toBe('org-brain');
  });

  it('the last used template does not override a set default, but is used when none applies', async () => {
    const api = makeApi({ organizationDefault: orgDefault, userDefault: null });
    const service = await open(api);
    service.selectTemplate('u1/mine'); // this report only
    expect(api.setMyDefaultTemplate).not.toHaveBeenCalled();
    await open(api, { service, session: { sessionId: 's2', reportId: 'r2' } });
    expect(service.getSelectedTemplate()?.templateId).toBe('org-brain');

    const none = makeApi({ organizationDefault: null, userDefault: null });
    const other = await open(none);
    other.selectTemplate('org-chest');
    await open(none, { service: other, session: { sessionId: 's2', reportId: 'r2' } });
    expect(other.getSelectedTemplate()?.templateId).toBe('org-chest');
  });

  it('opens as before when the defaults call fails or does not exist', async () => {
    const failing = await open(makeApi(null, { getTemplateDefaults: jest.fn(async () => Promise.reject(new Error('404'))) }));
    expect(failing.getTemplateDefaults()).toBeNull();
    expect(failing.getSelectedTemplate()?.templateId).toBe('u1/mine');
    const older = makeApi(null);
    delete older.getTemplateDefaults;
    expect((await open(older)).getSelectedTemplate()?.templateId).toBe('u1/mine');
  });

  it('the reporter only reads defaults; it has no way to write one', async () => {
    const service = await open(makeApi({ organizationDefault: orgDefault, userDefault: null }));
    expect((service as any).setMyDefaultTemplate).toBeUndefined();
    expect((service as any).useOrganizationDefault).toBeUndefined();
  });

  it('shows a fallback notice once and acknowledges it', async () => {
    const notice = { key: 'user:org-chest', kind: 'userDefaultUnavailable', message: 'The template you set as your default, "CT Chest", is no longer available, so new reports will use the organization default, "MR Brain".' };
    const api = makeApi({ organizationDefault: orgDefault, userDefault: { ...userDefault, available: false }, notice });
    const service = await open(api);
    expect(service.getTemplateNotice()?.message).toBe(notice.message);
    expect(api.acknowledgeTemplateNotice).toHaveBeenCalledWith('user:org-chest');
    service.dismissTemplateNotice();
    expect(service.getTemplateNotice()).toBeNull();
    await open(api, { service, session: { sessionId: 's2', reportId: 'r2' } });
    expect(service.getTemplateNotice()).toBeNull();
    expect(api.acknowledgeTemplateNotice).toHaveBeenCalledTimes(1);
  });
});
