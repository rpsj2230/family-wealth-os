// Shared by build.mjs and leak-check.mjs.
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { NAMES } from './config.mjs';

export const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '../..');

const esc = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** `repl` written in the case of `found`: RUPASH → RUSTAM, Rupash → Rustam, rupash → rustam; any other mix → as written. */
export function caseLike(found, repl) {
  if (found === found.toUpperCase()) return repl.toUpperCase();
  if (found === found.toLowerCase()) return repl.toLowerCase();
  if (found[0] === found[0].toUpperCase() && found.slice(1) === found.slice(1).toLowerCase())
    return repl[0].toUpperCase() + repl.slice(1).toLowerCase();
  return repl;
}

/**
 * The names as regular expressions. One expression covers the names matched anywhere in the text, longest first. Each whole-word
 * name gets three: Capitalised (also at a camelCase join, "heldByAtul"), UPPER and lower case.
 */
export function namePatterns(names = NAMES) {
  const to = new Map(names.map(([from, repl]) => [from.toLowerCase(), repl]));
  const anywhere = names
    .filter((n) => n[2] !== 'word')
    .map((n) => n[0])
    .sort((a, b) => b.length - a.length);
  const list = [];
  if (anywhere.length) list.push(new RegExp(anywhere.map(esc).join('|'), 'gi'));
  for (const [from] of names.filter((n) => n[2] === 'word')) {
    const cap = from[0].toUpperCase() + from.slice(1).toLowerCase();
    list.push(new RegExp(`(?<![A-Z])${esc(cap)}(?![a-z])`, 'g'));
    list.push(new RegExp(`(?<![A-Za-z])${esc(from.toUpperCase())}(?![A-Za-z])`, 'g'));
    list.push(new RegExp(`(?<![A-Za-z])${esc(from.toLowerCase())}(?![A-Za-z])`, 'g'));
  }
  return { list, to };
}

/** Swaps every name in `text` for its invented one, in the found text's case. */
export function swapNames(text, patterns = namePatterns()) {
  let n = 0;
  let out = text;
  for (const re of patterns.list) {
    out = out.replace(re, (found) => {
      n += 1;
      return caseLike(found, patterns.to.get(found.toLowerCase()));
    });
  }
  return { text: out, count: n };
}

/** A file is text when its first 8 KB hold no zero byte. */
export const isText = (buf) => !buf.subarray(0, 8192).includes(0);

/** Every file under `dir`, as paths relative to it, with "/" separators. */
export function walk(dir, base = dir, acc = []) {
  for (const e of fs.readdirSync(dir, { withFileTypes: true })) {
    const p = path.join(dir, e.name);
    if (e.isDirectory()) walk(p, base, acc);
    else if (e.isFile()) acc.push(path.relative(base, p).split(path.sep).join('/'));
  }
  return acc;
}

/** The files git tracks on the checked-out commit: path and mode (100644, 100755 or 120000). */
export function trackedFiles() {
  const raw = execFileSync('git', ['ls-files', '-s', '-z'], { cwd: ROOT, maxBuffer: 64 << 20 });
  return raw
    .toString('utf8')
    .split('\0')
    .filter(Boolean)
    .map((line) => {
      const [meta, file] = line.split('\t');
      return { file, mode: meta.split(' ')[0] };
    });
}
