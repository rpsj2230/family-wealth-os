/**
 * A bank statement e-mailed by the bank, read with no one at the keyboard: opened with the passwords saved in Settings (write-only;
 * tried here and never kept or printed), and placed on the one account it belongs to. Pure apart from opening the file, so the rules
 * are tested without a mailbox or a database (test/bank-statement-mail.test.ts). Saving the lines is @fwos/data
 * importBankStatementMail.
 */
import { readBankStatement, type BankStatement } from './bank-statement';
import { isPasswordError } from './cas-pdf';
import type { PasswordCandidate } from './cas-open';

export type OpenedBankStatement =
  | {
      ok: true;
      stmt: BankStatement;
      /** whose password opened it; null when it needed none */ ownerId: string | null;
    }
  | { ok: false; reason: string };

/**
 * Opens a statement file: first without a password, then with each person's saved passwords in turn. The reason, when it fails, never
 * carries a password.
 */
export async function openBankStatement(
  bytes: Uint8Array,
  candidates: readonly PasswordCandidate[],
  read: (b: Uint8Array, password?: string) => Promise<BankStatement> = readBankStatement,
): Promise<OpenedBankStatement> {
  try {
    return { ok: true, stmt: await read(bytes), ownerId: null };
  } catch (e) {
    if (!isPasswordError(e))
      return {
        ok: false,
        reason: `The file could not be read: ${(e as Error).message}`.slice(0, 200),
      };
  }
  for (const c of candidates)
    for (const p of c.passwords) {
      try {
        return { ok: true, stmt: await read(bytes, p), ownerId: c.ownerId };
      } catch (e) {
        if (!isPasswordError(e))
          return {
            ok: false,
            reason: `The file opened but could not be read: ${(e as Error).message}`.slice(0, 200),
          };
      }
    }
  return {
    ok: false,
    reason:
      'None of the saved passwords opens it. Save the password this bank uses for this person under Settings > Statement passwords; the next scan tries again.',
  };
}

/** A bank account the statement may belong to. */
export interface StatementAccount {
  id: string;
  ownerId: string;
  last4: string | null;
  /** the bank's name as on file ("HDFC Bank", "IDFC First Bank") */
  bank: string;
  currency: string;
  /** the holder's name as on file ("Rachna"), to find on the statement or the mail it came to */
  owner?: string;
  /** closed: a statement goes to it only when no open account fits, and it never learns a number */
  closed?: boolean;
}

/** The part of a sender's domain that names the bank: "alerts@hdfcbank.net" → "hdfcbank", "x@estatement.yesbank.in" → "yesbank". */
export function senderBankWord(address: string): string {
  // "RBL Bank <estatement@rbl.bank.in>" or the bare address
  const bare = /<([^>]+)>/.exec(address)?.[1] ?? address;
  const d = (bare.trim().split('@')[1] ?? '')
    .toLowerCase()
    .replace(/\.(bank\.in|co\.in|net\.in|com|in|net|bank)$/g, '');
  const parts = d.split('.');
  return parts[parts.length - 1] ?? '';
}

/** Does this bank's name fit the sender's word? "HDFC Bank" fits "hdfcbank", "AU Small Finance Bank" fits "aubank". */
export function bankFitsSender(bank: string, word: string): boolean {
  const first =
    bank
      .toLowerCase()
      .split(/[^a-z0-9]+/)
      .filter(Boolean)[0] ?? '';
  return first.length >= 2 && word.startsWith(first);
}

/**
 * The saved passwords in the order to try them on a statement from this sender: first each person's password saved for the sender's
 * bank (and those people first), then everyone's other passwords as before. Nothing is dropped, so a statement still opens when the
 * sender's bank is not recognised. Pure.
 */
export function orderForSender<T extends PasswordCandidate>(
  candidates: readonly T[],
  from: string,
): T[] {
  const word = senderBankWord(from);
  const fits = (c: T) =>
    word ? (c.banks ?? []).filter((b) => bankFitsSender(b.bank, word)).map((b) => b.password) : [];
  return candidates
    .map((c, i) => ({ c, i, first: fits(c) }))
    .sort((a, b) => Number(b.first.length > 0) - Number(a.first.length > 0) || a.i - b.i)
    .map(({ c, first }) => ({
      ...c,
      passwords: [...new Set([...first, ...c.passwords])],
    }));
}

