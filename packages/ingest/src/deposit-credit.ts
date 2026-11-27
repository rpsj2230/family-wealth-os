/**
 * A deposit's money paid back, from the bank's own e-mail ("YBL-TD Credit Alert", "Term Deposit matured", "FD closure proceeds credited").
 * Pure functions only: nothing here touches the network or the database.
 *
 *  1. `looksLikeDepositCredit`  the e-mail talks about a deposit AND about money paid back (credit, maturity, closure, proceeds).
 *  2. `parseDepositCredit`      reads it by rule: the amount, the day, the deposit's number and the account it was paid into.
 *  3. `buildDepositCreditAi` / `parseDepositCreditAi`   the AI reads a format the rule cannot (the answer is checked like any other).
 *  4. `matchDepositCredit`      finds the ONE deposit it pays back; never guesses between two.
 *
 * Trust rules (the same as for balances): a payout is settled automatically only when the sender is the bank, exactly one running
 * deposit of that bank fits, and the money arrived on or after its maturity date (a deposit closed early waits for you).
 */
import { pushTo } from '@fwos/core';
import {
  bankNamesMatch,
  buildAiChat,
  parseAmount,
  parseBankDate,
  parseJsonLoosely,
  aiJson,
  redactForAi,
  templateForBank,
  type AiHttp,
  type AiProvider,
} from './bank-email';
import { BUILT_IN_TEMPLATES, readWithTemplate, type AlertTemplate } from './alert-template';

export interface DepositCredit {
  /** the bank's key from the sender's address (YES, HDFC, ...) or the bank's name the AI read */
  bank: string;
  /** the last four digits of the deposit's own number, when printed */
  depositLast4: string | null;
  /** the last four digits of the account the money was paid into, when printed */
  accountLast4: string | null;
  /** rupees paid back */
  amount: number;
  /** YYYY-MM-DD the money was credited */
  on: string;
  source: 'rule' | 'ai';
  senderVerified: boolean;
}

/** a deposit, as banks write it: term/fixed/time deposit, TD, FD, FDR, TDR, STDR, MOD (SBI's multi option deposit), deposit */
const DEP = String.raw`(?:term\s*deposit|fixed\s*deposit|time\s*deposit|TDR|STDR|FDR|MOD|TD|FD|deposit)`;
const DEPOSIT = new RegExp(String.raw`\b${DEP}\b`, 'i');
const PAYBACK =
  /\b(?:credit(?:ed)?|matur(?:ed|ity)|clos(?:ed|ure)|proceeds|paid\s+(?:back|out)|repaid|repayment|redeem(?:ed)?|redemption|liquidat(?:ed|ion)|pre-?mature)\b/i;
/** words that mean a deposit was opened or renewed, not paid back */
const OPENED =
  /\b(?:has been (?:opened|booked|created)|successfully (?:opened|booked|created)|opening of|auto[-\s]?renew(?:ed|al)|renewed)\b/i;

/** The e-mail talks about a deposit and about money coming back from it. */
export function looksLikeDepositCredit(subject: string, text: string): boolean {
  const t = `${subject} ${text}`.replace(/\s+/g, ' ');
  if (!DEPOSIT.test(t) || !PAYBACK.test(t)) return false;
  // a deposit's interest paid out (monthly or quarterly) is not the deposit paid back
  if (
    /\binterest\b/i.test(t) &&
    !/\b(?:matur(?:ed|ity)|clos(?:ed|ure)|proceeds|principal|repaid|redeem(?:ed)?|redemption)\b/i.test(
      t,
    )
  )
    return false;
  // "your FD has been renewed" moves no money into an account: it stays with the renewal flow
  if (OPENED.test(t) && !/\bcredited\b/i.test(t)) return false;
  return true;
}

