import { describe, expect, it } from 'vitest';
import {
  classifyLines,
  statementMoves,
  type ClassifyContext,
  type StmtLine,
} from '../src/statement-classify';
import { capitalLedger, ledgerMoveOf } from '../src/capital';

// An invented household: two accounts of one person, a deposit and a monthly fund investment.
const ctx: ClassifyContext = {
  accounts: [
    { assetId: 'a', ownerId: 'r', last4: '1111' },
    { assetId: 'b', ownerId: 'r', last4: '2222' },
  ],
  deposits: [
    {
      assetId: 'fd1',
      ownerId: 'r',
      principal: 300_000,
      bookedOn: '2024-04-10',
      maturityOn: '2025-04-10',
      endedOn: null,
      maturityAmount: 321_000,
    },
  ],
  fundTxns: [{ ownerId: 'r', date: '2024-04-08', amount: 10_000, side: 'buy' }],
  rentWords: ['sample tenant'],
  remittanceWords: ['inward remittance', 'sgd'],
  reviewAbove: 10_000,
  pairDays: 3,
  fundDays: 5,
};
let n = 0;
const line = (assetId: string, date: string, amount: number, narration: string): StmtLine => ({
  id: `l${++n}`,
  assetId,
  ownerId: 'r',
  date,
  amount,
  narration,
});
const lines: StmtLine[] = [
  line('a', '2024-04-01', 500_000, 'INWARD REMITTANCE FROM SGD ACCOUNT'),
  line('a', '2024-04-02', 30_000, 'NEFT CR-SAMPLE TENANT-APR RENT'),
  line('a', '2024-04-03', -200_000, 'IMPS TO OWN A/C'),
  line('b', '2024-04-04', 200_000, 'IMPS FROM SAMPLE BANK'),
  line('b', '2024-04-06', -10_000, 'ACH D- SIP INSTALMENT'),
  line('b', '2024-04-10', -300_000, 'TRANSFER TO 1234'),
  line('a', '2024-04-15', -1_200, 'UPI/…4321/GROCER'),
  line('a', '2024-04-16', -354, 'SMS ALERT CHARGES'),
  line('a', '2024-04-20', -80_000, 'NEFT TO SAMPLE BUILDER'),
  line('a', '2024-04-21', 45_000, 'NEFT CR-UNKNOWN'),
  line('a', '2024-04-25', -25_000, 'NEFT TO …2222 TRF'),
  line('a', '2024-06-30', 4_000, 'INT.PD:01-04-24 TO 30-06-24'),
  line('a', '2024-06-30', -400, 'TDS ON INT'),
  line('b', '2024-07-05', 1_500, 'INT PD ON TD 0001'),
  line('b', '2024-07-06', 2_000, 'REFUND'),
];
const byNarr = (cs: ReturnType<typeof classifyLines>, text: string) =>
  cs.find((c) => lines.find((l) => l.id === c.id)!.narration === text)!;

