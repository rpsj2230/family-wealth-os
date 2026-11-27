import type { Facet } from './listing';

/** The Accounts filters: kind, NRE/NRO, bank and how it is held to tick; start, maturity and rate as ranges (BankTable rowFacets). */
export const ACCOUNT_FACETS: Facet[] = [
  { key: 'type', label: 'Type', kind: 'choice' },
  { key: 'nr', label: 'NRE / NRO', kind: 'choice' },
  { key: 'bank', label: 'Bank', kind: 'choice' },
  { key: 'held', label: 'Held', kind: 'choice' },
  {
    key: 'maturity',
    label: 'Maturity',
    kind: 'date',
    presets: [
      { label: 'Next 30 days', from: 0, to: 30 },
      { label: 'Next 90 days', from: 0, to: 90 },
      { label: 'Next 12 months', from: 0, to: 365 },
    ],
  },
  {
    key: 'start',
    label: 'Start',
    kind: 'date',
    presets: [
      { label: 'Last 90 days', from: -90, to: 0 },
      { label: 'Last 12 months', from: -365, to: 0 },
    ],
  },
  { key: 'rate', label: 'Rate', kind: 'number', unit: '%' },
];
