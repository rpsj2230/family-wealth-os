/**
 * What each line of a bank statement was (Transactions > Bank statements), so own money and lifetime profit can be worked out
 * from what really happened rather than from the change in balances.
 *
 * The rules run in this order, and the first that fits decides:
 *   1. your own answer for the line, when you gave one;
 *   2. interest credited to the account, and the tax taken at source on it (the same day); a deposit's interest paid into the
 *      account is the deposit's own earnings;
 *   3. rent: a credit with one of the words in Settings (the tenant's name): earnings;
 *   4. money sent from abroad: a credit with one of the remittance words in Settings: own money coming in;
 *   5. a transfer between your own accounts: the same sum leaving one account and arriving in another within a few days;
 *   6. a deposit booked from the account (the deposit's amount, on its booking day) or paid back into it (on its maturity or closing day);
 *   7. a fund purchase or sale in your CAS: the same sum within a few days of the allotment;
 *   8. the same, from the wording alone (a deposit, a fund house, a clearing house), when the other side is not on file;
 *   9. a transfer naming another of your accounts by its last four digits;
 *  10. bank charges;
 *  11. anything else: below the limit in Settings a debit is spending and a credit a small amount coming in; above it, you are asked.
 *
 * Money moved between your own holdings changes nothing in the family's own money; money in from outside and money out are own money;
 * interest, rent and earnings you name are profit. `statementMoves` turns the lines into the ledger's confirmed movements, one per
 * account, month and kind, so ten years of lines stay a few hundred movements.
 *
 * Pure: no I/O.
 */
import { pushTo } from './collections';
import { addDaysIso } from './harvest-lots';
import { lineNameGuess } from './line-name';
import { personNamed } from './statement-lending';
import {
  CATEGORIES,
  categorize,
  categoryLabel,
  type CategoryGuess,
  type CategoryId,
} from './statement-categories';

export type LineClass =
  | 'interest'
  | 'interest_tax'
  | 'fd_interest'
  | 'own_transfer'
  | 'fd_funding'
  | 'fd_proceeds'
  | 'fund_buy'
  | 'fund_sell'
  | 'outside_in'
  | 'rent'
  | 'income'
  | 'fee'
  | 'tax'
  | 'spent'
  | 'ask_in'
  | 'ask_out';

/** What you can say a line was. */
export type LineAnswer = 'outside' | 'own' | 'income' | 'rent' | 'out';

export interface StmtLine {
  id: string;
  assetId: string;
  ownerId: string;
  date: string;
  /** + money in, − money out */
  amount: number;
  narration: string;
  answer?: LineAnswer | null;
  /** what a person said it was spent on or came in as (a category id, statement-categories.ts); it wins over the guess */
  category?: string | null;
}

export interface ClassifyContext {
  accounts: {
    assetId: string;
    ownerId: string;
    last4: string | null;
    bank?: string | null;
    /** an account of yours held in someone else's name ("the IDFC account in Atin's name"): their name */
    heldBy?: string | null;
  }[];
  /** the household's people, by the names a bank writes them in a narration (first names; a one-letter slip is still them) */
  people?: { ownerId: string; names: string[] }[];
  /** the Singapore account money from abroad leaves (a Wise or DBS remittance moves money out of it) */
  singaporeAssetId?: string | null;
  deposits: {
    assetId: string;
    ownerId: string;
    /** the bank the deposit is with, when known: a deposit is booked from, and paid back to, an account at the same bank */
    bank?: string | null;
    principal: number;
    bookedOn: string;
    maturityOn: string;
    endedOn: string | null;
    maturityAmount: number | null;
    /** the deposit's number in full, when entered (a narration that prints it is this deposit's, whatever the date) */
    number?: string | null;
    /** its last four digits, when only those are known */
    last4?: string | null;
  }[];
  /** the purchases and sales in your fund statements (CAS), in rupees */
  fundTxns: {
    ownerId: string;
    /** the fund, so the money that bought it can be followed */
    assetId?: string;
    date: string;
    amount: number;
    side: 'buy' | 'sell';
    /** an estimated sale or purchase made from this very bank line (fund-bank-sale.ts), not yet on a fund statement */
    estimated?: boolean;
  }[];
  /**
   * What you have said about a person or words (Transactions > Bank statements > Rules), for every line that names them, past
   * and future. Applied straight after the answers you gave for single lines.
   */
  rules?: StatementRule[];
  /** the people you lend to (a "Loan to …" record each): money to them is lent, money from them is them paying it back */
  borrowers?: { assetId: string; name: string }[];
  rentWords: string[];
  remittanceWords: string[];
  reviewAbove: number;
  /**
   * a line from a known merchant (its own name in the narration) counts by its kind up to this many rupees without asking; a line
   * known only by a general word ("hotel", "pharmacy") up to the second limit. Absent: no line is placed by its merchant.
   */
  autoTagUpTo?: number;
  autoTagWordUpTo?: number;
  /**
   * false: a large line nothing explains is placed by the best explanation instead of being asked about (money to a person, money
   * back from someone you paid before, money from a person), and nothing waits for an answer. Absent or true: it is asked.
   */
  askLarge?: boolean;
  pairDays: number;
  fundDays: number;
  /** transfers from Singapore already on file (Wise): a credit of the same sum a few days after is that transfer */
  remittances?: {
    id: string;
    date: string;
    amount: number;
    toAssetId: string | null;
    fromAssetId: string | null;
  }[];
}

/** A rule for statement lines (statement_rules). */
export interface StatementRule {
  id: string;
  /** the person or words, several spellings joined with " / " */
  name: string;
  match: 'name' | 'words';
  action: 'own' | 'loan' | 'out' | 'outside' | 'income' | 'rent';
  /** the holding money moves to or from (own), or the loan record (loan) */
  assetId: string | null;
  direction: 'in' | 'out' | 'any';
  /** a loan that pays interest: a small payment from them while money is owed is their interest */
  interest: boolean;
  /** what the lines it covers were spent on or came in as (a category id) */
  category?: string | null;
}

/** Whether a rule is about this line: its direction, and its person (by the bank's spelling) or its words. */
export function ruleMatches(r: StatementRule, l: { amount: number; narration: string }): boolean {
  if (r.direction === 'in' && l.amount <= 0) return false;
  if (r.direction === 'out' && l.amount >= 0) return false;
  if (r.match === 'name') return personNamed(l.narration, [{ name: r.name }]) !== null;
  const text = l.narration.toLowerCase();
  return r.name
    .split('/')
    .map((w) => w.trim().toLowerCase())
    .some(
      (w) =>
        w.length >= 2 &&
        new RegExp(`(^|[^a-z])${w.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}([^a-z]|$)`).test(text),
    );
}

export interface Classified {
  id: string;
  cls: LineClass;
  /** the other holding, when it is known: the paired account, the deposit */
  counterpart: string | null;
  reason: string;
  /** the transfer from Singapore on file that this credit is */
  remittanceId?: string;
  /** money from Singapore with no transfer on file yet (it can be added as one) */
  fromSingapore?: boolean;
  /** the person whose account is on the other side, when the narration names one of the household */
  person?: string;
  /** what it was spent on or came in as (a category id); for money that leaves or enters the family */
  category?: string;
}