describe('what each statement line was', () => {
  const cs = classifyLines(lines, ctx);

  it('names rent and money from abroad by their wording', () => {
    expect(byNarr(cs, 'INWARD REMITTANCE FROM SGD ACCOUNT').cls).toBe('outside_in');
    expect(byNarr(cs, 'NEFT CR-SAMPLE TENANT-APR RENT').cls).toBe('rent');
  });

  it('pairs a transfer between two of your banks, both sides', () => {
    const out = byNarr(cs, 'IMPS TO OWN A/C');
    const into = byNarr(cs, 'IMPS FROM SAMPLE BANK');
    expect([out.cls, out.counterpart]).toEqual(['own_transfer', 'b']);
    expect([into.cls, into.counterpart]).toEqual(['own_transfer', 'a']);
  });

  it('matches a deposit booked that day, and a SIP debit to the CAS purchase', () => {
    expect(byNarr(cs, 'TRANSFER TO 1234')).toMatchObject({ cls: 'fd_funding', counterpart: 'fd1' });
    expect(byNarr(cs, 'ACH D- SIP INSTALMENT').cls).toBe('fund_buy');
  });

  it('reads interest and the tax on it, and a deposit’s interest paid out', () => {
    expect(byNarr(cs, 'INT.PD:01-04-24 TO 30-06-24').cls).toBe('interest');
    expect(byNarr(cs, 'TDS ON INT').cls).toBe('interest_tax');
    expect(byNarr(cs, 'INT PD ON TD 0001').cls).toBe('fd_interest');
  });

  it('names another of your accounts by its last four digits', () => {
    expect(byNarr(cs, 'NEFT TO …2222 TRF')).toMatchObject({
      cls: 'own_transfer',
      counterpart: 'b',
    });
  });

  it('counts small lines without asking and asks about large ones', () => {
    expect(byNarr(cs, 'UPI/…4321/GROCER').cls).toBe('spent');
    expect(byNarr(cs, 'SMS ALERT CHARGES').cls).toBe('fee');
    expect(byNarr(cs, 'REFUND').cls).toBe('outside_in');
    expect(byNarr(cs, 'NEFT TO SAMPLE BUILDER').cls).toBe('ask_out');
    expect(byNarr(cs, 'NEFT CR-UNKNOWN').cls).toBe('ask_in');
  });

  it('a credit that is a Wise transfer on file is your own money moving from Singapore, not new money', () => {
    const wise = classifyLines([line('a', '2024-07-19', 1_241_354.41, 'NEFT CR-WISE PAYMENTS')], {
      ...ctx,
      remittances: [
        { id: 'w1', date: '2024-07-18', amount: 1_241_354.41, toAssetId: null, fromAssetId: 'dbs' },
      ],
    });
    expect(wise[0]).toMatchObject({ cls: 'own_transfer', counterpart: 'dbs', remittanceId: 'w1' });
  });

  it('reads how a bank words deposits paid back and booked, and money from Singapore', () => {
    const cs = classifyLines(
      [
        line('a', '2024-01-02', 523_000, 'PRIN AND INT AUTO_REDEEM…1234'),
        line('a', '2024-01-03', 200_000, 'IB TD RED XFER TO CASA-…5678'),
        line('a', '2024-01-04', -300_000, 'NET TXN: FD BOOKED …9999'),
        line('a', '2024-01-05', 700_000, '…1111/TW…2222 PRA/SAMPLE PERSON/TRANSFERWISE'),
      ],
      { ...ctx, singaporeAssetId: 'sg' },
    );
    expect(cs.map((c) => c.cls)).toEqual([
      'fd_proceeds',
      'fd_proceeds',
      'fd_funding',
      'own_transfer',
    ]);
    expect(cs[3]).toMatchObject({ counterpart: 'sg', fromSingapore: true });
  });

  it('deposits paid back in several credits that name no deposit come from the deposits of that bank ending then', () => {
    const at = {
      ...ctx,
      accounts: [{ assetId: 'y', ownerId: 'r', last4: '0037', bank: 'YES Bank' }],
      deposits: [
        {
          assetId: 'p',
          ownerId: 'r',
          bank: 'Yes Bank',
          principal: 500_000,
          bookedOn: '2024-11-01',
          maturityOn: '2026-11-01',
          endedOn: '2026-11-01',
          maturityAmount: 581_127,
        },
        {
          assetId: 'q',
          ownerId: 'r',
          bank: 'Yes Bank',
          principal: 250_000,
          bookedOn: '2024-11-01',
          maturityOn: '2026-11-01',
          endedOn: '2026-11-01',
          maturityAmount: 345_107,
        },
      ],
    } as ClassifyContext;
    const cs = classifyLines(
      [
        line('y', '2026-11-01', 500_000, 'ALERT CREDIT Deposit paid back'),
        line('y', '2026-11-01', 81_127, 'ALERT CREDIT Deposit paid back'),
        line('y', '2026-11-01', 250_000, 'ALERT CREDIT Deposit paid back'),
        line('y', '2026-11-01', 95_107, 'ALERT CREDIT Deposit paid back'),
      ],
      at,
    );
    expect(cs.map((c) => c.cls)).toEqual([
      'fd_proceeds',
      'fd_proceeds',
      'fd_proceeds',
      'fd_proceeds',
    ]);
    expect(cs.every((c) => c.counterpart === 'p' || c.counterpart === 'q')).toBe(true);
  });

  it('a transfer naming one of the household is to or from their account, at the bank its IFSC code names', () => {
    const people = [
      { ownerId: 'r', names: ['Asha'] },
      { ownerId: 'g', names: ['Vikram'] },
    ];
    const accounts = [
      { assetId: 'a', ownerId: 'r', last4: null, bank: 'Sample Bank' },
      { assetId: 'v1', ownerId: 'g', last4: null, bank: 'AU Small Finance Bank' },
      { assetId: 'v2', ownerId: 'g', last4: null, bank: 'IDFC First Bank' },
    ];
    const cs = classifyLines(
      [
        line('a', '2024-02-01', -1_000_000, 'NET-RTGS-SAMPB…1234-VIKRAM SHARMA-AUBL…5678-TRANSFER'),
        line('a', '2024-02-02', 400_000, 'RTGS CR-IDFB…0151-MR. ASHA SHARMA-ASHA'),
        line('a', '2024-02-03', 25_000, 'IMPS/VIKRM SHARMA/XXX9/RRN:…1234/'),
      ],
      { ...ctx, accounts, people },
    );
    expect(cs[0]).toMatchObject({ cls: 'own_transfer', counterpart: 'v1', person: 'g' });
    expect(cs[1]).toMatchObject({ cls: 'own_transfer', person: 'r' });
    // a one-letter slip in the name is still the person; no bank code, so the account is not known
    expect(cs[2]).toMatchObject({ cls: 'own_transfer', counterpart: null, person: 'g' });
  });

  it('your answer decides', () => {
    const answered = lines.map((l) =>
      l.narration === 'NEFT CR-UNKNOWN' ? { ...l, answer: 'income' as const } : l,
    );
    expect(byNarr(classifyLines(answered, ctx), 'NEFT CR-UNKNOWN').cls).toBe('income');
  });
});