/**
 * The account's last four digits as a bank writes them in the statement's file name, with the rest masked ("..._XX4256.pdf",
 * "Statement of October 2026_xxxxx3193.pdf"); null when the name has none.
 */
export function last4FromFileName(name: string): string | null {
  const m = /(?:[x*]{2,})(\d{4})(?!\d)/i.exec(name);
  return m ? m[1]! : null;
}

/**
 * The visible end of an account number a bank prints masked ("15XXXXXXX258": the last three or four digits), from the whole statement
 * text: the savings or current account's, not a deposit's (lines that name a deposit are passed over). Null when it prints none.
 */
export function maskedAccountTail(text: string): string | null {
  // an account number is 10 to 18 characters long; a customer ID printed masked ("1XXXX256") is shorter and is passed over
  const seen = new Map<string, { len: number; n: number }>();
  const lines = text.split('\n');
  const other = /deposit|\bfd\b|term|loan|customer|card/i;
  for (const [i, line] of lines.entries()) {
    // a line about the account ("15XXXXXXX258 Savings Account INR ..."), or the row under a heading "Account No" (IndusInd prints its
    // summary as a table); never a deposit's, a customer's or a card's
    const underHeading = /account\s*(?:no\b|number)/i.test(lines[i - 1] ?? '');
    if ((!/account|a\/c/i.test(line) && !underHeading) || other.test(line)) continue;
    for (const m of line.matchAll(/\b\d{0,8}[Xx*]{3,}(\d{3,4})\b/g)) {
      if (m[0].length < 10 || m[0].length > 18) continue;
      // a mobile number printed masked ("+91-XXXXXX1454", "Mob. No: XXXXXX1454") is not the account's
      const before = line.slice(Math.max(0, m.index! - 14), m.index);
      if (/\+\s*\d{0,3}[\s-]*$|mob|phone|mobile|contact/i.test(before)) continue;
      const cur = seen.get(m[1]!);
      seen.set(m[1]!, { len: Math.max(cur?.len ?? 0, m[0].length), n: (cur?.n ?? 0) + 1 });
    }
  }
  const best = [...seen.entries()].sort((a, b) => b[1].len - a[1].len || b[1].n - a[1].n)[0];
  return best ? best[0] : null;
}

/** Does a text name this person (the first name, or any word of four letters or more of the name, as a whole word)? */
export function namesPerson(text: string, person: string | undefined): boolean {
  if (!person || !text) return false;
  const words = person
    .toLowerCase()
    .split(/\s+/)
    .filter((w, i) => w.length >= 4 || (i === 0 && w.length >= 3));
  const t = ` ${text.toLowerCase().replace(/[^a-z]+/g, ' ')} `;
  return words.some((w) => t.includes(` ${w} `));
}

/**
 * The one account a statement belongs to, by what the PDF shows first and how it came last: the last four digits it prints; the bank
 * that sent it; the holder's name in its heading; then whose password opened it; and whose mailbox it was sent to (several people's
 * statements often come to one mailbox). The account it lands on must be the holder's: a statement in another family member's name is
 * never put on it. Each narrows the accounts
 * only when it leaves one or more. A statement that prints no account number is placed when the rest leaves exactly one rupee
 * account at the sender's bank. Rupee accounts only (a bank in India sends these). Null with the reason when no single account
 * fits; nothing is then saved.
 */
/**
 * The holder a statement is in the name of: of the family's people, the one whose name comes first in its heading (a joint account
 * prints its first holder first; a minor's account prints the minor before the guardian). Null when it names none of them.
 */
export function firstNamed(header: string, people: readonly string[]): string | null {
  let best: { name: string; at: number } | null = null;
  for (const name of new Set(people.filter(Boolean))) {
    if (!namesPerson(header, name)) continue;
    const words = name
      .split(/\s+/)
      .filter((w) => w.length >= 3)
      .map((w) => w.replace(/[^A-Za-z]/g, ''));
    const at = Math.min(
      ...words.map((w) => {
        const m = new RegExp(`\\b${w}\\b`, 'i').exec(header);
        return m ? m.index : Infinity;
      }),
    );
    if (!best || at < best.at) best = { name, at };
  }
  return best?.name ?? null;
}

