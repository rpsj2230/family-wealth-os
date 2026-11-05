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
  /** the bank it is listed under: yours of that name, else the bank it is written for */
  group?: string;
}

/** One row of the overview: a bank, and whether you hold it. */
export interface BankRow {
  bank: string;
  yours: boolean;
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
  preset,
}: {
  item: FormatItem | null;
  banks: string[];
  onDone?: () => void;
  /** a new format for this bank and kind (from the overview's "Add") */
  preset?: { bank: string; kind: TemplateKind } | undefined;
}) {
  const t = item?.t;
  const [kind, setKind] = useState<TemplateKind>(t?.kind ?? preset?.kind ?? 'payout');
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
          <input
            name="name"
            defaultValue={
              t?.name ?? (preset ? `${preset.bank} ${KIND_LABEL[preset.kind].toLowerCase()}` : '')
            }
            required
          />
        </Field>
        <Field label="Bank" hint="Only e-mails from this bank's own address are read with it.">
          <input
            name="bank"
            list="af-banks"
            defaultValue={t?.bank ?? preset?.bank ?? ''}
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

type Cell = { kind: TemplateKind; list: FormatItem[] };
const KINDS: TemplateKind[] = ['balance', 'payout'];

/** What a format's cell says: in use as built, changed, added, not checked, or off. */
function stateOf(i: FormatItem): { label: string; tone: string } {
  if (!i.t.enabled) return { label: 'Off', tone: 'off' };
  if (!i.builtIn) return { label: 'Added by you', tone: 'ok' };
  if (i.rowId) return { label: 'Changed by you', tone: 'ok' };
  if (i.t.unverified) return { label: 'Not checked', tone: 'warn' };
  return { label: 'Built in', tone: 'ok' };
}

export function AlertFormats({
  items,
  banks,
  rows = [],
}: {
  items: FormatItem[];
  banks: string[];
  /** the overview's rows: your banks in the Accounts page order, then the others a format is written for */
  rows?: BankRow[];
}) {
  const [adding, setAdding] = useState<{ bank: string; kind: TemplateKind } | null | 'blank'>(null);
  const [openBank, setOpenBank] = useState<string | null>(null);
  const groupName = (i: FormatItem) => i.group ?? i.bankLabel;
  const table = useMemo(
    () =>
      (rows.length
        ? rows
        : [...new Set(items.map(groupName))].sort().map((bank) => ({ bank, yours: true }))
      ).map((r) => ({
        ...r,
        cells: KINDS.map((kind): Cell => ({
          kind,
          list: items.filter((i) => groupName(i) === r.bank && i.t.kind === kind),
        })),
      })),
    [items, rows],
  );
  const missing = table
    .filter((r) => r.yours)
    .reduce((n, r) => n + r.cells.filter((c) => c.list.length === 0).length, 0);
  const show = (bank: string) => {
    setOpenBank(bank);
    setTimeout(
      () => document.getElementById(`bank-${bank}`)?.scrollIntoView({ behavior: 'smooth' }),
      30,
    );
  };

  return (
    <>
      <section className="card afgrid" aria-labelledby="af-glance">
        <h3 id="af-glance">At a glance</h3>
        <p className="muted small">
          Your banks in the order of the Accounts page, then the other banks a format is written
          for.{' '}
          {missing > 0
            ? `${missing} format${missing === 1 ? '' : 's'} missing for your banks: `
            : 'Every bank of yours has both formats. '}
          {missing > 0 &&
            'press Add, paste one real e-mail from that bank into the sample, and mark the parts.'}
        </p>
        <div className="tablewrap">
          <table className="tbl af-table" data-testid="af-grid">
            <thead>
              <tr>
                <th scope="col">Bank</th>
                {KINDS.map((k) => (
                  <th key={k} scope="col">
                    {KIND_LABEL[k]}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {table.map((r) => (
                <tr key={r.bank} className={r.yours ? '' : 'af-other'}>
                  <th scope="row">
                    {r.bank}
                    {!r.yours && <span className="muted small"> · not held</span>}
                  </th>
                  {r.cells.map((c) => (
                    <td key={c.kind}>
                      {c.list.length === 0 ? (
                        r.yours ? (
                          <span className="af-cell">
                            <span className="af-state miss">Missing</span>
                            <button
                              type="button"
                              className="af-state af-add"
                              onClick={() => {
                                setAdding({ bank: r.bank, kind: c.kind });
                                setTimeout(
                                  () =>
                                    document
                                      .getElementById('af-add')
                                      ?.scrollIntoView({ behavior: 'smooth' }),
                                  30,
                                );
                              }}
                            >
                              Add
                            </button>
                          </span>
                        ) : (
                          <span className="muted">–</span>
                        )
                      ) : (
                        <span className="af-cell">
                          {[...new Set(c.list.map((i) => stateOf(i).label))].map((label) => {
                            const n = c.list.filter((i) => stateOf(i).label === label);
                            return (
                              <button
                                key={label}
                                type="button"
                                className={`af-state ${stateOf(n[0]!).tone}`}
                                title={n.map((i) => i.t.name).join('\n')}
                                onClick={() => show(r.bank)}
                              >
                                {n.length > 1 ? `${n.length} ${label.toLowerCase()}` : label}
                              </button>
                            );
                          })}
                        </span>
                      )}
                    </td>
                  ))}
                </tr>
              ))}
            </tbody>
          </table>
        </div>
        {adding && (
          <div id="af-add" className="af-addbox form">
            <h4>
              {adding === 'blank'
                ? 'A new format'
                : `New ${KIND_LABEL[adding.kind].toLowerCase()} format for ${adding.bank}`}
            </h4>
            <Editor
              key={adding === 'blank' ? 'blank' : `${adding.bank}|${adding.kind}`}
              item={null}
              banks={banks}
              preset={adding === 'blank' ? undefined : adding}
              onDone={() => setAdding(null)}
            />
            <button type="button" className="btn ghost" onClick={() => setAdding(null)}>
              Close
            </button>
          </div>
        )}
      </section>

      <details className="card afhelp">
        <summary>
          <strong>Try an e-mail, and the parts a format can use</strong>
        </summary>
        <TryEmail items={items} />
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
              a time after it allowed. Leave it out when the bank prints no date: the day the e-mail
              arrived is used.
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
          or {'{deposit}'}; a balance format needs {'{account}'} and {'{balance}'} (and {'{date}'}{' '}
          when the e-mail prints one).
        </p>
        <div className="afactions">
          <button type="button" className="btn" onClick={() => setAdding('blank')}>
            Add a format for another bank
          </button>
        </div>
      </details>

      {table
        .filter((r) => r.cells.some((c) => c.list.length))
        .map((r) => (
          <details
            key={`${r.bank}|${openBank === r.bank}`}
            className="afbank"
            id={`bank-${r.bank}`}
            open={openBank === r.bank}
          >
            <summary>
              <strong>{r.bank}</strong>{' '}
              <span className="muted small">
                {r.cells.reduce((n, c) => n + c.list.length, 0)} format
                {r.cells.reduce((n, c) => n + c.list.length, 0) === 1 ? '' : 's'}
              </span>
            </summary>
            {r.cells
              .flatMap((c) => c.list)
              .map((i) => (
                <FormatCard key={i.t.id} item={i} banks={banks} />
              ))}
          </details>
        ))}
    </>
  );
}