const daysApart = (a: string, b: string) =>
  Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86400000;
const near = (a: number, b: number, tol = 1) => Math.abs(a - b) <= tol;
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** A whole word or phrase, any case, any spacing. */
const hasWord = (text: string, words: string[]) =>
  words.some((w) =>
    new RegExp(`(^|[^a-z0-9])${escape(w).replace(/\s+/g, '\\s*')}($|[^a-z0-9])`, 'i').test(text),
  );

const INTEREST =
  /\bint(?:erest)?\b\.?\s*(?:pd|paid|cr|credit|capitali[sz]ed|coll)?|\bint\.?pd\b|\binterest\b/i;
const DEPOSIT_WORDS =
  /\b(fd|td|tdr|stdr|term\s*dep(osit)?|fixed\s*dep(osit)?|recurring\s*dep(osit)?|rd)\b/i;
const TDS = /\btds\b|tax\s*ded|withholding|\btax\b.*\bint/i;
const FD_CLOSE = /matur|clos|liquid|premat|proceeds|redeem|repay|\bred\b/i;
/** a deposit paid back into the account, principal and interest together ("PRIN AND INT AUTO_REDEEM", "IB TD RED XFER TO CASA") */
const FD_PAYBACK =
  /deposit\s+paid\s+back|auto[_\s]?redeem|princ?(ipal)?\s*(and|&|\+)\s*int|\b(td|fd)\s*red\b|\b(td|fd)\s*(closure|matur)|closure\s*proceeds/i;