export function pickStatementAccount(
  stmt: Pick<BankStatement, 'last4' | 'header'> & {
    /** where last4 came from: the labelled account number (the default), a masked number, or the file's name */
    last4From?: 'label' | 'masked' | 'file';
  },
  ownerId: string | null,
  fromAddress: string,
  accounts: readonly StatementAccount[],
  /** the mail's recipients (To, Delivered-To, a forward's To line), to tell whose mailbox it came to */
  to = '',
):
  | {
      ok: true;
      account: StatementAccount;
      /** the account had no number on record: these are its last four digits, from the statement, to keep */
      learnLast4?: string;
    }
  | { ok: false; reason: string } {
  const word = senderBankWord(fromAddress);
  const narrow = (xs: StatementAccount[], keep: (a: StatementAccount) => boolean) => {
    const k = xs.filter(keep);
    return k.length ? k : xs;
  };
  let fit = accounts.filter((a) => a.currency === 'INR');
  if (stmt.last4) {
    // a masked number may show only its last three digits: they match the end of the last four on record
    let exact = fit.filter(
      (a) =>
        !!a.last4 &&
        (a.last4 === stmt.last4 || (stmt.last4!.length === 3 && a.last4.endsWith(stmt.last4!))),
    );
    // the same digits at another bank are not this statement's account: when the sender's bank holds accounts on record, only its
    // own are candidates
    if (word && fit.some((a) => bankFitsSender(a.bank, word)))
      exact = exact.filter((a) => bankFitsSender(a.bank, word));
    if (exact.length === 0) {
      // the account may be on record without its number yet: one at the sender's bank, with no number, held by the person the
      // statement names
      const holder = stmt.header
        ? firstNamed(
            stmt.header,
            accounts.map((a) => a.owner ?? ''),
          )
        : null;
      // only a number the statement labels as the account's is learned (never a file name's or a masked one, which may be a customer
      // ID or a code), and only onto an open account
      const open =
        word && (stmt.last4From ?? 'label') === 'label'
          ? fit.filter(
              (a) =>
                !a.last4 &&
                !a.closed &&
                bankFitsSender(a.bank, word) &&
                !!holder &&
                a.owner === holder,
            )
          : [];
      if (open.length === 1) return { ok: true, account: open[0]!, learnLast4: stmt.last4 };
    }
    fit = exact;
    if (fit.length === 0)
      return {
        ok: false,
        reason: `No account ending ${stmt.last4} is on record: add its last four digits to the account (Accounts), and the next scan reads it.`,
      };
  } else {
    // no account number: only the accounts at the sender's bank are candidates
    fit = word ? fit.filter((a) => bankFitsSender(a.bank, word)) : [];
    if (fit.length === 0)
      return {
        ok: false,
        reason:
          'The statement does not print its account number, and no account at the sender’s bank is on record.',
      };
  }
  // the PDF decides, in this order: the number it prints (above), the bank that sent it, the holder's name it prints; only then whose
  // password opened it and whose mailbox it came to (several people's statements often come to one mailbox)
  if (fit.length > 1 && word) fit = narrow(fit, (a) => bankFitsSender(a.bank, word));
  if (fit.length > 1) fit = narrow(fit, (a) => !a.closed);
  if (fit.length > 1 && stmt.header) fit = narrow(fit, (a) => namesPerson(stmt.header!, a.owner));
  if (fit.length > 1 && ownerId) fit = narrow(fit, (a) => a.ownerId === ownerId);
  if (fit.length > 1 && to) fit = narrow(fit, (a) => namesPerson(to, a.owner));
  if (fit.length === 1) {
    // the name it is in must be the account's holder: a statement that names one other person of the family is never put on this
    // account (the same last four digits at two banks, or an account whose number is not on record yet)
    const chosen = fit[0]!;
    const holder = stmt.header
      ? firstNamed(
          stmt.header,
          accounts.map((a) => a.owner ?? ''),
        )
      : null;
    if (holder && chosen.owner && holder !== chosen.owner)
      return {
        ok: false,
        reason: `The statement is in ${holder}'s name, but the account ending ${chosen.last4 ?? '?'} on record is ${chosen.owner}'s: add ${holder}'s account (with its last four digits) on the Accounts page, and the next scan reads it.`,
      };
    return { ok: true, account: chosen };
  }
  return fit.length === 1
    ? { ok: true, account: fit[0]! }
    : {
        ok: false,
        reason: stmt.last4
          ? `${fit.length} accounts end ${stmt.last4} and the statement does not say which one it is.`
          : `${fit.length} accounts at this bank could be it and the statement prints no account number.`,
      };
}
