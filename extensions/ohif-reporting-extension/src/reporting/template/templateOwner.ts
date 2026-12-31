/**
 * Org (tenant) templates.
 *
 * `GET /StructuredReportTemplate` lists the user's templates (`owner: "user"`) and their tenant's
 * (`owner: "tenant"`). Org templates are starred. Editing a section of an org template saves a
 * personal copy under the same uid, so both are listed: the copy as "(your copy)" and the org
 * template as "(org version)".
 */
import type { ReportTemplate } from '../types';

export type TemplateOwnerFilter = 'all' | 'user' | 'tenant';

export function isOrgTemplate(template: Pick<ReportTemplate, 'owner'> | null | undefined): boolean {
  return typeof template?.owner === 'string' && template.owner.trim().toLowerCase() === 'tenant';
}

/** Last path segment: personal entries can come back as "{userId}/{uid}". */
export function templateUid(templateId: unknown): string {
  const id = typeof templateId === 'string' ? templateId : '';
  return id.slice(id.lastIndexOf('/') + 1);
}

/** Path-safe id for GET /StructuredReportTemplate/{id}. A route segment cannot carry '/'. */
export function templateRequestId(templateId: unknown): string {
  const id = typeof templateId === 'string' ? templateId.trim() : '';
  if (!id) return '';
  const sep = Math.max(id.lastIndexOf('/'), id.lastIndexOf('\\'));
  return sep >= 0 ? id.slice(sep + 1) : id;
}

/**
 * Owner kind a saved report's template id points at: "{userId}/{uid}" is a personal template, a bare uid is an
 * org (tenant) template. The by-id fetch sends it as the owner hint.
 */
export function savedTemplateOwner(templateId: unknown): 'user' | 'tenant' {
  const id = typeof templateId === 'string' ? templateId.trim() : '';
  return /[\\/]/.test(id) ? 'user' : 'tenant';
}

/**
 * The saved report's template if it is already in the list. A saved id matches its own templateId exactly:
 * a personal copy of an org template shares the org uid, so a uid match could open the letter in the other one.
 * The one fallback (an id saved in another form, e.g. "{userId}/{uid}" against a bare personal entry) takes a
 * uid match only when exactly one listed template has that uid and it is of the saved id's owner kind.
 */
export function findListedTemplate(
  templates: ReportTemplate[] | null | undefined,
  savedTemplateId: string | null | undefined
): ReportTemplate | undefined {
  const saved = typeof savedTemplateId === 'string' ? savedTemplateId.trim() : '';
  if (!saved) return undefined;
  const list = Array.isArray(templates) ? templates : [];
  const exact = list.find(t => t.templateId === saved);
  if (exact) return exact;
  const uid = templateRequestId(saved);
  if (!uid) return undefined;
  const sameUid = list.filter(t => templateUid(t.templateId) === uid);
  if (sameUid.length !== 1) return undefined;
  const ownerKind = isOrgTemplate(sameUid[0]) ? 'tenant' : 'user';
  return ownerKind === savedTemplateOwner(saved) ? sameUid[0] : undefined;
}

/**
 * True when a by-id response is the saved report's template: its templateId is the saved id. Without an owner
 * hint the server resolves personal first, so an org id can come back as the user's copy ("{userId}/{uid}").
 */
export function isSavedTemplateResponse(template: unknown, savedTemplateId: unknown): boolean {
  const saved = typeof savedTemplateId === 'string' ? savedTemplateId.trim() : '';
  return (
    !!saved &&
    !!template &&
    typeof template === 'object' &&
    (template as { templateId?: unknown }).templateId === saved
  );
}

/** "retired" or "draft" for a template outside the published list, else "". */
export function hiddenStatusLabel(template: { status?: unknown } | null | undefined): string {
  const status = String(template?.status ?? '').trim().toUpperCase();
  if (status === 'RETIRED') return 'retired';
  if (status === 'DRAFT') return 'draft';
  return '';
}

/** Warning when a saved report's template cannot be found (404, or another template came back). */
export function savedTemplateMissingMessage(savedTemplateId: unknown): string {
  const uid = templateRequestId(savedTemplateId) || String(savedTemplateId ?? '');
  return `The template this report was written in (“${uid}”) could not be found. The report is shown as saved and cannot be edited until you pick a template.`;
}

/** Uids of org templates the user also has a personal copy of. */
export function personalCopyUids(templates: ReportTemplate[]): Set<string> {
  const orgUids = new Set(templates.filter(isOrgTemplate).map(t => templateUid(t.templateId)));
  return new Set(
    templates
      .filter(t => !isOrgTemplate(t) && orgUids.has(templateUid(t.templateId)))
      .map(t => templateUid(t.templateId))
  );
}

export function filterTemplatesByOwner(templates: ReportTemplate[], filter: TemplateOwnerFilter): ReportTemplate[] {
  if (filter === 'tenant') return templates.filter(isOrgTemplate);
  if (filter === 'user') return templates.filter(t => !isOrgTemplate(t));
  return templates;
}

export function templateOptionLabel(template: ReportTemplate, copies: Set<string>): string {
  const name = template.name || template.templateId;
  const hasCopy = copies.has(templateUid(template.templateId));
  const hidden = hiddenStatusLabel(template);
  const suffix = hidden ? ` (${hidden})` : '';
  if (isOrgTemplate(template)) return (hasCopy ? `★ ${name} (org version)` : `★ ${name}`) + suffix;
  return (hasCopy ? `${name} (your copy)` : name) + suffix;
}

/**
 * A short note for the selected template, or null. An org template with no personal copy has none:
 * the reporter cannot edit a template's sections, so "Editing a section will create your personal copy"
 * was wrong as well as a line of the panel.
 */
