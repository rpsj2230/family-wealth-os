import type { FoundStatement, FundMailApplied } from './fund-mail';

/** What the Mutual funds tab of the Monthly update shows after each step. Plain data, safe for the browser. */
export type FundMailState =
  | { stage: 'idle' }
  | { stage: 'error'; message: string }
  | { stage: 'checked'; days: number; statements: FoundStatement[] }
  | { stage: 'applied'; days: number; results: FundMailApplied[] };

/** The Message-IDs ticked on the form: at most 20, each a plausible id. */
export function idsFromForm(f: FormData): string[] {
  return [
    ...new Set(
      f
        .getAll('id')
        .map((x) => String(x))
        .filter((x) => x.length > 0 && x.length <= 300),
    ),
  ].slice(0, 20);
}
