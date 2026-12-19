/**
 * The launch context of the OHIF viewer, read from its own address: the same LaunchContext type a
 * host fills from Reporting's URL parameters or a context.set message.
 *
 *   StudyInstanceUIDs  the first UID (OHIF's own parameter; fragment first, then the query, as the
 *                      Assistant's session key reads it)
 *   accession          a worklist launch by accession number
 *   template           the template hint
 *
 * Identifiers only, and only these three parameters are read. A value of the wrong shape is left out.
 */
import type { LaunchContext } from './viewerAdapterContract';

const UID = /^[0-9]+(\.[0-9]+)*$/;
const ID = /^[A-Za-z0-9._:-]{1,128}$/;
const PRINTABLE = /^[\x20-\x7E]{1,64}$/;

function paramsOf(href: string): URLSearchParams[] {
  try {
    const url = new URL(href, 'https://viewer.invalid/');
    return [new URLSearchParams(url.hash.replace(/^#/, '')), new URLSearchParams(url.search)];
  } catch {
    return [];
  }
}

function first(sources: URLSearchParams[], keys: readonly string[]): string | undefined {
  for (const params of sources) {
    for (const key of keys) {
      const value = params.get(key)?.trim();
      if (value) {
        return value;
      }
    }
  }
  return undefined;
}

export function readOhifLaunchContext(href: string): LaunchContext | null {
  const sources = paramsOf(href);
  const uid = first(sources, ['StudyInstanceUIDs', 'studyInstanceUIDs'])?.split(',')[0]?.trim();
  const accession = first(sources, ['accession']);
  const template = first(sources, ['template']);
  const studyInstanceUid = uid && uid.length <= 64 && UID.test(uid) ? uid : undefined;
  const accessionNumber = accession && PRINTABLE.test(accession) ? accession : undefined;
  const templateId = template && ID.test(template) ? template : undefined;
  const withTemplate = templateId ? { templateId } : {};
  if (studyInstanceUid) {
    return { study: { studyInstanceUid, ...(accessionNumber ? { accessionNumber } : {}) }, ...withTemplate };
  }
  return accessionNumber ? { study: { accessionNumber }, ...withTemplate } : null;
}
