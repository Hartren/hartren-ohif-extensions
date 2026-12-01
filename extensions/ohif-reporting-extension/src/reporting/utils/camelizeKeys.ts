/**
 * The Hartren API answers with PascalCase keys for report items (`ItemID`, `ItemType`, `ItemText`,
 * `Organ`) and camelCase for the rest. The panel works with camelCase only, so lower-case the first
 * letter of every key, deeply. Strings, numbers and null are returned unchanged.
 */
export function camelizeKeys<T = any>(value: any): T {
  if (Array.isArray(value)) {
    return value.map(item => camelizeKeys(item)) as unknown as T;
  }
  if (value !== null && typeof value === 'object') {
    const result: Record<string, any> = {};
    for (const key of Object.keys(value)) {
      result[key.charAt(0).toLowerCase() + key.slice(1)] = camelizeKeys(value[key]);
    }
    return result as T;
  }
  return value;
}
