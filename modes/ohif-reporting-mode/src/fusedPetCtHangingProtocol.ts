/**
 * Fused PET/CT hanging protocol for the Reporting mode.
 *
 * Every fused viewport is an axial volume viewport on toolGroup `default`
 * (which registers passive Length in initToolGroups.js), never relying on
 * TMTV's unregistered `fusionToolGroup`. Does not open SR or SEG from the
 * left panel so the fused layout is never replaced.
 */

export const FUSED_PET_CT_PROTOCOL_ID = 'hartren-fused-pet-ct';

const CT_DISPLAY_SET_SELECTOR = {
  seriesMatchingRules: [
    {
      attribute: 'Modality',
      constraint: { equals: 'CT' },
      required: true,
    },
    {
      attribute: 'isReconstructable',
      constraint: { equals: true },
      required: false,
    },
  ],
};

const PT_DISPLAY_SET_SELECTOR = {
  seriesMatchingRules: [
    {
      attribute: 'Modality',
      constraint: { equals: 'PT' },
      required: true,
    },
    {
      attribute: 'isReconstructable',
      constraint: { equals: true },
      required: false,
    },
  ],
};

export const fusedPetCtHangingProtocol = {
  id: FUSED_PET_CT_PROTOCOL_ID,
  name: 'Fused PET/CT',
  locked: true,
  hasUpdatedPriorsInformation: false,
  createdDate: '2026-12-31',
  modifiedDate: '2026-12-31',
  availableTo: {},
  editableBy: {},
  protocolMatchingRules: [
    {
      id: 'HasCT',
      weight: 25,
      attribute: 'ModalitiesInStudy',
      constraint: { contains: 'CT' },
      required: true,
    },
    {
      id: 'HasPT',
      weight: 25,
      attribute: 'ModalitiesInStudy',
      constraint: { contains: 'PT' },
      required: true,
    },
  ],
  displaySetSelectors: {
    ctDisplaySet: CT_DISPLAY_SET_SELECTOR,
    ptDisplaySet: PT_DISPLAY_SET_SELECTOR,
  },
  stages: [
    {
      id: 'fused-pet-ct-axial',
      name: 'Fused PET/CT (Axial)',
      viewportStructure: {
        layoutType: 'grid',
        properties: {
          rows: 1,
          columns: 3,
        },
      },
      viewports: [
        {
          viewportOptions: {
            viewportId: 'fused-axial',
            viewportType: 'volume',
            orientation: 'axial',
            toolGroupId: 'default',
            syncGroups: [
              { type: 'cameraPosition', id: 'axialSync', source: true, target: true },
            ],
          },
          displaySets: [
            { id: 'ctDisplaySet' },
            {
              id: 'ptDisplaySet',
              options: {
                colormap: { name: 'hsv', opacity: [{ value: 0, opacity: 0 }, { value: 0.1, opacity: 0.8 }] },
              },
            },
          ],
        },
        {
          viewportOptions: {
            viewportId: 'ct-axial',
            viewportType: 'volume',
            orientation: 'axial',
            toolGroupId: 'default',
            syncGroups: [
              { type: 'cameraPosition', id: 'axialSync', source: true, target: true },
            ],
          },
          displaySets: [{ id: 'ctDisplaySet' }],
        },
        {
          viewportOptions: {
            viewportId: 'pt-axial',
            viewportType: 'volume',
            orientation: 'axial',
            toolGroupId: 'default',
            syncGroups: [
              { type: 'cameraPosition', id: 'axialSync', source: true, target: true },
            ],
          },
          displaySets: [{ id: 'ptDisplaySet' }],
        },
      ],
    },
  ],
  numberOfPriorsReferenced: 0,
};