const CUR = String.raw`(?:INR|Rs\.?|₹)\s*`;
const AMT = String.raw`([\d,]+(?:\.\d{1,2})?)`;
const DATE = String.raw`(\d{1,2}[-/\s](?:[A-Za-z]{3,9}|\d{1,2})[-/\s]\d{2,4}|[A-Za-z]{3,9}\s+\d{1,2},?\s+\d{4}|\d{1,2}[A-Za-z]{3}\d{2,4}\b)`;
const MASKED = String.raw`[Xx*]*`;

/** The last four digits of the deposit's own number ("TD No. XXXXXXX1234", "Term Deposit A/c 001234", "FD#1234"). */
function depositNumber(t: string): string | null {
  const m =
    new RegExp(
      String.raw`\b${DEP}\s*(?:a\/c|acct|account)?\s*(?:no\.?|number|#)?\s*[:#.-]?\s*${MASKED}(\d{4,})\b`,
      'i',
    ).exec(t) ??
    // "FD CLOSURE 0012341234", "TD maturity proceeds of TD XXXX1234" (Axis, Kotak "Info-" lines)
    new RegExp(
      String.raw`\b${DEP}\s+(?:closure|maturity|matured|closed|payout|proceeds|redemption)\s*(?:proceeds\s*)?(?:no\.?|#|:|-)?\s*${MASKED}(\d{4,})\b`,
      'i',
    ).exec(t);
  return m ? m[1]!.slice(-4) : null;
}

/** The last four digits of the account the money went into ("credited to your A/c XX0037", "into account no. ****0037"). */
function creditedAccount(t: string, depositLast4: string | null): string | null {
  // up to four words between "credited to your" and "a/c" ("your Kotak Bank NRE Savings a/c", "your HDFC Bank account ending 0037")
  const re = new RegExp(
    String.raw`\b(?:credited\s+(?:to|in(?:to)?)|transferred\s+to|paid\s+(?:in)?to|into)\s+(?:your\s+)?(?:[A-Za-z().&-]+\s+){0,4}?(?:a\/c|acct|account)\.?\s*(?:no\.?|number|ending(?:\s+with)?)?\s*[:#.-]?\s*${MASKED}(\d{3,})\b`,
    'gi',
  );
  for (const m of t.matchAll(re)) {
    const l4 = m[1]!.slice(-4);
    if (l4 !== depositLast4) return l4;
  }
  return null;
}

/** The amount paid back: the one the credit words name, never a balance printed beside it. */
function paidAmount(t: string): number | null {
  const near = [
    // "credited with INR 20,71,388.00", "credited for Rs. 5,00,000"
    new RegExp(
      String.raw`\bcredited\s+(?:with|for|by)\s+(?:an?\s+amount\s+of\s+)?${CUR}${AMT}`,
      'i',
    ),
    // "INR 20,71,388.00 has been credited", "Rs.5,00,000 credited"
    new RegExp(String.raw`${CUR}${AMT}\s+(?:has\s+been\s+|is\s+|was\s+)?credited\b`, 'i'),
    // "maturity proceeds of INR …", "maturity amount: INR …", "proceeds INR …", "closure proceeds amounting to INR …"
    new RegExp(
      String.raw`\b(?:maturity|closure|net)?\s*(?:proceeds|amount|value)\s*(?:of|:|is|amounting\s+to)?\s*${CUR}${AMT}`,
      'i',
    ),
    // "amount of INR …"
    new RegExp(String.raw`\bamount(?:ing)?\s+(?:of|to)\s+${CUR}${AMT}`, 'i'),
  ];
  for (const re of near) {
    const m = re.exec(t);
    if (!m) continue;
    // a balance quoted after "balance" is not the payout
    const before = t.slice(Math.max(0, m.index - 25), m.index);
    if (/balance\s*(?:is|of|:)?\s*$/i.test(before)) continue;
    const n = parseAmount(m[1]!);
    if (n !== null && n > 0) return n;
  }
  // a single rupee amount in the whole e-mail that is not a balance
  const all = [...t.matchAll(new RegExp(String.raw`${CUR}${AMT}`, 'gi'))].filter(
    (m) => !/balance\s*(?:is|of|:)?\s*$/i.test(t.slice(Math.max(0, m.index - 25), m.index)),
  );
  if (all.length === 1) {
    const n = parseAmount(all[0]![1]!);
    if (n !== null && n > 0) return n;
  }
  return null;
}

