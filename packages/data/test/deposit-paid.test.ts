import { describe, expect, it } from 'vitest';
import { paidMaturityAmount } from '../src/deposit-settle';

// Invented figures: ₹5,00,000 that was to pay ₹5,81,127.
const d = { principal: 500000, maturityAmount: 581127, payout: 'cumulative' };

describe('a deposit takes the amount the bank paid as its maturity amount', () => {
  it('takes the bank’s figure when it differs (rounding, day count, tax kept back)', () => {
    expect(paidMaturityAmount(d, 581480.5)).toBe(581480.5);
    // tax of 10% kept back from the interest
    expect(paidMaturityAmount(d, 573014.3)).toBe(573014.3);
  });
  it('changes nothing within a rupee', () => {
    expect(paidMaturityAmount(d, 581127.6)).toBeNull();
  });
  it('never takes part of a payout (the principal alone) or more than the deposit could pay', () => {
    expect(paidMaturityAmount(d, 500000)).toBeNull();
    expect(paidMaturityAmount(d, 600000)).toBeNull();
  });
  it('leaves a deposit that pays its interest out as it goes', () => {
    expect(paidMaturityAmount({ ...d, payout: 'quarterly' }, 581480)).toBeNull();
  });
});
