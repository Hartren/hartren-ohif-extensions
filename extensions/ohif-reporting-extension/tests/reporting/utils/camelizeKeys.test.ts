import { camelizeKeys } from '../../../src/reporting/utils/camelizeKeys';

describe('camelizeKeys (C11)', () => {
  it('lower-cases the first letter of every key, deeply', () => {
    expect(camelizeKeys({ ItemID: 'a', ItemType: 'Finding', Nested: { ItemText: 'x' }, List: [{ Organ: 'Liver' }] })).toEqual({
      itemID: 'a',
      itemType: 'Finding',
      nested: { itemText: 'x' },
      list: [{ organ: 'Liver' }],
    });
  });

  it('leaves camelCase keys and scalars alone', () => {
    expect(camelizeKeys({ itemID: 'a' })).toEqual({ itemID: 'a' });
    expect(camelizeKeys('text')).toBe('text');
    expect(camelizeKeys(null)).toBeNull();
    expect(camelizeKeys(5)).toBe(5);
  });
});
