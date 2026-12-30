import React, { useEffect, useId, useMemo, useState } from 'react';
import { REPORTING_EVENTS } from '../service/events';
import type ReportingDataService from '../service/ReportingDataService';
import ConfirmDialog from './ConfirmDialog';
import {
  KEEP_MY_REPORT_LABEL,
  SWITCH_AND_CLEAR_LABEL,
  TEMPLATE_SWITCH_TITLE,
  TEMPLATE_SWITCH_WARNING,
} from './labels';
import { useServiceVersion } from './useServiceVersion';
import { resolvePresentation } from '../../sdk/hartrenConfig';
import { PanelNotices, type NoticeSpec } from './PanelNotices';
import TemplatePicker, { type PickerFilter, type PickerGroup } from './TemplatePicker';

const OWNER_FILTERS: PickerFilter<TemplateOwnerFilter>[] = [
  { value: 'all', label: 'All' },
  { value: 'user', label: 'Mine' },
  { value: 'tenant', label: '★ Org' },
];
import { groupTemplatesForPicker, templateRecommendationBanner, templateRecommendationSwitchCopy } from '../templateRecommendation';
import {
  effectiveDefaultTemplate,
  filterTemplatesByOwner,
  isOrgTemplate,
  personalCopyUids,
  templateOptionLabel,
  templateOwnerNote,
  withDefaultMark,
  type TemplateOwnerFilter,
} from '../template/templateOwner';

const EVENTS = [
  REPORTING_EVENTS.TEMPLATE_CHANGED,
  REPORTING_EVENTS.INIT_STATE_CHANGED,
  REPORTING_EVENTS.LETTER_CHANGED,
  REPORTING_EVENTS.TEMPLATE_DEFAULTS_CHANGED,
  REPORTING_EVENTS.TEMPLATE_RECOMMENDATIONS_CHANGED,
] as const;

interface Props {
  service: ReportingDataService;
  /** Disabled from outside (the panel while it generates). It also locks itself while a render runs and once signed. */
  disabled?: boolean;
}

function Chevron() {
  return (
    <svg className="rr-select-chevron" width="12" height="12" viewBox="0 0 12 12" aria-hidden="true" focusable="false">
      <path d="M2.5 4.5 6 8l3.5-3.5" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" />
    </svg>
  );
}

