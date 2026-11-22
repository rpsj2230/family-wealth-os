/**
 * Reading bank emails. Pure functions only: nothing here touches the network or the database.
 *
 *  1. `parseBankEmail`   rules for the alert formats we have seen (first: HDFC balance alert).
 *  2. `redactForAi`      strips long account numbers before any text is sent to an AI service.
 *  3. `buildAiRequest` / `parseAiResponse`   Groq or Gemini extraction for statements and unfamiliar formats.
 *  4. `matchAccount`     links a reading to one of your accounts by bank and last four digits; never guesses.
 *
 * Trust rules: a reading is only applied automatically when the sender domain belongs to the bank and exactly one
 * account matches. Everything else goes to the review queue. An AI answer is always a suggestion, never applied alone.
 */

import { BUILT_IN_TEMPLATES, readWithTemplate, type AlertTemplate } from './alert-template';

export interface BalanceReading {
  bank: string;
  last4: string | null;
  amount: number;
  currency: string;
  asOf: string; // YYYY-MM-DD
  source: 'rule' | 'ai';
  /** the email's From domain belongs to the bank */
  senderVerified: boolean;
  /** the alert format that read it (Settings > Bank alert formats), when one did */
  templateId?: string;
}

export type EmailOutcome =
  | { kind: 'balance'; reading: BalanceReading }
  | { kind: 'statement'; hint: string }
  | { kind: 'unknown' };

export interface EmailInput {
  from: string;
  subject: string;
  text: string;
  /** names of attachments, so a statement PDF can be spotted */
  attachments?: string[];
  /** date the email was received, used when the text has no usable date */
  receivedOn?: string;
}

const MONTHS: Record<string, number> = {
  jan: 1,
  feb: 2,
  mar: 3,
  apr: 4,
  may: 5,
  jun: 6,
  jul: 7,
  aug: 8,
  sep: 9,
  oct: 10,
  nov: 11,
  dec: 12,
};

/** "25-OCT-26", "25 Oct 2026", "25/10/2026" → "2026-10-25"; null when it is not a real date. */
export function parseBankDate(s: string): string | null {
  const t = s.trim().replace(/[.,]$/, '');
  let m =
    /^(\d{1,2})[-\s/]([A-Za-z]{3,9})[-\s/](\d{2}|\d{4})$/.exec(t) ??
    // written together, as some banks print it: "01Nov26", "01NOV2026"
    /^(\d{1,2})([A-Za-z]{3})(\d{2}|\d{4})$/.exec(t);
  let d: number, mo: number, y: number;
  const us = /^([A-Za-z]{3,9})\s+(\d{1,2}),?\s+(\d{4})$/.exec(t);
  if (us) {
    d = Number(us[2]);
    mo = MONTHS[us[1]!.slice(0, 3).toLowerCase()] ?? 0;
    y = Number(us[3]);
  } else if (m) {
    d = Number(m[1]);
    mo = MONTHS[m[2]!.slice(0, 3).toLowerCase()] ?? 0;
    y = Number(m[3]);
  } else {
    m = /^(\d{1,2})[-/](\d{1,2})[-/](\d{2}|\d{4})$/.exec(t);
    if (!m) return null;
    d = Number(m[1]);
    mo = Number(m[2]);
    y = Number(m[3]);
  }
  if (y < 100) y += 2000;
  if (!(mo >= 1 && mo <= 12) || !(d >= 1 && d <= 31)) return null;
  const dt = new Date(Date.UTC(y, mo - 1, d));
  if (dt.getUTCFullYear() !== y || dt.getUTCMonth() !== mo - 1 || dt.getUTCDate() !== d)
    return null;
  return dt.toISOString().slice(0, 10);
}

/** "10,711.96" or "1,23,456" → number; null if it is not a plain amount. */
export function parseAmount(s: string): number | null {
  const t = s.replace(/[₹\s]|Rs\.?|INR|S\$|SGD/gi, '').replace(/,/g, '');
  if (!/^-?\d+(\.\d+)?$/.test(t)) return null;
  const n = Number(t);
  return Number.isFinite(n) ? n : null;
}

