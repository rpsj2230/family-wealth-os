'use client';

import { useMemo, useState } from 'react';
import {
  PLACEHOLDERS,
  readWithTemplate,
  templateProblems,
  type AlertTemplate,
  type TemplateFields,
  type TemplateKind,
} from '@fwos/ingest/src/alert-template';
import { Field, Msg, SaveRow, useForm } from '../fields';
import { removeAlertFormat, saveAlertFormat } from './actions';

export interface FormatItem {
  /** the format in force */
  t: AlertTemplate;
  /** the built-in it is, or that your copy takes the place of */
  builtIn: AlertTemplate | null;
  /** your stored row, when you changed or added it */
  rowId: string | null;
  bankLabel: string;
}

const KIND_LABEL: Record<TemplateKind, string> = {
  balance: 'Balance alert',
  payout: 'Deposit paid back',
};

const FIELD_LABEL: Record<keyof TemplateFields, string> = {
  account: 'Account (last 4)',
  deposit: 'Deposit no. (last 4)',
  amount: 'Amount',
  balance: 'Balance',
  date: 'Day',
};

const money = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;

/** What a format reads from an e-mail, as a small table; "not read" when the e-mail is not in that format. */
function ReadOut({ fields }: { fields: TemplateFields | null }) {
  if (!fields) return <p className="fail small">Not read: this e-mail is not in this format.</p>;
  const rows = (Object.keys(FIELD_LABEL) as (keyof TemplateFields)[]).filter(
    (k) => fields[k] !== null,
  );
  return (
    <dl className="afread">
      {rows.map((k) => (
        <div key={k}>
          <dt>{FIELD_LABEL[k]}</dt>
          <dd>
            {k === 'amount' || k === 'balance' ? money(fields[k] as number) : String(fields[k])}
          </dd>
        </div>
      ))}
    </dl>
  );
}

/** The form for one format: its words, a sample e-mail, and what it reads from the sample as you type. */
function Editor({
  item,
  banks,
  onDone,
}: {
  item: FormatItem | null;
  banks: string[];
  onDone?: () => void;
}) {
  const t = item?.t;
  const [kind, setKind] = useState<TemplateKind>(t?.kind ?? 'payout');
  const [template, setTemplate] = useState(t?.template ?? '');
  const [sample, setSample] = useState(t?.sample ?? '');
  const { res, act, pending } = useForm(async (p, f) => {
    const r = await saveAlertFormat(p, f);
    if (r.ok) onDone?.();
    return r;
  });
  const problems = useMemo(
    () => (template.trim() ? templateProblems({ kind, template }) : []),
    [kind, template],
  );
  const read = useMemo(
    () => (template.trim() && sample.trim() ? readWithTemplate(template, sample) : null),
    [template, sample],
  );
  const replaces = item?.t.builtIn ? item.t.id : (item?.t.replaces ?? '');

  return (
    <form action={act} className="afedit" aria-busy={pending}>
      <input type="hidden" name="id" value={item?.rowId ?? ''} />
      <input type="hidden" name="replaces" value={replaces} />
      <div className="formgrid">
        <Field label="Name">
          <input name="name" defaultValue={t?.name ?? ''} required />
        </Field>
        <Field label="Bank" hint="Only e-mails from this bank's own address are read with it.">
          <input
            name="bank"
            list="af-banks"
            defaultValue={t?.bank ?? ''}
            required
            readOnly={!!item?.builtIn}
          />
        </Field>
        <Field label="Kind">
          <select
            name="kind"
            value={kind}
            onChange={(e) => setKind(e.target.value as TemplateKind)}
            disabled={!!item?.builtIn}
          >
            <option value="payout">{KIND_LABEL.payout}</option>
            <option value="balance">{KIND_LABEL.balance}</option>
          </select>
          {item?.builtIn && <input type="hidden" name="kind" value={kind} />}
        </Field>
      </div>
      <datalist id="af-banks">
        {banks.map((b) => (
          <option key={b} value={b} />
        ))}
      </datalist>

      <Field
        label="Format"
        wide
        hint={`The bank's sentence, with ${PLACEHOLDERS.map((p) => `{${p}}`).join(' ')} for the parts that change.`}
      >
        <textarea
          name="template"
          rows={4}
          className="mono"
          spellCheck={false}
          value={template}
          onChange={(e) => setTemplate(e.target.value)}
          required
        />
      </Field>
      <div className="afchips" aria-label="Insert a part">
        {PLACEHOLDERS.map((p) => (
          <button
            type="button"
            key={p}
            className="btn small"
            onClick={() => setTemplate((v) => `${v}{${p}}`)}
          >
            {`{${p}}`}
          </button>
        ))}
      </div>

      <Field
        label="Sample e-mail"
        wide
        hint="Paste a real e-mail from the bank here (you can mask numbers as XX1234). The preview below reads it as you type."
      >
        <textarea
          name="sample"
          rows={6}
          spellCheck={false}
          value={sample}
          onChange={(e) => setSample(e.target.value)}
        />
      </Field>

      <div className="afpreview" aria-live="polite">
        <strong className="small">What this format reads from the sample</strong>
        {problems.length > 0 ? (
          <ul className="fail small">
            {problems.map((p) => (
              <li key={p}>{p}</li>
            ))}
          </ul>
        ) : !sample.trim() ? (
          <p className="muted small">Paste a sample e-mail to see what is read.</p>
        ) : (
          <ReadOut fields={read} />
        )}
      </div>

      <label className="fld tick">
        <span className="tick-row">
          <input type="checkbox" name="enabled" defaultChecked={t?.enabled ?? true} />
          <span className="fld-label">In use</span>
        </span>
        <span className="fld-hint">Switched off, e-mails in this format are not read with it.</span>
      </label>
      <SaveRow label={item ? 'Save format' : 'Add format'} pending={pending} res={res} />
    </form>
  );
}

