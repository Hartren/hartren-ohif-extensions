import { cleanup, fireEvent, render, screen } from '@testing-library/react';
import React from 'react';
import type ReportingDataService from '../../../src/reporting/service/ReportingDataService';
import {
  filterTemplatesByOwner,
  personalCopyUids,
  templateOptionLabel,
  templateOwnerNote,
  templateUid,
} from '../../../src/reporting/template/templateOwner';
import type { ReportTemplate } from '../../../src/reporting/types';
import TemplateDropdown from '../../../src/reporting/ui/TemplateDropdown';

// These tests cover the earlier presentation, which stays available through configuration.
beforeEach(() => {
  (window as any).config = { ...((window as any).config ?? {}), hartren: { reporting: { presentation: { templatePicker: 'select' } } } };
});
afterEach(() => {
  delete (window as any).config?.hartren;
});

const tpl = (templateId: string, name: string, owner?: string): ReportTemplate => ({
  templateId,
  name,
  sections: [],
  ...(owner ? { owner } : {}),
});

const ORG = tpl('org-1', 'CT Chest', 'tenant');
const COPY = tpl('user-oid/org-1', 'CT Chest', 'user');
const ORG2 = tpl('org-2', 'MR Brain', 'tenant');
const MINE = tpl('mine', 'Mine');

function fakeService(templates: ReportTemplate[], selectedId?: string, defaults: any = undefined, notice: any = null) {
  let selected = templates.find(t => t.templateId === selectedId) ?? null;
  let shownNotice = notice;
  const service = {
    getTemplateDefaults: () => defaults ?? null,
    getTemplateNotice: () => shownNotice,
    dismissTemplateNotice: jest.fn(() => {
      shownNotice = null;
    }),
    getTemplates: () => templates,
    getSelectedTemplate: () => selected,
    selectTemplate: jest.fn((id: string) => {
      selected = templates.find(t => t.templateId === id) ?? null;
      return true;
    }),
    shouldWarnBeforeTemplateSwitch: jest.fn(() => false),
    getLetterState: () => ({ locked: false }),
    subscribe: () => ({ unsubscribe: () => undefined }),
  };
  return service as unknown as ReportingDataService & Record<string, jest.Mock>;
}

afterEach(cleanup);

describe('templateOwner helpers', () => {
  it('matches a personal copy to its org template by uid', () => {
    expect(templateUid('user-oid/org-1')).toBe('org-1');
    expect([...personalCopyUids([ORG, COPY, ORG2, MINE])]).toEqual(['org-1']);
  });

  it('labels org templates with a star and marks copies', () => {
    const copies = personalCopyUids([ORG, COPY, ORG2, MINE]);
    expect([ORG, COPY, ORG2, MINE].map(t => templateOptionLabel(t, copies))).toEqual([
      '★ CT Chest (org version)',
      'CT Chest (your copy)',
      '★ MR Brain',
      'Mine',
    ]);
  });

  it('filters by owner; a missing owner is personal', () => {
    const all = [ORG, COPY, ORG2, MINE];
    expect(filterTemplatesByOwner(all, 'tenant')).toEqual([ORG, ORG2]);
    expect(filterTemplatesByOwner(all, 'user')).toEqual([COPY, MINE]);
    expect(filterTemplatesByOwner(all, 'all')).toEqual(all);
  });

  it('has no note for an org template with no copy; copies still say which is which', () => {
    const copies = personalCopyUids([ORG, COPY, ORG2, MINE]);
    expect(templateOwnerNote(ORG2, copies)).toBeNull();
    expect(templateOwnerNote(ORG, copies)).toMatch(/\(your copy\)/);
    expect(templateOwnerNote(COPY, copies)).toMatch(/\(org version\)/);
    expect(templateOwnerNote(MINE, copies)).toBeNull();
  });
});