describe('the movements the lines make', () => {
  const cs = classifyLines(lines, ctx);
  const moves = statementMoves(lines, cs);

  it('makes one movement per account, month and kind, and none for transfers, deposits, funds or lines to answer', () => {
    expect(moves.map((m) => [m.idemKey, m.kind, m.amount])).toEqual([
      ['stmt:a:2024-04:outside_in', 'contribution', 500_000],
      ['stmt:a:2024-04:rent', 'income', 30_000],
      ['stmt:a:2024-04:spent', 'withdrawal', 1_200],
      ['stmt:a:2024-04:fee', 'fee', 354],
      ['stmt:b:2024-07:outside_in', 'contribution', 2_000],
    ]);
    const rent = moves.find((m) => m.idemKey.endsWith(':rent'))!;
    expect([rent.fromAssetId, rent.toAssetId, rent.movedOn]).toEqual([null, 'a', '2024-04-02']);
  });

  it('rent reaches lifetime profit and the remittance own money', () => {
    const ledgerMoves = moves
      .map((m) => ledgerMoveOf({ ...m, status: 'confirmed' }))
      .filter((m) => m !== null);
    expect(ledgerMoves.filter((m) => m.kind === 'income').reduce((a, m) => a + m.amount, 0)).toBe(
      30_000,
    );
    expect(ledgerMoves.filter((m) => m.kind === 'external').reduce((a, m) => a + m.amount, 0)).toBe(
      500_000 + 2_000 - 1_200,
    );
    expect(typeof capitalLedger).toBe('function');
  });

  it('reads ten years of lines quickly', () => {
    const many: StmtLine[] = [];
    for (let i = 0; i < 20_000; i++)
      many.push({
        id: `m${i}`,
        assetId: i % 2 ? 'a' : 'b',
        ownerId: 'r',
        date: `20${String(15 + (i % 10)).padStart(2, '0')}-0${1 + (i % 9)}-1${i % 9}`,
        amount: (i % 3 ? -1 : 1) * (100 + (i % 977)),
        narration: 'UPI/…1234/SHOP',
      });
    const t = Date.now();
    classifyLines(many, ctx);
    expect(Date.now() - t).toBeLessThan(3000);
  });
});

describe('deposits by amount', () => {
  const dep = (assetId: string, ownerId: string, bank: string) => ({
    assetId,
    ownerId,
    bank,
    principal: 250_000,
    bookedOn: '2024-05-02',
    maturityOn: '2025-05-02',
    endedOn: null,
    maturityAmount: null,
  });
  const at = (deposits: ClassifyContext['deposits']) =>
    classifyLines([line('a', '2024-05-02', -250_000, 'TRANSFER TO 9999')], {
      ...ctx,
      accounts: [{ assetId: 'a', ownerId: 'r', last4: '1111', bank: 'Sample Bank Ltd' }],
      deposits,
    })[0]!;

  it('never takes another person’s deposit at another bank as booked from this account', () => {
    expect(at([dep('other', 'g', 'Other Bank')]).counterpart ?? null).toBeNull();
  });
  it('prefers the account holder’s own deposit, and allows a child’s at the same bank', () => {
    expect(at([dep('child', 'k', 'Sample Bank'), dep('own', 'r', 'Sample Bank')]).counterpart).toBe(
      'own',
    );
    expect(at([dep('child', 'k', 'Sample Bank')]).counterpart).toBe('child');
  });
});

