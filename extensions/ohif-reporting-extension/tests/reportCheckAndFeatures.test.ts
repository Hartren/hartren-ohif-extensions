import {
  REPORT_CHECK_HEADING,
  findUnreferencedSyncedMeasurements,
  formatCheckItemsForAssistant,
  jumpToCheckSection,
  isReportCheckPayload,
  normalizeReportCheckResult,
} from '../src/reporting/reportCheck';
import {
  extractRecommendSignal,
  groupTemplatesForPicker,
  hasRecommendSignal,
  normalizeTemplateRecommendResponse,
  shouldTriggerTemplateRecommendation,
} from '../src/reporting/templateRecommendation';
import {
  applyAiHighlightsAfterGenerate,
  captureAiHighlightSnapshot,
  clearAiHighlightAtNode,
  stripAiHighlightHtml,
  stripAiHighlightSpans,
} from '../src/reporting/aiHighlight';
import { extractNonPhiStudyContext } from '../src/reporting/studyMetadata';
import { createAssistantCommands } from '../src/reporting/assistant/commands';
import { buildExportHtml } from '../src/reporting/template/exportHtml';

describe('Viewer Report Check', () => {
  it('flags unlinked/uncited synced measurements and clears when linked or cited', () => {
    const items: any[] = [
      { itemID: 'm-1', itemType: 'Measurement', itemText: '{"name":"Liver lesion","value":"14","unit":"mm","sourceUid":"u1","studyUid":"study-1"}' },
      { itemID: 'm-2', itemType: 'Measurement', itemText: '{"name":"Lung nodule","value":"8","unit":"mm","sourceUid":"u2","studyUid":"study-1"}' },
      { itemID: 'm-3', itemType: 'Measurement', itemText: '{"name":"Renal cyst","value":"21","unit":"mm","sourceUid":"u3","studyUid":"study-1"}' },
      { itemID: 'm-untracked', itemType: 'Measurement', itemText: 'Manual note' },
      { itemID: 'f-1', itemType: 'Finding', itemText: 'Lung nodule 8 mm', links: [{ measurementItemId: 'm-2', state: 'linked' }] },
    ];
    const html = '<section><p data-source-items="m-3">21 mm renal cyst.</p></section>';
    const unref = findUnreferencedSyncedMeasurements(items, html);
    expect(unref.map(u => u.itemId)).toEqual(['m-1']);
    expect(unref[0].label).toContain('Liver lesion');
  });

  it('ignores hand-entered measurements and synced measurements from another study', () => {
    const items: any[] = [
      { itemID: 'm-prior', itemType: 'Measurement', itemText: '{"name":"Prior nodule","value":"6","unit":"mm","sourceUid":"u-prior","studyUid":"study-prior"}' },
      { itemID: 'm-key', itemType: 'Measurement', itemText: 'Key image note', imageId: 'img-key' },
      { itemID: 'm-suggested', itemType: 'Measurement', itemText: '{"name":"Suggested lesion","sourceUid":"u-s","studyUid":"study-1"}' },
      { itemID: 'f-s', itemType: 'Finding', itemText: 'Suggested lesion', links: [{ measurementItemId: 'm-suggested', state: 'suggested' }] },
      { itemID: 'm-open', itemType: 'Measurement', itemText: '{"name":"Open lesion","value":"4","unit":"mm","sourceUid":"u-open","studyUid":"study-1"}' },
    ];
    const unref = findUnreferencedSyncedMeasurements(items, '', 'study-1');
    expect(unref.map(u => u.itemId)).toEqual(['m-open']);
  });

  it('normalizes check results and formats advisory Assistant response without forbidden claims', () => {
    const normalized = normalizeReportCheckResult({
      checkedVersion: 'v1',
      items: [
        { category: 'laterality', severity: 'warning', summary: 'Left dictated, right drafted.', quote: 'right renal lesion', section: 'FINDINGS' },
        { category: 'unknown-cat', severity: 'warning', summary: 'Dropped.' },
      ],
    });
    expect(normalized.items).toHaveLength(1);
    const text = formatCheckItemsForAssistant(normalized);
    expect(text).toContain(REPORT_CHECK_HEADING);
    expect(text.toLowerCase()).not.toMatch(/verified|complete|%/);
  });

  it('jumps to named section in editor DOM', () => {
    const root = document.createElement('div');
    root.innerHTML = '<section data-section-name="impression"><header>IMPRESSION</header><p>Text</p></section>';
    const sec = root.querySelector('section') as HTMLElement;
    let scrolled = false;
    sec.scrollIntoView = () => { scrolled = true; };
    expect(jumpToCheckSection(root, 'IMPRESSION')).toBe(true);
    expect(scrolled).toBe(true);
  });

  it('exposes checkReport Assistant command', async () => {
    const fakeService: any = {
      checkReport: jest.fn().mockResolvedValue({
        checkedVersion: 'v2',
        items: [{ id: 'rc-1', category: 'contradiction', severity: 'warning', summary: 'Pneumothorax conflict.', quote: '', section: 'IMPRESSION' }],
      }),
    };
    const cmds = createAssistantCommands(fakeService);
    const res = await cmds.checkReport.commandFn();
    expect(fakeService.checkReport).toHaveBeenCalledWith({ background: false });
    expect(res).toContain(REPORT_CHECK_HEADING);
    expect(res).toContain('Pneumothorax conflict.');
  });
});

