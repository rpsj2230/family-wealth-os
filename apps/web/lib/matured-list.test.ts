import { describe, expect, it } from 'vitest';
import {
  CONFIRMED_NOTICE,
  hiddenSentence,
  hiddenToggle,
  maturedHref,
  AWAITING_NOTE,
  maturedNote,
  NOT_COUNTED_NOTE,
  showsMatured,
} from './matured-list';

describe('matured deposits: words and addresses', () => {
  it('reads ?matured=all and nothing else as "show them"', () => {
    expect(showsMatured('all')).toBe(true);
    expect(showsMatured(['all'])).toBe(true);
    expect(showsMatured(undefined)).toBe(false);
    expect(showsMatured('1')).toBe(false);
  });

  it('says how many are hidden, or shown dimmed', () => {
    expect(hiddenSentence({ hidden: 1, confirmed: 1, closedAccounts: 0 }, false)).toBe(
      '1 older or confirmed matured deposit is hidden.',
    );
    expect(hiddenSentence({ hidden: 4, confirmed: 2, closedAccounts: 0 }, false)).toBe(
      '4 older or confirmed matured deposits are hidden.',
    );
    expect(hiddenSentence({ hidden: 4, confirmed: 2, closedAccounts: 0 }, true)).toBe(
      'Showing 4 older or confirmed matured deposits, dimmed.',
    );
  });

  it('counts closed accounts with them, and names the toggle after what it brings back', () => {
    expect(hiddenSentence({ hidden: 0, confirmed: 0, closedAccounts: 1 }, false)).toBe(
      '1 closed account is hidden.',
    );
    expect(hiddenSentence({ hidden: 2, confirmed: 2, closedAccounts: 3 }, false)).toBe(
      '2 older or confirmed matured deposits and 3 closed accounts are hidden.',
    );
    expect(hiddenSentence({ hidden: 2, confirmed: 2, closedAccounts: 3 }, true)).toBe(
      'Showing 2 older or confirmed matured deposits and 3 closed accounts, dimmed.',
    );
    expect(hiddenToggle({ hidden: 2, confirmed: 2, closedAccounts: 0 }, false)).toBe(
      'Show matured',
    );
    expect(hiddenToggle({ hidden: 0, confirmed: 0, closedAccounts: 1 }, false)).toBe('Show closed');
    expect(hiddenToggle({ hidden: 2, confirmed: 2, closedAccounts: 1 }, true)).toBe(
      'Hide matured and closed',
    );
  });

  it('builds the toggle address, keeping the other choices', () => {
    expect(maturedHref('/accounts', {}, true)).toBe('/accounts?matured=all');
    expect(maturedHref('/accounts', { p: 'abc' }, true)).toBe('/accounts?p=abc&matured=all');
    expect(maturedHref('/deposits', { tab: 'maturities', p: null, g: undefined }, false)).toBe(
      '/deposits?tab=maturities',
    );
    expect(maturedHref('/accounts', { matured: 'all' }, false)).toBe('/accounts');
  });

  it('has the sentences the person reads', () => {
    expect(CONFIRMED_NOTICE).toBe(
      'Marked as matured. It is hidden from the list; Show matured brings it back.',
    );
    expect(maturedNote(true)).toBe(AWAITING_NOTE);
    expect(AWAITING_NOTE).toBe('Counted once in net worth until you say where the money went');
    expect(maturedNote(false)).toBe(NOT_COUNTED_NOTE);
    expect(NOT_COUNTED_NOTE).toBe(
      'Probably already in a savings account or a new deposit, so not counted here again',
    );
  });
});
