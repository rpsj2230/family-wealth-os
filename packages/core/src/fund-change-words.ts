/**
 * What a fund statement changes (or changed), in plain words for a person who is not an accountant: which funds are new and when
 * they were first bought, which were sold, which have new transactions (with the first few of them), where the units on file are
 * corrected, and which need a decision. The same words for a statement waiting to be applied (its preview) and for one already
 * applied (the change list kept with the import). Pure.
 */
import { inrExact } from './digest-format';
import type { FundChangeItem } from './fund-import-diff';
import { LEDGER_KIND_LABEL } from './ledger-rows';

/** The parts of a change item the words are made from: a preview item and a stored change both have them. */
export type StoryItem = Pick<
  FundChangeItem,
  'ownerId' | 'name' | 'kind' | 'why' | 'units' | 'invested' | 'startedOn' | 'sip' | 'closed'
> & {
  lines: Pick<FundChangeItem['lines'], 'newCount' | 'newLines'>;
  /** a stored change: whether it was applied */
  applied?: boolean;
};

export interface FundStory {
  /** one sentence per fund, in these groups; a group with nothing in it is empty */
  added: string[];
  sold: string[];
  transactions: string[];
  corrected: string[];
  /** SIPs the statement shows as new, changed, started again or stopped, each with the reason */
  sips: string[];
  /** how many of those are stops (the page asks before applying them) */
  sipStops: number;
  review: string[];
  /** funds the statement lists with nothing new */
  unchanged: number;
  /** new transactions over all funds */
  newTransactions: number;
  /** "2 new funds, 1 sold, 5 new transactions in 3 funds", or "Nothing new" */
  headline: string;
}

/** A date as "4 Nov 2026". */
export function storyDate(iso: string): string {
  const d = new Date(`${iso}T00:00:00Z`);
  return Number.isNaN(d.getTime())
    ? iso
    : d.toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'UTC',
      });
}

const units = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

/** The transactions shown with a fund: at most this many, newest last. */
export const STORY_LINES = 3;

/** "SIP instalment of ₹10,000 on 5 Nov 2026" */
export function lineWords(l: { date: string; kind: string; amount: number }): string {
  const label = LEDGER_KIND_LABEL[l.kind] ?? 'Transaction';
  return `${label} of ${inrExact(Math.abs(l.amount))} on ${storyDate(l.date)}`;
}

/**
 * A SIP the statement shows as changed, in words with the reason the importer gives; null when the SIP stays as it is (running as
 * recorded, already stopped, cannot be told, or a verdict declined before).
 */
export function sipWords(sip: StoryItem['sip']): string | null {
  if (!sip) return null;
  const month = (n: number | null) => (n === null ? null : `${inrExact(n)} a month`);
  const from = sip.effectiveOn ? ` from ${storyDate(sip.effectiveOn)}` : '';
  const why = sip.why ? ` Why: ${sip.why}` : '';
  switch (sip.kind) {
    case 'stopped':
      return `SIP${sip.before ? ` of ${month(sip.before)}` : ''} marked as stopped${from}.${why}`;
    case 'changed':
      return `SIP ${month(sip.before) ?? 'on file'} → ${month(sip.after)}${from}.${why}`;
    case 'new':
      return `a SIP of ${month(sip.after)}${from} is recorded.${why}`;
    case 'resumed':
      return `SIP started again: ${month(sip.after)}${from}.${why}`;
    default:
      return null;
  }
}

/** The plain words for a statement's changes. `person` names the owner of an item. */
export function fundChangeStory(
  items: readonly StoryItem[],
  person: (ownerId: string) => string,
): FundStory {
  const s: FundStory = {
    added: [],
    sold: [],
    transactions: [],
    corrected: [],
    sips: [],
    sipStops: 0,
    review: [],
    unchanged: 0,
    newTransactions: 0,
    headline: '',
  };
  const fundsWithLines = new Set<string>();
  for (const i of items) {
    const who = `${i.name} (${person(i.ownerId)})`;
    const lines = [...i.lines.newLines].sort((a, b) => a.date.localeCompare(b.date));
    const shown = lines.slice(-STORY_LINES).map(lineWords);
    const more = i.lines.newCount - shown.length;
    const lineText = shown.length
      ? `: ${shown.join('; ')}${more > 0 ? `; and ${plural(more, 'more')}` : ''}`
      : '';
    if (i.lines.newCount > 0) {
      s.newTransactions += i.lines.newCount;
      fundsWithLines.add(`${i.ownerId}|${i.name}`);
    }
    const sip = sipWords(i.sip);
    if (sip) {
      s.sips.push(`${who}: ${sip}`);
      if (i.sip!.kind === 'stopped') s.sipStops++;
    }
    const unitsMoved =
      !!i.units && i.units.before !== null && Math.abs(i.units.after - i.units.before) > 1e-6;
    switch (i.kind) {
      case 'new': {
        const first = i.startedOn?.after ?? lines[0]?.date ?? null;
        const parts = [
          first ? `first bought on ${storyDate(first)}` : null,
          i.units ? `${units(i.units.after)} units` : null,
          i.invested ? `${inrExact(i.invested.after)} invested` : null,
          i.closed ? 'already sold in full' : null,
        ].filter((x): x is string => x !== null);
        s.added.push(`${who} is new to the app${parts.length ? `: ${parts.join(', ')}` : ''}.`);
        break;
      }
      case 'sold': {
        const sale = lines.filter((l) => l.kind === 'redeem' || l.kind === 'switch_out').at(-1);
        s.sold.push(
          `${who} was sold${sale ? ` on ${storyDate(sale.date)} for ${inrExact(Math.abs(sale.amount))}` : ''}${i.why ? ` (${i.why})` : ''}.`,
        );
        break;
      }
      case 'review':
        s.review.push(`${who}: ${i.why ?? 'needs your decision'}.`);
        break;
      case 'update': {
        if (i.lines.newCount > 0)
          s.transactions.push(`${who}: ${plural(i.lines.newCount, 'new transaction')}${lineText}.`);
        if (unitsMoved)
          s.corrected.push(
            `${who}: units on file ${units(i.units!.before!)} → ${units(i.units!.after)} as the statement shows.`,
          );
        if (i.lines.newCount === 0 && !unitsMoved && !sip) s.unchanged++;
        break;
      }
      default:
        if (!sip) s.unchanged++;
    }
  }
  const parts = [
    s.added.length ? plural(s.added.length, 'new fund') : null,
    s.sold.length ? `${s.sold.length} sold` : null,
    s.newTransactions
      ? `${plural(s.newTransactions, 'new transaction')} in ${plural(fundsWithLines.size, 'fund')}`
      : null,
    s.corrected.length ? plural(s.corrected.length, 'correction') : null,
    s.sips.length ? plural(s.sips.length, 'SIP change') : null,
    s.review.length ? `${s.review.length} to decide` : null,
  ].filter((x): x is string => x !== null);
  s.headline = parts.length ? parts.join(', ') : 'Nothing new';
  return s;
}