describe('Viewer Auto Template Recommendation', () => {
  it('enforces the 6-field non-PHI whitelist on study metadata and reads Technique items', () => {
    const ctx = extractNonPhiStudyContext(
      {
        Modality: 'CT',
        ModalitiesInStudy: ['CT', 'SR'],
        BodyPartExamined: 'CHEST',
        StudyDescription: 'CT CHEST WITH CONTRAST',
        RequestedProcedureDescription: 'CT CHEST W CONTRAST',
        PatientName: 'SHOULD_NEVER_APPEAR',
        ReasonForTheRequestedProcedure: 'SHOULD_NEVER_APPEAR',
        ProtocolName: 'SHOULD_NEVER_APPEAR',
        ContrastBolusAgent: 'SHOULD_NEVER_APPEAR',
      },
      ['AXIAL LUNG'],
    );
    expect(ctx).toEqual({
      modality: 'CT',
      modalitiesInStudy: ['CT', 'SR'],
      bodyPartExamined: 'CHEST',
      studyDescription: 'CT CHEST WITH CONTRAST',
      seriesDescription: 'AXIAL LUNG',
      requestedProcedureDescription: 'CT CHEST W CONTRAST',
    });

    const signal = extractRecommendSignal(ctx, [{ itemType: 'Technique', itemText: 'CT chest with IV contrast' }]);
    expect(hasRecommendSignal(signal)).toBe(true);
    expect(signal.technique).toBe('CT chest with IV contrast');
  });

  it('groups Suggested first, then Mine, then Enterprise and respects trigger guards', () => {
    const templates = [
      { templateId: 'u-1', owner: 'user', name: 'My General' },
      { templateId: 'org-ct', owner: 'tenant', name: 'CT Chest' },
      { templateId: 'org-mr', owner: 'tenant', name: 'MRI Brain' },
    ];
    const recs = normalizeTemplateRecommendResponse({
      recommendations: [{ templateId: 'org-ct', name: 'CT Chest', confidence: 'high' }],
    }).recommendations;
    const grouped = groupTemplatesForPicker(templates, recs);
    expect(grouped.suggested.map(t => t.templateId)).toEqual(['org-ct']);
    expect(grouped.mine.map(t => t.templateId)).toEqual(['u-1']);
    expect(grouped.enterprise.map(t => t.templateId)).toEqual(['org-ct', 'org-mr']);

    const base = { enabled: true, hasManualPick: false, hasUrlTemplateHint: false, isRestoredSavedReport: false, dismissed: false, editLocked: false };
    expect(shouldTriggerTemplateRecommendation(base)).toBe(true);
    expect(shouldTriggerTemplateRecommendation({ ...base, hasManualPick: true })).toBe(false);
    expect(shouldTriggerTemplateRecommendation({ ...base, hasUrlTemplateHint: true })).toBe(false);
    expect(shouldTriggerTemplateRecommendation({ ...base, isRestoredSavedReport: true })).toBe(false);
    expect(shouldTriggerTemplateRecommendation({ ...base, dismissed: true })).toBe(false);
  });
});

