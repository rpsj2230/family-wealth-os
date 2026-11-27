import { describe, expect, it } from 'vitest';
import { foliosOf } from './investments';

describe('foliosOf', () => {
  it('lists every folio a fund’s statement lines are in', () => {
    expect(
      foliosOf(
        [
          { folio: '9101751238050' },
          { folio: '9101751238450' },
          { folio: '9101751238050' },
          { folio: null, description: 'Purchase (folio 910175123805)' },
        ],
        '8050',
      ),
    ).toEqual(['8050', '8450']);
  });

  it('uses a file’s folios when no statement line names one, then the saved folio', () => {
    expect(
      foliosOf(
        [
          { folio: null, description: 'SIP purchase (folio 910175123805)' },
          { folio: null, description: 'Purchase (folio 910175123845)' },
        ],
        null,
      ),
    ).toEqual(['3805', '3845']);
    expect(foliosOf([{ folio: null, description: 'Purchase' }], '8050')).toEqual(['8050']);
    expect(foliosOf([], null)).toEqual([]);
  });
});
