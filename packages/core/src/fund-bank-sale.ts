/**
 * A fund sale seen in the bank before the fund statement shows it. A credit from a fund house or a clearing house (CAMS, KFintech,
 * BSE, a fund house's name) that no fund statement has yet means a fund was sold, but not which one or how many units. This works
 * out, without touching anything:
 *
 *  - which of the account holder's funds the credit fits: a fund the statements do not yet cover on that day, that held units then,
 *    whose value on the sale day is at least the credit (a credit names its fund house when it can; a named fund house narrows it);
 *  - the units sold: every unit when the credit is nearly the whole value (Settings: "counts as every unit sold"), else the credit at
 *    the price of the sale day (the working day the money left, Settings > Liquidity "working days from selling a fund");
 *  - one fund that fits is recorded as an estimated sale; several, or none, are asked about (Needs you), never guessed.
 *
 * The estimate is a provisional line (source 'bank'): the next fund statement that covers the day replaces it with the exact sale
 * (units, price and the tax withheld), and `bankSalesToSetAside` lists the estimates a statement now covers, or whose bank line is
 * gone, so they are set aside and never counted twice.
 */

/** The source of an estimated sale (and of the SIP instalments up to it, kept with it): below every real source. */
export const BANK_SALE_SOURCE = 'bank';
/** The reference of the estimated sale made from a bank line. */
export const bankSaleRef = (lineId: string) => `bank:${lineId}`;
/** The words of an estimated sale on the fund's transaction list. */
export const BANK_SALE_NOTE = 'Estimated from a bank credit, awaiting the fund statement';
export const isBankSale = (l: { source?: string | null }) => l.source === BANK_SALE_SOURCE;

/** A bank credit the statement rules call a fund sale with no recorded sale behind it. */
export interface BankSaleLine {
  id: string;
  /** the bank account */
  accountId: string;
  ownerId: string;
  date: string;
  /** + money in */
  amount: number;
  narration: string;
}

export interface BankSaleFund {
  assetId: string;
  ownerId: string;
  /** the name you gave it and the scheme's name, for the fund house in a narration */
  names: string[];
  status: string;
  /** the units on file and their date (null: none counted) */
  units: number | null;
  unitsAsOf: string | null;
  /** the last day a fund statement covers for this fund (its period end or its date), null when none */
  coveredTo: string | null;
  /** every live ledger line (oldest first or in any order), signed units, and the rupees when known */
  lines: {
    date: string;
    units: number;
    source: string | null;
    sourceRef?: string | null;
    amount?: number | null;
  }[];
  /** official prices, oldest first */
  navs: { date: string; nav: number }[];
}

export interface BankSaleSettings {
  today: string;
  /** a line older than this many days is left alone (0 = never record) */
  days: number;
  /** a credit this share of the value or more is every unit sold, and a credit up to value ÷ this share still fits */
  fullShare: number;
  /** working days from a sale to money in the bank: the sale day's price is this many prices before the credit */
  settleDays: number;
  /** a price older than this many days before the sale day is not used */
  navGapDays: number;
}

export interface BankSaleRecord {
  lineId: string;
  fundId: string;
  /** the sale day (the day of the price used) */
  date: string;
  /** the credit, in rupees */
  amount: number;
  nav: number;
  /** units sold (positive) */
  units: number;
  /** every unit sold */
  all: boolean;
  /** units held on the sale day, before it */
  held: number;
  ref: string;
  note: string;
}

export interface BankSaleQuestion {
  lineId: string;
  accountId: string;
  ownerId: string;
  date: string;
  amount: number;
  /** the funds that fit (none: no fund of the holder fits) */
  candidates: string[];
  why: string;
}

export interface BankSalePlan {
  record: BankSaleRecord[];
  ask: BankSaleQuestion[];
  /** lines passed over, by reason, for the job's log (counts only) */
  passed: Record<string, number>;
}

const DIVIDEND = /\b(div|divd|dividend|idcw|payout\s*of\s*income)\b/i;