describe('Viewer AI Content Highlight', () => {
  it('highlights nested generated fields and lists once and fades each word independently', () => {
    const root = document.createElement('div');
    root.innerHTML =
      '<section id="Impression" data-section-name="Impression" class="form-section"><div data-field-id="0">' +
      '<div id="impression" data-field-id="impression" data-field-type="GENERATIVE"><div data-generative=""></div></div></div>' +
      '<div class="rr-other-findings"><label>Other findings</label><div id="Other" data-field-type="GENERATIVE"><div data-generative=""></div></div></div></section>';
    const box = root.querySelector('#impression [data-generative]') as HTMLElement;
    const other = root.querySelector('#Other [data-generative]') as HTMLElement;
    const marks = (el: Element) => Array.from(el.querySelectorAll('[data-ai-hl]')).map(s => s.getAttribute('data-ai-hl') + ':' + s.textContent);

    let snap = captureAiHighlightSnapshot(root);
    box.innerHTML = '<p>Emphysema in both lungs.</p>';
    applyAiHighlightsAfterGenerate(root, snap);
    expect(marks(box)).toEqual(['1:Emphysema in both lungs.']);

    snap = captureAiHighlightSnapshot(root);
    box.innerHTML = '<ul><li>Emphysema in both lungs.</li><li>Granuloma in the spleen.</li></ul>';
    other.innerHTML = '<div><ul><li>Mild scoliosis.</li></ul></div>';
    applyAiHighlightsAfterGenerate(root, snap);
    expect(marks(box)).toEqual(['2:Emphysema in both lungs.', '1:Granuloma in the spleen.']);
    expect(marks(other)).toEqual(['1:Mild scoliosis.']);

    expect(clearAiHighlightAtNode(box.querySelector('[data-ai-hl]')?.firstChild)).toBe(true);
    expect(marks(box)).toEqual(['1:Granuloma in the spleen.']);
    expect(buildExportHtml(root.innerHTML)).not.toMatch(/ai-hl/);
  });

  it('decays 100% -> 50% -> 25% -> cleared, preserves untouched template text, clears on edit, and strips on export', () => {
    const root = document.createElement('div');
    root.innerHTML = '<section data-section-name="findings"><p>Heart size is normal.</p><p data-field-id="f1"></p></section>';
    const p = root.querySelector('[data-field-id="f1"]') as HTMLElement;

    let snap = captureAiHighlightSnapshot(root);
    p.textContent = 'Small pleural effusion.';
    applyAiHighlightsAfterGenerate(root, snap);
    expect(root.querySelectorAll('[data-ai-hl="1"]').length).toBe(1);
    expect(root.querySelector('section p')?.querySelectorAll('[data-ai-hl]').length).toBe(0);

    snap = captureAiHighlightSnapshot(root);
    p.textContent = 'Small pleural effusion. Mild cardiomegaly.';
    applyAiHighlightsAfterGenerate(root, snap);
    expect(root.querySelector('[data-ai-hl="2"]')).not.toBeNull();
    expect(root.querySelector('[data-ai-hl="1"]')).not.toBeNull();

    snap = captureAiHighlightSnapshot(root);
    applyAiHighlightsAfterGenerate(root, snap);
    expect(root.querySelector('[data-ai-hl="3"]')).not.toBeNull();

    snap = captureAiHighlightSnapshot(root);
    applyAiHighlightsAfterGenerate(root, snap);
    expect(root.querySelector('[data-ai-hl="3"]')?.textContent?.includes('pleural') ?? false).toBe(false);

    // Manual edit clears immediately
    snap = captureAiHighlightSnapshot(root);
    p.textContent = 'Fresh AI text.';
    applyAiHighlightsAfterGenerate(root, snap);
    const hl = root.querySelector('[data-ai-hl="1"]');
    expect(hl).not.toBeNull();
    expect(clearAiHighlightAtNode(hl?.firstChild)).toBe(true);
    expect(root.querySelectorAll('[data-ai-hl]').length).toBe(0);

    // Export stripping
    snap = new Map();
    p.textContent = 'Exported sentence.';
    applyAiHighlightsAfterGenerate(root, snap);
    const exported = buildExportHtml(root.innerHTML);
    expect(exported).not.toMatch(/data-ai-hl|ai-hl/);
    expect(stripAiHighlightHtml(root.innerHTML)).not.toMatch(/data-ai-hl/);
    stripAiHighlightSpans(root);
    expect(root.querySelectorAll('[data-ai-hl]').length).toBe(0);
  });
});

describe('Failed report check responses', () => {
  it('does not treat an error body as a successful empty check', () => {
    expect(isReportCheckPayload({ checkedVersion: 'v1', items: [] })).toBe(true);
    expect(isReportCheckPayload({ Items: [] })).toBe(true);
    expect(isReportCheckPayload({ title: 'Bad Gateway', status: 502 })).toBe(false);
    expect(isReportCheckPayload(null)).toBe(false);
  });
});

describe('Viewer shared measurement and recommendation rules', () => {
  it('excludes rejected reviews and unreviewed external candidates', () => {
    const m = (id: string, extra: Record<string, unknown> = {}) => ({
      itemID: id,
      itemType: 'Measurement',
      itemText: JSON.stringify({ name: id, value: '10', unit: 'mm', sourceUid: 'u-' + id }),
      ...extra,
    });
    const items: any[] = [
      m('synced'),
      m('rejected', { review: { state: 'rejected' } }),
      m('pending', { source: 'ExternalAi', review: { state: 'pending' } }),
      m('unreviewed', { source: 'DicomSr' }),
      m('accepted', { source: 'ExternalAi', review: { state: 'accepted' } }),
    ];
    expect(findUnreferencedSyncedMeasurements(items, '').map(u => u.itemId)).toEqual(['synced', 'accepted']);
  });

  it('sends only entered or dictated technique', () => {
    const signal = extractRecommendSignal({ modality: 'CT' }, [
      { itemType: 'Technique', itemText: 'Automatic technique', source: 'Dicom' },
      { itemType: 'Technique', itemText: 'Entered technique', source: 'User' },
      { itemType: 'Technique', itemText: 'Dictated technique', source: 'Dictation' },
    ] as any);
    expect(signal.technique).toBe('Entered technique Dictated technique');
    expect(signal).toEqual({ studyContext: expect.any(Object), technique: 'Entered technique Dictated technique' });
  });
});