/** "Put back the built-in" or "Remove": deletes your stored row. */
function RemoveButton({ rowId, label }: { rowId: string; label: string }) {
  const { res, act, pending } = useForm(removeAlertFormat);
  return (
    <form action={act} className="afremove">
      <input type="hidden" name="id" value={rowId} />
      <button className="btn" disabled={pending}>
        {label}
      </button>
      <Msg r={res} pending={pending} />
    </form>
  );
}

function FormatCard({ item, banks }: { item: FormatItem; banks: string[] }) {
  const { t } = item;
  const [open, setOpen] = useState(false);
  const changed = !!item.builtIn && !!item.rowId;
  const read = t.sample ? readWithTemplate(t.template, t.sample) : null;
  return (
    <article className={`card afcard ${t.enabled ? '' : 'off'}`} id={`f-${t.id}`}>
      <header className="afhead">
        <h3>{t.name}</h3>
        <span className="afpills">
          <span className="pill">{KIND_LABEL[t.kind]}</span>
          {!t.enabled && <span className="pill warn">Off</span>}
          {item.builtIn && !changed && <span className="pill">Built in</span>}
          {changed && <span className="pill ok">Changed by you</span>}
          {!item.builtIn && <span className="pill ok">Added by you</span>}
          {t.unverified && !changed && (
            <span
              className="pill warn"
              title="Written from the bank's credit-alert format, not from a real payout e-mail. Paste one into the sample to check it."
            >
              Not checked against a real e-mail
            </span>
          )}
        </span>
      </header>
      <code className="aftpl">{t.template}</code>
      {t.sample && (
        <details className="afsample">
          <summary className="small">Sample e-mail and what is read from it</summary>
          <pre>{t.sample}</pre>
          <ReadOut fields={read} />
        </details>
      )}
      <div className="afactions">
        <button
          type="button"
          className="btn"
          onClick={() => setOpen((o) => !o)}
          aria-expanded={open}
        >
          {open ? 'Close' : 'Change'}
        </button>
        {changed && item.rowId && <RemoveButton rowId={item.rowId} label="Put back the built-in" />}
        {!item.builtIn && item.rowId && <RemoveButton rowId={item.rowId} label="Remove" />}
      </div>
      {open && <Editor item={item} banks={banks} onDone={() => setOpen(false)} />}
    </article>
  );
}

