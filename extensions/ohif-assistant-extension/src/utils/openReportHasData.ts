/** Study metadata the server prefills; it is not report data the radiologist or Assistant added. */
const METADATA_TYPES = new Set(['studycontext', 'patientinfo', 'clinicalinfo']);

function itemType(item: any): string {
  const raw = item?.itemType;
  if (!raw) return 'finding';
  return String(typeof raw === 'string' ? raw : raw.value || 'Finding').trim().toLowerCase();
}

function itemHasText(item: any): boolean {
  const text = typeof item?.itemText === 'string' ? item.itemText : '';
  return text.replace(/<[^>]*>/g, ' ').replace(/&nbsp;/g, ' ').replace(/\s+/g, ' ').trim() !== '';
}

/**
 * True when the open report holds data: a Report data item other than study metadata (an image, or any
 * item with text), or a generated, loaded or hand-edited letter. An empty report, or one that only has
 * study metadata, returns false. Reads the Reporting data service when it is registered.
 */
export function openReportHasData(reportingDataService: any): boolean {
  const service = reportingDataService;
  if (!service) return false;
  try {
    const items = typeof service.getItems === 'function' ? service.getItems() : [];
    const hasItems = (Array.isArray(items) ? items : []).some((item: any) => {
      if (!item) return false;
      const type = itemType(item);
      if (METADATA_TYPES.has(type)) return false;
      return type === 'image' || itemHasText(item);
    });
    if (hasItems) return true;
    if (service.hasRendered?.() || service.isHandEdited?.()) return true;
    return false;
  } catch {
    return false;
  }
}