/** The day the money was credited: the one after "on" / "dated" / "value date", else the e-mail's own day. */
function creditDay(t: string, receivedOn?: string): string | null {
  for (const re of [
    new RegExp(String.raw`\b(?:credited|paid|closed|matured)\b[^.]{0,120}?\bon\s+${DATE}`, 'i'),
    new RegExp(
      String.raw`\b(?:value\s+date|date(?:\s*&(?:amp;)?\s*time)?|dated)\s*[:-]?\s*${DATE}`,
      'i',
    ),
    new RegExp(String.raw`\bon\s+${DATE}`, 'i'),
  ]) {
    const m = re.exec(t);
    const d = m ? parseBankDate(m[1]!.replace(/\s+/g, ' ')) : null;
    if (d) return d;
  }
  return receivedOn ?? null;
}

/**
 * A deposit paid back, read with one of the bank's payout formats (Settings > Bank alert formats): the first enabled one for the
 * sender's bank that reads the amount and an account or deposit number. Null when none does.
 */
export function readPayoutTemplate(
  e: { bank: string | null; subject: string; text: string; receivedOn?: string },
  templates: AlertTemplate[] = BUILT_IN_TEMPLATES,
): (DepositCredit & { templateId: string }) | null {
  if (!e.bank) return null;
  const t0 = `${e.subject}. ${e.text}`.replace(/\s+/g, ' ');
  for (const t of templates) {
    if (!t.enabled || t.kind !== 'payout' || !templateForBank(t.bank, e.bank)) continue;
    const f = readWithTemplate(t.template, t0);
    if (!f || !(f.amount && f.amount > 0) || (!f.account && !f.deposit)) continue;
    const on = f.date ?? e.receivedOn ?? null;
    if (!on) continue;
    return {
      bank: e.bank,
      depositLast4: f.deposit,
      accountLast4: f.account,
      amount: f.amount,
      on,
      source: 'rule',
      senderVerified: true,
      templateId: t.id,
    };
  }
  return null;
}

/**
 * A deposit paid back, read by rule from the bank's own e-mail. Null when the e-mail is not one, or when the amount cannot be read
 * without guessing (the AI is then asked).
 */
export function parseDepositCredit(
  e: {
    /** the bank key from the sender's domain (bankForDomain), null when the sender is not a bank */
    bank: string | null;
    subject: string;
    text: string;
    receivedOn?: string;
  },
  templates: AlertTemplate[] = BUILT_IN_TEMPLATES,
): DepositCredit | null {
  const byTemplate = readPayoutTemplate(e, templates);
  if (byTemplate) {
    const { templateId: _t, ...c } = byTemplate;
    return c;
  }
  if (!e.bank || !looksLikeDepositCredit(e.subject, e.text)) return null;
  const t = `${e.subject}. ${e.text}`.replace(/\s+/g, ' ');
  const amount = paidAmount(t);
  const on = creditDay(t, e.receivedOn);
  if (amount === null || !on) return null;
  const depositLast4 = depositNumber(t);
  return {
    bank: e.bank,
    depositLast4,
    accountLast4: creditedAccount(t, depositLast4),
    amount,
    on,
    source: 'rule',
    senderVerified: true,
  };
}

const AI_PROMPT = `You read one bank e-mail that may say a fixed/term deposit was paid back (matured, closed, proceeds credited).
Return ONLY JSON of the form
{"depositCredit":{"amount":<rupees paid back, a number>,"on":"YYYY-MM-DD","depositLast4":"<last 4 digits of the deposit number or null>","accountLast4":"<last 4 digits of the account the money was credited to, or null>"}}
or {"depositCredit":null} when the e-mail does not report money paid back from a deposit (an opening, a renewal or an offer is not).
The amount is the money credited, never a balance. Never invent values. Numbers only, no thousands separators.`;

