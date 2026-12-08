// Fictional orders only (SIM- identifiers).
export const order = (over: Record<string, unknown> = {}) => ({
  orderKey: 'o:k1',
  placerOrderNumber: 'SIM-PL-1',
  fillerOrderNumber: null,
  accession: 'SIMACC1',
  procedureCode: 'SIMCT01',
  procedureText: 'CT CHEST WITHOUT CONTRAST',
  orderingProviderName: 'ORDERING DEMO',
  orderedUtc: '2026-12-02T12:00:00Z',
  orderStatus: 'Active',
  confirmed: true,
  ...over,
});

export const answer = (over: Record<string, unknown> = {}) => ({
  status: 'matched',
  source: 'accession',
  frozen: false,
  canConfirm: false,
  examReason: 'Fictional follow-up',
  orders: [order()],
  ...over,
});

export const twoOrders = (over: Record<string, unknown> = {}) =>
  answer({
    status: 'ambiguous',
    canConfirm: true,
    examReason: null,
    orders: [
      order({ confirmed: false }),
      order({ orderKey: 'o:k2', placerOrderNumber: 'SIM-PL-2', procedureCode: 'SIMCT02', procedureText: 'CT ABDOMEN', confirmed: false }),
    ],
    ...over,
  });