/** Paste any bank e-mail: which format reads it, and what it reads. */
function TryEmail({ items }: { items: FormatItem[] }) {
  const [text, setText] = useState('');
  const hits = useMemo(
    () =>
      text.trim()
        ? items
            .filter((i) => i.t.enabled)
            .map((i) => ({ i, f: readWithTemplate(i.t.template, text) }))
            .filter((x) => x.f !== null)
        : [],
    [text, items],
  );
  return (
    <section className="card form">
      <h3>Try an e-mail</h3>
      <p className="muted small">
        Paste a bank e-mail to see which format reads it and what it reads. Nothing is saved.
      </p>
      <textarea
        rows={5}
        spellCheck={false}
        value={text}
        onChange={(e) => setText(e.target.value)}
        aria-label="Bank e-mail"
        placeholder="Paste the e-mail text here"
      />
      {text.trim() &&
        (hits.length === 0 ? (
          <p className="fail small">
            No format reads it. Add one below for this bank, or change the bank&apos;s format (the
            AI still reads it if a key is switched on).
          </p>
        ) : (
          hits.map(({ i, f }) => (
            <div key={i.t.id} className="afhit">
              <p className="small">
                <strong>{i.t.name}</strong> <span className="muted">({i.bankLabel})</span>
              </p>
              <ReadOut fields={f} />
            </div>
          ))
        ))}
    </section>
  );
}

export function AlertFormats({ items, banks }: { items: FormatItem[]; banks: string[] }) {
  const [adding, setAdding] = useState(false);
  const groups = useMemo(() => {
    const m = new Map<string, FormatItem[]>();
    for (const i of items) (m.get(i.bankLabel) ?? m.set(i.bankLabel, []).get(i.bankLabel)!).push(i);
    return [...m.entries()].sort((a, b) => a[0].localeCompare(b[0]));
  }, [items]);

  return (
    <>
      <TryEmail items={items} />
      <section className="card form">
        <h3>Parts you can use</h3>
        <dl className="afparts small">
          <div>
            <dt>{'{account}'}</dt>
            <dd>
              The account number, masked or not (XX1234, ****1234). The last 4 digits are kept.
            </dd>
          </div>
          <div>
            <dt>{'{deposit}'}</dt>
            <dd>The deposit&apos;s own number, the same way.</dd>
          </div>
          <div>
            <dt>{'{amount}'}</dt>
            <dd>The money moved: for a payout, the money paid back.</dd>
          </div>
          <div>
            <dt>{'{balance}'}</dt>
            <dd>The balance after it.</dd>
          </div>
          <div>
            <dt>{'{date}'}</dt>
            <dd>
              The day, however the bank prints it (01-NOV-2026, 01/11/2026, NOV 01, 2026, 01Nov26),
              a time after it allowed.
            </dd>
          </div>
          <div>
            <dt>{'{skip}'}</dt>
            <dd>Any words in between.</dd>
          </div>
        </dl>
        <p className="muted small">
          Everything else is matched as written, ignoring capitals, spacing and small punctuation,
          so “A/C. No.” also matches “A/C No:”. A payout format needs {'{amount}'} and {'{account}'}{' '}
          or {'{deposit}'}; a balance format needs {'{account}'}, {'{date}'} and {'{balance}'}.
        </p>
        <div className="afactions">
          <button type="button" className="btn primary" onClick={() => setAdding((a) => !a)}>
            {adding ? 'Close' : 'Add a format'}
          </button>
        </div>
        {adding && <Editor item={null} banks={banks} onDone={() => setAdding(false)} />}
      </section>

      {groups.map(([bank, list]) => (
        <section key={bank} className="afbank">
          <h2>{bank}</h2>
          {list.map((i) => (
            <FormatCard key={i.t.id} item={i} banks={banks} />
          ))}
        </section>
      ))}
    </>
  );
}
