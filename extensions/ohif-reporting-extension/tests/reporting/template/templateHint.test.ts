import {
  captureTemplateHint,
  installTemplateHint,
  readTemplateHint,
  resetTemplateHint,
  templateHintFor,
} from '../../../src/reporting/template/templateHint';
import {
  DEFAULT_MARK,
  effectiveDefaultTemplate,
  findDefaultTemplate,
  findListedTemplate,
  findPreferredTemplate,
  hiddenStatusLabel,
  isSavedTemplateResponse,
  personalCopyUids,
  pickInitialTemplate,
  savedTemplateMissingMessage,
  savedTemplateOwner,
  templateOptionLabel,
  templateOwnerNote,
  templateRequestId,
  withDefaultMark,
} from '../../../src/reporting/template/templateOwner';
import { rawTemplate } from '../../__fixtures__/templates';

beforeEach(() => {
  resetTemplateHint();
  window.history.replaceState(null, '', '/hartren/hartren-studies');
});

describe('template=<uid> in the viewer address', () => {
  it('reads it from the fragment, with the study it came with', () => {
    expect(readTemplateHint('https://v/assistant#StudyInstanceUIDs=1.2.3&template=ct-chest-pulmonary-nodule')).toEqual({
      templateId: 'ct-chest-pulmonary-nodule',
      studyInstanceUID: '1.2.3',
    });
    expect(readTemplateHint('https://v/hartren?StudyInstanceUIDs=4.5&template=mri-brain-followup')).toEqual({
      templateId: 'mri-brain-followup',
      studyInstanceUID: '4.5',
    });
    expect(readTemplateHint('https://v/assistant#StudyInstanceUIDs=1.2.3')).toBeNull();
  });

  it('is captured at start and on hashchange, and kept after the address is tidied', () => {
    window.history.replaceState(null, '', '/hartren#StudyInstanceUIDs=1.1&template=hartren-default');
    const stop = installTemplateHint(window);
    window.history.replaceState(null, '', '/hartren');
    expect(templateHintFor('1.1')).toBe('hartren-default');

    window.history.replaceState(null, '', '/hartren#StudyInstanceUIDs=2.2&template=mri-brain-followup');
    window.dispatchEvent(new HashChangeEvent('hashchange'));
    expect(templateHintFor('2.2')).toBe('mri-brain-followup');
    stop();
  });

  it('is dropped when the address names another study without a template', () => {
    captureTemplateHint('https://v/#StudyInstanceUIDs=1.1&template=hartren-default');
    captureTemplateHint('https://v/assistant');
    expect(templateHintFor('1.1')).toBe('hartren-default');
    captureTemplateHint('https://v/hartren?StudyInstanceUIDs=2.2');
    expect(templateHintFor(undefined)).toBeNull();
  });

  it('is never applied to another study', () => {
    captureTemplateHint('https://v/#StudyInstanceUIDs=1.1&template=hartren-default');
    expect(templateHintFor('9.9')).toBeNull();
    expect(templateHintFor(undefined)).toBe('hartren-default');
    captureTemplateHint('https://v/#template=any-study');
    expect(templateHintFor('9.9')).toBe('any-study');
  });
});