export function templateOwnerNote(template: ReportTemplate | null | undefined, copies: Set<string>): string | null {
  if (!template) return null;
  const hidden = hiddenStatusLabel(template);
  if (hidden) {
    return `This report was written in this template, which is ${hidden === 'retired' ? 'retired' : 'a draft'} and not in the template list.`;
  }
  const hasCopy = copies.has(templateUid(template.templateId));
  if (isOrgTemplate(template)) {
    return hasCopy ? 'Organization template. You also have a personal copy, listed as "(your copy)".' : null;
  }
  return hasCopy ? 'Your personal copy of an organization template. Pick "(org version)" to use the org version.' : null;
}

/**
 * The template a site asked for, by its uid (e.g. "ct-chest-pulmonary-nodule"): the tenant template
 * with that uid, else the user's own entry with it ("{userId}/{uid}" or the bare uid), else none.
 */
export function findPreferredTemplate(
  templates: ReportTemplate[],
  preferredTemplateId: string | null | undefined
): ReportTemplate | undefined {
  const uid = templateUid(typeof preferredTemplateId === 'string' ? preferredTemplateId.trim() : '');
  if (!uid) return undefined;
  const matching = templates.filter(t => templateUid(t.templateId) === uid);
  return matching.find(isOrgTemplate) ?? matching[0];
}

// ---- template defaults (/api/TemplateDefaults, the same preference the standalone report editor reads) --------------------
//
// Two levels, for a new report only: the organization default (a published org template, set by a tenant admin
// in Template Builder) and the user's own default (a published org or personal template). A user with no
// default of their own inherits the organization default live. Choosing a template for one report never
// writes a default.

/** One stored default, as GET /TemplateDefaults returns it. `available` is false once it is not published. */
export interface TemplateDefaultRef {
  templateId?: string;
  owner?: string;
  name?: string;
  available?: boolean;
}

export interface TemplateDefaultNotice {
  key?: string;
  kind?: string;
  message?: string;
}

/** GET /TemplateDefaults (and every write's answer). */
export interface TemplateDefaults {
  organizationDefault?: TemplateDefaultRef | null;
  userDefault?: TemplateDefaultRef | null;
  effective?: (TemplateDefaultRef & { source?: string }) | null;
  inheriting?: boolean;
  notice?: TemplateDefaultNotice | null;
  canSetOrganizationDefault?: boolean;
}

export const DEFAULT_MARK = 'Default';

/** The option text with the Default mark: "★ CT Chest · Default". */
export function withDefaultMark(label: string): string {
  return `${label} · ${DEFAULT_MARK}`;
}

const ownerOf = (owner: unknown): 'tenant' | 'user' =>
  typeof owner === 'string' && owner.trim().toLowerCase() === 'tenant' ? 'tenant' : 'user';

/**
 * The listed template a stored default points at, or undefined. The picker lists published (ACTIVE)
 * templates only, so a default that is not listed is no longer published, and no longer a default.
 * Matched by owner as well as id: an org template and a personal copy can share a uid.
 */
export function findDefaultTemplate(
  templates: ReportTemplate[],
  ref: TemplateDefaultRef | null | undefined
): ReportTemplate | undefined {
  if (!ref || ref.available === false || !ref.templateId) return undefined;
  const owner = ownerOf(ref.owner);
  const uid = templateUid(ref.templateId);
  return (
    templates.find(t => ownerOf(t.owner) === owner && t.templateId === ref.templateId) ??
    templates.find(t => ownerOf(t.owner) === owner && templateUid(t.templateId) === uid)
  );
}

/** The default a new report would open in: the user's own if published, else the org default if published. */
export function effectiveDefaultTemplate(
  templates: ReportTemplate[],
  defaults: TemplateDefaults | null | undefined
): ReportTemplate | undefined {
  return findDefaultTemplate(templates, defaults?.userDefault) ?? findDefaultTemplate(templates, defaults?.organizationDefault);
}

/**
 * The template a report opens in (locked design, Nov 12 2026):
 *  1. the one its saved letter was written in (even if that template was retired later)
 *  2. the one the site asked for (`preferredTemplateId`, e.g. a demo case)
 *  3. the user's own default, if still published
 *  4. the organization default, if still published
 *  5. only when no default applies: the last one used, then the flagged one
 *  6. the first published template, as a last resort (not called a default)
 * Last used never beats a set default.
 */
export const TEMPLATE_CHOICE_STATES = ['manual', 'accepted', 'dismissed', 'automatic'] as const;
export type TemplateChoiceState = (typeof TEMPLATE_CHOICE_STATES)[number];

export function normalizeTemplateChoiceState(value: unknown): TemplateChoiceState | null {
  if (typeof value !== 'string') return null;
  const norm = value.trim().toLowerCase();
  return (TEMPLATE_CHOICE_STATES as readonly string[]).includes(norm) ? (norm as TemplateChoiceState) : null;
}

export function pickInitialTemplate(
  templates: ReportTemplate[],
  options: {
    savedTemplateId?: string | null;
    preferredTemplateId?: string | null;
    defaults?: TemplateDefaults | null;
    lastTemplateId?: string | null;
    fallbackTemplateId?: string | null;
  }
): ReportTemplate | undefined {
  const { savedTemplateId, preferredTemplateId, defaults, lastTemplateId, fallbackTemplateId } = options;
  return (
    findListedTemplate(templates, savedTemplateId) ??
    findPreferredTemplate(templates, preferredTemplateId) ??
    effectiveDefaultTemplate(templates, defaults) ??
    (lastTemplateId ? templates.find(t => t.templateId === lastTemplateId) : undefined) ??
    findPreferredTemplate(templates, fallbackTemplateId) ??
    templates.find(t => t.selected) ??
    templates[0]
  );
}