/** The AI request for a deposit payout in a format the rule cannot read. */
export function buildDepositCreditAi(
  provider: AiProvider,
  apiKey: string,
  text: string,
  model?: string,
): AiHttp {
  return buildAiChat(provider, apiKey, AI_PROMPT, redactForAi(text).slice(0, 12_000), model);
}

/** The AI's answer, every field checked; null when it found none or answered nonsense. */
export function parseDepositCreditAi(
  provider: AiProvider,
  json: unknown,
  opts: { bank: string; senderVerified: boolean; today: string },
): DepositCredit | null | undefined {
  const parsed = aiJson(provider, json);
  if (parsed === null || typeof parsed !== 'object') return undefined;
  return depositCreditFromJson(parsed, opts);
}

/** The deposit payout in a JSON answer (also used by tests); undefined when the answer is not of that shape. */
export function depositCreditFromJson(
  parsed: unknown,
  opts: { bank: string; senderVerified: boolean; today: string },
): DepositCredit | null | undefined {
  const root = (typeof parsed === 'string' ? parseJsonLoosely(parsed) : parsed) as {
    depositCredit?: unknown;
  } | null;
  if (!root || typeof root !== 'object' || !('depositCredit' in root)) return undefined;
  const r = root.depositCredit as Record<string, unknown> | null;
  if (!r) return null;
  const amount = typeof r.amount === 'number' ? r.amount : parseAmount(String(r.amount ?? ''));
  const on = typeof r.on === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.on) ? r.on : null;
  if (amount === null || !Number.isFinite(amount) || !(amount > 0) || !on || on > opts.today)
    return null;
  const l4 = (v: unknown) =>
    v === null || v === undefined ? null : String(v).replace(/\D/g, '').slice(-4) || null;
  return {
    bank: opts.bank,
    depositLast4: l4(r.depositLast4),
    accountLast4: l4(r.accountLast4),
    amount,
    on,
    source: 'ai',
    senderVerified: opts.senderVerified,
  };
}

// ------------------------------------------------------------------------------------------------
// Which deposit it pays back
// ------------------------------------------------------------------------------------------------
export interface KnownDeposit {
  assetId: string;
  institution: string;
  ownerId: string;
  status: string;
  principal: number;
  /** YYYY-MM-DD */
  maturityOn: string;
  /** the bank's maturity amount when on file, else the amount its terms work out to */
  maturityAmount: number;
  /** last four digits of the deposit's number, when on file */
  refLast4: string | null;
  /** last four digits of the account it is linked to (where the bank pays it), when on file */
  linkedLast4: string | null;
}

export interface KnownSavings {
  assetId: string;
  institution: string;
  ownerId: string;
  last4: string | null;
  currency: string;
}

export type DepositCreditMatch =
  | {
      status: 'matched';
      depositId: string;
      /** the account the money went into, when it can be told; null leaves the money "not placed" for you */
      accountId: string | null;
      /** settle it now: the sender is the bank and the money came on or after the maturity date */
      autoSettle: boolean;
      /** why it is not settled automatically, when it is not */
      hold: string | null;
    }
  | { status: 'ambiguous'; candidates: string[] }
  | { status: 'none'; reason: string };

const sameBank = bankNamesMatch;
const days = (a: string, b: string) =>
  Math.round((Date.parse(`${b}T00:00:00Z`) - Date.parse(`${a}T00:00:00Z`)) / 86_400_000);
const near = (x: number, y: number, tol: number) => y > 0 && Math.abs(x - y) / y <= tol;

/** Statuses of a deposit that can still be paid back: running, or past its date and waiting for you. */
const OPEN = new Set(['active', 'matured_unconfirmed']);

/**
 * The one running deposit this payout belongs to.
 *  - By its number: the deposit at that bank whose number ends in the printed digits.
 *  - Else by its terms: the deposit at that bank maturing within 7 days of the credit whose maturity amount is within 1.5% of what
 *    was paid (the bank's rounding and day count), or, when the credited account is printed, the one linked to that account whose
 *    maturity amount is within 3%.
 * Two that fit equally is "ambiguous": nothing is settled and you choose.
 */
