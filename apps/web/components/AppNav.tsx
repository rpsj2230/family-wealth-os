'use client';

import Link from '@/components/Link';
import { usePathname } from 'next/navigation';
import { useEffect, useState } from 'react';
import {
  ArrowLeftRight,
  Banknote,
  CalendarCheck,
  ChevronDown,
  ChevronRight,
  Ellipsis,
  HandCoins,
  History,
  Inbox,
  Landmark,
  LayoutDashboard,
  ListChecks,
  LogOut,
  Palmtree,
  PiggyBank,
  Receipt,
  RefreshCw,
  Route,
  Scale,
  Settings,
  ShieldAlert,
  ShieldCheck,
  Table2,
  Target,
  TrendingUp,
  Upload,
  Wallet,
  Wrench,
  type LucideIcon,
} from 'lucide-react';

export interface Item {
  href: string;
  label: string;
  icon: LucideIcon;
  /** a count shown beside it: what is waiting for you there */
  count?: CountKey;
}

/** The counts the layout reads on every page (cheap ones only): balances and statements waiting, tasks due. */
export type CountKey = 'inbox' | 'import' | 'tasks';
export type NavCounts = Partial<Record<CountKey, number>>;

/**
 * The menu's doors. A door with pages opens to list them (the one holding the page you are on is always open); a door with no pages
 * is a plain link. Pages used now and then live behind "More tools" (/more), with the family guide and Settings below.
 */
export interface Door {
  key: string;
  label: string;
  icon: LucideIcon;
  href?: string;
  items?: Item[];
}

export const DOORS: Door[] = [
  { key: 'home', label: 'Home', icon: LayoutDashboard, href: '/' },
  {
    key: 'money',
    label: 'Our money',
    icon: Wallet,
    items: [
      { href: '/accounts', label: 'Accounts', icon: Landmark },
      { href: '/deposits', label: 'Deposits', icon: ShieldCheck },
      { href: '/investments', label: 'Investments', icon: TrendingUp },
      { href: '/others', label: 'Loans, policies, property', icon: HandCoins },
    ],
  },
  {
    key: 'update',
    label: 'Update',
    icon: RefreshCw,
    items: [
      { href: '/monthly', label: 'Monthly update', icon: CalendarCheck },
      { href: '/inbox', label: 'Bank e-mails', icon: Inbox, count: 'inbox' },
      { href: '/import', label: 'Import files', icon: Upload, count: 'import' },
    ],
  },
  {
    key: 'went',
    label: 'Where money went',
    icon: History,
    items: [
      { href: '/reconcile', label: 'Explain movements', icon: Scale },
      { href: '/transactions', label: 'Transactions', icon: ArrowLeftRight },
      { href: '/trail', label: 'Money trail', icon: Route },
      { href: '/earned-saved', label: 'Earned and saved', icon: PiggyBank },
    ],
  },
  {
    key: 'plan',
    label: 'Plan',
    icon: Target,
    items: [
      { href: '/raise', label: 'I need money', icon: Banknote },
      { href: '/new-money', label: 'Invest new money', icon: Wallet },
      { href: '/goals', label: 'Goals', icon: Target },
      { href: '/tasks', label: 'Tasks and reminders', icon: ListChecks, count: 'tasks' },
      { href: '/retire', label: 'Can I retire now?', icon: Palmtree },
      { href: '/tax', label: 'Tax', icon: Receipt },
    ],
  },
  { key: 'reports', label: 'Reports', icon: Table2, href: '/reports' },
];

/** Below a line: the rarely used pages, the family guide, and settings. */
export const FOOTER: Item[] = [
  { href: '/more', label: 'More tools', icon: Wrench },
  { href: '/emergency', label: 'Family emergency guide', icon: ShieldAlert },
  { href: '/settings', label: 'Settings', icon: Settings },
];

/** The same pages as titled groups, for quick find (Ctrl K). */
export const GROUPS: { title: string; items: Item[] }[] = [
  ...DOORS.map((d) => ({
    title: d.label,
    items: d.items ?? [{ href: d.href!, label: d.label, icon: d.icon }],
  })),
  { title: 'More', items: FOOTER },
];

/** The phone's bottom bar: the doors you use most, then More (everything else). */
const MOBILE: { key: string; href: string; label: string; icon: LucideIcon; doors: string[] }[] = [
  { key: 'home', href: '/', label: 'Home', icon: LayoutDashboard, doors: ['home'] },
  { key: 'money', href: '/accounts', label: 'Our money', icon: Wallet, doors: ['money'] },
  { key: 'update', href: '/monthly', label: 'Update', icon: RefreshCw, doors: ['update'] },
  { key: 'went', href: '/reconcile', label: 'Money went', icon: History, doors: ['went'] },
  { key: 'more', href: '/more', label: 'More', icon: Ellipsis, doors: ['plan', 'reports', 'more'] },
];

