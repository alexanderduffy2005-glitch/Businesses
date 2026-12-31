import { describe, it, expect } from 'vitest';
import { formatPence, parsePence, parsePounds, perMinute, vatOn } from './money';

describe('money', () => {
  it('shows pounds, with pence only when there are some', () => {
    expect([9900, 10950, 5, 0, 125000].map(formatPence)).toEqual(['£99', '£109.50', '£0.05', '£0', '£1,250']);
    expect([25, 120].map(perMinute)).toEqual(['25p', '£1.20']);
  });

  it('reads what people type', () => {
    expect(['99', '£99', ' £1,250.50 ', '99.5'].map(parsePounds)).toEqual([9900, 9900, 125050, 9950]);
    expect(['', '-5', '99.999', 'free', '1e3'].map(parsePounds)).toEqual([null, null, null, null, null]);
    expect(['25', '25p', ' 0 ', '£0.25'].map(parsePence)).toEqual([25, 25, 0, null]);
  });

  it('adds VAT to the nearest penny, only when registered', () => {
    expect([vatOn(9900, true), vatOn(1053, true), vatOn(9900, false)]).toEqual([1980, 211, 0]);
  });
});
