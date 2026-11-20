import { isValidGstin } from './gstin';

describe('isValidGstin', () => {
  it('accepts a valid GSTIN', () => expect(isValidGstin('27AAPFU0939F1ZV')).toBe(true));
  it('rejects a wrong check digit', () => expect(isValidGstin('27AAPFU0939F1ZX')).toBe(false));
  it('rejects bad shape', () => expect(isValidGstin('27AAPFU0939F1Z')).toBe(false));
});