describe('wording of deposits paid back, and a fund in another person’s name', () => {
  const cs = classifyLines(
    [
      line('a', '2025-01-02', 514_000, 'PRINC AND INT AUTO REDEEM SAMPLE PERSON 1234 /1'),
      line('a', '2025-01-03', 28_627, 'INT AUTO REDEEM SAMPLE PERSON 1234 /1'),
      line('a', '2025-02-05', -10_000, 'ACH DR:123,ESFB,TP ACH INDIANESIGN~1 CLG'),
    ],
    {
      ...ctx,
      deposits: [],
      fundTxns: [
        { ownerId: 'child', assetId: 'kidfund', date: '2025-02-05', amount: 10_000, side: 'buy' },
      ],
    },
  );
  it('reads "PRINC AND INT AUTO REDEEM" as a deposit paid back, and "INT AUTO REDEEM" as its interest', () => {
    expect(cs[0]!.cls).toBe('fd_proceeds');
    expect(cs[1]!.cls).toBe('fd_interest');
  });
  it('matches a SIP to a child’s fund when the account holder has none of that amount', () => {
    expect(cs[2]).toMatchObject({ cls: 'fund_buy', counterpart: 'kidfund' });
  });
});

describe('several transfers of one sum on one day', () => {
  // five accounts at four banks; three ₹5 L transfers on the same day. Read in date order alone, the first debit would take the
  // first credit; the IFSC codes in the narrations say which credit is whose.
  const banks: ClassifyContext = {
    ...ctx,
    accounts: [
      { assetId: 'esaf', ownerId: 'r', last4: '9969', bank: 'ESAF Small Finance Bank' },
      { assetId: 'yes', ownerId: 'r', last4: '0037', bank: 'Yes Bank' },
      { assetId: 'rbl', ownerId: 'r', last4: null, bank: 'RBL Bank' },
      { assetId: 'eq', ownerId: 'r', last4: '3294', bank: 'Equitas Small Finance Bank' },
    ],
    deposits: [],
    fundTxns: [],
  };
  const d = '2025-05-11';
  const ls = [
    line('rbl', d, -500_000, 'NEFT/N1/RUPASH PRATAP SINGH JADON/YESB…0474'),
    line('eq', d, -500_000, 'RTGS DR-RATN0000152-SAMPLE'),
    line('yes', d, 500_000, 'RTGS CR-ESMF0001336-RUPASH PRATAP SINGH JADON'),
    line('yes', d, 500_000, 'NEFT CR-RATN0000152-RUPASH PRATAP SINGH JADON'),
    line('esaf', d, -500_000, 'RTGS/ESMFR1/YESB0000474/RUPASH PRATAP SINGH JADON'),
    line('rbl', d, 500_000, 'RTGS/…/ESFB…/SAMPLE'),
  ];
  const cs = classifyLines(ls, banks);
  const of = (id: string) => cs.find((c) => c.id === id)!;
  it('pairs each debit with the credit whose bank codes agree', () => {
    // ESAF → Yes (the Yes credit names ESMF), RBL → Yes (the Yes credit names RATN), Equitas → RBL (each names the other)
    expect([of(ls[4]!.id).counterpart, of(ls[2]!.id).counterpart]).toEqual(['yes', 'esaf']);
    expect([of(ls[0]!.id).counterpart, of(ls[3]!.id).counterpart]).toEqual(['yes', 'rbl']);
    expect([of(ls[1]!.id).counterpart, of(ls[5]!.id).counterpart]).toEqual(['rbl', 'eq']);
  });
  it('reads a bank named in words as well as by its code', () => {
    const named = classifyLines(
      [
        line('rbl', d, -60_000, 'IMPS/RIB/123/RAGINI SINGH/YES BANK'),
        line('eq', d, 60_000, 'IMPS CR SAMPLE'),
        line('yes', d, 60_000, 'IMPS INWARD SAMPLE'),
      ],
      banks,
    );
    expect(named.map((c) => c.counterpart)).toEqual(['yes', null, 'rbl']);
  });
  it('never pairs lines whose codes name another bank', () => {
    const only = classifyLines(
      [
        line('esaf', d, -500_000, 'RTGS/ESMFR1/YESB0000474/SAMPLE'),
        line('rbl', d, 500_000, 'RTGS CR-HDFC0000001-SAMPLE'),
      ],
      banks,
    );
    expect(only.map((c) => c.cls)).toEqual(['ask_out', 'ask_in']);
  });
});

