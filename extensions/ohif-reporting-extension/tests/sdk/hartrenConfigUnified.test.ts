import {
  DEFAULT_HARTREN_WEB_URL,
  DEFAULT_SIGNED_BANNER_TEXT,
  DEFAULT_START_NEW_REPORT_LABEL,
  resolveHartrenConfig,
  resolveReportingWebUrl,
  resolveSignedBannerText,
  resolveStartNewReportLabel,
  resolveTemplateBuilderUrl,
  SIGN_DISABLED_MESSAGE,
  signDisabledReason,
} from '../../src/sdk/hartrenConfig';
import { hostOrigins } from '../../../ohif-assistant-extension/src/utils/hostOrigins';
import { investigationalUseDialogConfiguration } from '../../../ohif-assistant-extension/src/utils/hostBridge';

describe('unified window.config.hartren options', () => {
  it('resolves explicit host config options without any preset or query-param sniffing', () => {
    const win = {
      location: { search: '' },
      config: {
        hartren: {
          sessionStartMode: 'new',
          fhircast: false,
          allowSign: false,
          signDisabledMessage: 'Disabled by host',
          showInvestigationalUseDialog: false,
          hostBridge: {
            enabled: true,
            allowedOrigins: ['https://host.example.com'],
            allowMicControl: true,
          },
        },
      },
    };
    const resolved = resolveHartrenConfig(win);
    expect(resolved.sessionStartMode).toBe('new');
    expect(resolved.fhircast).toBe(false);
    expect(resolved.allowSign).toBe(false);
    expect(resolved.showInvestigationalUseDialog).toBe(false);
    expect(resolved.hostBridge).toEqual({
      enabled: true,
      allowedOrigins: ['https://host.example.com'],
      allowMicControl: true,
    });
    expect(signDisabledReason(win)).toBe('Disabled by host');
    expect(investigationalUseDialogConfiguration({ option: 'always' }, win)).toEqual({ option: 'never' });
  });

  it('keeps OHIF investigationalUseDialog default unless showInvestigationalUseDialog is false', () => {
    expect(
      investigationalUseDialogConfiguration({ option: 'always' }, { location: { search: '' }, config: {} })
    ).toEqual({ option: 'always' });
    expect(
      investigationalUseDialogConfiguration(
        { option: 'always' },
        { location: { search: '' }, config: { hartren: { showInvestigationalUseDialog: true } } }
      )
    ).toEqual({ option: 'always' });
    expect(
      investigationalUseDialogConfiguration(
        { option: 'always' },
        { location: { search: '' }, config: { hartren: { showInvestigationalUseDialog: false } } }
      )
    ).toEqual({ option: 'never' });
  });

  it('falls back to SIGN_DISABLED_MESSAGE and honors labels.signDisabledReason', () => {
    expect(signDisabledReason({ location: { search: '' }, config: { hartren: { allowSign: false } } })).toBe(
      SIGN_DISABLED_MESSAGE
    );
    expect(
      signDisabledReason({
        location: { search: '' },
        config: { hartren: { allowSign: false, labels: { signDisabledReason: 'Read-only session' } } },
      })
    ).toBe('Read-only session');
  });

  it('resolves webUrl, templateBuilderUrl, reportingWebUrl, and label defaults', () => {
    const empty = { location: { search: '' }, config: {} };
    expect(resolveHartrenConfig(empty).webUrl).toBe(DEFAULT_HARTREN_WEB_URL);
    expect(resolveTemplateBuilderUrl(empty)).toBe(`${DEFAULT_HARTREN_WEB_URL}/user/templateBuilder`);
    expect(resolveReportingWebUrl(empty)).toBe(`${DEFAULT_HARTREN_WEB_URL}/user/reportCreator`);
    expect(resolveSignedBannerText(empty)).toBe(DEFAULT_SIGNED_BANNER_TEXT);
    expect(resolveStartNewReportLabel(empty)).toBe(DEFAULT_START_NEW_REPORT_LABEL);

    const custom = {
      location: { search: '' },
      config: {
        hartren: {
          webUrl: 'https://portal.example.org/',
          labels: {
            signedBannerText: 'Locked',
            startNewReportLabel: 'New draft',
          },
        },
      },
    };
    expect(resolveTemplateBuilderUrl(custom)).toBe('https://portal.example.org/user/templateBuilder');
    expect(resolveReportingWebUrl(custom)).toBe('https://portal.example.org/user/reportCreator');
    expect(resolveSignedBannerText(custom)).toBe('Locked');
    expect(resolveStartNewReportLabel(custom)).toBe('New draft');
  });

  it('reads hostOrigins from window.config.hartren.hostOrigins with legacy fallback', () => {
    expect(hostOrigins({ hartren: { hostOrigins: ['https://a.example'] } })).toEqual(['https://a.example']);
    expect(hostOrigins({ hartrenAuthHostOrigins: ['https://b.example'] })).toEqual(['https://b.example']);
  });
});
