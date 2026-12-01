import type { ReportItem, ReportTemplate } from '../../src/reporting/types';

/** A generative field as the API returns it (all three helper containers are not always present). */
export const gen = (id: string, contentType: string, organ = '') =>
  `<div id="${id}" data-field-id="${id}" data-field-type="GENERATIVE" ${organ ? `data-organ="${organ}"` : ''} data-content-type="${contentType}"><div data-generative></div><div data-template></div></div>`;

/** Plain template as the Hartren API lists it: raw field HTML, names not yet unique. */
export function rawTemplate(overrides: Partial<ReportTemplate> = {}): ReportTemplate {
  return {
    templateId: 'user/brain',
    name: 'Brain MRI',
    templateType: 'default',
    status: 'ACTIVE',
    sections: [
      {
        sectionName: 'History',
        displayName: 'History',
        sectionType: 1,
        fields: [
          {
            name: '',
            displayName: 'Reader',
            template: '<p><label for="reader">Reader</label><input type="text" id="reader" value="" data-field-type="TEXT"></p>',
          },
        ],
      },
      {
        sectionName: 'Findings',
        displayName: 'Findings',
        sectionType: 1,
        fields: [
          { name: '', template: gen('brain', 'finding', 'Brain') },
          { name: '', template: gen('ventricles', 'finding', 'Ventricles') },
        ],
      },
      {
        sectionName: 'Technique',
        displayName: 'Technique',
        sectionType: 1,
        fields: [
          {
            name: '',
            template:
              '<select id="sequence"><option value="t1">T1</option><option value="t2">T2</option></select>' +
              '<textarea id="notes" rows="2"></textarea>' +
              '<div data-input><label><input type="checkbox" id="c1" value="contrast"> Contrast</label></div>' +
              '<div data-input><label><input type="checkbox" id="c2" value="diffusion"> Diffusion</label></div>',
          },
        ],
      },
      {
        sectionName: 'Impression',
        displayName: 'Impression',
        sectionType: 1,
        fields: [{ name: '', template: gen('impression', 'impression') }],
      },
      {
        sectionName: 'Recommendation',
        displayName: 'Recommendation',
        sectionType: 1,
        fields: [{ name: '', template: gen('recommendation', 'recommendation') }],
      },
    ],
    ...overrides,
  };
}

/** A template with one section and no Findings section (so no Other field). */
export function templateWithoutFindings(): ReportTemplate {
  return {
    templateId: 'user/simple',
    name: 'Simple',
    sections: [
      { sectionName: 'Impression', displayName: 'Impression', sectionType: 1, fields: [{ name: '', template: gen('impression', 'impression') }] },
    ],
  };
}

export const items: ReportItem[] = [
  { itemID: 'F1', itemType: 'Finding', itemText: 'Right frontal resection cavity.', organ: 'Brain' },
  { itemID: 'F2', itemType: 'Finding', itemText: 'Mucosal thickening in the left maxillary sinus.', organ: 'Sinuses' },
  { itemID: 'I1', itemType: 'Impression', itemText: 'New 8 mm nodule.' },
  { itemID: 'IMG1', itemType: 'Image', itemText: 'data:image/png;base64,AAAA' },
];