export function matchDepositCredit(
  c: DepositCredit,
  deposits: KnownDeposit[],
  savings: KnownSavings[],
  bankName: string,
  opts: {
    /**
     * The e-mail is the bank's ordinary credit alert and says nothing about a deposit: it is a deposit's payout only when the money
     * went into an account of the deposit's owner at that bank (or the one it is linked to), from 3 days before to 7 days after its
     * maturity date, within 1% of its maturity amount, and exactly one deposit fits.
     */
    plainCredit?: boolean;
  } = {},
): DepositCreditMatch {
  const atBank = deposits.filter((d) => OPEN.has(d.status) && sameBank(d.institution, bankName));
  if (atBank.length === 0)
    return { status: 'none', reason: `no running deposit at ${bankName} is on file` };
  if (opts.plainCredit) {
    const into = c.accountLast4
      ? savings.filter((s) => s.last4 === c.accountLast4 && sameBank(s.institution, bankName))
      : [];
    if (into.length !== 1) return { status: 'none', reason: 'the account credited is not known' };
    const acct = into[0]!;
    const fits = atBank.filter((d) => {
      const after = days(d.maturityOn, c.on);
      return (
        after >= -3 &&
        after <= 7 &&
        near(c.amount, d.maturityAmount, 0.01) &&
        (d.ownerId === acct.ownerId || d.linkedLast4 === acct.last4)
      );
    });
    if (fits.length > 1) return { status: 'ambiguous', candidates: fits.map((f) => f.assetId) };
    if (fits.length === 0) return { status: 'none', reason: 'no deposit matures for this amount' };
    return {
      status: 'matched',
      depositId: fits[0]!.assetId,
      accountId: acct.assetId,
      autoSettle: c.senderVerified,
      hold: c.senderVerified ? null : 'the sender is not confirmed as the bank',
    };
  }

  let hits: KnownDeposit[] = [];
  if (c.depositLast4) hits = atBank.filter((d) => d.refLast4 === c.depositLast4);
  if (hits.length === 0) {
    const inWindow = atBank.filter((d) => Math.abs(days(d.maturityOn, c.on)) <= 7);
    hits = inWindow.filter((d) => near(c.amount, d.maturityAmount, 0.015));
    if (hits.length !== 1 && c.accountLast4) {
      const linked = inWindow.filter(
        (d) => d.linkedLast4 === c.accountLast4 && near(c.amount, d.maturityAmount, 0.03),
      );
      if (linked.length === 1) hits = linked;
    }
    // two deposits of one amount and one date: the payout belongs to one of them, which one does not change any total, but the
    // number tells them apart; without it, the closest maturity amount decides only when the other is clearly further away
    if (hits.length > 1) {
      const by = [...hits].sort(
        (a, b) => Math.abs(c.amount - a.maturityAmount) - Math.abs(c.amount - b.maturityAmount),
      );
      const gap0 = Math.abs(c.amount - by[0]!.maturityAmount);
      const gap1 = Math.abs(c.amount - by[1]!.maturityAmount);
      if (gap1 - gap0 > Math.max(500, c.amount * 0.002)) hits = [by[0]!];
    }
  }
  if (hits.length > 1) return { status: 'ambiguous', candidates: hits.map((h) => h.assetId) };
  if (hits.length === 0)
    return {
      status: 'none',
      reason: c.depositLast4
        ? `no running deposit at ${bankName} ends in ${c.depositLast4}, and none matures around ${c.on} for about this amount`
        : `no running deposit at ${bankName} matures around ${c.on} for about this amount`,
    };
  const d = hits[0]!;

  // the account it went into: the one printed, else the one the deposit is linked to, else the owner's only rupee account at the bank
  const own = savings.filter(
    (s) => s.ownerId === d.ownerId && s.currency === 'INR' && sameBank(s.institution, bankName),
  );
  const byLast4 = (l4: string | null) =>
    l4 ? savings.filter((s) => s.last4 === l4 && sameBank(s.institution, bankName)) : [];
  const printed = byLast4(c.accountLast4);
  const linked = byLast4(d.linkedLast4);
  const account =
    printed.length === 1
      ? printed[0]!
      : linked.length === 1
        ? linked[0]!
        : own.length === 1
          ? own[0]!
          : null;

  // the money came before the maturity date: closed early, which you confirm (the interest is not what the terms say)
  const early = days(d.maturityOn, c.on) < -3;
  const hold = !c.senderVerified
    ? 'the sender is not confirmed as the bank'
    : early
      ? `paid on ${c.on}, before its maturity date ${d.maturityOn}: closed early, please confirm`
      : null;
  return {
    status: 'matched',
    depositId: d.assetId,
    accountId: account?.assetId ?? null,
    autoSettle: hold === null,
    hold,
  };
}