describe('TemplateDropdown', () => {
  it('shows a visible Template: label next to the picker', () => {
    render(<TemplateDropdown service={fakeService([MINE], 'mine')} />);
    const label = screen.getByText('Template:');
    expect(label.tagName).toBe('LABEL');
    expect(label.className).toBe('rr-template-label');
    expect(label.className).not.toMatch(/sr-only/);
    expect(screen.getByLabelText('Template:')).toBe(screen.getByRole('combobox'));
  });

  it('shows no owner filter when there are no org templates', () => {
    render(<TemplateDropdown service={fakeService([MINE], 'mine')} />);
    expect(screen.queryByLabelText('Show templates')).toBeNull();
    expect(screen.getAllByRole('option').map(o => o.textContent)).toEqual(['Mine']);
  });

  it('stars org templates, filters by owner and keeps the selection visible', () => {
    const service = fakeService([ORG, COPY, ORG2, MINE], 'mine');
    render(<TemplateDropdown service={service} />);
    const picker = screen.getByLabelText('Template:');
    const options = () => Array.from((picker as HTMLSelectElement).options).map(o => o.textContent);
    expect(options()).toEqual(['★ CT Chest (org version)', 'CT Chest (your copy)', '★ MR Brain', 'Mine']);

    fireEvent.change(screen.getByLabelText('Show templates'), { target: { value: 'tenant' } });
    expect(options()).toEqual(['Mine', '★ CT Chest (org version)', '★ MR Brain']);

    fireEvent.change(picker, { target: { value: 'org-2' } });
    expect(service.selectTemplate).toHaveBeenCalledWith('org-2');
  });

  it('shows no organization-template notice for a selected org template', () => {
    const { container } = render(<TemplateDropdown service={fakeService([ORG2, MINE], 'org-2')} />);
    expect(container.textContent).not.toMatch(/Organization template/);
    expect(container.textContent).not.toMatch(/Editing a section/);
    expect(container.querySelector('.rr-template-note')).toBeNull();
  });
});

describe('TemplateDropdown template defaults', () => {
  const orgDefault = { templateId: 'org-2', owner: 'tenant', name: 'MR Brain', available: true };
  const options = () => Array.from((screen.getByLabelText('Template:') as HTMLSelectElement).options).map(o => o.textContent);

  const myDefault = { templateId: 'mine', owner: 'user', name: 'Mine', available: true };
  const noDefaultLine = (container: HTMLElement) => {
    expect(screen.queryByTestId('template-default-actions')).toBeNull();
    expect(screen.queryByRole('button', { name: 'Set as my default' })).toBeNull();
    expect(screen.queryByRole('button', { name: 'Use organization default' })).toBeNull();
    expect(container.textContent).not.toMatch(/Set as my default|Use organization default/);
  };

  it('shows no Set as my default line with no defaults, an org default, or a default of my own', () => {
    for (const defaults of [undefined, { organizationDefault: orgDefault, userDefault: null }, { organizationDefault: orgDefault, userDefault: myDefault }]) {
      const { container, unmount } = render(<TemplateDropdown service={fakeService([ORG2, MINE], 'mine', defaults)} />);
      noDefaultLine(container);
      unmount();
    }
  });

  it('marks the inherited org default', () => {
    render(<TemplateDropdown service={fakeService([ORG2, MINE], 'mine', { organizationDefault: orgDefault, userDefault: null })} />);
    expect(options()).toEqual(['★ MR Brain · Default', 'Mine']);
  });

  it('marks the user default, not the org one', () => {
    render(<TemplateDropdown service={fakeService([ORG2, MINE], 'mine', { organizationDefault: orgDefault, userDefault: myDefault })} />);
    expect(options()).toEqual(['★ MR Brain', 'Mine · Default']);
  });

  it('picking a template changes this report only, never a default', () => {
    const service = fakeService([ORG2, MINE], 'mine', { organizationDefault: orgDefault, userDefault: null });
    render(<TemplateDropdown service={service} />);
    fireEvent.change(screen.getByLabelText('Template:'), { target: { value: 'org-2' } });
    expect(service.selectTemplate).toHaveBeenCalledWith('org-2');
  });

  it('shows the one-time notice with Dismiss', () => {
    const message = 'The template you set as your default, "Mine", is no longer available, so new reports will use the organization default, "MR Brain".';
    const service = fakeService([ORG2], 'org-2', { organizationDefault: orgDefault, userDefault: null }, { key: 'k', message });
    render(<TemplateDropdown service={service} />);
    expect(screen.getByTestId('template-default-notice').textContent).toContain(message);
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss' }));
    expect(service.dismissTemplateNotice).toHaveBeenCalled();
  });

  it('keeps the Template: label, with no organization-template notice and no default line under it', () => {
    const { container } = render(
      <TemplateDropdown service={fakeService([ORG2, MINE], 'org-2', { organizationDefault: orgDefault, userDefault: null })} />
    );
    expect(screen.getByText('Template:').tagName).toBe('LABEL');
    expect(container.textContent).not.toMatch(/Organization template\. Editing a section will create your personal copy/);
    noDefaultLine(container);
  });
});