describe('money lent to someone with a loan record', () => {
  const lend: ClassifyContext = {
    ...ctx,
    borrowers: [{ assetId: 'loan-s', name: 'Shalender' }],
    deposits: [],
    fundTxns: [],
  };
  const ls = [
    line('a', '2021-09-29', 300_000, 'IMPS-123-SHELENDRA PRATAP SIN-HDFC'),
    line('a', '2021-09-28', -300_000, 'IMPS-456-SHELENDRA PRATAP SIN'),
    line('b', '2021-09-28', 300_000, 'IMPS CR SAMPLE'),
    line('a', '2021-10-02', -2_000, 'UPI-SHELENDRA'),
  ];
  const cs = classifyLines(ls, lend);
  it('is lent when paid to them and paid back when it comes from them, before any pairing', () => {
    expect(cs.slice(0, 2).map((c) => [c.cls, c.counterpart])).toEqual([
      ['own_transfer', 'loan-s'],
      ['own_transfer', 'loan-s'],
    ]);
    expect(cs[1]!.reason).toBe('Money lent to Shalender');
    // the same sum arriving in your other account is not taken for the loan: it waits for an answer
    expect(cs[2]!.cls).toBe('ask_in');
  });
  it('a small payment to them is spending', () => {
    expect(cs[3]!.cls).toBe('spent');
  });
});

describe('an account of yours held in someone else’s name', () => {
  const held: ClassifyContext = {
    ...ctx,
    accounts: [
      { assetId: 'hdfc', ownerId: 'r', last4: '1111', bank: 'HDFC Bank' },
      { assetId: 'atul', ownerId: 'r', last4: null, bank: 'IDFC First Bank', heldBy: 'Atul' },
    ],
    deposits: [],
    fundTxns: [],
  };
  const ls = [
    line('hdfc', '2021-12-23', -200_000, 'NEFT DR-IDFB0040101-ATUL SAMPLE-NETBANK'),
    line('hdfc', '2022-03-01', 2_000, 'IMPS ATUL SAMPLE IDFC FIRST BANK'),
    // an Atul at another bank is someone else
    line('hdfc', '2022-04-01', -80_000, 'NEFT DR-PUNB0000001-ATUL OTHER'),
  ];
  const cs = classifyLines(ls, held);
  it('moves money to and from it, whatever the amount, when the narration names them and its bank', () => {
    expect(cs.slice(0, 2).map((c) => [c.cls, c.counterpart])).toEqual([
      ['own_transfer', 'atul'],
      ['own_transfer', 'atul'],
    ]);
    expect(cs[0]!.reason).toBe("To your IDFC First Bank account in Atul's name");
    expect(cs[2]!.cls).toBe('ask_out');
  });
});

describe('several deposits booked one day and kept as one record', () => {
  const kept: ClassifyContext = {
    ...ctx,
    accounts: [{ assetId: 'yes', ownerId: 'r', last4: '0037', bank: 'Yes Bank' }],
    deposits: [
      {
        assetId: 'fd4',
        ownerId: 'r',
        bank: 'Yes Bank',
        principal: 400_000,
        bookedOn: '2021-11-01',
        maturityOn: '2026-11-01',
        endedOn: null,
        maturityAmount: null,
      },
    ],
    fundTxns: [],
  };
  it('links each of the bookings that add up to its principal', () => {
    const cs = classifyLines(
      [1, 2, 3, 4].map((i) => line('yes', '2021-11-01', -100_000, `NET-NEW FD-SAMPLE-…070${i}`)),
      kept,
    );
    expect(cs.map((c) => [c.cls, c.counterpart])).toEqual(
      Array.from({ length: 4 }, () => ['fd_funding', 'fd4']),
    );
  });
});