/** A payout read from one e-mail that matched no single deposit, waiting to be added up with the others of its day. */
export interface PendingPayout {
  messageId: string;
  credit: DepositCredit;
  /** the e-mail also gives the account's balance (it makes its own line of the account then) */
  hasBalance: boolean;
}

export interface PayoutGroupSettled {
  status: 'settled';
  /** the e-mails added up */
  messageIds: string[];
  /** the credits, for the lines of the account */
  credits: PendingPayout[];
  /** each deposit paid back and its share of the money (the credits' total split in proportion to the maturity amounts) */
  deposits: { depositId: string; amount: number }[];
  accountId: string | null;
  bankName: string;
  on: string;
  total: number;
}

export interface PayoutGroupWaiting {
  status: 'waiting';
  messageIds: string[];
  bankName: string;
  on: string;
  /** what the credits add up to so far */
  received: number;
  /** what the deposits due then pay in all, and how many they are; 0 when none is due */
  due: number;
  deposits: number;
}

/**
 * Payouts that each fit no single deposit, added up. A bank often pays one deposit back in several credits (principal and interest
 * apart, or "Prin and Int auto_redeem" one credit per deposit it holds), and may hold as several deposits what is on file as one (five
 * of ₹1 lakh where the record says ₹5 lakh): so the credits are not matched one by one but by their total. The credits of one bank
 * into one account (or with no account printed) within 7 days of each other form a group; the deposits that can be its payout are
 * the open ones at that bank maturing from 3 days before to 7 days after it, of the credited account's owner or linked to it. The
 * group settles when exactly one set of those deposits pays, in all, what the credits add up to (within 1%, the bank's rounding and
 * day count); two sets that fit equally settle only when they are alike (same maturity amounts and dates: which one does not change
 * any total). Otherwise the group waits for the rest of its credits. Pure.
 */
