/**
 * The "More" screen. On a large screen it is "More tools": the pages used now and then, which are not in the left menu. On the
 * phone it is also the way to the menu's doors that are not in the bottom bar (Plan and Reports), shown first. Kept as data so a
 * new page is one line, and so a test can check that no entry points at a missing page.
 */
import {
  Banknote,
  BellRing,
  Cable,
  ClipboardCheck,
  Coins,
  FileText,
  KeyRound,
  ListChecks,
  ListOrdered,
  Mail,
  Palmtree,
  Percent,
  Receipt,
  Settings,
  Share2,
  ShieldAlert,
  SlidersHorizontal,
  Sprout,
  StickyNote,
  Table2,
  Target,
  TableProperties,
  TrendingUp,
  UserRound,
  Users,
  Wallet,
  Link2,
  BellDot,
  type LucideIcon,
} from 'lucide-react';

export interface MenuItem {
  href: string;
  label: string;
  hint: string;
  icon: LucideIcon;
}

export interface MenuGroup {
  title: string;
  items: MenuItem[];
  /** shown on the phone only: on a large screen the left menu already has these */
  phoneOnly?: boolean;
}

export const MENU: MenuGroup[] = [
  {
    title: 'Household',
    items: [
      {
        href: '/users',
        label: 'Users and admins',
        hint: 'Who can sign in, who is admin, and who gets the daily summary.',
        icon: Users,
      },
    ],
  },
  {
    title: 'Plan',
    phoneOnly: true,
    items: [
      {
        href: '/raise',
        label: 'I need money',
        hint: 'Where an amount can come from, by when, and what it costs.',
        icon: Banknote,
      },
      {
        href: '/new-money',
        label: 'Invest new money',
        hint: 'Where a sum should go, spread to stay inside the insurance limit.',
        icon: Wallet,
      },
      {
        href: '/goals',
        label: 'Goals',
        hint: 'What money is set aside for, and whether it is enough.',
        icon: Target,
      },
      {
        href: '/tasks',
        label: 'Tasks and reminders',
        hint: 'Dated things to do, with reminders.',
        icon: ListChecks,
      },
      {
        href: '/retire',
        label: 'Can I retire now?',
        hint: 'The retirement verdict and the assumptions behind it.',
        icon: Palmtree,
      },
      {
        href: '/tax',
        label: 'Tax',
        hint: 'Each person’s tax so far this year, how to pay less, and refunds to claim.',
        icon: Receipt,
      },
      {
        href: '/reports',
        label: 'Reports',
        hint: 'Sheet-style tables of deposits and funds, to sort, export or print.',
        icon: Table2,
      },
    ],
  },
  {
    title: 'Look deeper',
    items: [
      {
        href: '/growth',
        label: 'Money at work',
        hint: 'Money that is not growing, what would make it grow, and the corpus in 20 years.',
        icon: Sprout,
      },
      {
        href: '/rates',
        label: 'Bank rates',
        hint: 'Savings and deposit rates by bank, where they came from, and how they moved.',
        icon: Percent,
      },
      {
        href: '/investments?tab=match',
        label: 'Match funds to schemes',
        hint: 'Link each fund to its official scheme so its value follows the live price.',
        icon: Link2,
      },
      {
        href: '/investments?tab=update',
        label: 'Update fund units',
        hint: 'Type units and prices from a statement when one has not come in.',
        icon: TrendingUp,
      },
    ],
  },
  {
    title: 'Tax papers',
    items: [
      {
        href: '/tax/filing',
        label: 'Filing papers',
        hint: 'Schedules for your return, 26AS and AIS checks.',
        icon: FileText,
      },
    ],
  },
  {
    title: 'Share',
    items: [
      {
        href: '/share',
        label: 'Share today’s summary',
        hint: 'The daily summary as text for WhatsApp.',
        icon: Share2,
      },
      {
        href: '/settings/notifications/preview',
        label: 'Preview the daily e-mail',
        hint: 'The summary e-mail exactly as it would be sent today.',
        icon: Mail,
      },
    ],
  },
  {
    title: 'Tidy up',
    items: [
      {
        href: '/accounts/edit',
        label: 'Edit many accounts at once',
        hint: 'Tags, NRE/NRO, joint holders, last four digits and deposit terms in one grid.',
        icon: TableProperties,
      },
      {
        href: '/accounts/reorder',
        label: 'Change the order of banks',
        hint: 'The order banks and accounts appear in, as in your sheet.',
        icon: ListOrdered,
      },
      {
        href: '/accounts/tidy-notes',
        label: 'Tidy account notes',
        hint: 'Move bank-level facts (AMB, lounge, debit card) up to the bank note.',
        icon: StickyNote,
      },
    ],
  },
  {
    title: 'Setup',
    items: [
      {
        href: '/settings?tab=setup',
        label: 'Setup checklist',
        hint: 'What is set up and what still needs you.',
        icon: ClipboardCheck,
      },
      {
        href: '/settings?tab=people',
        label: 'People and income',
        hint: 'Dates of birth, PAN last four, income and spending.',
        icon: UserRound,
      },
      {
        href: '/settings?tab=rules',
        label: 'Money rules',
        hint: 'Deposit limits, reminders, estimates, rate and harvest rules.',
        icon: SlidersHorizontal,
      },
      {
        href: '/settings?tab=tax',
        label: 'Tax rules',
        hint: 'Rates and the tax-free allowance for each financial year.',
        icon: Receipt,
      },
      {
        href: '/settings?tab=notifications',
        label: 'Notifications',
        hint: 'Daily summary by e-mail, Telegram or WhatsApp.',
        icon: BellRing,
      },
      {
        href: '/settings?tab=connections',
        label: 'Connections',
        hint: 'AI keys, Gmail label and bank rate pages.',
        icon: Cable,
      },
      {
        href: '/settings/alert-formats',
        label: 'Bank alert formats',
        hint: 'How each bank’s alert e-mails are read.',
        icon: BellDot,
      },
      {
        href: '/settings/statement-passwords',
        label: 'Statement passwords',
        hint: 'Passwords for locked bank statements (saved, never shown).',
        icon: KeyRound,
      },
      {
        href: '/settings?tab=access',
        label: 'Emergency access',
        hint: 'Who can open the handbook, and what it says.',
        icon: ShieldAlert,
      },
      {
        href: '/ai-cost',
        label: 'AI cost',
        hint: 'What the AI has cost so far, by day and by what it did.',
        icon: Coins,
      },
      {
        href: '/settings',
        label: 'All settings',
        hint: 'Every setting in one place.',
        icon: Settings,
      },
    ],
  },
  {
    title: 'Family',
    phoneOnly: true,
    items: [
      {
        href: '/emergency',
        label: 'Family emergency guide',
        hint: 'The printable handbook: what to do, who to call, where things are.',
        icon: ShieldAlert,
      },
    ],
  },
];

/** The page behind a menu address: /settings?tab=tax -> settings, /tax/filing -> tax/filing. */
export const routeOf = (href: string) => href.split(/[?#]/)[0]!.replace(/^\//, '');