/**
 * Domains banks send alerts and statements from. A bank missing here is never auto-trusted; its mail goes to review. Indian banks are
 * moving to the RBI's reserved ".bank.in" domains (yes.bank.in, rbl.bank.in, ...); both the new and the old domains are listed.
 */
const BANK_DOMAINS: Record<string, string[]> = {
  HDFC: ['hdfcbank.bank.in', 'hdfc.bank.in', 'hdfcbank.net', 'hdfcbank.com'],
  ICICI: ['icici.bank.in', 'icicibank.bank.in', 'icicibank.com'],
  SBI: ['sbi.bank.in', 'sbi.co.in', 'onlinesbi.com'],
  AXIS: ['axisbank.com', 'axis.bank.in'],
  KOTAK: ['kotak.com', 'kotak.bank.in'],
  RBL: ['rbl.bank.in', 'rblbank.com'],
  YES: ['yes.bank.in', 'yesbank.in'],
  IDFC: ['idfcfirst.bank.in', 'idfcfirstbank.com'],
  INDUSIND: ['indusind.bank.in', 'indusind.com'],
  EQUITAS: ['equitas.bank.in', 'equitasbank.com'],
  ESAF: ['esaf.bank.in', 'esafbank.com'],
  JANA: ['jana.bank.in', 'janabank.com'],
  AU: ['au.bank.in', 'aubank.in'],
  DBS: ['dbs.com', 'dbs.com.sg'],
  OCBC: ['ocbc.com'],
  UOB: ['uob.com.sg'],
  SC: ['sc.com'],
};

/** The name a reading carries for a bank key, matched loosely against the bank names on the accounts. */
const BANK_NAMES: Record<string, string> = {
  YES: 'YES Bank',
  RBL: 'RBL Bank',
  EQUITAS: 'Equitas',
  ESAF: 'ESAF',
  JANA: 'Jana',
  IDFC: 'IDFC',
  AU: 'AU Small',
  SC: 'Standard Chartered',
  INDUSIND: 'IndusInd',
};

/** Every domain a bank's alerts and statements may come from, for searching a whole mailbox for them. */
export function bankSenderDomains(): string[] {
  return [...new Set(Object.values(BANK_DOMAINS).flat())];
}

/**
 * What to search a whole mailbox for to find every bank's mail: each listed domain outside ".bank.in", and "bank.in" once (it covers
 * every bank on RBI's reserved domain, listed or not). The server matches From as text, so each hit is checked again with
 * `bankSenderOf` on the address itself.
 */
export function bankSearchTerms(): string[] {
  return ['bank.in', ...bankSenderDomains().filter((d) => !/(^|\.)bank\.in$/.test(d))];
}

/**
 * The bank a message comes from, judged on the sender's ADDRESS only (never the display name, which anyone can write): its key, or null
 * for anyone else. A Gmail-forwarded copy keeps the bank's address, so it counts; a "Fwd:" written by a person does not.
 */
export function bankSenderOf(address: string): string | null {
  const m = /@([a-z0-9.-]+)$/i.exec(address.trim());
  return m ? bankForDomain(m[1]!) : null;
}

/**
 * Which bank a sender domain belongs to, or null. A bank in the list above gets its key; any other sender under ".bank.in" is a bank
 * too: RBI reserves that domain for banks (registered only through IDRBT, and every bank was told to move to it by 31 Oct 2025), so
 * its name is taken as the bank's key ("alerts.federalbank.bank.in" → "FEDERALBANK").
 */
export function bankForDomain(domain: string): string | null {
  const d0 = domain.toLowerCase();
  for (const [bank, domains] of Object.entries(BANK_DOMAINS))
    if (domains.some((d) => d0 === d || d0.endsWith(`.${d}`))) return bank;
  const m = /(?:^|\.)([a-z0-9-]+)\.bank\.in$/.exec(d0);
  return m ? m[1]!.replace(/-/g, '').toUpperCase() : null;
}

/** The name a reading carries for a bank key: the known full name, else the key itself. */
export const bankDisplayName = (key: string): string => BANK_NAMES[key] ?? key;

