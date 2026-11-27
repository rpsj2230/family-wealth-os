import { describe, expect, it } from 'vitest';
import { lendingFromLines, nameKey, personNamed } from '../src/statement-lending';

// Invented names and amounts.
describe('a name as banks spell it', () => {
  it('matches spellings that differ only in their vowels', () => {
    expect(nameKey('Sharender')).toBe(nameKey('SHERENDRA'));
    expect(nameKey('Bhave')).toBe(nameKey('bhava'));
    expect(nameKey('Sonali')).not.toBe(nameKey('Suresh'));
  });
  it('finds the person a narration names, by the first word of the name', () => {
    const people = [{ name: 'Sharender' }, { name: 'Omkaar Singh' }, { name: 'Atin' }];
    expect(personNamed('IMPS-123-SHERENDRA PRANAV SIN-HDFC', people)?.name).toBe('Sharender');
    expect(personNamed('NEFT DR-PUNB0001-OMKAR SINGH-NETBANK', people)?.name).toBe('Omkaar Singh');
    expect(personNamed('IMPS-SHYAM VIR SINGH-SBIN', [{ name: 'Shyamlal Singh' }])?.name).toBe(
      'Shyamlal Singh',
    );
    // a name run together with the rest, and a second spelling or person after " / "
    expect(personNamed('IMPS-2499-SHERENDRAPRANAVSINGH-UTIB', [{ name: 'Sharender' }])?.name).toBe(
      'Sharender',
    );
    expect(
      personNamed('NEFT CR-SWETA KISHANKUMAR', [{ name: 'Kishan D / Sweta K' }]),
    ).not.toBeNull();
    // "singh" alone is not Omkaar, and a narration word is not a name by accident
    expect(personNamed('NEFT DR-RAM SINGH', people)).toBeNull();
    expect(personNamed('TRANSFER TO OWN ACCOUNT', people)).toBeNull();
  });
});

describe('money lent and paid back, from the statement lines', () => {
  let n = 0;
  const l = (date: string, amount: number, narration: string) => ({
    id: `l${++n}`,
    assetId: 'hdfc',
    date,
    amount,
    narration,
  });
  const lines = [
    l('2019-01-05', 20_000, 'IMPS FROM SHERENDRA'), // before any loan: not a repayment
    l('2019-03-01', -300_000, 'IMPS-SHERENDRA PRANAV SIN'),
    l('2019-03-10', -5_000, 'UPI-SHERENDRA'), // a small payment: spending, not a loan
    l('2019-09-01', 100_000, 'NEFT CR-SHERENDRA PRANAV'),
    l('2020-02-01', 150_000, 'IMPS SHERENDRA'),
    l('2020-02-01', 20_000, 'UPI SHERENDRA'),
    l('2021-01-01', -200_000, 'NEFT DR-SONALI'),
  ];
  const [sharender, sonali, atin] = lendingFromLines(
    lines,
    ['Sharender', 'Sonali', 'Atin'],
    50_000,
  );
  it('counts the large payments as loans and what came back after as repayments', () => {
    expect(sharender!.lent.map((x) => x.amount)).toEqual([-300_000]);
    expect(sharender!.repaid.map((x) => x.amount)).toEqual([100_000, 150_000, 20_000]);
    expect(sharender!.owed).toBe(30_000);
    expect(sharender!.steps).toEqual([
      { date: '2019-03-01', owed: 300_000 },
      { date: '2019-09-01', owed: 200_000 },
      { date: '2020-02-01', owed: 30_000 },
    ]);
  });
  it('a loan with nothing back is all still owed, and a person never paid has nothing', () => {
    expect(sonali!.owed).toBe(200_000);
    expect([atin!.lent.length, atin!.owed]).toEqual([0, 0]);
  });
});