/** The fund house a fund's name begins with, and the other ways a bank writes it. */
const HOUSE_ALIASES: Record<string, string[]> = {
  aditya: ['birla', 'absl', 'abslmf', 'adityabirla'],
  parag: ['ppfas', 'paragparikh'],
  icici: ['icicipru', 'icicimf', 'iciciprudential'],
  hdfc: ['hdfcmf', 'hdfcmutual'],
  sbi: ['sbimf', 'sbimutual'],
  nippon: ['nimf', 'nipponindia', 'reliance'],
  kotak: ['kotakmf', 'kotakmahindra'],
  axis: ['axismf'],
  mirae: ['miraeasset'],
  motilal: ['motilaloswal', 'mosl'],
  bandhan: ['idfc', 'idfcmf'],
  dsp: ['dspmf', 'dspblackrock'],
  uti: ['utimf'],
  franklin: ['templeton', 'franklintempleton'],
  edelweiss: ['edelweissmf'],
  tata: ['tatamf'],
  quant: ['quantmf'],
  invesco: ['invescomf'],
  canara: ['canararobeco'],
  hsbc: ['hsbcmf', 'lntmf'],
  mahindra: ['manulife'],
  whiteoak: ['whiteoakcapital'],
  navi: ['navimf'],
  sundaram: ['sundarammf'],
  union: ['unionmf'],
  baroda: ['bnp', 'barodabnp'],
  bajaj: ['bajajfinserv'],
  groww: ['growwmf'],
  zerodha: ['zerodhamf'],
  quantum: ['quantummf'],
  pgim: ['pgimindia'],
  lic: ['licmf'],
  jm: ['jmfinancial'],
  helios: ['heliosmf'],
  samco: ['samcomf'],
  iti: ['itimf'],
};
const WORDS_OF = (s: string) =>
  s
    .toLowerCase()
    .split(/[^a-z0-9]+/)
    .filter(Boolean);

/** The fund house of a fund, from the first word of its names that is a known house (or the first word). */
export function fundHouse(names: string[]): string | null {
  for (const n of names) {
    const w = WORDS_OF(n);
    const hit = w.find((x) => x in HOUSE_ALIASES);
    if (hit) return hit;
  }
  const first = WORDS_OF(names.find((n) => n.trim() !== '') ?? '')[0];
  return first && first.length >= 3 ? first : null;
}

/** True when the narration names this fund house (its word, its other spellings, or the words run together). */
export function narrationNames(narration: string, house: string): boolean {
  const words = WORDS_OF(narration);
  const joined = words.join('');
  const forms = [house, ...(HOUSE_ALIASES[house] ?? [])];
  return forms.some((f) => words.includes(f) || (f.length >= 5 && joined.includes(f)));
}

const addDays = (iso: string, n: number) =>
  new Date(Date.parse(`${iso}T00:00:00Z`) + n * 86_400_000).toISOString().slice(0, 10);

/** Units held at the end of a day: the count on file plus the lines after it, or the lines alone. */
export function unitsHeldOn(f: BankSaleFund, on: string): number {
  const counted = f.units !== null && f.unitsAsOf !== null && f.unitsAsOf <= on;
  let u = counted ? f.units! : 0;
  for (const l of f.lines) if (l.date <= on && (!counted || l.date > f.unitsAsOf!)) u += l.units;
  return Math.max(0, Math.round(u * 10_000) / 10_000);
}

/** The price of the sale day: the `settleDays`-th official price before the credit (at least the one before it), inside the gap. */
export function saleNav(
  navs: { date: string; nav: number }[],
  creditOn: string,
  settleDays: number,
  gapDays: number,
): { date: string; nav: number } | null {
  const before = navs.filter((n) => n.date < creditOn && n.nav > 0);
  if (before.length === 0) return null;
  const k = Math.max(1, Math.min(settleDays, before.length));
  const n = before[before.length - k]!;
  return n.date >= addDays(creditOn, -(gapDays + settleDays + 4)) ? n : null;
}

const inr = (n: number) => `₹${Math.round(n).toLocaleString('en-IN')}`;

/**
 * What to do with each bank credit for a fund sale: record it against the one fund it fits, or ask. Lines already recorded (an
 * estimate made from them exists, live or set aside) and lines older than the Settings window are passed over.
 */
