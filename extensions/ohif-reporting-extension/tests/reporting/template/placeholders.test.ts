import { formatNow, normalizeAge, normalizeDate, normalizeFhirHumanName, normalizePersonName, normalizeSex, normalizeTime, readPath, readUserPath, resolvePlaceholders, stripUnresolvedMergeTokensFromHtml } from '../../../src/reporting/template/placeholders';

const study = {
  PatientID: 'P-001',
  PatientName: { Alphabetic: 'DOE^JANE' },
  StudyDate: '20261012',
  Referring: [{ Name: 'Dr A' }, { Phone: '123' }],
};

const sources = {
  getDicomValue: (path: string) => readPath(study, path),
  getUserValue: (path: string) => readUserPath({ Radiologist: { Name: 'Dr Rad', Id: 7 }, Empty: '' }, path),
  now: () => new Date(2026, 9, 12, 8, 5, 9),
};

describe('resolvePlaceholders (P16)', () => {
  it('resolves {{D:...}} from the study, case-insensitively', () => {
    expect(resolvePlaceholders('ID {{D:PatientID}} / {{d:PatientName.Alphabetic}}', sources)).toBe('ID P-001 / DOE^JANE');
  });

  it('resolves {{U:...}} from the user data', () => {
    expect(resolvePlaceholders('By {{U:Radiologist.Name}} #{{u:Radiologist.Id}}', sources)).toBe('By Dr Rad #7');
  });

  it('resolves {{DateTime.Now}} to YYYY-MM-DD HH:mm:ss', () => {
    expect(resolvePlaceholders('{{DateTime.Now}}', sources)).toBe('2026-10-12 08:05:09');
    expect(formatNow(new Date(2026, 0, 2, 3, 4, 5))).toBe('2026-01-02 03:04:05');
  });

  it('leaves unresolved placeholders exactly as written', () => {
    expect(resolvePlaceholders('{{D:Nothing}} {{U:Missing.Path}} {{U:Empty}} {{Unknown}}', sources)).toBe(
      '{{D:Nothing}} {{U:Missing.Path}} {{U:Empty}} {{Unknown}}'
    );
  });

  it('leaves everything alone without sources', () => {
    expect(resolvePlaceholders('{{D:PatientID}}', {})).toBe('{{D:PatientID}}');
  });

  it('escapes HTML in resolved values', () => {
    const evil = { ...sources, getDicomValue: () => '<img src=x onerror=alert(1)>' };
    const out = resolvePlaceholders('{{D:PatientID}}', evil);
    expect(out).not.toContain('<img');
    expect(out).toContain('&lt;img');
  });

  it('does not treat $ patterns in values as replacement syntax', () => {
    const dollars = { ...sources, getDicomValue: () => "$& $1 $'" };
    expect(resolvePlaceholders('[{{D:PatientID}}]', dollars)).toBe("[$&amp; $1 $&#39;]");
  });
});

describe('readPath', () => {
  it('walks arrays by finding the first item with the key', () => {
    expect(readPath(study, 'Referring.Phone')).toBe('123');
  });
  it('returns an empty string for missing paths and objects', () => {
    expect(readPath(study, 'Nope.Deeper')).toBe('');
    expect(readPath(study, 'PatientName')).toBe('');
    expect(readPath(null, 'PatientID')).toBeUndefined();
  });
});

describe('canonical dotted merge fields and normalizers', () => {
  it('normalizes DICOM PN, HL7 XPN, FHIR HumanName, dates, times, age, and sex', () => {
    expect(normalizePersonName('DOE^JANE^MARIE^DR^MD').full).toBe('DOE, JANE MARIE');
    expect(normalizePersonName({ Alphabetic: 'YAMADA^TARO', Ideographic: '山田^太郎' }).full).toBe('YAMADA, TARO');
    expect(normalizePersonName('BELLA').full).toBe('BELLA');
    expect(normalizeFhirHumanName({ family: 'LEE', given: ['SARAH', 'K'] }).full).toBe('LEE, SARAH K');

    expect(normalizeDate('20261220')).toBe('2026-12-20');
    expect(normalizeDate('20261220143000')).toBe('2026-12-20');
    expect(normalizeDate('2026-12-20T14:30:00Z')).toBe('2026-12-20');
    expect(normalizeDate('20260230')).toBeUndefined();

    expect(normalizeTime('143025.123')).toBe('14:30');
    expect(normalizeTime('09:05:12')).toBe('09:05');
    expect(normalizeTime('2599')).toBeUndefined();

    expect(normalizeAge('054Y')).toBe('54Y');
    expect(normalizeAge('006M')).toBe('6M');
    expect(normalizeAge(undefined, '1972-05-10', '2026-12-20')).toBe('54Y');
    expect(normalizeAge(undefined, '2026-12-08', '2026-12-20')).toBe('12D');

    expect(normalizeSex('M')).toBe('Male');
    expect(normalizeSex('female')).toBe('Female');
    expect(normalizeSex('O')).toBe('Other');
    expect(normalizeSex('U')).toBeUndefined();
  });

  it('applies DICOM-first precedence, institution precedence, draft highlight, and final stripping', () => {
    const dicom = {
      PatientName: { Alphabetic: 'DOE^JANE' },
      PatientSex: 'F',
      StudyDate: '20261220',
      InstitutionName: 'GE_CT_ROOM2',
    };
    const serverContext = {
      patient: { name: 'HL7, IGNORED', id: 'MRN-42' },
      order: { accession: 'ACC-10', reason: 'Chest pain' },
      institution: { hl7SendingFacility: 'HL7_HOSP' },
      user: { name: 'Dr. Alice', credentials: 'MD' },
      tenant: { 'institution-name': 'Metro Imaging', 'clinic-name': 'Metro Clinic' },
    };

    const draft = resolvePlaceholders(
      '<header>{{institution.name}} | {{patient.name}} ({{patient.id}}) | {{report.status}} | {{order.orderingProvider}}</header>',
      { dicomInstance: dicom, serverContext, mode: 'draft', highlightUnresolved: true, skipReportTokens: true }
    );
    expect(draft).toContain('Metro Imaging | DOE, JANE (MRN-42)');
    expect(draft).toContain('hr-unresolved-merge-token');
    expect(draft).toContain('{{report.status}}');

    const final = resolvePlaceholders(draft, {
      dicomInstance: dicom,
      serverContext,
      report: { status: 'Signed', date: '2026-12-20', signedAt: '2026-12-20 14:30' },
      mode: 'final',
    });
    expect(final).toBe('<header>Metro Imaging | DOE, JANE (MRN-42) | Signed | </header>');
    expect(final).not.toContain('{{');
    expect(stripUnresolvedMergeTokensFromHtml('<p>{{unknown.token}}</p>')).toBe('<p></p>');
  });
});
