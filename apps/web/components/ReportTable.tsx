'use client';

import { dayLabel, formatInr, tableToCsv, type Cell, type Col, type ReportTable } from '@fwos/core';
import { useState } from 'react';
import './reports.css';

const pct = (v: number, d = 2) => `${(v * 100).toFixed(d)}%`;

function show(c: Col, v: Cell): string {
  if (v === null || v === undefined || v === '') return '–';
  switch (c.kind) {
    case 'money':
      return formatInr(Number(v));
    case 'int':
      return Number(v).toLocaleString('en-IN');
    case 'pct':
      return pct(Number(v), 1);
    case 'rate':
      return pct(Number(v));
    case 'date':
      return dayLabel(String(v));
    default:
      return String(v);
  }
}

const numeric = (c: Col) => c.kind !== 'text' && c.kind !== 'date';
const tone = (c: Col, v: Cell) =>
  (c.key === 'gain' || c.key === 'gainPct' || c.key === 'net' || c.key === 'xirr') &&
  typeof v === 'number'
    ? v < 0
      ? 'fail'
      : v > 0
        ? 'gain'
        : ''
    : '';

/** Downloads the table as a CSV file that opens in a spreadsheet. */
export function CsvButton({ table }: { table: ReportTable }) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      className="btn compact"
      onClick={() => {
        const blob = new Blob(['﻿' + tableToCsv(table)], { type: 'text/csv;charset=utf-8' });
        const url = URL.createObjectURL(blob);
        const a = document.createElement('a');
        a.href = url;
        a.download = `${table.id}.csv`;
        a.click();
        URL.revokeObjectURL(url);
        setDone(true);
        setTimeout(() => setDone(false), 2000);
      }}
    >
      {done ? 'Downloaded' : 'Download CSV'}
    </button>
  );
}

/** A report as a sheet: columns aligned, figures in Indian grouping, the grand total in the last row. A click on a heading sorts by it
 * (again: the other way; a third time: the report's own order); the grand total stays last. */
export function ReportSheet({ table }: { table: ReportTable }) {
  const [sort, setSort] = useState<{ key: string; dir: 1 | -1 } | null>(null);
  const col = sort ? table.columns.find((c) => c.key === sort.key) : undefined;
  const rows =
    sort && col
      ? [...table.rows].sort((a, b) => {
          const x = a[col.key] ?? null;
          const y = b[col.key] ?? null;
          if (x === null || x === '') return 1;
          if (y === null || y === '') return -1;
          const d =
            typeof x === 'number' && typeof y === 'number'
              ? x - y
              : String(x).localeCompare(String(y), 'en-IN', { numeric: true });
          return d * sort.dir;
        })
      : table.rows;
  const click = (c: Col) =>
    setSort((s) =>
      !s || s.key !== c.key
        ? { key: c.key, dir: numeric(c) ? -1 : 1 }
        : s.dir === (numeric(c) ? -1 : 1)
          ? { key: c.key, dir: numeric(c) ? 1 : -1 }
          : null,
    );
  return (
    <div className="xlwrap rptwrap">
      <table className="tbl rpt" aria-label={table.title}>
        <thead>
          <tr>
            {table.columns.map((c) => (
              <th
                key={c.key}
                className={numeric(c) ? 'num' : ''}
                scope="col"
                aria-sort={
                  sort?.key === c.key ? (sort.dir === 1 ? 'ascending' : 'descending') : undefined
                }
              >
                <button
                  type="button"
                  className="rpt-sort"
                  onClick={() => click(c)}
                  title={`Sort by ${c.label}`}
                >
                  {c.label}
                  <span aria-hidden="true" className="rpt-arrow">
                    {sort?.key === c.key ? (sort.dir === 1 ? ' ▲' : ' ▼') : ' ⇅'}
                  </span>
                </button>
              </th>
            ))}
          </tr>
        </thead>
        <tbody>
          {rows.length === 0 ? (
            <tr>
              <td colSpan={table.columns.length} className="empty">
                Nothing to show yet.
              </td>
            </tr>
          ) : (
            rows.map((r, i) => (
              <tr key={i}>
                {table.columns.map((c) => (
                  <td
                    key={c.key}
                    className={`${numeric(c) ? 'num' : ''} ${tone(c, r[c.key] ?? null)}`}
                  >
                    {show(c, r[c.key] ?? null)}
                  </td>
                ))}
              </tr>
            ))
          )}
        </tbody>
        {table.total && table.rows.length > 0 && (
          <tfoot>
            <tr>
              {table.columns.map((c) => (
                <th
                  key={c.key}
                  className={`${numeric(c) ? 'num' : ''} ${tone(c, table.total?.[c.key] ?? null)}`}
                  scope="row"
                >
                  {show(c, table.total?.[c.key] ?? null)}
                </th>
              ))}
            </tr>
          </tfoot>
        )}
      </table>
    </div>
  );
}