/** a deposit's interest alone paid out ("INT AUTO REDEEM"), not its principal */
const FD_INT_ONLY = /^\s*int(erest)?\.?\s+auto[_\s]?redeem/i;
/** a deposit opened from the account ("NET TXN: FD BOOKED", "NEW FD", "TD OPENING") */
const FD_OPEN = /\bfd\s*booked|\bnew\s*fd\b|\b(td|fd)\s*opening/i;
/** money from Singapore: a Wise payout, or a DBS remittance landing through DBS Bank India */
const SINGAPORE = /transfer\s*wise|\bwise\s*payments?\b|\bDBSS(0|…)/i;
/** the bank of an IFSC code's first four letters, as a bank name is written (for telling which account a transfer is with) */
const IFSC_BANK: Record<string, string> = {
  HDFC: 'hdfc',
  IDFB: 'idfc',
  ESFB: 'equitas',
  RATN: 'rbl',
  AUBL: 'au',
  JSFB: 'jana',
  INDB: 'indusind',
  ESMF: 'esaf',
  YESB: 'yes',
  UTKS: 'utkarsh',
  SCBL: 'standard chartered',
  UJVN: 'ujjivan',
  SURY: 'suryoday',
  KKBK: 'kotak',
  ICIC: 'icici',
  SBIN: 'sbi',
  UBIN: 'union',
  FDRL: 'federal',
  IBKL: 'idbi',
  DBSS: 'dbs',
  CNRB: 'canara',
  PUNB: 'punjab national',
  BARB: 'baroda',
  SIBL: 'south indian',
  DCBL: 'dcb',
  BDBL: 'bandhan',
  USFB: 'unity',
  CSBK: 'csb',
  KVBL: 'karur vysya',
};
export const bankWord = (b: string) =>
  b
    .toLowerCase()
    .replace(/[^a-z ]/g, ' ')
    .replace(/\b(bank|ltd|limited|small|finance|first)\b/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
/** one letter added, dropped or changed */
const near1 = (a: string, b: string) => {
  if (a === b) return true;
  if (Math.abs(a.length - b.length) > 1 || Math.min(a.length, b.length) < 4) return false;
  let i = 0;
  let j = 0;
  let edits = 0;
  while (i < a.length && j < b.length) {
    if (a[i] === b[j]) {
      i++;
      j++;
      continue;
    }
    if (++edits > 1) return false;
    if (a.length > b.length) i++;
    else if (b.length > a.length) j++;
    else {
      i++;
      j++;
    }
  }
  return edits + (a.length - i) + (b.length - j) <= 1;
};
const FUND_WORDS_WHOLE =
  /\b(bse|bsestarmf|nse\s*clearing|nsccl|iccl|indian\s*clearing|cams|camsonline|kfin|kfintech|karvy|mutual\s*fund|mf\s*(sip|purchase|redemption)|amc|zerodha|coin|groww|kuvera|paytm\s*money|et\s*money)\b/i;
/**
 * The same written run together or cut short, as bank apps print them: "InvestMutualFunds", "MutualFundLumsump", "INDIAN CLEARIN"
 * (the clearing house that collects SIPs bought on BSE), "IndiaIdeas" (BSE's payment gateway for fund orders).
 */
const FUND_WORDS_JOINED =
  /mutual\s*funds?|indian\s*clearin|bse\s*star\s*mf|indiaideas.{0,12}\bbse\b/i;
const FUND_WORDS = {
  test: (narration: string) =>
    FUND_WORDS_WHOLE.test(narration) || FUND_WORDS_JOINED.test(narration),
};
const FEES =
  /\b(charges?|chrgs?|chg|fee|fees|gst|cgst|sgst|igst|sms\s*alert|amc|annual\s*(fee|charges?)|min(imum)?\s*bal(ance)?|non[-\s]?maint|debit\s*card|dc\s*ann|consolidated\s*chgs?)\b/i;
const TRANSFER_WORDS = /\b(trf|transfer|self|own|imps|neft|rtgs|ft|fund\s*trf|ib\s*funds?)\b/i;

/**
 * Two to `maxK` of the items whose values add up to the target (as `fits` judges), the largest first, or null. The candidates are
 * capped (the largest sixteen), which keeps the search small; a split payment is made of a few sizeable parts.
 */
export function combo<T>(
  items: readonly T[],
  value: (t: T) => number,
  target: number,
  maxK: number,
  fits: (target: number, sum: number) => boolean,
): T[] | null {
  const xs = [...items].sort((a, b) => value(b) - value(a)).slice(0, 16);
  const pick: T[] = [];
  const go = (start: number, sum: number): T[] | null => {
    if (pick.length >= 2 && fits(target, sum)) return [...pick];
    if (pick.length === maxK) return null;
    for (let i = start; i < xs.length; i++) {
      const v = value(xs[i]!);
      if (sum + v > target + 1) continue;
      pick.push(xs[i]!);
      const r = go(i + 1, sum + v);
      pick.pop();
      if (r) return r;
    }
    return null;
  };
  return go(0, 0);
}

/**
 * A narration as a pattern: the words left once numbers, references and punctuation are taken out, so the same payment on
 * different days reads the same ("ACH DR:P...0457X...8037,ESFB...0212,INDIAN CLEARING CORP~CLG" → "ACH DR P X ESFB INDIAN CLEARING
 * CORP CLG"). Null when too little is left to recognise a payment by (fewer than two words of three letters or more).
 */
export function linePattern(narration: string): string | null {
  const words = narration
    .toUpperCase()
    .replace(/[0-9]+/g, ' ')
    .replace(/[^A-Z]+/g, ' ')
    .trim()
    .split(/\s+/)
    .filter(Boolean);
  if (words.filter((w) => w.length >= 3).length < 2) return null;
  return words.join(' ');
}

export function classifyLines(lines: StmtLine[], ctx: ClassifyContext): Classified[] {
  const out = new Map<string, Classified>();
  const set = (l: StmtLine, cls: LineClass, reason: string, counterpart: string | null = null) =>
    out.set(l.id, { id: l.id, cls, counterpart, reason });
  const open = (l: StmtLine) => !out.has(l.id);
  const sorted = [...lines].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );

  // 1. your answers
  const ANSWER: Record<LineAnswer, LineClass> = {
    outside: 'outside_in',
    own: 'own_transfer',
    income: 'income',
    rent: 'rent',
    out: 'spent',
  };
  for (const l of sorted) if (l.answer) set(l, ANSWER[l.answer], 'Your answer');

  // 1b. your rules: every line naming the person or carrying the words, in date order. A loan with interest: while money is owed, a
  // payment from them of at most a tenth of what is owed is their interest (earnings); a larger one pays the loan back.
  if (ctx.rules?.length) {
    const owed = new Map<string, number>();
    const RULE: Record<'out' | 'outside' | 'income' | 'rent', LineClass> = {
      out: 'spent',
      outside: 'outside_in',
      income: 'income',
      rent: 'rent',
    };
    for (const l of sorted) {
      if (!open(l)) continue;
      const r = ctx.rules.find((x) => ruleMatches(x, l));
      if (!r) continue;
      const why = `Your rule: ${r.name}`;
      if (r.action === 'own') set(l, 'own_transfer', why, r.assetId);
      else if (r.action === 'loan') {
        const k = r.assetId ?? r.id;
        const o = owed.get(k) ?? 0;
        if (l.amount < 0) owed.set(k, o - l.amount);
        else if (r.interest && o > 0 && l.amount <= o * 0.1) {
          set(l, 'income', `${why}: interest on the money lent`);
          continue;
        } else owed.set(k, Math.max(0, o - l.amount));
        set(
          l,
          'own_transfer',
          l.amount < 0 ? `${why}: money lent` : `${why}: paid back`,
          r.assetId,
        );
      } else set(l, RULE[r.action], why);
    }
  }

  // 1d. your answers, remembered for the same pattern: a line with no answer whose narration reads the same once its numbers are taken
  // out (references, dates, amounts), in the same direction, in an account of the same person, and of a similar size (half to twice)
  // counts as the answer given for the nearest such line. A monthly SIP debit, a standing instruction or the rent answered once is
  // answered for every month. Your answer for a single line, and your rules, come first.
  {
    const answered = sorted.filter((l) => l.answer);
    if (answered.length) {
      const owner = new Map(ctx.accounts.map((a) => [a.assetId, a.ownerId]));
      const byKey = new Map<string, StmtLine[]>();
      for (const l of answered) {
        const k = linePattern(l.narration);
        if (!k) continue;
        const key = `${k}|${l.amount < 0 ? 'out' : 'in'}|${owner.get(l.assetId) ?? l.ownerId}`;
        pushTo(byKey, key, l);
      }
      for (const l of sorted) {
        if (!open(l)) continue;
        const k = linePattern(l.narration);
        if (!k) continue;
        const same = byKey.get(
          `${k}|${l.amount < 0 ? 'out' : 'in'}|${owner.get(l.assetId) ?? l.ownerId}`,
        );
        if (!same) continue;
        const fit = same
          .filter((x) => {
            const r = Math.abs(l.amount) / Math.abs(x.amount);
            return r >= 0.5 && r <= 2;
          })
          .sort((x, y) => daysApart(x.date, l.date) - daysApart(y.date, l.date))[0];
        if (!fit) continue;
        set(l, ANSWER[fit.answer!], `The same as your answer for ${fit.date} (the same narration)`);
      }
    }
  }

  // 1c. a cheque paid in and returned unpaid ("CHQ DEP - REV"): the same sum in and back out of one account within three days, one
  // of them marked as a reversal. Nothing came in: the credit is counted as money from outside and its reversal as money going back.
  const REVERSAL = /\b(rev|reversal|reversed|return(ed)?|bounced?|unpaid|dishono(u)?red)\b/i;
  for (const l of sorted) {
    if (!open(l) || l.amount >= 0 || !REVERSAL.test(l.narration)) continue;
    const back = sorted.find(
      (m) =>
        open(m) &&
        m.assetId === l.assetId &&
        Math.abs(m.amount + l.amount) < 0.5 &&
        daysApart(m.date, l.date) <= 3,
    );
    if (!back) continue;
    set(back, 'outside_in', 'A cheque paid in and then returned unpaid (its reversal follows)');
    set(l, 'spent', 'The cheque returned unpaid: the money paid in goes back');
  }

  // 2. interest and the tax on it
  const interestDays = new Set<string>();
  for (const l of sorted) {
    if (open(l) && l.amount > 0 && FD_INT_ONLY.test(l.narration))
      set(l, 'fd_interest', 'A deposit’s interest paid out into the account: its own earnings');
    if (!open(l) || l.amount <= 0 || !INTEREST.test(l.narration) || FD_PAYBACK.test(l.narration))
      continue;
    if (DEPOSIT_WORDS.test(l.narration))
      set(
        l,
        'fd_interest',
        'A deposit’s interest paid into the account: the deposit’s own earnings',
      );
    else {
      set(l, 'interest', 'Interest credited by the bank');
      interestDays.add(`${l.assetId}|${l.date}`);
    }
  }
  for (const l of sorted) {
    if (!open(l) || l.amount >= 0 || !TDS.test(l.narration)) continue;
    if (interestDays.has(`${l.assetId}|${l.date}`) && !DEPOSIT_WORDS.test(l.narration))
      set(l, 'interest_tax', 'Tax taken at source on the interest the same day');
    else set(l, 'tax', 'Tax taken at source');
  }

  // 3. a transfer from Singapore on file (Wise): the same sum arriving within a few days, in the account it went to when that is known
  // First the same sum; then, for what is left, the sum give or take 1.5% (the rate on the day the money landed, and the fees),
  // within the pairing days: the transfer's own record may hold the amount at the quoted rate rather than the one credited.
  const usedRemit = new Set<string>();
  for (const loose of [false, true])
    for (const l of sorted) {
      if (!open(l) || l.amount <= 0) continue;
      const r = (ctx.remittances ?? []).find(
        (x) =>
          !usedRemit.has(x.id) &&
          near(x.amount, l.amount, loose ? Math.max(1, 0.015 * x.amount) : 1) &&
          (!x.toAssetId || x.toAssetId === l.assetId) &&
          l.date >= addDaysIso(x.date, -2) &&
          l.date <= addDaysIso(x.date, loose ? Math.max(4, ctx.pairDays) : 4),
      );
      if (!r) continue;
      usedRemit.add(r.id);
      set(
        l,
        'own_transfer',
        loose
          ? `The transfer from Singapore (Wise) of ${r.date}, at the rate and fees of the day`
          : `The transfer from Singapore (Wise) of ${r.date}`,
        r.fromAssetId,
      );
      out.get(l.id)!.remittanceId = r.id;
    }

  // 3–4. rent and money from abroad, by their wording
  for (const l of sorted) {
    if (!open(l) || l.amount <= 0) continue;
    if (ctx.rentWords.length && hasWord(l.narration, ctx.rentWords))
      set(l, 'rent', 'Rent: the narration has a word you set for your tenant');
    else if (
      SINGAPORE.test(l.narration) ||
      (ctx.remittanceWords.length && hasWord(l.narration, ctx.remittanceWords))
    ) {
      if (ctx.singaporeAssetId) {
        set(
          l,
          'own_transfer',
          'Money from Singapore (a Wise or DBS remittance) not in the transfers on file',
          ctx.singaporeAssetId,
        );
        out.get(l.id)!.fromSingapore = true;
      } else set(l, 'outside_in', 'Money sent from abroad: the narration has a remittance word');
    }
  }

  // 4a. money moved to or from an account of yours held in someone else's name: the narration names them and that account's bank
  // ("IMPS-…-ATIN …-IDFC FIRST BANK"). Any amount: it is your own money moving.
  for (const held of ctx.accounts.filter((a) => a.heldBy)) {
    const bank = bankWord(held.bank ?? '');
    const first = bank.split(' ')[0] ?? '';
    for (const l of sorted) {
      if (!open(l) || l.assetId === held.assetId) continue;
      if (!personNamed(l.narration, [{ name: held.heldBy! }])) continue;
      const codes = [...l.narration.toUpperCase().matchAll(/\b([A-Z]{4})(?:0|…)/g)].map(
        (m) => IFSC_BANK[m[1]!],
      );
      const atBank =
        !first ||
        codes.some((c) => c && bank.startsWith(c)) ||
        new RegExp(`\\b${first}\\b`, 'i').test(l.narration);
      if (!atBank) continue;
      set(
        l,
        'own_transfer',
        `${l.amount < 0 ? 'To' : 'From'} your ${held.bank ?? ''} account in ${held.heldBy}'s name`.replace(
          /\s+/g,
          ' ',
        ),
        held.assetId,
      );
    }
  }

  // 4b. money lent to someone you have a loan record for, and their paying it back: the narration names them. A payment to them
  // below the asking limit is spending (a small payment to the same person), not a loan. Before the pairing below, so a payment to
  // them is never taken for a transfer of the same sum between your own accounts.
  if (ctx.borrowers?.length)
    for (const l of sorted) {
      if (!open(l)) continue;
      const b = personNamed(l.narration, ctx.borrowers);
      if (!b || (l.amount < 0 && -l.amount < ctx.reviewAbove)) continue;
      set(
        l,
        'own_transfer',
        l.amount < 0 ? `Money lent to ${b.name}` : `${b.name} paying back money you lent`,
        b.assetId,
      );
    }

  // 4c. a deposit's own number in the narration ("TD NO 0278…", "FD 501234567 CLOSURE"): the line is that deposit's, on any date. Money
  // out books it, a credit of most of its principal or more pays it back, a smaller credit is its interest paid out. The full number
  // decides on its own; the last four digits only with a deposit word, and only for a deposit of the same person or bank.
  const numbered = ctx.deposits.filter(
    (d) => (d.number && d.number.replace(/\D/g, '').length >= 6) || d.last4,
  );
  if (numbered.length) {
    const usedNo = new Set<string>();
    for (const l of sorted) {
      if (!open(l)) continue;
      const runs = (l.narration.match(/\d[\d\s-]{3,}\d/g) ?? [])
        .map((r) => r.replace(/\D/g, ''))
        .filter((r) => r.length >= 4);
      if (!runs.length) continue;
      const a = ctx.accounts.find((x) => x.assetId === l.assetId);
      const byFull = numbered.find((d) => {
        const n = (d.number ?? '').replace(/\D/g, '');
        return (
          n.length >= 6 &&
          runs.some((r) => r.length >= 6 && (r === n || n.endsWith(r) || r.endsWith(n)))
        );
      });
      const byLast4 =
        byFull ??
        (DEPOSIT_WORDS.test(l.narration) || FD_OPEN.test(l.narration)
          ? numbered.find(
              (d) =>
                !!d.last4 &&
                runs.some((r) => r.endsWith(d.last4!)) &&
                (d.ownerId === a?.ownerId ||
                  (!!d.bank && !!a?.bank && bankWord(d.bank) === bankWord(a.bank))),
            )
          : undefined);
      const d = byLast4;
      if (!d) continue;
      const amt = Math.abs(l.amount);
      const how = byFull ? 'its number' : 'the last four digits of its number';
      if (l.amount < 0) {
        if (usedNo.has(`${d.assetId}|out`) && !near(d.principal, amt)) continue;
        usedNo.add(`${d.assetId}|out`);
        set(l, 'fd_funding', `The narration names the deposit by ${how}: money into it`, d.assetId);
      } else if (amt >= d.principal * 0.9) {
        set(l, 'fd_proceeds', `The narration names the deposit by ${how}: it paid back`, d.assetId);
      } else {
        set(
          l,
          'fd_interest',
          `The narration names the deposit by ${how}: its interest paid out`,
          d.assetId,
        );
      }
    }
  }

  // 5. transfers between your own accounts: the closest line of the opposite sign and the same sum in another account. On a day
  // with several transfers of one sum (five of ₹5 L between six banks), the bank codes the narrations print decide: "RTGS Cr-ESMF…"
  // came from ESAF, "RTGS/…/YESB…" went to Yes Bank. Pairs whose codes agree are made first; a pair whose codes name another
  // bank is never made.
  const credits = new Map<number, StmtLine[]>();
  for (const m of sorted)
    if (m.amount > 0) {
      const k = Math.round(m.amount * 100);
      pushTo(credits, k, m);
    }
  const bankAt = new Map(ctx.accounts.map((a) => [a.assetId, bankWord(a.bank ?? '')]));
  // the household's banks as a narration writes them in words ("…/RACHNA SINGH/INDUSIND BANK", "IDFC FIRST B"): a name of four
  // letters or more alone, a shorter one ("yes", "au") only before "bank"
  const wordsOfBanks = [
    ...new Set([...bankAt.values()].map((b) => b.split(' ')[0]!).filter(Boolean)),
  ].map((w) => ({ w, re: new RegExp(`\\b${w}\\b${w.length < 4 ? '\\s*bank' : ''}`, 'i') }));
  // the other banks a narration names, by IFSC code or in words (its own bank left out)
  const named = (l: StmtLine) => {
    const own = bankAt.get(l.assetId) ?? '';
    const byCode = [...l.narration.toUpperCase().matchAll(/\b([A-Z]{4})(?:0|…)/g)].map(
      (m) => IFSC_BANK[m[1]!],
    );
    const byName = wordsOfBanks.filter((b) => b.re.test(l.narration)).map((b) => b.w);
    return [...byCode, ...byName].filter((b): b is string => !!b && !(own && own.startsWith(b)));
  };
  const names = (l: StmtLine, other: StmtLine) => {
    const bank = bankAt.get(other.assetId) ?? '';
    return !!bank && named(l).some((b) => bank.startsWith(b));
  };
  const clashes = (l: StmtLine, other: StmtLine) => {
    const bank = bankAt.get(other.assetId) ?? '';
    const n = named(l);
    return !!bank && n.length > 0 && !n.some((b) => bank.startsWith(b));
  };
  for (const hinted of [true, false])
    for (const l of sorted) {
      // money paid to a fund house or the clearing house buys units: it is not a transfer, whatever arrives elsewhere that day
      if (!open(l) || l.amount >= 0 || FUND_WORDS.test(l.narration)) continue;
      let best: StmtLine | null = null;
      for (const m of credits.get(Math.round(-l.amount * 100)) ?? []) {
        if (!open(m) || m.assetId === l.assetId || daysApart(m.date, l.date) > ctx.pairDays)
          continue;
        if (FUND_WORDS.test(m.narration)) continue;
        if (clashes(l, m) || clashes(m, l)) continue;
        if (hinted && !names(l, m) && !names(m, l)) continue;
        if (!best || daysApart(m.date, l.date) < daysApart(best.date, l.date)) best = m;
      }
      if (best) {
        set(l, 'own_transfer', 'The same sum arrived in another of your accounts', best.assetId);
        set(best, 'own_transfer', 'The same sum left another of your accounts', l.assetId);
      }
    }

  // 6. deposits booked from the account, and paid back into it
  const usedFd = new Set<string>();
  const acct = new Map(ctx.accounts.map((a) => [a.assetId, a]));
  for (const l of sorted) {
    if (!open(l)) continue;
    const amt = Math.abs(l.amount);
    const a = acct.get(l.assetId);
    const here = a?.bank ? bankWord(a.bank) : '';
    // the account holder's own deposits first; another person's only at the same bank (a child's deposit booked from a parent's account)
    const order = [...ctx.deposits].sort(
      (x, y) => Number(x.ownerId !== a?.ownerId) - Number(y.ownerId !== a?.ownerId),
    );
    const fd = order.find((d) => {
      if (usedFd.has(`${d.assetId}|${l.amount > 0 ? 'in' : 'out'}`)) return false;
      const there = d.bank ? bankWord(d.bank) : '';
      if (here && there && here !== there) return false;
      if (a && d.ownerId !== a.ownerId && !(here && here === there)) return false;
      if (l.amount < 0)
        return near(d.principal, amt) && daysApart(d.bookedOn, l.date) <= ctx.pairDays;
      const end = d.endedOn ?? d.maturityOn;
      const window = Math.max(ctx.pairDays, 7);
      if (daysApart(end, l.date) > window) return false;
      return (
        (d.maturityAmount !== null && near(d.maturityAmount, amt)) ||
        (amt >= d.principal * 0.97 && amt <= d.principal * 1.6 && DEPOSIT_WORDS.test(l.narration))
      );
    });
    if (!fd) continue;
    usedFd.add(`${fd.assetId}|${l.amount > 0 ? 'in' : 'out'}`);
    if (l.amount < 0)
      set(l, 'fd_funding', 'A deposit of this amount was booked that day', fd.assetId);
    else set(l, 'fd_proceeds', 'A deposit of yours matured or was closed then', fd.assetId);
  }

  // 6b. several deposits booked the same day and kept as one record (a monthly sheet's "₹4 L at Yes Bank" for four ₹1 L deposits):
  // the bookings on one account that day that add up to the record's principal are all its funding
  const depositLine = (l: StmtLine) => DEPOSIT_WORDS.test(l.narration) || FD_OPEN.test(l.narration);
  for (const d of ctx.deposits) {
    if (usedFd.has(`${d.assetId}|out`)) continue;
    const there = d.bank ? bankWord(d.bank) : '';
    const groups = new Map<string, StmtLine[]>();
    for (const l of sorted) {
      const a = acct.get(l.assetId);
      if (!open(l) || l.amount >= 0 || !depositLine(l) || !a || a.ownerId !== d.ownerId) continue;
      if (there && a.bank && bankWord(a.bank) !== there) continue;
      if (daysApart(l.date, d.bookedOn) > ctx.pairDays) continue;
      const k = `${l.assetId}|${l.date}`;
      pushTo(groups, k, l);
    }
    const g = [...groups.values()].find(
      (ls) => ls.length > 1 && near(d.principal, -ls.reduce((t, l) => t + l.amount, 0)),
    );
    if (!g) continue;
    usedFd.add(`${d.assetId}|out`);
    for (const l of g)
      set(
        l,
        'fd_funding',
        `One of ${g.length} deposits booked that day, kept as one record`,
        d.assetId,
      );
  }

  // 7. fund purchases and sales in the CAS
  const fundsBy = new Map<string, number[]>();
  ctx.fundTxns.forEach((t, k) => {
    const key = `${t.ownerId}|${Math.round(t.amount)}`;
    pushTo(fundsBy, key, k);
  });
  const usedFund = new Set<number>();
  for (const l of sorted) {
    if (!open(l)) continue;
    const amt = Math.abs(l.amount);
    const r = Math.round(amt);
    const near3 = (owner: string) =>
      [r - 1, r, r + 1].flatMap((x) => fundsBy.get(`${owner}|${x}`) ?? []);
    // the account holder's own funds first; then another person's (a SIP for a child's fund, paid from a parent's account)
    const others = [...new Set(ctx.fundTxns.map((t) => t.ownerId))].filter((o) => o !== l.ownerId);
    const candidates = [...near3(l.ownerId), ...others.flatMap(near3)];
    const i = candidates.find((k) => {
      const t = ctx.fundTxns[k]!;
      if (usedFund.has(k) || !near(t.amount, amt)) return false;
      if (l.amount < 0 && t.side === 'buy')
        return l.date <= addDaysIso(t.date, 1) && l.date >= addDaysIso(t.date, -ctx.fundDays);
      // an estimated sale is dated on its price day, which may be a long weekend before the credit it was made from
      if (l.amount > 0 && t.side === 'sell')
        return (
          l.date >= addDaysIso(t.date, -1) &&
          l.date <= addDaysIso(t.date, ctx.fundDays + (t.estimated ? 7 : 0))
        );
      return false;
    });
    if (i === undefined) continue;
    usedFund.add(i);
    const fund = ctx.fundTxns[i]!.assetId ?? null;
    const whose = ctx.fundTxns[i]!.ownerId === l.ownerId ? 'your' : 'another person’s';
    if (l.amount < 0)
      set(
        l,
        'fund_buy',
        ctx.fundTxns[i]!.estimated
          ? 'Recorded as an estimated fund purchase until the fund statement'
          : `A fund purchase of this amount is in ${whose} CAS`,
        fund,
      );
    else if (ctx.fundTxns[i]!.estimated)
      set(l, 'fund_sell', 'Recorded as an estimated fund sale until the fund statement', fund);
    else set(l, 'fund_sell', `A fund sale of this amount is in ${whose} CAS`, fund);
  }

  // 7b. what the exact matches above leave, matched more loosely. Every line used must still be open, and each is used once.
  //  (a) a transfer that arrives a bank charge short (IMPS, NEFT or RTGS charges, up to ₹25 or 0.1%);
  //  (b) one payment split across several lines: one debit that arrives in two or three of your accounts, or two or three debits
  //      that arrive as one credit; one debit that books two or three deposits; two or three debits that book one deposit;
  //  (c) one debit for several fund purchases (one mandate for many schemes), or one credit for several sales.
  // Only for sums the size of a transfer (at least the asking limit), so a small payment is never taken for one.
  {
    const charge = (amt: number) => Math.max(25, 0.001 * amt);
    const fits = (target: number, sum: number) =>
      sum <= target + 1 && target - sum <= charge(target);
    const byDay = new Map<string, StmtLine[]>();
    for (const l of sorted) pushTo(byDay, l.date, l);
    const around = (date: string, days: number) => {
      const out2: StmtLine[] = [];
      for (let k = -days; k <= days; k++) out2.push(...(byDay.get(addDaysIso(date, k)) ?? []));
      return out2;
    };
    const ownerOf = new Map(ctx.accounts.map((a) => [a.assetId, a.ownerId]));

    // (a)
    for (const l of sorted) {
      if (!open(l) || l.amount >= 0 || -l.amount < ctx.reviewAbove) continue;
      const amt = -l.amount;
      let best: StmtLine | null = null;
      for (const m of around(l.date, ctx.pairDays)) {
        if (!open(m) || m.amount <= 0 || m.assetId === l.assetId) continue;
        const short = amt - m.amount;
        if (short <= 0.5 || short > charge(amt)) continue;
        if (clashes(l, m) || clashes(m, l)) continue;
        if (!best || daysApart(m.date, l.date) < daysApart(best.date, l.date)) best = m;
      }
      if (!best) continue;
      const fee = Math.round((amt - best.amount) * 100) / 100;
      set(
        l,
        'own_transfer',
        `Arrived in another of your accounts ₹${fee} short (bank charges)`,
        best.assetId,
      );
      set(
        best,
        'own_transfer',
        `Left another of your accounts, less ₹${fee} bank charges`,
        l.assetId,
      );
    }

    // (b) transfers: one to many, and many to one
    for (const side of [-1, 1] as const)
      for (const l of sorted) {
        if (!open(l) || Math.sign(l.amount) !== side || Math.abs(l.amount) < ctx.reviewAbove)
          continue;
        const target = Math.abs(l.amount);
        const parts = around(l.date, ctx.pairDays).filter(
          (m) =>
            open(m) &&
            m.id !== l.id &&
            m.assetId !== l.assetId &&
            Math.sign(m.amount) === -side &&
            Math.abs(m.amount) < target &&
            Math.abs(m.amount) >= 0.1 * target &&
            !clashes(l, m) &&
            !clashes(m, l),
        );
        const got = combo(parts, (m) => Math.abs(m.amount), target, 3, fits);
        if (!got) continue;
        const where = [...new Set(got.map((m) => m.assetId))];
        set(
          l,
          'own_transfer',
          side < 0
            ? `Split across ${got.length} lines arriving in your other accounts`
            : `Made up of ${got.length} lines leaving your other accounts`,
          where.length === 1 ? where[0]! : null,
        );
        for (const m of got)
          set(
            m,
            'own_transfer',
            side < 0
              ? `Part of one payment of ₹${Math.round(target).toLocaleString('en-IN')} from another of your accounts`
              : `Part of one credit of ₹${Math.round(target).toLocaleString('en-IN')} into another of your accounts`,
            l.assetId,
          );
      }

    // (b) deposits: one debit for several bookings, several debits for one booking (the same person)
    const fundedFd = new Set(
      [...out.values()]
        .filter((c) => c.cls === 'fd_funding' && c.counterpart)
        .map((c) => c.counterpart!),
    );
    for (const l of sorted) {
      if (!open(l) || l.amount >= 0 || -l.amount < ctx.reviewAbove) continue;
      const owner = ownerOf.get(l.assetId) ?? l.ownerId;
      const ds = ctx.deposits.filter(
        (d) =>
          !fundedFd.has(d.assetId) &&
          d.ownerId === owner &&
          d.principal < -l.amount &&
          daysApart(d.bookedOn, l.date) <= ctx.pairDays,
      );
      const got = combo(
        ds,
        (d) => d.principal,
        -l.amount,
        3,
        (t, x) => near(t, x, 1),
      );
      if (!got) continue;
      for (const d of got) fundedFd.add(d.assetId);
      set(l, 'fd_funding', `Booked ${got.length} deposits of yours together`, got[0]!.assetId);
    }
    for (const d of ctx.deposits) {
      if (fundedFd.has(d.assetId) || d.principal < ctx.reviewAbove) continue;
      const parts = around(d.bookedOn, ctx.pairDays).filter(
        (l) =>
          open(l) &&
          l.amount < 0 &&
          -l.amount < d.principal &&
          (ownerOf.get(l.assetId) ?? l.ownerId) === d.ownerId,
      );
      const got = combo(
        parts,
        (l) => -l.amount,
        d.principal,
        3,
        (t, x) => near(t, x, 1),
      );
      if (!got) continue;
      fundedFd.add(d.assetId);
      for (const l of got)
        set(l, 'fd_funding', `One of ${got.length} payments that booked one deposit`, d.assetId);
    }

    // (c) funds: one debit for several purchases in the CAS, one credit for several sales
    for (const l of sorted) {
      if (!open(l) || Math.abs(l.amount) < 1) continue;
      const buy = l.amount < 0;
      const owner = ownerOf.get(l.assetId) ?? l.ownerId;
      const ts = ctx.fundTxns
        .map((t, k) => ({ t, k }))
        .filter(
          ({ t, k }) =>
            !usedFund.has(k) &&
            t.side === (buy ? 'buy' : 'sell') &&
            t.amount < Math.abs(l.amount) &&
            t.ownerId === owner &&
            (buy
              ? l.date <= addDaysIso(t.date, 1) && l.date >= addDaysIso(t.date, -ctx.fundDays)
              : l.date >= addDaysIso(t.date, -1) && l.date <= addDaysIso(t.date, ctx.fundDays)),
        );
      const got = combo(
        ts,
        (x) => x.t.amount,
        Math.abs(l.amount),
        4,
        (t, x) => near(t, x, 1),
      );
      if (!got) continue;
      for (const g of got) usedFund.add(g.k);
      set(
        l,
        buy ? 'fund_buy' : 'fund_sell',
        buy
          ? `${got.length} fund purchases in your CAS, paid in one debit`
          : `${got.length} fund sales in your CAS, paid in one credit`,
        got[0]!.t.assetId ?? null,
      );
    }
  }

  // 8. deposits and funds from the wording alone. A deposit paid back names no deposit when the bank pays several back in one go (one
  // credit per deposit it holds): each credit is given to the deposit of that bank and person that ended nearest its day and still has
  // money to pay back, so the money's trail goes on from the deposit it came from
  const paidBack = new Map<string, number>();
  const payer = (l: StmtLine) => {
    const a = acct.get(l.assetId);
    const here = a?.bank ? bankWord(a.bank) : '';
    const fits = ctx.deposits
      .filter((d) => {
        const there = d.bank ? bankWord(d.bank) : '';
        if (!here || !there || here !== there) return false;
        if (a && d.ownerId !== a.ownerId) return false;
        return daysApart(d.endedOn ?? d.maturityOn, l.date) <= Math.max(ctx.pairDays, 7);
      })
      .map((d) => ({ d, left: (d.maturityAmount ?? d.principal) - (paidBack.get(d.assetId) ?? 0) }))
      .filter((x) => x.left > 0)
      .sort(
        (x, y) =>
          Number(y.left >= l.amount * 0.99) - Number(x.left >= l.amount * 0.99) ||
          daysApart(x.d.endedOn ?? x.d.maturityOn, l.date) -
            daysApart(y.d.endedOn ?? y.d.maturityOn, l.date),
      );
    const d = fits[0]?.d;
    if (d) paidBack.set(d.assetId, (paidBack.get(d.assetId) ?? 0) + l.amount);
    return d?.assetId ?? null;
  };
  for (const l of sorted) {
    if (!open(l)) continue;
    if (l.amount > 0 && FD_PAYBACK.test(l.narration))
      set(
        l,
        'fd_proceeds',
        'The narration says a deposit was paid back (principal and interest)',
        payer(l),
      );
    else if (l.amount < 0 && FD_OPEN.test(l.narration))
      set(l, 'fd_funding', 'The narration says a deposit was booked');
    else if (DEPOSIT_WORDS.test(l.narration)) {
      if (l.amount < 0) set(l, 'fd_funding', 'The narration says a deposit was booked');
      else if (FD_CLOSE.test(l.narration))
        set(l, 'fd_proceeds', 'The narration says a deposit matured or was closed');
    } else if (FUND_WORDS.test(l.narration)) {
      set(
        l,
        l.amount < 0 ? 'fund_buy' : 'fund_sell',
        'The narration names a fund house or clearing house',
      );
    }
  }

  // 8b. a transfer naming one of the household: to or from an account in their name (at the bank its IFSC code names, when on file)
  const people = (ctx.people ?? []).map((p) => ({
    ownerId: p.ownerId,
    names: p.names.map((n) => n.toUpperCase()).filter((n) => n.length >= 4),
  }));
  const ownerOfAsset = new Map(ctx.accounts.map((a) => [a.assetId, a.ownerId]));
  const bankOfAsset = new Map(ctx.accounts.map((a) => [a.assetId, bankWord(a.bank ?? '')]));
  if (people.length)
    for (const l of sorted) {
      if (!open(l)) continue;
      const words = l.narration
        .toUpperCase()
        .split(/[^A-Z]+/)
        .filter(Boolean);
      let who: { ownerId: string; at: number } | null = null;
      for (const p of people) {
        // the name as written, or run together with the rest of it and cut short ("RUSTAMPRANAVSIN", "RACHNASINGH")
        const at = words.findIndex((w) =>
          p.names.some(
            (n) => near1(w, n) || (n.length >= 5 && w.length > n.length && w.startsWith(n)),
          ),
        );
        if (at >= 0 && (!who || at < who.at)) who = { ownerId: p.ownerId, at };
      }
      if (!who) continue;
      // the other side's bank: an IFSC code in the narration that is not this account's own bank
      const own = bankOfAsset.get(l.assetId) ?? '';
      const banks = [...l.narration.toUpperCase().matchAll(/\b([A-Z]{4})(?:0|…)/g)]
        .map((m) => IFSC_BANK[m[1]!])
        .filter((b): b is string => !!b && !own.startsWith(b));
      const at = banks[0];
      const theirs = ctx.accounts.filter(
        (a) =>
          a.ownerId === who!.ownerId &&
          a.assetId !== l.assetId &&
          (!at || bankWord(a.bank ?? '').startsWith(at)),
      );
      const other = at && theirs.length === 1 ? theirs[0]!.assetId : null;
      const name =
        (ctx.people ?? []).find((p) => p.ownerId === who!.ownerId)?.names[0] ?? 'one of you';
      const same = who.ownerId === ownerOfAsset.get(l.assetId);
      set(
        l,
        'own_transfer',
        `${l.amount > 0 ? 'From' : 'To'} ${same ? 'another account of yours' : `an account in ${name}'s name`}${at ? ` at ${at.toUpperCase()}` : ''}`,
        other,
      );
      out.get(l.id)!.person = who.ownerId;
    }

  // 9. a transfer naming another of your accounts by its last four digits
  const byLast4 = new Map<string, string[]>();
  for (const a of ctx.accounts) if (a.last4) pushTo(byLast4, a.last4, a.assetId);
  for (const l of sorted) {
    if (!open(l) || !TRANSFER_WORDS.test(l.narration)) continue;
    const digits = [...l.narration.matchAll(/…(\d{4})|x{2,}(\d{4})\b/gi)].map((m) => m[1] ?? m[2]!);
    const other = digits.flatMap((d) => byLast4.get(d) ?? []).find((id) => id !== l.assetId);
    if (other)
      set(
        l,
        'own_transfer',
        'The narration names another of your accounts (its last four digits)',
        other,
      );
  }

  // 10. a known merchant or kind of payment: a flight is travel, a card bill is spending, TDS is tax, a refund is money back; a
  // person's own tag says it outright
  const OUT_CLASS: Partial<Record<CategoryId, LineClass>> = { fees: 'fee', taxes: 'tax' };
  // only what your money earned is earnings (profit); salary, refunds and money from others are your own money coming in
  const IN_CLASS: Partial<Record<CategoryId, LineClass>> = {
    dividend: 'income',
    interest: 'interest',
  };
  for (const l of sorted) {
    if (!open(l)) continue;
    const amt = Math.abs(l.amount);
    const mine = l.category
      ? { id: l.category as CategoryId, label: categoryLabel(l.category) }
      : null;
    const guess = mine ?? categorize(l.narration, l.amount);
    if (!guess) continue;
    const limit = mine
      ? Infinity
      : 'confidence' in guess && guess.confidence === 'high'
        ? (ctx.autoTagUpTo ?? 0)
        : (ctx.autoTagWordUpTo ?? 0);
    if (amt >= limit) continue;
    const why = mine
      ? `Your tag: ${guess.label}`
      : `${guess.label}: “${(guess as CategoryGuess).matched}” in the narration`;
    // a tag for money that stays in the family (between your accounts, a deposit, money lent, funds) keeps it in the family
    const cls: LineClass =
      CATEGORIES[guess.id]?.side === 'both'
        ? 'own_transfer'
        : l.amount < 0
          ? (OUT_CLASS[guess.id] ?? 'spent')
          : (IN_CLASS[guess.id] ?? 'outside_in');
    set(l, cls, why);
    out.get(l.id)!.category = guess.id;
  }

  // 11. charges, and everything else
  const paidTo = new Set<string>();
  for (const l of sorted) {
    if (!open(l)) continue;
    const amt = Math.abs(l.amount);
    if (l.amount < 0 && FEES.test(l.narration) && amt < ctx.reviewAbove)
      set(l, 'fee', 'Bank charges');
    else if (amt < ctx.reviewAbove)
      set(
        l,
        l.amount < 0 ? 'spent' : 'outside_in',
        l.amount < 0
          ? 'Spending: no rule fits, and it is below the limit for asking'
          : 'A small amount coming in (a refund, cashback): below the limit for asking',
      );
    else if (ctx.askLarge === false) {
      // nothing is asked: the best explanation, from the person the line names and what moved between you before
      const who = lineNameGuess(l.narration);
      const key = who.toLowerCase();
      if (l.amount < 0) {
        if (key) paidTo.add(key);
        set(
          l,
          'spent',
          who
            ? `Best guess: money to ${who} (counted as money out; change it if it was something else)`
            : 'Best guess: money out (counted as spending; change it if it was something else)',
        );
        out.get(l.id)!.category = who ? 'given' : 'other_spend';
      } else {
        const back = !!key && paidTo.has(key);
        set(
          l,
          'outside_in',
          back
            ? `Best guess: money back from ${who}, whom you paid before (counted as your own money coming in)`
            : who
              ? `Best guess: money from ${who} (counted as your own money coming in, never as profit)`
              : 'Best guess: money coming in (counted as your own money, never as profit)',
        );
        out.get(l.id)!.category = back ? 'money_back' : who ? 'from_person' : 'other_in';
      }
    } else
      set(
        l,
        l.amount < 0 ? 'ask_out' : 'ask_in',
        /\bself\b/i.test(l.narration)
          ? 'To or from your own account: one not on file here (abroad?) counts as money out or in'
          : 'No rule fits: say what it was',
      );
  }
  // what every line was: a person's tag, the rule's, the class it was placed in, or the guess from its words
  const tagRules = (ctx.rules ?? []).filter((r) => r.category);
  const lent = new Set((ctx.borrowers ?? []).map((b) => b.assetId));
  const BY_CLASS: Partial<Record<LineClass, CategoryId>> = {
    fd_funding: 'deposit',
    fd_proceeds: 'deposit',
    fd_interest: 'interest',
    interest: 'interest',
    interest_tax: 'taxes',
    tax: 'taxes',
    fee: 'fees',
    fund_buy: 'investment',
    fund_sell: 'investment',
    rent: 'rent',
  };
  for (const l of lines) {
    const c = out.get(l.id)!;
    if (c.category) continue;
    const rule = tagRules.length ? tagRules.find((x) => ruleMatches(x, l)) : undefined;
    const guess = () => categorize(l.narration, l.amount)?.id;
    // a name is read only on a large line: a shop paid by UPI often shows its owner's name, so a small one is everyday spending
    const person = () =>
      Math.abs(l.amount) >= ctx.reviewAbove && lineNameGuess(l.narration) ? true : false;
    c.category =
      l.category ??
      rule?.category ??
      BY_CLASS[c.cls] ??
      // money from your accounts abroad (a transfer from Singapore on file, or one the words show) is money from abroad
      (c.remittanceId || c.fromSingapore ? 'remittance' : undefined) ??
      (c.cls === 'own_transfer'
        ? (c.counterpart && lent.has(c.counterpart)) || /\b(lent|paid back)\b/.test(c.reason)
          ? 'loan'
          : 'transfer'
        : c.cls === 'outside_in' && (c.remittanceId || c.fromSingapore)
          ? 'remittance'
          : c.cls === 'income' && /interest/i.test(c.reason)
            ? 'interest'
            : (guess() ??
              (l.amount < 0
                ? person()
                  ? 'given'
                  : 'other_spend'
                : person()
                  ? 'from_person'
                  : 'other_in')));
  }
  return lines.map((l) => out.get(l.id)!);
}

