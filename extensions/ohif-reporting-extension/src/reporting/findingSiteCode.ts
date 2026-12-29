/** Structured coded concept of a measurement's Finding Site. */
export interface StoredFindingSiteCode {
  scheme: string;
  code: string;
  meaning?: string;
}

const text = (value: unknown): string | undefined =>
  typeof value === 'string' && value.trim() !== '' ? value.trim() : undefined;

const record = (value: unknown): value is Record<string, unknown> =>
  !!value && typeof value === 'object' && !Array.isArray(value);

/** Reads only a structured code object with a scheme and a code. */
export function readFindingSiteCode(value: unknown): StoredFindingSiteCode | undefined {
  if (!record(value)) return undefined;
  const scheme = text(value.scheme ?? value.Scheme);
  const code = text(value.code ?? value.Code);
  const meaning = text(value.meaning ?? value.Meaning);
  if (!scheme || !code) return undefined;
  return { scheme, code, ...(meaning ? { meaning } : {}) };
}

/** OHIF stores coded sites on the measurement as DICOM code objects. */
function ohifSiteCode(value: unknown): StoredFindingSiteCode | undefined {
  if (!record(value) || value.type === 'laterality') return undefined;
  let scheme = text(value.CodingSchemeDesignator);
  let code = text(value.CodeValue);
  const ref = text(value.ref);
  if (!value.CodeValue && !value.CodingSchemeDesignator && ref) {
    // OHIF's documented coding key: <codingSchemeDesignator>:<codingValue>.
    const at = ref.indexOf(':');
    if (at > 0) {
      scheme = text(ref.slice(0, at));
      code = text(ref.slice(at + 1));
    }
  }
  if (!scheme || !code || scheme === 'CORNERSTONEJS') return undefined;
  const meaning = text(value.CodeMeaning) ?? text(value.text);
  return { scheme, code, ...(meaning ? { meaning } : {}) };
}

/** The coded Finding Site of a viewer measurement, or undefined when the viewer has none. */
export function viewerFindingSiteCode(measurement: any): StoredFindingSiteCode | undefined {
  const direct = readFindingSiteCode(measurement?.findingSiteCode);
  if (direct) return direct;
  if (Array.isArray(measurement?.findingSites)) {
    for (const site of measurement.findingSites) {
      const code = ohifSiteCode(site);
      if (code) return code;
    }
    return undefined;
  }
  return ohifSiteCode(measurement?.site);
}