/** Short names banks go by, written the way `bankCore` writes the full name. */
const BANK_ALIASES: Record<string, string> = {
  sbi: 'stateofindia',
  bob: 'ofbaroda',
  baroda: 'ofbaroda',
  pnb: 'punjabnational',
  boi: 'ofindia',
  iob: 'indianoverseas',
  ubi: 'unionofindia',
  cbi: 'centralofindia',
  bom: 'ofmaharashtra',
  sib: 'southindian',
  kvb: 'karurvysya',
  cub: 'cityunion',
  dbs: 'dbs',
  sc: 'standardchartered',
  kotakmahindra: 'kotak',
  idfcfirst: 'idfc',
  indusind: 'indusind',
};

/**
 * A bank's name reduced to what tells it apart: lower case, letters and digits only, without "bank", "ltd", "limited", "small finance",
 * "the", and a known short name turned into the full one ("SBI" → "stateofindia", "Kotak Mahindra Bank" → "kotak").
 */
const bankCore = (s: string) => {
  const c = s
    .toLowerCase()
    .replace(/&/g, 'and')
    .replace(/[^a-z0-9]/g, '')
    .replace(/^the/, '')
    .replace(/smallfinance|limited|ltd|bank/g, '');
  return BANK_ALIASES[c] ?? c;
};

/**
 * Whether two names are the same bank, however each is written: "FEDERALBANK" and "Federal Bank", "ICICI" and "ICICI Bank Ltd",
 * "BANKOFBARODA" and "Bank of Baroda", "SBI" and "State Bank of India". The names must agree once reduced: "Bank of India" is not
 * "Central Bank of India", and "Indian Bank" is not "Indian Overseas Bank".
 */
export function bankNamesMatch(a: string, b: string): boolean {
  const x = bankCore(a);
  const y = bankCore(b);
  return !!x && x === y;
}

/**
 * The account and day of a movement alert that gives no balance ("Rs.2500.00 debited from a/c **1234 on 30-10-26 to VPA …"): read
 * only from a bank's own address, by rule, never by the AI. The reading's amount is 0 (there is no balance); it is used to find the
 * account, the movement itself comes from alertMovement. Null when the sender is not a known bank or no account number is printed.
 */
export function movementAlertAccount(e: EmailInput): BalanceReading | null {
  const bank = bankForDomain(senderDomain(e.from));
  if (!bank) return null;
  const text = e.text.replace(/\s+/g, ' ');
  const acct =
    /\b(?:a\/c|acct|account)(?:\s*(?:no\.?|number|ending(?:\s+with)?))?\s*[:#]?\s*(?:\d{0,6}[Xx*]+)?(\d{3,6})\b/i.exec(
      text,
    );
  if (!acct) return null;
  const on = /\bon\s+(\d{1,2}[-/\s](?:[A-Za-z]{3,9}|\d{1,2})[-/\s]\d{2,4})\b/i.exec(text);
  const asOf = (on && parseBankDate(on[1]!)) || e.receivedOn || null;
  if (!asOf) return null;
  return {
    bank: BANK_NAMES[bank] ?? bank,
    last4: acct[1]!.slice(-4),
    amount: 0,
    currency: bank === 'DBS' || bank === 'OCBC' || bank === 'UOB' ? 'SGD' : 'INR',
    asOf,
    source: 'rule',
    senderVerified: true,
  };
}

/** True when the sender domain belongs to the bank named in the reading (loose name match). */
export function senderMatchesBank(domain: string, bankName: string): boolean {
  const b = bankForDomain(domain);
  if (!b) return false;
  const n = bankName.toLowerCase();
  // a two-letter key (AU, SC) is too short to find inside a name; its full name is used instead
  return (
    (b.length > 2 && n.includes(b.toLowerCase())) ||
    (BANK_NAMES[b] !== undefined && n.includes(BANK_NAMES[b]!.toLowerCase())) ||
    (b === 'AU' && /\bau\b/.test(n)) ||
    bankNamesMatch(bankDisplayName(b), bankName)
  );
}

export function senderDomain(from: string): string {
  const m = /<([^>]+)>/.exec(from);
  const addr = (m ? m[1]! : from).trim().toLowerCase();
  return addr.split('@')[1] ?? '';
}