export interface StatementMove {
  idemKey: string;
  movedOn: string;
  amount: number;
  kind: 'contribution' | 'withdrawal' | 'income' | 'fee' | 'tax';
  fromAssetId: string | null;
  toAssetId: string | null;
  note: string;
}

/** The ledger kind of each class that moves money into or out of the family, or is earnings; the rest move nothing. */
const MOVE: Partial<
  Record<LineClass, { kind: StatementMove['kind']; into: boolean; note: string }>
> = {
  outside_in: { kind: 'contribution', into: true, note: 'Money from outside (bank statement)' },
  rent: { kind: 'income', into: true, note: 'Rent (bank statement)' },
  income: { kind: 'income', into: true, note: 'Earnings (bank statement)' },
  spent: { kind: 'withdrawal', into: false, note: 'Spending and money withdrawn (bank statement)' },
  fee: { kind: 'fee', into: false, note: 'Bank charges (bank statement)' },
  tax: { kind: 'tax', into: false, note: 'Tax taken at source (bank statement)' },
};

/**
 * The confirmed movements the lines make: one per account, calendar month and kind, dated on the last line it covers. Lines still
 * waiting for an answer make none (their money stays "not yet explained"); transfers, deposits, funds and interest make none either,
 * because they move money between your own holdings or are already the holdings' own earnings.
 */
