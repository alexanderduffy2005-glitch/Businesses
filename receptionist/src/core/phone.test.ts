import { describe, it, expect } from 'vitest';
import { displayPhone, isUkMobile } from './phone';

describe('phone', () => {
  it.each([
    ['+447700900123', true], ['+447624123456', true],
    ['+441632960001', false], ['+447012345678', false], ['+447612345678', false], ['+33612345678', false], ['withheld', false],
  ])('isUkMobile(%s) is %s', (n, want) => expect(isUkMobile(n)).toBe(want));

  it('shows UK numbers the way people write them', () => {
    expect(displayPhone('+441632960001')).toBe('01632 960001');
    expect(displayPhone('+447700900123')).toBe('07700 900123');
    expect(displayPhone('+442079460000')).toBe('020 7946 0000');
    expect(displayPhone('+441214960000')).toBe('0121 496 0000');
    expect(displayPhone('+33612345678')).toBe('+33612345678');
    expect(displayPhone('withheld')).toBe('withheld');
  });
});
