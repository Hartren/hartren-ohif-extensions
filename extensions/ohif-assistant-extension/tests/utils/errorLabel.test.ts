import { errorLabel } from '../../src/utils/errorLabel';

describe('errorLabel', () => {
  it('returns only an error class name', () => {
    expect(errorLabel(new TypeError('report text: liver lesion'))).toBe('TypeError');
    expect(errorLabel(new Error('transcript'))).toBe('Error');
  });

  it('never returns message text or odd names', () => {
    expect(errorLabel('report text')).toBe('error');
    expect(errorLabel(null)).toBe('error');
    expect(errorLabel({ name: 'liver lesion 2 cm' })).toBe('error');
    expect(errorLabel({ name: 'x'.repeat(60) + 'Error' })).toBe('error');
  });
});