describe('your rules for a person or words', () => {
  const ruled: ClassifyContext = {
    ...ctx,
    deposits: [],
    fundTxns: [],
    rules: [
      {
        id: 'r1',
        name: 'Arjun',
        match: 'name',
        action: 'own',
        assetId: 'flat',
        direction: 'out',
        interest: false,
      },
      {
        id: 'r2',
        name: 'Krunal Dhansukhlal / Swati Krunalkumar',
        match: 'name',
        action: 'loan',
        assetId: 'loan-k',
        direction: 'any',
        interest: true,
      },
      {
        id: 'r3',
        name: 'autopay',
        match: 'words',
        action: 'out',
        assetId: null,
        direction: 'out',
        interest: false,
      },
    ],
  };
  const ls = [
    line('a', '2023-08-21', -250_000, 'NEFT DR-SBIN0001-ARJUN KUMAR SINGH-NETBANK-FLAT DEPOSIT'),
    line('a', '2023-01-05', -400_000, 'NEFT DR-KRUNAL DHANSUKHLA'),
    line('a', '2023-04-05', 9_000, 'NEFT CR-SWATI KRUNALKUMAR'),
    line('a', '2024-01-05', 400_000, 'NEFT CR-KRUNAL DHANSUKHLA'),
    line('a', '2023-05-02', -9_500, 'CC 4111XXXX AUTOPAY SI-TAD'),
  ];
  const cs = classifyLines(ls, ruled);
  it('moves money to the holding named, for every line naming the person', () => {
    expect([cs[0]!.cls, cs[0]!.counterpart]).toEqual(['own_transfer', 'flat']);
    expect(cs[0]!.reason).toBe('Your rule: Arjun');
  });
  it('a loan with interest: lent, the quarterly interest earned, the principal paid back; any spelling of the names', () => {
    expect(cs.slice(1, 4).map((c) => [c.cls, c.counterpart])).toEqual([
      ['own_transfer', 'loan-k'],
      ['income', null],
      ['own_transfer', 'loan-k'],
    ]);
  });
  it('words: credit card autopay is spending', () => {
    expect(cs[4]!.cls).toBe('spent');
  });
});

describe('a cheque paid in and returned unpaid', () => {
  it('counts in and back out, never as two lines to answer', () => {
    const cs = classifyLines(
      [
        line('a', '2026-06-30', 200_000, 'CHQ DEP - CTS CLG1 - SAMPLE TOWN'),
        line('a', '2026-06-30', -200_000, 'CHQ DEP - REV'),
      ],
      { ...ctx, deposits: [], fundTxns: [] },
    );
    expect(cs.map((c) => c.cls)).toEqual(['outside_in', 'spent']);
  });
});

describe('classifyLines: an answer is remembered for the same pattern', () => {
  const base: ClassifyContext = { ...ctx, deposits: [], fundTxns: [] };
  const l = (
    id: string,
    date: string,
    amount: number,
    narration: string,
    answer?: 'out' | 'outside',
  ) => ({
    id,
    assetId: 'a',
    ownerId: 'r',
    date,
    amount,
    narration,
    ...(answer ? { answer } : {}),
  });
  it('the same narration once its numbers are out, the same direction and a similar size takes the answer', () => {
    const cs = classifyLines(
      [
        l('m1', '2025-01-05', -50_000, 'SI 88812 MONTHLY TO SAMPLE CLUB DUES', 'out'),
        l('m2', '2025-02-05', -52_000, 'SI 88931 MONTHLY TO SAMPLE CLUB DUES'),
        l('m3', '2025-03-05', -500_000, 'SI 89011 MONTHLY TO SAMPLE CLUB DUES'),
        l('m4', '2025-03-06', 50_000, 'SI 89011 MONTHLY TO SAMPLE CLUB DUES'),
      ],
      { ...base, askLarge: true },
    );
    const by = new Map(cs.map((c) => [c.id, c]));
    expect(by.get('m1')!.reason).toBe('Your answer');
    expect(by.get('m2')!.cls).toBe('spent');
    expect(by.get('m2')!.reason).toMatch(/The same as your answer for 2025-01-05/);
    // ten times the size, or the other direction: not the same payment
    expect(by.get('m3')!.reason).not.toMatch(/The same as your answer/);
    expect(by.get('m4')!.reason).not.toMatch(/The same as your answer/);
  });
});