const matches = (path: string, href: string) => {
  const route = href.split(/[?#]/)[0]!;
  return route === '/' ? path === '/' : path === route || path.startsWith(`${route}/`);
};

/** The most specific page that matches the path, and the door it belongs to. */
function where(fullPath: string): { href: string | null; door: string | null } {
  // a public sample page (/demo/monthly) sits in the same place as the page it shows
  const path = fullPath.replace(/^\/demo(?=\/)/, '');
  const all: { href: string; door: string }[] = [
    ...DOORS.flatMap((d) =>
      d.items
        ? d.items.map((i) => ({ href: i.href, door: d.key }))
        : [{ href: d.href!, door: d.key }],
    ),
    ...FOOTER.map((i) => ({ href: i.href, door: 'more' })),
  ];
  const hit = all
    .filter((x) => matches(path, x.href))
    .sort((a, b) => b.href.length - a.href.length)[0];
  return { href: hit?.href ?? null, door: hit?.door ?? null };
}

const sum = (items: Item[] | undefined, counts: NavCounts) =>
  (items ?? []).reduce((t, i) => t + (i.count ? (counts[i.count] ?? 0) : 0), 0);

function Count({ n, label }: { n: number; label: string }) {
  if (!n) return null;
  return (
    <span className="navcount" aria-label={`${n} ${label}`}>
      {n > 99 ? '99+' : n}
    </span>
  );
}

const OPEN_KEY = 'fwos-nav-open';

export function Sidebar({
  email,
  signOut,
  counts = {},
}: {
  email: string;
  signOut: () => Promise<void>;
  counts?: NavCounts;
}) {
  const path = usePathname();
  const here = where(path);
  // doors you opened yourself (remembered on this device); the door of the page you are on is always open
  const [opened, setOpened] = useState<string[]>([]);
  useEffect(() => {
    try {
      const saved = JSON.parse(localStorage.getItem(OPEN_KEY) ?? '[]') as unknown;
      if (Array.isArray(saved)) setOpened(saved.filter((x): x is string => typeof x === 'string'));
    } catch {
      // no saved choice: only the current door is open
    }
  }, []);
  const toggle = (key: string) =>
    setOpened((o) => {
      const next = o.includes(key) ? o.filter((k) => k !== key) : [...o, key];
      try {
        localStorage.setItem(OPEN_KEY, JSON.stringify(next));
      } catch {
        // not remembered on this device
      }
      return next;
    });

  return (
    <nav className="sidebar" aria-label="Main">
      <Link href="/" className="brand">
        <img className="logo sm" src="/brand/rp-logo.png" alt="RP" />
        <span>Family Wealth OS</span>
      </Link>
      {DOORS.map((d) => {
        if (!d.items)
          return (
            <Link
              key={d.key}
              href={d.href!}
              className="door"
              aria-current={here.href === d.href ? 'page' : undefined}
            >
              <d.icon aria-hidden />
              <span className="doorlabel">{d.label}</span>
            </Link>
          );
        const current = here.door === d.key;
        const open = current || opened.includes(d.key);
        const waiting = sum(d.items, counts);
        return (
          <div key={d.key} className={`doorgroup${current ? ' current' : ''}`}>
            <button
              type="button"
              className="door"
              aria-expanded={open}
              aria-controls={`door-${d.key}`}
              onClick={() => (current ? undefined : toggle(d.key))}
            >
              <d.icon aria-hidden />
              <span className="doorlabel">{d.label}</span>
              {!open && <Count n={waiting} label="waiting" />}
              {current ? null : open ? (
                <ChevronDown aria-hidden className="chev" />
              ) : (
                <ChevronRight aria-hidden className="chev" />
              )}
            </button>
            {open && (
              <div id={`door-${d.key}`} className="doorpages">
                {d.items.map((i) => (
                  <Link
                    key={i.href}
                    href={i.href}
                    aria-current={here.href === i.href ? 'page' : undefined}
                  >
                    <span className="doorlabel">{i.label}</span>
                    {i.count && <Count n={counts[i.count] ?? 0} label="waiting" />}
                  </Link>
                ))}
              </div>
            )}
          </div>
        );
      })}
      <div className="navsep" role="separator" />
      {FOOTER.map((i) => (
        <Link
          key={i.href}
          href={i.href}
          className="door"
          aria-current={here.href === i.href ? 'page' : undefined}
        >
          <i.icon aria-hidden />
          <span className="doorlabel">{i.label}</span>
        </Link>
      ))}
      <div className="who">
        <div>{email}</div>
        <form action={signOut}>
          <button className="signout" type="submit">
            <LogOut aria-hidden /> Sign out
          </button>
        </form>
      </div>
    </nav>
  );
}

/** On the phone: the pages of the section you are in, as a strip under the top bar (the sidebar shows them on a large screen). */
export function SectionStrip({ counts = {} }: { counts?: NavCounts }) {
  const path = usePathname();
  const here = where(path);
  const door = DOORS.find((d) => d.key === here.door && d.items);
  if (!door?.items) return null;
  return (
    <nav className="sectionstrip" aria-label={`${door.label}: pages`}>
      {door.items.map((i) => (
        <Link key={i.href} href={i.href} aria-current={here.href === i.href ? 'page' : undefined}>
          {i.label}
          {i.count && <Count n={counts[i.count] ?? 0} label="waiting" />}
        </Link>
      ))}
    </nav>
  );
}

export function BottomNav({ counts = {} }: { counts?: NavCounts }) {
  const path = usePathname();
  const here = where(path);
  return (
    <nav className="bottomnav" aria-label="Main (mobile)">
      {MOBILE.map((m) => {
        const current =
          m.key === 'more'
            ? path === '/more' ||
              (here.door !== null && m.doors.includes(here.door)) ||
              (here.door === null && path !== '/' && !path.startsWith('/demo'))
            : here.door !== null && m.doors.includes(here.door);
        const n = DOORS.filter((d) => m.doors.includes(d.key)).reduce(
          (t, d) => t + sum(d.items, counts),
          0,
        );
        return (
          <Link key={m.key} href={m.href} aria-current={current ? 'page' : undefined}>
            <span className="navicon">
              <m.icon aria-hidden />
              {n > 0 && <span className="navdot" aria-label={`${n} waiting`} />}
            </span>
            {m.label}
          </Link>
        );
      })}
    </nav>
  );
}