/** Whether a template is for this sender's bank (its key, or its name however written). */
export function templateForBank(templateBank: string, senderBank: string | null): boolean {
  if (!senderBank) return false;
  return (
    templateBank.toUpperCase() === senderBank ||
    bankNamesMatch(templateBank, bankDisplayName(senderBank)) ||
    bankNamesMatch(templateBank, senderBank)
  );
}

/**
 * A balance from the bank's own alert, read with the alert formats in force (Settings > Bank alert formats; the built-ins when none
 * are given). A format is used only for e-mails from its own bank's address (also inside a forward of it); anything else goes to the
 * AI reader, so a format never guesses.
 */
export function parseBankEmail(
  e: EmailInput,
  templates: AlertTemplate[] = BUILT_IN_TEMPLATES,
): EmailOutcome {
  const domain = senderDomain(e.from);
  const text = e.text.replace(/\s+/g, ' ');
  const sender = bankForDomain(domain);

  for (const t of templates) {
    if (!t.enabled || t.kind !== 'balance') continue;
    // HDFC's balance alert is read from any sender and trusted only from HDFC's own address (as it always was)
    const own = templateForBank(t.bank, sender);
    if (!own && !t.anySender) continue;
    const f = readWithTemplate(t.template, text);
    // a format without {date} (IndusInd's balance e-mail prints none) takes the day the e-mail arrived
    const date = f?.date ?? (/\{date\}/i.test(t.template) ? null : e.receivedOn || null);
    if (!f || f.account === null || f.balance === null || !date) continue;
    return {
      kind: 'balance',
      reading: {
        bank: bankDisplayName(own && sender ? sender : t.bank),
        last4: f.account,
        amount: f.balance,
        currency: 'INR',
        asOf: date,
        source: 'rule',
        senderVerified: own,
        templateId: t.id,
      },
    };
  }

  const pdfs = (e.attachments ?? []).filter((a) => /\.pdf$/i.test(a));
  if (pdfs.length > 0 && /statement|e-?statement|account summary/i.test(`${e.subject} ${text}`))
    return { kind: 'statement', hint: pdfs[0]! };
  return { kind: 'unknown' };
}

/**
 * Whether an email in a format the rules do not know still looks like a balance alert: it talks about a balance or an available amount
 * and carries a number. Only such emails are shown to the AI reader (offers and newsletters are not).
 */
export function mentionsBalance(subject: string, text: string): boolean {
  const t = `${subject} ${text}`;
  return (
    /\b(?:available |closing |current |ledger |account |a\/c )?bal(?:ance)?\b/i.test(t) &&
    /\d[\d,]*(?:\.\d+)?/.test(t)
  );
}

/** Remove anything an AI service does not need: long digit runs (account/card numbers), emails, PAN-like codes. */
export function redactForAi(s: string): string {
  return s
    .replace(/\b[A-Z]{5}\d{4}[A-Z]\b/g, '[PAN]')
    .replace(/[\w.+-]+@[\w-]+(\.[\w-]+)+/g, '[email]')
    .replace(/\b\d{9,}\b/g, (m) => `[number …${m.slice(-4)}]`)
    .replace(/\b(?:\d[ -]?){12,}\d\b/g, '[number]');
}

export type AiProvider = 'anthropic' | 'groq' | 'gemini' | 'openrouter' | 'nvidia';

/** NVIDIA's hosted models (build.nvidia.com): an OpenAI-style API with a free developer allowance; keys start with nvapi-. */
export const NVIDIA_API = 'https://integrate.api.nvidia.com/v1';
export const NVIDIA_MODEL = 'meta/llama-3.3-70b-instruct';

/** The Claude model used for readings: the cheapest current one is plenty for reading a page or an alert (Anthropic Messages API). */
export const ANTHROPIC_MODEL = 'claude-haiku-5-5';
export const ANTHROPIC_VERSION = '2023-06-01';