/** Picks the report template. Org (tenant) templates are starred and can be filtered. */
export default function TemplateDropdown({ service, disabled = false }: Props) {
  useServiceVersion(service, EVENTS);
  // The template cannot change under a running render.
  const [rendering, setRendering] = useState(false);
  useEffect(() => {
    const E = REPORTING_EVENTS;
    const subscriptions = [
      service.subscribe(E.RENDER_STARTED, () => setRendering(true)),
      service.subscribe(E.RENDER_FINISHED, () => setRendering(false)),
      service.subscribe(E.RENDER_FAILED, () => setRendering(false)),
      service.subscribe(E.RENDER_DISCARDED, () => setRendering(false)),
      service.subscribe(E.SESSION_CHANGED, () => setRendering(false)),
    ];
    return () => subscriptions.forEach(subscription => subscription.unsubscribe());
  }, [service]);
  disabled = disabled || rendering || service.getLetterState().locked;
  const id = useId();
  const filterId = useId();
  const [ownerFilter, setOwnerFilter] = useState<TemplateOwnerFilter>('all');
  const templates = service.getTemplates();
  const selected = service.getSelectedTemplate();
  const copies = useMemo(() => personalCopyUids(templates), [templates]);
  const hasOrgTemplates = templates.some(isOrgTemplate);
  const visible = filterTemplatesByOwner(templates, ownerFilter);
  // The selected template stays in the list even when the filter hides it.
  const shown =
    selected && !visible.some(t => t.templateId === selected.templateId) ? [selected, ...visible] : visible;
  const note = templateOwnerNote(selected, copies);
  // Template defaults: the Default mark is on the template a new report would open in. Picking a template
  // here only applies to this report. The reporter has no Set as my default line: it took a
  // row of the panel, a lot of a phone screen.
  const defaults = service.getTemplateDefaults?.() ?? null;
  const defaultTemplate = effectiveDefaultTemplate(templates, defaults);
  const isDefault = (t: { templateId: string; owner?: string }) =>
    !!defaultTemplate && defaultTemplate.templateId === t.templateId && isOrgTemplate(defaultTemplate) === isOrgTemplate(t);
  const notice = service.getTemplateNotice?.() ?? null;
  // The saved letter's template could not be found: say so until a template is picked.
  const missing = service.getTemplateWarning?.() ?? null;
  const [pendingTemplateId, setPendingTemplateId] = useState<string | null>(null);
  // A suggested template whose switch waits for confirmation.
  const [pendingSuggestionId, setPendingSuggestionId] = useState<string | null>(null);
  const recState = service.getTemplateRecommendations?.() ?? { recommendations: [], dismissed: false };
  const grouped = useMemo(
    () => groupTemplatesForPicker(shown, recState.recommendations),
    [shown, recState.recommendations],
  );
  const topSuggestions = useMemo(
    () =>
      recState.dismissed
        ? []
        : templateRecommendationBanner(templates, recState.recommendations, selected).slice(0, 3),
    [recState.dismissed, templates, recState.recommendations, selected],
  );
  const suggestionCopy = pendingSuggestionId
    ? templateRecommendationSwitchCopy({ regenerates: service.hasRendered() })
    : null;

  const pick = (next: string) => {
    if (!next || next === selected?.templateId) return;
    if (service.shouldWarnBeforeTemplateSwitch()) {
      setPendingTemplateId(next);
      return;
    }
    service.markManualTemplatePick?.();
    service.selectTemplate(next);
  };
  const switchToSuggestion = (next: string) => {
    if (service.shouldWarnBeforeTemplateSwitch()) {
      setPendingSuggestionId(next);
      return;
    }
    void service.switchToRecommendedTemplate?.(next);
  };
  const labelOf = (template: (typeof templates)[number]) =>
    isDefault(template) ? withDefaultMark(templateOptionLabel(template, copies)) : templateOptionLabel(template, copies);
  const group = (label: string | null, list: typeof templates): PickerGroup => ({
    label,
    options: list.map(template => {
      const owner = isOrgTemplate(template) ? 'tenant' : 'user';
      return { key: `${label ?? owner}:${owner}:${template.templateId}`, value: template.templateId, label: labelOf(template), owner };
    }),
  });
  const groups = (grouped.suggested.length > 0
    ? [group('Suggested', grouped.suggested), group('Mine', grouped.mine), group('Enterprise', grouped.enterprise)]
    : [group(null, shown)]
  ).filter(entry => entry.options.length > 0);

  const notices: NoticeSpec[] = [];
  if (missing && !selected) {
    notices.push({ id: 'template-missing', priority: 'template', tone: 'warning', live: 'status', testId: 'template-missing-notice', text: missing.message });
  }
  if (notice?.message) {
    notices.push({ id: 'template-notice', priority: 'template', live: 'status', testId: 'template-default-notice', text: notice.message, onDismiss: () => service.dismissTemplateNotice() });
  }
  const suggestion = topSuggestions[0];
  if (suggestion && !disabled) {
    notices.push({
      id: 'template-suggestion',
      priority: 'template',
      live: 'status',
      testId: 'template-suggestion-banner',
      text: `Suggested: ${suggestion.name}`,
      actions: [{ label: 'Switch', onClick: () => switchToSuggestion(suggestion.templateId) }],
      onDismiss: () => service.dismissTemplateRecommendations?.(),
      dismissLabel: 'Dismiss template suggestion',
    });
  }
  const native = resolvePresentation().templatePicker === 'select';

  return (
    <div className="rr-template-row">
      {native ? (
        <>
      <div className="rr-template-pickers">
        <label className="rr-template-label" htmlFor={id}>
          Template:
        </label>
        {hasOrgTemplates && (
          <>
            <label className="rpt-sr-only" htmlFor={filterId}>
              Show templates
            </label>
            <div className="rr-select rr-owner-filter">
              <select
                id={filterId}
                value={ownerFilter}
                disabled={disabled}
                onChange={event => setOwnerFilter(event.target.value as TemplateOwnerFilter)}
              >
                <option value="all">All</option>
                <option value="user">Mine</option>
                <option value="tenant">★ Org</option>
              </select>
              <Chevron />
            </div>
          </>
        )}
        <div className="rr-select">
          <select
            id={id}
            value={selected?.templateId ?? ''}
            disabled={disabled || templates.length === 0}
            onChange={event => pick(event.target.value)}
          >
            {!selected && missing && (
              <option value="" disabled>
                Select a template
              </option>
            )}
            {grouped.suggested.length > 0 ? (
              <>
                <optgroup label="Suggested">
                  {grouped.suggested.map(template => (
                    <option
                      key={`suggested:${template.templateId}`}
                      value={template.templateId}
                      data-owner={isOrgTemplate(template) ? 'tenant' : 'user'}
                    >
                      {isDefault(template) ? withDefaultMark(templateOptionLabel(template, copies)) : templateOptionLabel(template, copies)}
                    </option>
                  ))}
                </optgroup>
                {grouped.mine.length > 0 && (
                  <optgroup label="Mine">
                    {grouped.mine.map(template => (
                      <option key={`user:${template.templateId}`} value={template.templateId} data-owner="user">
                        {isDefault(template) ? withDefaultMark(templateOptionLabel(template, copies)) : templateOptionLabel(template, copies)}
                      </option>
                    ))}
                  </optgroup>
                )}
                {grouped.enterprise.length > 0 && (
                  <optgroup label="Enterprise">
                    {grouped.enterprise.map(template => (
                      <option key={`tenant:${template.templateId}`} value={template.templateId} data-owner="tenant">
                        {isDefault(template) ? withDefaultMark(templateOptionLabel(template, copies)) : templateOptionLabel(template, copies)}
                      </option>
                    ))}
                  </optgroup>
                )}
              </>
            ) : (
              shown.map(template => (
                <option
                  key={`${isOrgTemplate(template) ? 'tenant' : 'user'}:${template.templateId}`}
                  value={template.templateId}
                  data-owner={isOrgTemplate(template) ? 'tenant' : 'user'}
                >
                  {isDefault(template) ? withDefaultMark(templateOptionLabel(template, copies)) : templateOptionLabel(template, copies)}
                </option>
              ))
            )}
          </select>
          <Chevron />
        </div>
      </div>
          {note && <p className="rr-template-note">{note}</p>}
        </>
      ) : (
        <TemplatePicker<TemplateOwnerFilter>
          value={selected?.templateId ?? ''}
          valueLabel={selected ? labelOf(selected) : missing ? 'Select a template' : ''}
          groups={groups}
          filters={hasOrgTemplates ? OWNER_FILTERS : []}
          filter={ownerFilter}
          onFilter={setOwnerFilter}
          onPick={pick}
          note={note}
          disabled={disabled || templates.length === 0}
        />
      )}
      <PanelNotices notices={notices} />
      {pendingSuggestionId && suggestionCopy && (
        <ConfirmDialog
          title={TEMPLATE_SWITCH_TITLE}
          body={suggestionCopy.body}
          cancelLabel={KEEP_MY_REPORT_LABEL}
          confirmLabel={suggestionCopy.confirmLabel}
          tone="danger"
          onCancel={() => setPendingSuggestionId(null)}
          onConfirm={() => {
            const next = pendingSuggestionId;
            setPendingSuggestionId(null);
            if (next) {
              void service.switchToRecommendedTemplate?.(next, { confirmed: true });
            }
          }}
        />
      )}
      {pendingTemplateId && (
        <ConfirmDialog
          title={TEMPLATE_SWITCH_TITLE}
          body={TEMPLATE_SWITCH_WARNING}
          cancelLabel={KEEP_MY_REPORT_LABEL}
          confirmLabel={SWITCH_AND_CLEAR_LABEL}
          tone="danger"
          onCancel={() => setPendingTemplateId(null)}
          onConfirm={() => {
            const next = pendingTemplateId;
            setPendingTemplateId(null);
            if (next) {
              service.markManualTemplatePick?.();
              service.selectTemplate(next);
            }
          }}
        />
      )}
    </div>
  );
}