export function planBankSales(input: {
  lines: BankSaleLine[];
  funds: BankSaleFund[];
  /** the references of every estimated sale ever made (live or set aside): a line is recorded once */
  recordedRefs: Set<string>;
  settings: BankSaleSettings;
}): BankSalePlan {
  const s = input.settings;
  const plan: BankSalePlan = { record: [], ask: [], passed: {} };
  const pass = (why: string) => (plan.passed[why] = (plan.passed[why] ?? 0) + 1);
  if (s.days <= 0) return plan;
  const from = addDays(s.today, -s.days);
  // units already taken by an estimate made in this run, so two credits never sell the same units twice
  const taken = new Map<string, number>();
  const lines = [...input.lines].sort(
    (a, b) => a.date.localeCompare(b.date) || a.id.localeCompare(b.id),
  );
  for (const l of lines) {
    if (l.amount <= 0) continue;
    if (input.recordedRefs.has(bankSaleRef(l.id))) {
      pass('already recorded');
      continue;
    }
    if (l.date < from || l.date > s.today) {
      pass('outside the window');
      continue;
    }
    if (DIVIDEND.test(l.narration)) {
      pass('a dividend');
      continue;
    }
    const own = input.funds.filter(
      (f) => f.ownerId === l.ownerId && f.status !== 'merged' && f.status !== 'gifted',
    );
    const fits: {
      f: BankSaleFund;
      nav: { date: string; nav: number };
      held: number;
      value: number;
    }[] = [];
    let covered = 0;
    for (const f of own) {
      // a statement that covers the day already shows any sale of this fund (the rules would have matched it)
      if (f.coveredTo && f.coveredTo >= l.date) {
        covered++;
        continue;
      }
      const nav = saleNav(f.navs, l.date, s.settleDays, s.navGapDays);
      if (!nav) continue;
      const held = unitsHeldOn(f, nav.date) - (taken.get(f.assetId) ?? 0);
      if (held <= 0) continue;
      const value = held * nav.nav;
      if (l.amount > value / s.fullShare) continue;
      fits.push({ f, nav, held, value });
    }
    // a credit that names its fund house is that house's
    const named = fits.filter((x) => {
      const h = fundHouse(x.f.names);
      return h !== null && narrationNames(l.narration, h);
    });
    const pool = named.length > 0 ? named : fits;
    const whole = pool.filter((x) => l.amount >= x.value * s.fullShare);
    const pick = pool.length === 1 ? pool[0]! : whole.length === 1 ? whole[0]! : null;
    if (!pick) {
      plan.ask.push({
        lineId: l.id,
        accountId: l.accountId,
        ownerId: l.ownerId,
        date: l.date,
        amount: l.amount,
        candidates: pool.map((x) => x.f.assetId),
        why:
          pool.length === 0
            ? own.length > 0 && covered === own.length
              ? `Every fund of the holder is on a fund statement for ${l.date}, and none shows a sale of ${inr(l.amount)}`
              : `No fund of the holder held ${inr(l.amount)} or more on that day`
            : `${pool.length} funds could have paid ${inr(l.amount)}`,
      });
      continue;
    }
    const all = l.amount >= pick.value * s.fullShare;
    const units = all
      ? pick.held
      : Math.min(pick.held, Math.round((l.amount / pick.nav.nav) * 10_000) / 10_000);
    taken.set(pick.f.assetId, (taken.get(pick.f.assetId) ?? 0) + units);
    plan.record.push({
      lineId: l.id,
      fundId: pick.f.assetId,
      date: pick.nav.date,
      amount: Math.round(l.amount * 100) / 100,
      nav: pick.nav.nav,
      units,
      all,
      held: pick.held,
      ref: bankSaleRef(l.id),
      note: `${BANK_SALE_NOTE}${all ? ': every unit sold' : ''} (${inr(l.amount)} on ${l.date})`,
    });
  }
  return plan;
}

/** The words of an estimated purchase on the fund's transaction list. */
export const BANK_PURCHASE_NOTE = 'Estimated from a bank debit, awaiting the fund statement';

/** A bank debit the statement rules call a fund purchase with no recorded purchase behind it. */
export interface BankPurchaseLine {
  id: string;
  accountId: string;
  ownerId: string;
  date: string;
  /** money out, as a positive amount */
  amount: number;
  narration: string;
}

export interface BankPurchaseRecord {
  lineId: string;
  fundId: string;
  /** the day of the price the units are worked out at */
  date: string;
  amount: number;
  nav: number;
  units: number;
  ref: string;
  note: string;
}

export interface BankPurchasePlan {
  record: BankPurchaseRecord[];
  ask: BankSaleQuestion[];
  passed: Record<string, number>;
}

/**
 * What to do with each bank debit for a fund purchase that no statement has yet: record it as an estimated purchase of the one fund
 * it fits, so the money's trail goes on into the fund on the day it leaves the bank, or ask. A fund fits when it is the holder's,
 * not on a statement for that day, and its fund house is the one the narration names (any of the holder's funds when it names
 * none). With several, the one bought before for the same amount (within 1%) is taken. A debit a running SIP's assumed instalment
 * already counts is passed over. Units are the amount less stamp duty at the price of the debit day (the next published price, or
 * the last one before it while the day's is not out yet).
 */