describe('a saved letter whose template could not be found', () => {
  it('shows the warning naming it and a "Select a template" placeholder until one is picked', () => {
    const service = fakeService([ORG, MINE]) as any;
    let warning: any = { templateId: 'user-oid/gone', message: 'The template this report was written in (“gone”) could not be found.' };
    service.getTemplateWarning = () => warning;
    service.selectTemplate = jest.fn(() => {
      warning = null;
      return true;
    });
    const { rerender } = render(<TemplateDropdown service={service} />);
    expect(screen.getByTestId('template-missing-notice').textContent).toMatch(/“gone”.*could not be found/);
    const select = screen.getByLabelText('Template:') as HTMLSelectElement;
    expect(select.value).toBe('');
    expect(screen.getByRole('option', { name: 'Select a template' })).toBeTruthy();
    fireEvent.change(select, { target: { value: 'mine' } });
    expect(service.selectTemplate).toHaveBeenCalledWith('mine');
    rerender(<TemplateDropdown service={service} />);
    expect(screen.queryByTestId('template-missing-notice')).toBeNull();
  });
});

describe('TemplateDropdown warns before a switch that would clear the report', () => {
  it('switches immediately when the report is empty', () => {
    const service = fakeService([ORG2, MINE], 'mine');
    render(<TemplateDropdown service={service} />);
    fireEvent.change(screen.getByLabelText('Template:'), { target: { value: 'org-2' } });
    expect(service.selectTemplate).toHaveBeenCalledWith('org-2');
    expect(screen.queryByRole('dialog')).toBeNull();
  });

  it('Keep my report cancels; Switch and clear applies the new template', () => {
    const service = fakeService([ORG2, MINE], 'mine');
    (service.shouldWarnBeforeTemplateSwitch as jest.Mock).mockReturnValue(true);
    render(<TemplateDropdown service={service} />);
    fireEvent.change(screen.getByLabelText('Template:'), { target: { value: 'org-2' } });
    expect(service.selectTemplate).not.toHaveBeenCalled();
    const dialog = screen.getByRole('dialog', { name: 'Switch template?' });
    expect(dialog.textContent).toMatch(/report will be cleared/);
    fireEvent.click(screen.getByRole('button', { name: 'Keep my report' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(service.selectTemplate).not.toHaveBeenCalled();
    expect((screen.getByLabelText('Template:') as HTMLSelectElement).value).toBe('mine');

    fireEvent.change(screen.getByLabelText('Template:'), { target: { value: 'org-2' } });
    fireEvent.click(screen.getByRole('button', { name: 'Switch and clear' }));
    expect(service.selectTemplate).toHaveBeenCalledWith('org-2');
    expect(screen.queryByRole('dialog')).toBeNull();
  });
});

describe('TemplateDropdown suggestion banner', () => {
  it.each([
    [true, /report data will be kept, and the report will be generated again/, 'Switch and regenerate'],
    [false, /report data will be kept\. Text entered directly in the report will be cleared/, 'Switch template'],
  ])('confirms a suggested switch with its own wording (generated: %s)', (rendered, body, label) => {
    const service = Object.assign(fakeService([ORG, ORG2, MINE], 'org-1'), {
      getTemplateRecommendations: () => ({
        dismissed: false,
        recommendations: [{ templateId: 'mine', name: 'Mine', confidence: 'high' as const }],
      }),
      shouldWarnBeforeTemplateSwitch: jest.fn(() => true),
      hasRendered: () => rendered,
      switchToRecommendedTemplate: jest.fn(async () => true),
    });
    render(<TemplateDropdown service={service} />);
    fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
    const dialog = screen.getByRole('dialog', { name: 'Switch template?' });
    expect(dialog.textContent).toMatch(body);
    expect(screen.queryByRole('button', { name: 'Switch and clear' })).toBeNull();
    fireEvent.click(screen.getByRole('button', { name: 'Keep my report' }));
    expect(service.switchToRecommendedTemplate).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('button', { name: 'Switch' }));
    fireEvent.click(screen.getByRole('button', { name: label }));
    expect(service.switchToRecommendedTemplate).toHaveBeenCalledWith('mine', { confirmed: true });
  });

  it('hides the banner when the top suggestion is selected and keeps that suggestion in the dropdown', () => {
    const service = fakeService([ORG, ORG2, MINE], 'org-1') as any;
    service.getTemplateRecommendations = () => ({
      dismissed: false,
      recommendations: [
        { templateId: 'org-1', name: 'CT Chest', confidence: 'high' },
        { templateId: 'mine', name: 'Mine', confidence: 'medium' },
      ],
    });
    const { rerender } = render(<TemplateDropdown service={service} />);
    expect(screen.queryByTestId('template-suggestion-banner')).toBeNull();
    const suggested = (screen.getByLabelText('Template:') as HTMLSelectElement).querySelector('optgroup[label="Suggested"]');
    expect(Array.from(suggested?.querySelectorAll('option') ?? []).map(o => o.value)).toEqual(['org-1', 'mine']);
    fireEvent.change(screen.getByLabelText('Show templates'), { target: { value: 'user' } });
    expect(screen.queryByTestId('template-suggestion-banner')).toBeNull();

    service.getTemplateRecommendations = () => ({
      dismissed: false,
      recommendations: [
        { templateId: 'mine', name: 'Mine', confidence: 'high' },
        { templateId: 'org-1', name: 'CT Chest', confidence: 'medium' },
      ],
    });
    service.markManualTemplatePick = jest.fn(() => {
      service.getTemplateRecommendations = () => ({ dismissed: true, recommendations: [] });
    });
    rerender(<TemplateDropdown service={service} disabled />);
    rerender(<TemplateDropdown service={service} />);
    expect(screen.getByTestId('template-suggestion-banner').textContent).toContain('Mine');
    fireEvent.change(screen.getByLabelText('Template:'), { target: { value: 'mine' } });
    rerender(<TemplateDropdown service={service} disabled />);
    expect(service.markManualTemplatePick).toHaveBeenCalledTimes(1);
    expect(screen.queryByTestId('template-suggestion-banner')).toBeNull();
  });
});

describe('TemplateDropdown popover picker', () => {
  beforeEach(() => {
    (window as any).config = {};
  });
  const button = () => screen.getByTestId('template-picker') as HTMLButtonElement;
  const options = () => screen.getAllByRole('option').map(o => o.textContent);

  it('names the picker Template without a visible label, and offers no filter without org templates', () => {
    render(<TemplateDropdown service={fakeService([MINE], 'mine')} />);
    expect(screen.queryByText('Template:')).toBeNull();
    expect(screen.getByRole('button', { name: 'Template: Mine' })).toBe(button());
    fireEvent.click(button());
    expect(screen.queryByRole('group', { name: 'Show templates' })).toBeNull();
    expect(options()).toEqual(['Mine']);
  });

  it('filters inside the popover and keeps owner marks', () => {
    const service = fakeService([ORG, COPY, ORG2, MINE], 'mine');
    render(<TemplateDropdown service={service} />);
    fireEvent.click(button());
    expect(options()).toEqual(['★ CT Chest (org version)', 'CT Chest (your copy)', '★ MR Brain', 'Mine']);
    fireEvent.click(screen.getByRole('button', { name: '★ Org' }));
    expect(options()).toEqual(['Mine', '★ CT Chest (org version)', '★ MR Brain']);
    fireEvent.click(screen.getByRole('option', { name: '★ MR Brain' }));
    expect(service.selectTemplate).toHaveBeenCalledWith('org-2');
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it('works from the keyboard and returns focus on Escape', () => {
    render(<TemplateDropdown service={fakeService([ORG2, MINE], 'org-2')} />);
    fireEvent.keyDown(button(), { key: 'ArrowDown' });
    const [first, second] = screen.getAllByRole('option');
    expect(document.activeElement).toBe(first);
    expect(first.getAttribute('aria-selected')).toBe('true');
    fireEvent.keyDown(first, { key: 'ArrowDown' });
    expect(document.activeElement).toBe(second);
    fireEvent.keyDown(second, { key: 'Home' });
    expect(document.activeElement).toBe(first);
    fireEvent.keyDown(first, { key: 'Escape' });
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(document.activeElement).toBe(button());
  });

  it('still confirms a switch that clears the report, and can be disabled', () => {
    const service = fakeService([ORG2, MINE], 'mine');
    (service.shouldWarnBeforeTemplateSwitch as jest.Mock).mockReturnValue(true);
    const { rerender } = render(<TemplateDropdown service={service} />);
    fireEvent.click(button());
    fireEvent.click(screen.getByRole('option', { name: '★ MR Brain' }));
    fireEvent.click(screen.getByRole('button', { name: 'Switch and clear' }));
    expect(service.selectTemplate).toHaveBeenCalledWith('org-2');
    rerender(<TemplateDropdown service={service} disabled />);
    expect(button().disabled).toBe(true);
  });

  it('closes when it becomes disabled and stays closed when enabled again', () => {
    const service = fakeService([ORG2, MINE], 'mine');
    const { rerender } = render(<TemplateDropdown service={service} />);
    fireEvent.click(button());
    expect(screen.getByRole('listbox')).toBeTruthy();
    rerender(<TemplateDropdown service={service} disabled />);
    expect(screen.queryByRole('listbox')).toBeNull();
    expect(button().disabled).toBe(true);
    rerender(<TemplateDropdown service={service} />);
    expect(button().disabled).toBe(false);
    expect(screen.queryByRole('listbox')).toBeNull();
    fireEvent.click(button());
    expect(screen.getByRole('listbox')).toBeTruthy();
  });

  it('shows one suggestion line and lists every suggestion first in the picker', () => {
    const service = Object.assign(fakeService([ORG, ORG2, MINE], 'org-1'), {
      getTemplateRecommendations: () => ({
        dismissed: false,
        recommendations: [
          { templateId: 'mine', name: 'Mine', confidence: 'high' as const },
          { templateId: 'org-2', name: 'MR Brain', confidence: 'medium' as const },
        ],
      }),
      dismissTemplateRecommendations: jest.fn(),
    });
    render(<TemplateDropdown service={service} />);
    expect(screen.getByTestId('template-suggestion-banner').textContent).toBe('Suggested: MineSwitch');
    fireEvent.click(screen.getByRole('button', { name: 'Dismiss template suggestion' }));
    expect(service.dismissTemplateRecommendations).toHaveBeenCalledTimes(1);
    fireEvent.click(button());
    const first = screen.getByRole('listbox').querySelector('[role="group"]')!;
    expect(first.getAttribute('aria-label')).toBe('Suggested');
    expect(first.querySelectorAll('[role="option"]')).toHaveLength(2);
  });
});