export function statementMoves(lines: StmtLine[], classified: Classified[]): StatementMove[] {
  const cls = new Map(classified.map((c) => [c.id, c.cls]));
  const groups = new Map<
    string,
    { asset: string; month: string; c: LineClass; sum: number; last: string }
  >();
  for (const l of lines) {
    const c = cls.get(l.id);
    if (!c || !MOVE[c]) continue;
    const month = l.date.slice(0, 7);
    const k = `${l.assetId}|${month}|${c}`;
    const g = groups.get(k) ?? { asset: l.assetId, month, c, sum: 0, last: l.date };
    g.sum += Math.abs(l.amount);
    if (l.date > g.last) g.last = l.date;
    groups.set(k, g);
  }
  const moves: StatementMove[] = [];
  for (const g of groups.values()) {
    const m = MOVE[g.c]!;
    const amount = Math.round(g.sum * 100) / 100;
    if (amount <= 0) continue;
    moves.push({
      idemKey: `stmt:${g.asset}:${g.month}:${g.c}`,
      movedOn: g.last,
      amount,
      kind: m.kind,
      fromAssetId: m.into ? null : g.asset,
      toAssetId: m.into ? g.asset : null,
      note: m.note,
    });
  }
  return moves.sort(
    (a, b) => a.movedOn.localeCompare(b.movedOn) || a.idemKey.localeCompare(b.idemKey),
  );
}

/** The class a person reads: a few words for each. */
export const LINE_CLASS_LABEL: Record<LineClass, string> = {
  interest: 'Interest',
  interest_tax: 'Tax on interest',
  fd_interest: 'Deposit interest paid out',
  own_transfer: 'Between your own accounts',
  fd_funding: 'Into a deposit',
  fd_proceeds: 'From a deposit',
  fund_buy: 'Into a fund',
  fund_sell: 'From a fund',
  outside_in: 'Money from outside',
  rent: 'Rent',
  income: 'Other earnings',
  fee: 'Bank charges',
  tax: 'Tax at source',
  spent: 'Spending and money out',
  ask_in: 'To answer: money in',
  ask_out: 'To answer: money out',
};