const PROMPT = `You read bank emails and statements. Return ONLY JSON of the form
{"readings":[{"bank":"<bank name>","last4":"<last 4 digits of the account or null>","amount":<closing or available balance as a number>,"currency":"INR|SGD|USD","asOf":"YYYY-MM-DD"}]}.
Use the balance on the statement date (closing balance), not totals of credits or debits. If there is no balance, return {"readings":[]}.
Never invent values. Numbers only, no thousands separators.`;

export type AiHttp = {
  url: string;
  init: { method: 'POST'; headers: Record<string, string>; body: string };
};

export function buildAiRequest(
  provider: AiProvider,
  apiKey: string,
  text: string,
  model?: string,
): AiHttp {
  return buildAiChat(provider, apiKey, PROMPT, redactForAi(text).slice(0, 24_000), model);
}

/** One system instruction and one user text, in the shape each provider expects. Used for every AI reading task. */
export function buildAiChat(
  provider: AiProvider,
  apiKey: string,
  system: string,
  body: string,
  model?: string,
): AiHttp {
  if (provider === 'anthropic')
    return {
      url: 'https://api.anthropic.com/v1/messages',
      init: {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          'x-api-key': apiKey,
          'anthropic-version': ANTHROPIC_VERSION,
        },
        // no temperature (current Claude models fix it); low effort keeps the reading quick and cheap; JSON is asked for in words and
        // checked on arrival, like the other providers. max_tokens leaves room for the answer and any brief thinking.
        body: JSON.stringify({
          model: model ?? ANTHROPIC_MODEL,
          max_tokens: 8000,
          output_config: { effort: 'low' },
          // the instructions are marked for prompt caching: a request whose start is the same as a recent one (the banks of one rates run, the
          // emails of one inbox run) pays the much lower cached rate for it. Below the service's minimum size it simply is not cached.
          system: [
            {
              type: 'text',
              text: `${system}\nReply with one JSON object only: no commentary, no code fence.`,
              cache_control: { type: 'ephemeral' },
            },
          ],
          messages: [{ role: 'user', content: body }],
        }),
      },
    };
  if (provider === 'openrouter')
    return {
      url: 'https://openrouter.ai/api/v1/chat/completions',
      init: {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          authorization: `Bearer ${apiKey}`,
          'x-title': 'Family Wealth OS',
        },
        body: JSON.stringify({
          model: model ?? 'meta-llama/llama-3.3-70b-instruct:free',
          temperature: 0,
          // not every free model supports a JSON response mode, so JSON is asked for in words and checked on arrival
          messages: [
            {
              role: 'system',
              content: `${system}\nReply with one JSON object only: no commentary, no code fence.`,
            },
            { role: 'user', content: body },
          ],
        }),
      },
    };
  if (provider === 'nvidia')
    return {
      url: `${NVIDIA_API}/chat/completions`,
      init: {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          accept: 'application/json',
          authorization: `Bearer ${apiKey}`,
        },
        body: JSON.stringify({
          model: model ?? NVIDIA_MODEL,
          temperature: 0,
          max_tokens: 4096,
          // not every model there has a JSON response mode, so JSON is asked for in words and checked on arrival (as OpenRouter)
          messages: [
            {
              role: 'system',
              content: `${system}\nReply with one JSON object only: no commentary, no code fence.`,
            },
            { role: 'user', content: body },
          ],
        }),
      },
    };
  if (provider === 'groq')
    return {
      url: 'https://api.groq.com/openai/v1/chat/completions',
      init: {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: model ?? 'llama-3.3-70b-versatile',
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: body },
          ],
        }),
      },
    };
  return {
    url: `https://generativelanguage.googleapis.com/v1beta/models/${model ?? 'gemini-2.0-flash'}:generateContent`,
    init: {
      method: 'POST',
      headers: { 'content-type': 'application/json', 'x-goog-api-key': apiKey },
      body: JSON.stringify({
        systemInstruction: { parts: [{ text: system }] },
        contents: [{ role: 'user', parts: [{ text: body }] }],
        generationConfig: { temperature: 0, responseMimeType: 'application/json' },
      }),
    },
  };
}

