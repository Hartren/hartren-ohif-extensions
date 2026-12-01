/**
 * The template a site wants a study opened in: `template=<uid>` in the viewer's address, usually the
 * fragment (`#StudyInstanceUIDs=1.2.3&template=ct-chest-pulmonary-nodule`), or the query.
 *
 * It is captured with the study it came with when the extension starts and on every hashchange, so
 * it survives the address being tidied later, and is never applied to a different study.
 */
export interface TemplateHint {
  templateId: string;
  /** The study the hint came with, or null when the address named none. */
  studyInstanceUID: string | null;
}

let current: TemplateHint | null = null;

function paramsOf(href: string): URLSearchParams[] {
  try {
    const url = new URL(href, 'http://local');
    return [new URLSearchParams(url.hash.replace(/^#/, '')), url.searchParams];
  } catch {
    return [];
  }
}

/** Reads `template` (and the first `StudyInstanceUIDs`) from an address; fragment first. */
export function readTemplateHint(href: string): TemplateHint | null {
  for (const params of paramsOf(href)) {
    const templateId = params.get('template')?.trim();
    if (templateId) {
      const study = params.get('StudyInstanceUIDs') ?? params.get('studyInstanceUIDs') ?? '';
      const studyInstanceUID = study.split(',')[0].trim() || null;
      return { templateId, studyInstanceUID };
    }
  }
  return null;
}

function studyOf(href: string): string | null {
  for (const params of paramsOf(href)) {
    const study = (params.get('StudyInstanceUIDs') ?? params.get('studyInstanceUIDs') ?? '').split(',')[0].trim();
    if (study) return study;
  }
  return null;
}

/**
 * Keeps the hint in the current address. An address that names another study without a
 * `template` drops the hint; an address that names no study (the viewer tidying it) keeps it.
 */
export function captureTemplateHint(href: string = window.location.href): TemplateHint | null {
  const hint = readTemplateHint(href);
  if (hint) {
    current = hint;
  } else if (current) {
    const study = studyOf(href);
    if (study && study !== current.studyInstanceUID) {
      current = null;
    }
  }
  return current;
}

/** Captures the hint now and on every hashchange. Returns the cleanup. */
export function installTemplateHint(win: Window = window): () => void {
  captureTemplateHint(win.location.href);
  const onHashChange = () => captureTemplateHint(win.location.href);
  win.addEventListener('hashchange', onHashChange);
  return () => win.removeEventListener('hashchange', onHashChange);
}

/** The hinted template for a study: none when the hint came with another study. */
export function templateHintFor(studyInstanceUID: string | null | undefined): string | null {
  if (!current) return null;
  if (current.studyInstanceUID && studyInstanceUID && current.studyInstanceUID !== studyInstanceUID) {
    return null;
  }
  return current.templateId;
}

/** Tests only. */
export function resetTemplateHint(): void {
  current = null;
}
