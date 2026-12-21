import {
  DEFAULT_HARTREN_WEB_URL,
  isPlaygroundMode,
  resolveHartrenConfig,
  resolveReportingWebUrl,
  resolveSignedBannerText,
  resolveStartNewReportLabel,
  resolveTemplateBuilderUrl,
  safeLinkUrl,
  signDisabledReason,
} from '../../src/sdk/hartrenConfig';
import { isMeasurementSyncEnabled } from '../../src/reporting/measurementSync';
import { readStowRsConfig } from '../../src/reporting/dicomSrDisplaySet';
import { resolveHartrenReportApiUrl } from '../../src/utils/hartrenApiUrl';
import { hostOrigins } from '../../../ohif-assistant-extension/src/utils/hostOrigins';
import {
  investigationalUseDialogConfiguration,
  isPlaygroundStartMicMessage,
} from '../../../ohif-assistant-extension/src/utils/playgroundBridge';

describe('unified window.config.hartren resolution', () => {
  it('supports preset: playground without ?playground=1 query param', () => {
    const win = { location: { search: '' }, config: { hartren: { preset: 'playground' } } };
    expect(isPlaygroundMode(win)).toBe(true);
    const resolved = resolveHartrenConfig(win);
    expect(resolved.preset).toBe('playground');
    expect(resolved.sessionStartMode).toBe('new');
    expect(resolved.fhircast).toBe(false);
    expect(resolved.allowSign).toBe(false);
    expect(resolved.showInvestigationalUseDialog).toBe(false);
    expect(resolved.hostMicControl).toBe(true);
    expect(investigationalUseDialogConfiguration({ option: 'always' }, win)).toEqual({ option: 'never' });
  });

  it('allows explicit options to override playground preset defaults', () => {
    const win = {
      location: { search: '' },
      config: {
        hartren: {
          preset: 'playground',
          allowSign: true,
          showInvestigationalUseDialog: true,
          hostMicControl: false,
        },
      },
    };
    const resolved = resolveHartrenConfig(win);
    expect(resolved.allowSign).toBe(true);
    expect(resolved.showInvestigationalUseDialog).toBe(true);
    expect(resolved.hostMicControl).toBe(false);
    expect(investigationalUseDialogConfiguration({ option: 'always' }, win)).toEqual({ option: 'always' });
  });

  it('supports hostMicControl independently of playground preset', () => {
    const parent = {} as Window;
    const win: any = {
      parent,
      location: { search: '' },
      config: {
        hartren: {
          hostMicControl: true,
          hostOrigins: ['https://host.example.com'],
        },
      },
    };
    const event = {
      source: parent,
      origin: 'https://host.example.com',
      data: { type: 'hartren:playground-start-mic' },
    } as unknown as MessageEvent;
    expect(isPlaygroundStartMicMessage(event, win)).toBe(true);
  });

  it('resolves webUrl, templateBuilderUrl, and reportingWebUrl with defaults and overrides', () => {
    expect(resolveTemplateBuilderUrl({ config: {} })).toBe(`${DEFAULT_HARTREN_WEB_URL}/user/templateBuilder`);
    expect(resolveReportingWebUrl({ config: {} })).toBe(`${DEFAULT_HARTREN_WEB_URL}/user/reportCreator`);

    const customWeb = { config: { hartren: { webUrl: 'https://portal.example.org/' } } };
    expect(resolveTemplateBuilderUrl(customWeb)).toBe('https://portal.example.org/user/templateBuilder');
    expect(resolveReportingWebUrl(customWeb)).toBe('https://portal.example.org/user/reportCreator');

    const explicit = {
      config: {
        hartren: {
          webUrl: 'https://portal.example.org',
          templateBuilderUrl: 'https://templates.example.org/custom',
          reportingWebUrl: 'https://reports.example.org/custom',
        },
      },
    };
    expect(resolveTemplateBuilderUrl(explicit)).toBe('https://templates.example.org/custom');
    expect(resolveReportingWebUrl(explicit)).toBe('https://reports.example.org/custom');
  });

  it('reads canonical hartren.* keys and falls back to legacy top-level keys', () => {
    expect(hostOrigins({ hartren: { hostOrigins: ['https://a.example'] }, hartrenAuthHostOrigins: ['https://b.example'] }))
      .toEqual(['https://a.example']);
    expect(hostOrigins({ hartrenAuthHostOrigins: ['https://b.example'] })).toEqual(['https://b.example']);

    expect(resolveHartrenReportApiUrl({ hartren: { reportApiUrl: 'https://r1.example/api' }, ohifBaseUrl: 'https://r2.example/api' }))
      .toBe('https://r1.example/api');
    expect(resolveHartrenReportApiUrl({ ohifBaseUrl: 'https://r2.example/api' })).toBe('https://r2.example/api');

    expect(isMeasurementSyncEnabled({ hartren: { reporting: { measurementSync: false } }, reporting: { measurementSync: true } })).toBe(false);
    expect(isMeasurementSyncEnabled({ reporting: { measurementSync: false } })).toBe(false);

    expect(readStowRsConfig({ hartren: { reporting: { dicomSr: { stowRsUrl: 'https://stow1.example' } } } }))
      .toEqual({ stowRsUrl: 'https://stow1.example' });
  });

  it('supports custom labels with sensible defaults', () => {
    const win = {
      config: {
        hartren: {
          labels: {
            signDisabledReason: 'Demo signing off',
            signedBannerText: 'Locked report.',
            startNewReportLabel: 'New draft',
          },
        },
      },
    };
    expect(signDisabledReason(win)).toBe('Demo signing off');
    expect(resolveSignedBannerText(win)).toBe('Locked report.');
    expect(resolveStartNewReportLabel(win)).toBe('New draft');
  });

  it('rejects javascript:, data:, and other unsafe link URLs and falls back to the default', () => {
    const fallbackTemplate = `${DEFAULT_HARTREN_WEB_URL}/user/templateBuilder`;
    const fallbackReporting = `${DEFAULT_HARTREN_WEB_URL}/user/reportCreator`;
    for (const unsafe of [
      'javascript:alert(1)',
      'JavaScript:alert(1)',
      ' javascript:alert(document.cookie)',
      'data:text/html,<script>alert(1)</script>',
      'vbscript:msgbox(1)',
      'http://portal.example.org',
      'http://localhost.evil.example',
      '//evil.example/path',
      'user/templateBuilder',
      'https://',
    ]) {
      const win = { config: { hartren: { webUrl: unsafe, templateBuilderUrl: unsafe, reportingWebUrl: unsafe } } };
      expect(resolveHartrenConfig(win).webUrl).toBe(DEFAULT_HARTREN_WEB_URL);
      expect(resolveTemplateBuilderUrl(win)).toBe(fallbackTemplate);
      expect(resolveReportingWebUrl(win)).toBe(fallbackReporting);
    }
  });

  it('allows https:, http: on localhost or 127.0.0.1, and root-relative link URLs', () => {
    expect(safeLinkUrl('https://portal.example.org/')).toBe('https://portal.example.org');
    expect(safeLinkUrl('http://localhost:3000/app/')).toBe('http://localhost:3000/app');
    expect(safeLinkUrl('http://127.0.0.1:8080')).toBe('http://127.0.0.1:8080');
    expect(safeLinkUrl('/portal/')).toBe('/portal');
    expect(safeLinkUrl('/\\evil.example')).toBe('');
    const local = { config: { hartren: { webUrl: 'http://localhost:3000' } } };
    expect(resolveTemplateBuilderUrl(local)).toBe('http://localhost:3000/user/templateBuilder');
    const relative = { config: { hartren: { templateBuilderUrl: '/tools/templates' } } };
    expect(resolveTemplateBuilderUrl(relative)).toBe('/tools/templates');
    // An unsafe explicit link falls back to the configured safe webUrl.
    const mixed = { config: { hartren: { webUrl: 'https://portal.example.org', reportingWebUrl: 'javascript:alert(1)' } } };
    expect(resolveReportingWebUrl(mixed)).toBe('https://portal.example.org/user/reportCreator');
  });

  it('rejects control characters that browsers strip into a protocol-relative URL', () => {
    const fallbackTemplate = `${DEFAULT_HARTREN_WEB_URL}/user/templateBuilder`;
    const fallbackReporting = `${DEFAULT_HARTREN_WEB_URL}/user/reportCreator`;
    for (const unsafe of [
      '/\t/evil.example',
      '/\n/evil.example',
      '/\r/evil.example',
      '/\t\\evil.example',
      '/\u0000/evil.example',
      '/portal\u007F',
      'https://portal.example.org/\t/x',
    ]) {
      expect(safeLinkUrl(unsafe)).toBe('');
      const win = { config: { hartren: { webUrl: unsafe, templateBuilderUrl: unsafe, reportingWebUrl: unsafe } } };
      expect(resolveHartrenConfig(win).webUrl).toBe(DEFAULT_HARTREN_WEB_URL);
      expect(resolveTemplateBuilderUrl(win)).toBe(fallbackTemplate);
      expect(resolveReportingWebUrl(win)).toBe(fallbackReporting);
    }
  });

  it("joins derived links with a single slash when webUrl is '/'", () => {
    expect(safeLinkUrl('/')).toBe('/');
    const root = { config: { hartren: { webUrl: '/' } } };
    expect(resolveHartrenConfig(root).webUrl).toBe('/');
    expect(resolveTemplateBuilderUrl(root)).toBe('/user/templateBuilder');
    expect(resolveReportingWebUrl(root)).toBe('/user/reportCreator');
  });

  it('does not expose the removed layout.rememberPanels option', () => {
    const resolved = resolveHartrenConfig({ config: { hartren: { layout: { rememberPanels: true } } } });
    expect('rememberPanels' in resolved.layout).toBe(false);
  });
});