/** Pull the model's text out of either provider's response, then validate every field. Bad rows are dropped. */
/** The JSON the model answered with, from either provider's response shape; null when it is not valid JSON. */
export function aiJson(provider: AiProvider, json: unknown): unknown {
  const j = json as Record<string, unknown>;
  let content: string;
  if (provider === 'anthropic') {
    const blocks = j?.content as { type?: string; text?: string }[] | undefined;
    content = (blocks ?? []).map((b) => (b.type === 'text' ? (b.text ?? '') : '')).join('');
  } else if (provider !== 'gemini') {
    const choices = j?.choices as { message?: { content?: string } }[] | undefined;
    content = choices?.[0]?.message?.content ?? '';
  } else {
    const cands = j?.candidates as { content?: { parts?: { text?: string }[] } }[] | undefined;
    content = cands?.[0]?.content?.parts?.map((p) => p.text ?? '').join('') ?? '';
  }
  return parseJsonLoosely(content);
}

/** JSON from a model's text: plain, inside a code fence, or with a sentence before or after it. Null when there is none. */
export function parseJsonLoosely(content: string): unknown {
  // a reasoning model may think aloud first (<think>…</think>): only what follows is the answer
  const t = content
    .replace(/<think>[\s\S]*?<\/think>/gi, '')
    .replace(/^```(?:json)?|```$/g, '')
    .trim();
  try {
    return JSON.parse(t);
  } catch {
    const a = t.indexOf('{');
    const b = t.lastIndexOf('}');
    if (a < 0 || b <= a) return null;
    try {
      return JSON.parse(t.slice(a, b + 1));
    } catch {
      return null;
    }
  }
}

export function parseAiResponse(
  provider: AiProvider,
  json: unknown,
  opts: { today: string },
): BalanceReading[] {
  const parsed = aiJson(provider, json);
  if (parsed === null) return [];
  const rows = (parsed as { readings?: unknown })?.readings;
  if (!Array.isArray(rows)) return [];
  const out: BalanceReading[] = [];
  for (const r of rows as Record<string, unknown>[]) {
    const amount = typeof r.amount === 'number' ? r.amount : parseAmount(String(r.amount ?? ''));
    const asOf = typeof r.asOf === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(r.asOf) ? r.asOf : null;
    const currency = String(r.currency ?? 'INR').toUpperCase();
    const last4 =
      (r.last4 ?? null) === null ? null : String(r.last4).replace(/\D/g, '').slice(-4) || null;
    if (amount === null || !Number.isFinite(amount) || !asOf || asOf > opts.today) continue;
    if (!/^[A-Z]{3}$/.test(currency) || typeof r.bank !== 'string' || !r.bank.trim()) continue;
    out.push({
      bank: r.bank.trim().slice(0, 60),
      last4,
      amount,
      currency,
      asOf,
      source: 'ai',
      senderVerified: false,
    });
  }
  return out;
}

export interface KnownAccount {
  assetId: string;
  institution: string;
  last4: string | null;
  currency: string;
  type: string;
  /** whose account it is: used to find the account a deposit's payout went into */
  ownerId?: string;
}

export type AccountMatch =
  | { status: 'matched'; assetId: string; autoApply: boolean }
  | { status: 'ambiguous'; candidates: string[] }
  | { status: 'none' };

/**
 * Link a reading to one account. Needs the bank name AND the last four digits to agree; a reading without last four
 * digits never matches. `autoApply` is true only when the sender domain belongs to the bank (the runner adds more checks for AI readings).
 */
export function matchAccount(r: BalanceReading, accounts: KnownAccount[]): AccountMatch {
  if (!r.last4) return { status: 'none' };
  const bank = r.bank.toLowerCase();
  const hits = accounts.filter(
    (a) =>
      a.last4 === r.last4 &&
      a.currency === r.currency &&
      (a.type === 'bank_account' || a.type === 'third_party_held') &&
      (a.institution.toLowerCase().includes(bank) ||
        bank.includes(a.institution.toLowerCase()) ||
        bankNamesMatch(a.institution, r.bank)),
  );
  if (hits.length === 1)
    return {
      status: 'matched',
      assetId: hits[0]!.assetId,
      autoApply: r.senderVerified,
    };
  if (hits.length > 1) return { status: 'ambiguous', candidates: hits.map((h) => h.assetId) };
  return { status: 'none' };
}