describe('classifyLines: a deposit named by its number', () => {
  const dctx: ClassifyContext = {
    ...ctx,
    fundTxns: [],
    deposits: [
      {
        assetId: 'fdX',
        ownerId: 'r',
        principal: 500_000,
        bookedOn: '2023-01-10',
        maturityOn: '2026-01-10',
        endedOn: null,
        maturityAmount: null,
        number: '501234567890',
      },
      {
        assetId: 'fdY',
        ownerId: 'r',
        principal: 200_000,
        bookedOn: '2022-05-01',
        maturityOn: '2027-05-01',
        endedOn: null,
        maturityAmount: null,
        last4: '0278',
      },
    ],
  };
  const l = (id: string, date: string, amount: number, narration: string) => ({
    id,
    assetId: 'a',
    ownerId: 'r',
    date,
    amount,
    narration,
  });
  const cs = classifyLines(
    [
      // two years after the booking: no date window would find it
      l('n1', '2025-03-01', 600_000, 'CLOSURE PROCEEDS 501234567890'),
      l('n2', '2024-03-31', 9_500, 'TRF FROM 501234567890 QTR'),
      l('n3', '2024-07-01', 4_000, 'INT PD ON TD 99880278'),
      // four digits without a deposit word are not enough
      l('n4', '2024-07-02', -4_000, 'UPI 77770278 SHOP'),
    ],
    dctx,
  );
  const by = new Map(cs.map((c) => [c.id, c]));
  it('the full number links a payback and an interest payout at any date', () => {
    expect(by.get('n1')).toMatchObject({ cls: 'fd_proceeds', counterpart: 'fdX' });
    expect(by.get('n2')).toMatchObject({ cls: 'fd_interest', counterpart: 'fdX' });
  });
  it('the last four digits count only with a deposit word', () => {
    expect(by.get('n3')!.cls).toBe('fd_interest');
    expect(by.get('n4')!.counterpart ?? null).not.toBe('fdY');
  });
});

describe('classifyLines: looser matches for what the exact ones leave', () => {
  const lctx: ClassifyContext = {
    accounts: [
      { assetId: 'a', ownerId: 'r', last4: '1111' },
      { assetId: 'b', ownerId: 'r', last4: '2222' },
      { assetId: 'c', ownerId: 'r', last4: '3333' },
    ],
    deposits: [
      {
        assetId: 'd1',
        ownerId: 'r',
        principal: 500_000,
        bookedOn: '2025-09-14',
        maturityOn: '2028-09-14',
        endedOn: null,
        maturityAmount: null,
      },
      {
        assetId: 'd2',
        ownerId: 'r',
        principal: 300_000,
        bookedOn: '2025-09-14',
        maturityOn: '2028-09-14',
        endedOn: null,
        maturityAmount: null,
      },
      {
        assetId: 'd3',
        ownerId: 'r',
        principal: 700_000,
        bookedOn: '2025-10-20',
        maturityOn: '2028-10-20',
        endedOn: null,
        maturityAmount: null,
      },
    ],
    fundTxns: [
      { ownerId: 'r', assetId: 'f1', date: '2025-11-05', amount: 10_000, side: 'buy' },
      { ownerId: 'r', assetId: 'f2', date: '2025-11-05', amount: 5_000, side: 'buy' },
      { ownerId: 'r', assetId: 'f3', date: '2025-11-05', amount: 2_500, side: 'buy' },
    ],
    remittances: [
      { id: 'w1', date: '2025-12-01', amount: 400_000, toAssetId: 'a', fromAssetId: 'sg' },
    ],
    rentWords: [],
    remittanceWords: [],
    reviewAbove: 10_000,
    pairDays: 5,
    fundDays: 5,
    askLarge: true,
  };
  const L = (
    id: string,
    assetId: string,
    date: string,
    amount: number,
    narration = 'TRANSFER',
  ) => ({
    id,
    assetId,
    ownerId: 'r',
    date,
    amount,
    narration,
  });
  const cs = classifyLines(
    [
      // a transfer that arrives ₹15 short
      L('t1', 'a', '2025-08-01', -200_000, 'IMPS OUT'),
      L('t2', 'b', '2025-08-02', 199_985, 'IMPS IN'),
      // one payment of ₹6 L that arrives in two accounts
      L('s1', 'a', '2025-08-20', -600_000, 'RTGS OUT'),
      L('s2', 'b', '2025-08-21', 400_000, 'RTGS IN'),
      L('s3', 'c', '2025-08-21', 200_000, 'RTGS IN'),
      // one debit that booked two deposits
      L('f1', 'a', '2025-09-14', -800_000, 'TRF'),
      // two debits that booked one deposit
      L('g1', 'b', '2025-10-20', -400_000, 'TRF'),
      L('g2', 'c', '2025-10-20', -300_000, 'TRF'),
      // one mandate debit for three fund purchases
      L('m1', 'a', '2025-11-04', -17_500, 'ACH DR ICCL'),
      // a Wise transfer landing at a slightly different rate
      L('w1', 'a', '2025-12-03', 403_900, 'INWARD REMITTANCE'),
    ],
    lctx,
  );
  const by = new Map(cs.map((c) => [c.id, c]));
  it('a transfer a bank charge short is still a transfer', () => {
    expect(by.get('t1')).toMatchObject({ cls: 'own_transfer', counterpart: 'b' });
    expect(by.get('t1')!.reason).toMatch(/₹15 short/);
    expect(by.get('t2')).toMatchObject({ cls: 'own_transfer', counterpart: 'a' });
  });
  it('one payment split across two accounts', () => {
    expect(by.get('s1')!.cls).toBe('own_transfer');
    expect(by.get('s2')).toMatchObject({ cls: 'own_transfer', counterpart: 'a' });
    expect(by.get('s3')).toMatchObject({ cls: 'own_transfer', counterpart: 'a' });
  });
  it('one debit booking two deposits, and two debits booking one', () => {
    expect(by.get('f1')!.cls).toBe('fd_funding');
    expect(by.get('g1')).toMatchObject({ cls: 'fd_funding', counterpart: 'd3' });
    expect(by.get('g2')).toMatchObject({ cls: 'fd_funding', counterpart: 'd3' });
  });
  it('one mandate debit for several fund purchases', () => {
    expect(by.get('m1')!.cls).toBe('fund_buy');
    expect(by.get('m1')!.reason).toMatch(/3 fund purchases/);
  });
  it('money from Singapore at the rate of the day', () => {
    expect(by.get('w1')!.cls).toBe('own_transfer');
    expect(by.get('w1')!.remittanceId).toBe('w1');
  });
});