export function planBankPurchases(input: {
  lines: BankPurchaseLine[];
  funds: BankSaleFund[];
  recordedRefs: Set<string>;
  settings: BankSaleSettings & { stampDutyPct: number };
}): BankPurchasePlan {
  const s = input.settings;
  const plan: BankPurchasePlan = { record: [], ask: [], passed: {} };
  const pass = (why: string) => (plan.passed[why] = (plan.passed[why] ?? 0) + 1);
  if (s.days <= 0) return plan;
  const from = addDays(s.today, -s.days);
  const near = (a: number, b: number) => Math.abs(a - b) <= Math.max(1, b * 0.01);
  const priceFor = (f: BankSaleFund, on: string) => {
    const ok = f.navs.filter((n) => n.nav > 0);
    const after = ok.find((n) => n.date >= on && n.date <= addDays(on, s.navGapDays));
    if (after) return after;
    const before = [...ok].reverse().find((n) => n.date < on);
    return before && before.date >= addDays(on, -s.navGapDays) ? before : null;
  };
  for (const l of [...input.lines].sort((a, b) => a.date.localeCompare(b.date))) {
    if (!(l.amount > 0)) continue;
    if (input.recordedRefs.has(bankSaleRef(l.id))) {
      pass('already recorded');
      continue;
    }
    if (l.date < from || l.date > s.today) {
      pass('outside the window');
      continue;
    }
    const own = input.funds.filter(
      (f) =>
        f.ownerId === l.ownerId &&
        f.status !== 'merged' &&
        f.status !== 'gifted' &&
        !(f.coveredTo && f.coveredTo >= l.date),
    );
    const named = own.filter((f) => {
      const h = fundHouse(f.names);
      return h !== null && narrationNames(l.narration, h);
    });
    let pool = named.length > 0 ? named : own;
    // a SIP instalment the plan already assumed (its estimate line is there, near the day, for the amount)
    const sip = pool.find((f) =>
      f.lines.some(
        (x) =>
          x.source === 'estimate' &&
          Math.abs(Date.parse(`${x.date}T00:00:00Z`) - Date.parse(`${l.date}T00:00:00Z`)) <=
            7 * 86_400_000 &&
          x.amount !== null &&
          x.amount !== undefined &&
          near(Math.abs(x.amount), l.amount),
      ),
    );
    if (sip) {
      pass('a SIP instalment already assumed');
      continue;
    }
    if (pool.length > 1) {
      const repeat = pool.filter((f) =>
        f.lines.some(
          (x) =>
            x.units > 0 &&
            x.source !== 'estimate' &&
            x.amount !== null &&
            x.amount !== undefined &&
            near(Math.abs(x.amount), l.amount),
        ),
      );
      if (repeat.length === 1) pool = repeat;
    }
    const priced = pool
      .map((f) => ({ f, nav: priceFor(f, l.date) }))
      .filter((x): x is { f: BankSaleFund; nav: { date: string; nav: number } } => !!x.nav);
    if (priced.length !== 1) {
      plan.ask.push({
        lineId: l.id,
        accountId: l.accountId,
        ownerId: l.ownerId,
        date: l.date,
        amount: l.amount,
        candidates: pool.map((f) => f.assetId),
        why:
          pool.length === 0
            ? 'No fund of the holder on file fits it (a new fund is added on the Investments page, or comes with the next fund statement)'
            : priced.length === 0
              ? 'No published price is on file for that day yet'
              : `${pool.length} funds could have been bought with it`,
      });
      continue;
    }
    const pick = priced[0]!;
    const units = Math.round(((l.amount * (1 - s.stampDutyPct)) / pick.nav.nav) * 10_000) / 10_000;
    plan.record.push({
      lineId: l.id,
      fundId: pick.f.assetId,
      date: l.date,
      amount: Math.round(l.amount * 100) / 100,
      nav: pick.nav.nav,
      units,
      ref: bankSaleRef(l.id),
      note: `${BANK_PURCHASE_NOTE} (${inr(l.amount)} on ${l.date}, price of ${pick.nav.date})`,
    });
  }
  return plan;
}

/**
 * The estimated sales to set aside now: a fund statement covers their day (it has the exact sale, or none), or the bank line they
 * were made from is gone (a duplicate removed, a misread corrected). The SIP instalments kept with a sale go when a statement covers
 * them too. `undo` says whether the fund's units should be given back (only when the bank line is gone: a statement sets them itself).
 */
export function bankSalesToSetAside(input: {
  funds: { assetId: string; coveredTo: string | null }[];
  lines: { assetId: string; date: string; source: string | null; sourceRef: string | null }[];
  bankLineIds: Set<string>;
}): { assetId: string; ref: string; date: string; reason: string; undo: boolean }[] {
  const cover = new Map(input.funds.map((f) => [f.assetId, f.coveredTo]));
  const out: { assetId: string; ref: string; date: string; reason: string; undo: boolean }[] = [];
  for (const l of input.lines) {
    if (!isBankSale(l) || !l.sourceRef) continue;
    const to = cover.get(l.assetId) ?? null;
    if (to && to >= l.date) {
      out.push({
        assetId: l.assetId,
        ref: l.sourceRef,
        date: l.date,
        reason: `A fund statement to ${to} covers this day`,
        undo: false,
      });
      continue;
    }
    const m = /^bank:(.+)$/.exec(l.sourceRef);
    if (m && !input.bankLineIds.has(m[1]!))
      out.push({
        assetId: l.assetId,
        ref: l.sourceRef,
        date: l.date,
        reason: 'The bank line it was estimated from is no longer on file',
        undo: true,
      });
  }
  return out;
}
