/* eslint-disable no-console */
/**
 * Read-only: an account held in someone else's name (the IDFC account in Atin's name), from its own transaction download (the run's
 * input, STMT_B64 as for Bank statements), against the household's own statement lines. Each line of the download that is the other
 * side of a household line (same amount the other way, within a few days) is paired, with what the household line is called today.
 * The log shows counts and totals only; the line-by-line detail is written to OUT (a file the run keeps for a day as an artifact).
 * Writes nothing to the database.
 */
import { writeFileSync } from 'node:fs';
import { gunzipSync } from 'node:zlib';
import { LINE_CLASS_LABEL, classifyLines } from '@fwos/core';
import {
  classifyContext,
  loadPortfolioData,
  loadSettings,
  loadStatements,
  stmtLinesOf,
} from '@fwos/data';
import { readBankStatement } from '@fwos/ingest';
import { connectDb, householdId, must, need } from './shared';

const DAYS = Number(process.env.MATCH_DAYS || 3);

async function main() {
  const raw = JSON.parse(gunzipSync(Buffer.from(need('STMT_B64'), 'base64')).toString('utf8')) as {
    files: { name: string; text: string }[];
    lookFor?: string[];
  };
  const file = raw.files[0]!;
  const stmt = await readBankStatement(new TextEncoder().encode(file.text));
  const held = stmt.lines.map((l, i) => ({
    i,
    date: l.date,
    amount: (l.credit ?? 0) - (l.debit ?? 0),
    narration: l.narration,
  }));
  const db = connectDb();
  const hh = await householdId(db);
  const loaded = await loadPortfolioData(db, { householdId: hh });
  const { config } = await loadSettings(db, hh);
  const stored = await loadStatements(db, hh);
  const lines = stmtLinesOf(stored.lines, loaded);
  const cls = new Map(
    classifyLines(lines, classifyContext(loaded, config, stored.remittances, stored.rules)).map(
      (c) => [c.id, c],
    ),
  );
  const inst = loaded.institutionName ?? new Map<string, string>();
  const assetOf = new Map(loaded.assetRows.map((a) => [a.id, a]));
  const label = (assetId: string) => {
    const a = assetOf.get(assetId);
    if (!a) return '?';
    const owner = loaded.ownerName.get(a.owner_id) ?? '?';
    return `${inst.get(a.institution_id ?? '') ?? '?'} ${a.account_kind ?? ''} …${a.identifier_last4 ?? '?'} ${owner}`.replace(
      /\s+/g,
      ' ',
    );
  };
  const dayDiff = (a: string, b: string) =>
    Math.abs(Date.parse(`${a}T00:00:00Z`) - Date.parse(`${b}T00:00:00Z`)) / 86_400_000;
  // pair: the household line of the same amount the other way, closest in days; each household line used once
  const used = new Set<string>();
  const pairs: { h: (typeof held)[number]; l: (typeof lines)[number] }[] = [];
  for (const h of [...held].sort((a, b) => Math.abs(b.amount) - Math.abs(a.amount))) {
    const c = lines
      .filter(
        (l) =>
          !used.has(l.id) && Math.abs(l.amount + h.amount) < 0.5 && dayDiff(l.date, h.date) <= DAYS,
      )
      .sort((a, b) => dayDiff(a.date, h.date) - dayDiff(b.date, h.date))[0];
    if (c) {
      used.add(c.id);
      pairs.push({ h, l: c });
    }
  }
  // the household's lines that name the holder (by the words asked for), paired or not
  const words = (raw.lookFor ?? []).map((w) => w.toLowerCase());
  const naming = lines.filter((l) => words.some((w) => l.narration.toLowerCase().includes(w)));
  const pairedIds = new Set(pairs.map((p) => p.l.id));
  const detail = {
    file: { lines: held.length, from: stmt.lines.at(-1)?.date, to: stmt.lines[0]?.date },
    pairs: pairs.map((p) => ({
      date: p.h.date,
      amount: p.h.amount,
      heldNarration: p.h.narration,
      household: { account: label(p.l.assetId), date: p.l.date, narration: p.l.narration },
      cls: LINE_CLASS_LABEL[cls.get(p.l.id)?.cls ?? 'ask_in'],
      reason: cls.get(p.l.id)?.reason ?? '',
      answer: p.l.answer ?? null,
    })),
    namingNotPaired: naming
      .filter((l) => !pairedIds.has(l.id))
      .map((l) => ({
        account: label(l.assetId),
        date: l.date,
        amount: l.amount,
        narration: l.narration,
        cls: LINE_CLASS_LABEL[cls.get(l.id)?.cls ?? 'ask_in'],
        reason: cls.get(l.id)?.reason ?? '',
      })),
    // accounts on file of any kind, by last four digits, for the digits the download pays into
    digits: Object.fromEntries(
      [
        ...new Set(
          held.flatMap((h) => [...h.narration.matchAll(/x{3,}(\d{4})\b/gi)].map((m) => m[1]!)),
        ),
      ].map((d) => [
        d,
        loaded.assetRows
          .filter((a) => a.identifier_last4 === d)
          .map((a) => `${a.type} ${label(a.id)} ${a.status}`),
      ]),
    ),
    heldAssets: loaded.assetRows
      .filter((a) => a.type === 'third_party_held' || a.holder_name)
      .map((a) => ({ id: a.id, type: a.type, label: label(a.id), holder: a.holder_name ?? null })),
  };
  writeFileSync(process.env.OUT || 'held-match.json', JSON.stringify(detail, null, 1));
  const byCls = new Map<string, number>();
  for (const p of detail.pairs) byCls.set(p.cls, (byCls.get(p.cls) ?? 0) + 1);
  console.log(
    `Download: ${held.length} lines. Paired with household lines: ${pairs.length}; household lines naming the holder: ${naming.length}, of them not paired: ${detail.namingNotPaired.length}.`,
  );
  for (const [k, n] of byCls) console.log(`  paired lines called "${k}" today: ${n}`);
  must({ data: 1, error: null }, 'ok');
}

main().catch((e: unknown) => {
  console.error((e as Error).message);
  process.exit(1);
});