describe('fund orders and own transfers as a bank app writes them', () => {
  const c2: ClassifyContext = {
    ...ctx,
    fundTxns: [],
    accounts: [
      { assetId: 'a', ownerId: 'r', last4: '1111', bank: 'IDFC FIRST Bank' },
      { assetId: 'e', ownerId: 'r', last4: '3294', bank: 'Equitas Small Finance Bank' },
    ],
    people: [{ ownerId: 'r', names: ['RAVI', 'RAVINDRA'] }],
  };
  const ls: StmtLine[] = [
    line(
      'a',
      '2026-11-03',
      -750_000,
      'DEBIT VIA INTERNAL T-Ecom/68556156/IndiaIdeas/BSE/MutualFundLumsump',
    ),
    // the same sum lands elsewhere that week: still a fund purchase, not a transfer
    line('e', '2026-11-04', 750_000, 'NEFT CR SOMEONE ELSE'),
    line('a', '2026-11-04', -75_000, 'SINGLE SIDE DEBIT AD-NACH/INDIAN CLEARIN/O6810340000000'),
    line(
      'a',
      '2026-11-04',
      -1_100_000,
      'DEBIT VIA INTERNAL T-Ecom/68584606/IndiaIdeas/BSE/InvestMutualFunds',
    ),
    line(
      'a',
      '2026-11-11',
      995,
      'CREDIT VIA INTERNAL-IMPS/631513100000/RAVINDRAKUMA/ESFB/3294/Transfer',
    ),
  ];
  const cs = classifyLines(ls, c2);
  const of = (t: string) => cs.find((c) => ls.find((l) => l.id === c.id)!.narration === t)!;

  it('a BSE order, a NACH to the clearing house and "InvestMutualFunds" are fund purchases', () => {
    expect(of(ls[0]!.narration).cls).toBe('fund_buy');
    expect(of(ls[2]!.narration).cls).toBe('fund_buy');
    expect(of(ls[3]!.narration).cls).toBe('fund_buy');
  });

  it('a name run together and cut short ("RAVINDRAKUMA") is the person: money from their own account', () => {
    expect(of(ls[4]!.narration).cls).toBe('own_transfer');
  });
});