describe('the template a report opens in', () => {
  const tenant = rawTemplate({ templateId: 'ct-chest', name: 'CT Chest', owner: 'tenant' } as any);
  const copy = rawTemplate({ templateId: 'u1/ct-chest', name: 'CT Chest', owner: 'user' } as any);
  const mine = rawTemplate({ templateId: 'u1/mine', name: 'Mine', owner: 'user' } as any);
  const flagged = rawTemplate({ templateId: 'u1/flagged', name: 'Flagged', owner: 'user', selected: true } as any);
  const all = [mine, copy, flagged, tenant];

  it('finds the tenant template by uid before the personal copy', () => {
    expect(findPreferredTemplate(all, 'ct-chest')).toBe(tenant);
    expect(findPreferredTemplate([mine, copy], ' ct-chest ')).toBe(copy);
    expect(findPreferredTemplate(all, 'nope')).toBeUndefined();
    expect(findPreferredTemplate(all, '')).toBeUndefined();
  });

  it('saved letter, then the asked-for template, then last used, then flagged, then first', () => {
    const pick = (o: any) => pickInitialTemplate(all, o)?.templateId;
    expect(pick({ savedTemplateId: 'u1/mine', preferredTemplateId: 'ct-chest', lastTemplateId: 'u1/flagged' })).toBe('u1/mine');
    expect(pick({ savedTemplateId: 'gone', preferredTemplateId: 'ct-chest', lastTemplateId: 'u1/mine' })).toBe('ct-chest');
    expect(pick({ preferredTemplateId: 'nope', lastTemplateId: 'u1/mine' })).toBe('u1/mine');
    expect(pick({})).toBe('u1/flagged');
    expect(pickInitialTemplate([mine, copy], {})?.templateId).toBe('u1/mine');
    // A bare saved id is an org id: it never opens the user's personal template with that uid.
    expect(pick({ savedTemplateId: 'mine' })).toBe('u1/flagged');
  });

  it('templateRequestId is the last segment; findListedTemplate matches the saved id exactly', () => {
    expect(templateRequestId('u1/mine-retired')).toBe('mine-retired');
    expect(templateRequestId('mine-retired')).toBe('mine-retired');
    expect(findListedTemplate(all, 'u1/mine')).toBe(mine);
    expect(findListedTemplate(all, ' u1/mine ')).toBe(mine);
    expect(findListedTemplate(all, 'mine')).toBeUndefined();
    expect(findListedTemplate(all, 'gone')).toBeUndefined();
    expect(findListedTemplate(all, '')).toBeUndefined();
  });

  it('org ct-chest and the personal copy u1/ct-chest never stand in for each other', () => {
    expect(findListedTemplate(all, 'ct-chest')).toBe(tenant);
    expect(findListedTemplate(all, 'u1/ct-chest')).toBe(copy);
    // The copy is hidden (draft or retired): the org version is not a match, so the copy is fetched by id.
    expect(findListedTemplate([mine, tenant], 'u1/ct-chest')).toBeUndefined();
    // The org template is retired: the user's copy is not a match.
    expect(findListedTemplate([mine, copy], 'ct-chest')).toBeUndefined();
  });

  it('another form of the same id matches one listed template of the same owner kind only', () => {
    const legacy = rawTemplate({ templateId: 'mine', name: 'Mine', owner: 'user' } as any);
    const other = rawTemplate({ templateId: 'u2/mine', name: 'Mine 2', owner: 'user' } as any);
    expect(findListedTemplate([legacy], 'u1/mine')).toBe(legacy);
    expect(findListedTemplate([legacy, other], 'u1/mine')).toBeUndefined();
    const orgPrefixed = rawTemplate({ templateId: 'org/ct', name: 'CT', owner: 'tenant' } as any);
    expect(findListedTemplate([orgPrefixed], 'u1/ct')).toBeUndefined();
  });

  it('by id: owner hint from the saved id, and the answer must be the saved template', () => {
    expect(savedTemplateOwner('u1/ct-chest')).toBe('user');
    expect(savedTemplateOwner('ct-chest')).toBe('tenant');
    expect(isSavedTemplateResponse({ templateId: 'ct-chest' }, 'ct-chest')).toBe(true);
    expect(isSavedTemplateResponse({ templateId: 'u1/ct-chest' }, 'ct-chest')).toBe(false);
    expect(isSavedTemplateResponse({ templateId: 'ct-chest' }, 'u1/ct-chest')).toBe(false);
    expect(isSavedTemplateResponse(null, 'ct-chest')).toBe(false);
  });

  it('labels a reopened retired or draft template, and the missing-template warning names it', () => {
    expect(hiddenStatusLabel({ status: 'RETIRED' })).toBe('retired');
    expect(hiddenStatusLabel({ status: 'draft' })).toBe('draft');
    expect(hiddenStatusLabel({ status: 'ACTIVE' })).toBe('');
    const retired = rawTemplate({ templateId: 'u1/old', name: 'Old', owner: 'user', status: 'RETIRED' } as any);
    const copies = personalCopyUids([retired]);
    expect(templateOptionLabel(retired, copies)).toBe('Old (retired)');
    expect(templateOwnerNote(retired, copies)).toMatch(/retired and not in the template list/);
    expect(templateOptionLabel(rawTemplate({ templateId: 'ct', name: 'CT', owner: 'tenant', status: 'DRAFT' } as any), copies)).toBe('★ CT (draft)');
    expect(savedTemplateMissingMessage('u1/N6QotGqz')).toMatch(/“N6QotGqz”.*could not be found/);
  });

  describe('with template defaults (locked design, Nov 12 2026)', () => {
    const org = { templateId: 'ct-chest', owner: 'tenant', name: 'CT Chest', available: true };
    const user = { templateId: 'u1/mine', owner: 'user', name: 'Mine', available: true };
    const pick = (o: any) => pickInitialTemplate(all, o)?.templateId;

    it('saved, then preferred, then user default, then org default, then last used, then flagged, then first', () => {
      const defaults = { organizationDefault: org, userDefault: user };
      expect(pick({ savedTemplateId: 'u1/flagged', preferredTemplateId: 'ct-chest', defaults })).toBe('u1/flagged');
      expect(pick({ preferredTemplateId: 'ct-chest', defaults })).toBe('ct-chest');
      expect(pick({ defaults, lastTemplateId: 'u1/flagged' })).toBe('u1/mine');
      expect(pick({ defaults: { organizationDefault: org, userDefault: null }, lastTemplateId: 'u1/flagged' })).toBe('ct-chest');
      expect(pick({ defaults: { organizationDefault: null, userDefault: null }, lastTemplateId: 'u1/mine' })).toBe('u1/mine');
      expect(pick({ defaults: { organizationDefault: null, userDefault: null } })).toBe('u1/flagged');
    });

    it('a default that is not published (or not listed) is skipped', () => {
      expect(pick({ defaults: { organizationDefault: org, userDefault: { ...user, available: false } } })).toBe('ct-chest');
      expect(pick({ defaults: { organizationDefault: org, userDefault: { ...user, templateId: 'u1/retired' } } })).toBe('ct-chest');
      expect(pick({ defaults: { organizationDefault: { ...org, available: false }, userDefault: null } })).toBe('u1/flagged');
    });

    it('matches a default by owner: the org template, not the personal copy with the same uid', () => {
      expect(findDefaultTemplate(all, org)).toBe(tenant);
      expect(findDefaultTemplate(all, { templateId: 'u1/ct-chest', owner: 'user' })).toBe(copy);
      expect(effectiveDefaultTemplate(all, null)).toBeUndefined();
    });

    it('locks the copy', () => {
      expect(DEFAULT_MARK).toBe('Default');
      expect(withDefaultMark('★ CT Chest')).toBe('★ CT Chest · Default');
    });
  });
});
