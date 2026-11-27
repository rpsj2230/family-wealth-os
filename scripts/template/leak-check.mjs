#!/usr/bin/env node
/* eslint-disable no-console -- a command-line tool: its output is the point */
// Refuses a template that still holds something private: node scripts/template/leak-check.mjs <template-dir>
// It prints only the file and the kind of finding, never the text found, so the log of a public repository stays clean.
// Exit 0: nothing found. Exit 1: findings (the sync stops and nothing is published).
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { HASHED_WORDS } from './config.mjs';
import { isText, namePatterns, walk } from './lib.mjs';

/** Text of this household's accounts that must never reach the template (the build swaps them for placeholders). */
const PRIVATE_TEXT = ['imrrsvpqdazjojeescwl', 'indevs', 'rpsj2230', 'family-wealth-os-nine'];

/** Shapes of keys and personal details. `allow` lets through the invented values tests use. */
const SHAPES = [
  { kind: 'a Supabase key', re: /sb_(?:publishable|secret)_[A-Za-z0-9_-]{8,}/g },
  {
    kind: 'a signed token (JWT)',
    re: /eyJ[A-Za-z0-9_-]{8,}\.eyJ[A-Za-z0-9_-]{8,}\.[A-Za-z0-9_-]{8,}/g,
  },
  { kind: 'a GitHub token', re: /\b(?:gh[pousr]_[A-Za-z0-9]{30,}|github_pat_[A-Za-z0-9_]{30,})/g },
  { kind: 'an age key', re: /AGE-SECRET-KEY-1[0-9A-Z]{20,}|\bage1[0-9a-z]{50,}/g },
  {
    kind: 'an AI service key',
    re: /\b(?:sk-ant-[A-Za-z0-9_-]{20,}|sk-(?:proj-|or-v1-)?[A-Za-z0-9]{32,}|AIza[0-9A-Za-z_-]{35}|gsk_[A-Za-z0-9]{40,}|nvapi-[A-Za-z0-9_-]{40,})/g,
  },
  { kind: 'a Telegram bot token', re: /\b\d{8,10}:AA[A-Za-z0-9_-]{30,}/g },
  { kind: 'a Vercel project or team id', re: /\b(?:prj|team)_[A-Za-z0-9]{20,}/g },
  { kind: 'a Google Sheet address', re: /docs\.google\.com\/spreadsheets\/d\/[A-Za-z0-9_-]{30,}/g },
  { kind: 'a PAN', re: /\b[A-Z]{5}[0-9]{4}[A-Z]\b/g, allow: /^ABCDE1234F$/ },
  {
    kind: 'a personal e-mail address',
    re: /[a-z0-9._%+-]+@(?:gmail|yahoo|hotmail|outlook|icloud|proton)\.(?:com|me)/gi,
    allow: /^(?:some\.?one|so\.me\.one)(?:\+[a-z]+)?@gmail\.com$/i,
  },
];

/** Invented values in tests and examples: runs of x, 0, 1234…, or the words test, example, sample, fake, dummy. */
const INVENTED = /x{6,}|0{8,}|1234567|abcdef|test|example|sample|fake|dummy|placeholder/i;

const sha = (w) => crypto.createHash('sha256').update(w).digest('hex');

export function findings(dir) {
  const hashed = new Set(HASHED_WORDS);
  const names = namePatterns();
  const found = new Map();
  const add = (file, kind) => {
    if (!found.has(file)) found.set(file, new Set());
    found.get(file).add(kind);
  };
  for (const file of walk(dir)) {
    const buf = fs.readFileSync(path.join(dir, file));
    // binary files are read as Latin-1, enough to see plain words inside them
    const text = isText(buf) ? buf.toString('utf8') : buf.toString('latin1');
    const lower = text.toLowerCase();
    if (names.list.some((re) => new RegExp(re.source, re.flags).test(text)))
      add(file, 'a name on the private list');
    if (PRIVATE_TEXT.some((t) => lower.includes(t)))
      add(file, "this household's own address or account");
    for (const w of new Set(lower.match(/[a-z0-9]+/g) ?? []))
      if (hashed.has(sha(w))) add(file, 'a private word');
    for (const s of SHAPES) {
      for (const m of text.matchAll(s.re)) {
        if (s.allow?.test(m[0]) || INVENTED.test(m[0])) continue;
        add(file, s.kind);
        break;
      }
    }
  }
  return found;
}

function main() {
  const dir = process.argv[2];
  if (!dir || !fs.existsSync(dir)) {
    console.error('usage: node scripts/template/leak-check.mjs <template-dir>');
    process.exit(2);
  }
  const found = findings(path.resolve(dir));
  if (!found.size) {
    console.log('Leak check: nothing private found.');
    return;
  }
  console.error(
    `Leak check: ${found.size} file(s) still hold something private. Nothing was published.`,
  );
  for (const [file, kinds] of [...found].sort())
    console.error(`  ${file}: ${[...kinds].join(', ')}`);
  console.error(
    'Fix it on main (or add a rule in scripts/template/config.mjs), then run the sync again.',
  );
  process.exit(1);
}

main();