export function matchPayoutGroups(
  payouts: PendingPayout[],
  deposits: KnownDeposit[],
  savings: KnownSavings[],
  bankNameOf: (bank: string) => string,
): (PayoutGroupSettled | PayoutGroupWaiting)[] {
  const seen = new Set<string>();
  const list = payouts.filter((p) => !seen.has(p.messageId) && seen.add(p.messageId));
  // by bank and credited account, then into runs of credits no more than 7 days apart
  const keyed = new Map<string, PendingPayout[]>();
  for (const p of list) {
    const k = `${bankNameOf(p.credit.bank)}|${p.credit.accountLast4 ?? ''}`;
    pushTo(keyed, k, p);
  }
  const groups: PendingPayout[][] = [];
  for (const g of keyed.values()) {
    const sorted = [...g].sort((a, b) => a.credit.on.localeCompare(b.credit.on));
    let cur: PendingPayout[] = [];
    for (const p of sorted) {
      if (cur.length && days(cur[cur.length - 1]!.credit.on, p.credit.on) > 7) {
        groups.push(cur);
        cur = [];
      }
      cur.push(p);
    }
    if (cur.length) groups.push(cur);
  }
  const used = new Set<string>();
  const out: (PayoutGroupSettled | PayoutGroupWaiting)[] = [];
  for (const g of groups) {
    const first = g[0]!.credit;
    const bankName = bankNameOf(first.bank);
    const from = g[0]!.credit.on;
    const to = g[g.length - 1]!.credit.on;
    const total = Math.round(g.reduce((a, p) => a + p.credit.amount, 0) * 100) / 100;
    const into = first.accountLast4
      ? savings.filter((s) => s.last4 === first.accountLast4 && sameBank(s.institution, bankName))
      : [];
    const acct = into.length === 1 ? into[0]! : null;
    const candidates = deposits
      .filter(
        (d) =>
          !used.has(d.assetId) &&
          OPEN.has(d.status) &&
          sameBank(d.institution, bankName) &&
          days(d.maturityOn, from) <= 7 &&
          days(d.maturityOn, to) >= -3 &&
          (!acct || d.ownerId === acct.ownerId || d.linkedLast4 === acct.last4),
      )
      .sort(
        (a, b) => a.maturityOn.localeCompare(b.maturityOn) || a.assetId.localeCompare(b.assetId),
      );
    const ids = g.map((p) => p.messageId);
    const waiting = (): PayoutGroupWaiting => ({
      status: 'waiting',
      messageIds: ids,
      bankName,
      on: to,
      received: total,
      due: Math.round(candidates.reduce((a, d) => a + d.maturityAmount, 0) * 100) / 100,
      deposits: candidates.length,
    });
    if (candidates.length === 0 || candidates.length > 16) {
      out.push(waiting());
      continue;
    }
    const tol = Math.max(10, total * 0.01);
    let best: { set: KnownDeposit[]; gap: number }[] = [];
    for (let mask = 1; mask < 1 << candidates.length; mask++) {
      const set = candidates.filter((_, i) => (mask >> i) & 1);
      const gap = Math.abs(set.reduce((a, d) => a + d.maturityAmount, 0) - total);
      if (gap > tol) continue;
      if (!best.length || gap < best[0]!.gap - 1) best = [{ set, gap }];
      else if (Math.abs(gap - best[0]!.gap) <= 1) best.push({ set, gap });
    }
    const shape = (s: KnownDeposit[]) =>
      s
        .map((d) => `${d.maturityOn}:${Math.round(d.maturityAmount)}`)
        .sort()
        .join(',');
    if (!best.length || new Set(best.map((b) => shape(b.set))).size > 1) {
      out.push(waiting());
      continue;
    }
    const set = best[0]!.set;
    const due = set.reduce((a, d) => a + d.maturityAmount, 0);
    let left = total;
    const shares = set.map((d, i) => {
      const amount =
        i === set.length - 1
          ? Math.round(left * 100) / 100
          : Math.round((d.maturityAmount / due) * total * 100) / 100;
      left -= amount;
      return { depositId: d.assetId, amount };
    });
    for (const d of set) used.add(d.assetId);
    // the account: the one printed, else the one the deposits are linked to, else the owner's only rupee account at the bank
    const linked = [...new Set(set.map((d) => d.linkedLast4))];
    const byLinked =
      linked.length === 1 && linked[0]
        ? savings.filter((s) => s.last4 === linked[0] && sameBank(s.institution, bankName))
        : [];
    const owners = [...new Set(set.map((d) => d.ownerId))];
    const ownOnly =
      owners.length === 1
        ? savings.filter(
            (s) =>
              s.ownerId === owners[0] && s.currency === 'INR' && sameBank(s.institution, bankName),
          )
        : [];
    const account =
      acct ?? (byLinked.length === 1 ? byLinked[0]! : ownOnly.length === 1 ? ownOnly[0]! : null);
    out.push({
      status: 'settled',
      messageIds: ids,
      credits: g,
      deposits: shares,
      accountId: account?.assetId ?? null,
      bankName,
      on: to,
      total,
    });
  }
  return out;
}
