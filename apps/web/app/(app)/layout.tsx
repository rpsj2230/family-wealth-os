import Link from '@/components/Link';
import { after } from 'next/server';
import { signOut } from '../login/actions';
import { guardWords } from '@fwos/core';
import { loadAccess, loadGuard } from '@/lib/data';
import { BottomNav, SectionStrip, Sidebar, type NavCounts } from '@/components/AppNav';
import { CommandPalette } from '@/components/CommandPalette';
import { GuardBanner } from '@/components/GuardBanner';
import { NavProgress } from '@/components/NavProgress';

export const dynamic = 'force-dynamic';

/**
 * When this server last told the database that someone from a household is around, by household. The database keeps it at most
 * once an hour, so the call is made at most once every ten minutes from here rather than on every page.
 */
const toldAround = new Map<string, number>();
const TELL_EVERY_MS = 10 * 60_000;

export default async function AppLayout({ children }: { children: React.ReactNode }) {
  const ctx = await loadAccess();
  // lets the handbook know someone from the household is around (at most once an hour); a no-op for viewers
  // after the page has been sent, so it never slows a page down
  if (ctx.role !== 'emergency_viewer' && ctx.householdId) {
    const { supabase, householdId } = ctx;
    const now = Date.now();
    if (now - (toldAround.get(householdId) ?? 0) > TELL_EVERY_MS) {
      toldAround.set(householdId, now);
      after(async () => {
        await supabase.rpc('touch_member_activity', { p_household: householdId });
      });
    }
  }
  if (ctx.role === 'emergency_viewer')
    return (
      <div className="viewer">
        <NavProgress />
        <header className="topbar">
          <Link href="/emergency" className="brand">
            <img className="logo sm" src="/brand/rp-logo.png" alt="RP" />
            <span>Family handbook</span>
          </Link>
          <form action={signOut} style={{ marginLeft: 'auto' }}>
            <button className="btn ghost compact" type="submit">
              Sign out
            </button>
          </form>
        </header>
        <main className="content">{children}</main>
      </div>
    );
  // the menu's counts and the server-time guard's state together; the guard's banner shows at its slow and stop levels only
  const [counts, guard] = await Promise.all([navCounts(ctx), loadGuard().catch(() => null)]);
  const guardBanner = guard ? guardWords(guard).banner : null;
  return (
    <div className="shell">
      <NavProgress />
      <Sidebar email={ctx.email} signOut={signOut} counts={counts} />
      <div>
        <header className="topbar">
          <Link href="/" className="brand">
            <img className="logo sm" src="/brand/rp-logo.png" alt="RP" />
            <span>Family Wealth OS</span>
          </Link>
          <CommandPalette />
        </header>
        <SectionStrip counts={counts} />
        <main className="content">
          {guardBanner && <GuardBanner text={guardBanner} />}
          {children}
        </main>
      </div>
      <BottomNav counts={counts} />
    </div>
  );
}

/**
 * What is waiting for you, for the menu: balances read from bank e-mails awaiting a decision, fund statements awaiting one (not set
 * aside), and tasks due by today. Three small counts, read with the signed-in person's own access; on any failure the menu shows
 * no count rather than a wrong one.
 */
async function navCounts(ctx: Awaited<ReturnType<typeof loadAccess>>): Promise<NavCounts> {
  if (!ctx.householdId) return {};
  const { supabase } = ctx;
  const today = new Date().toISOString().slice(0, 10);
  try {
    const [inbox, cas, tasks] = await Promise.all([
      supabase
        .from('inbox_messages')
        .select('id', { count: 'exact', head: true })
        .eq('outcome', 'needs_review')
        .is('resolved_at', null),
      supabase
        .from('cas_imports')
        .select('id', { count: 'exact', head: true })
        .neq('outcome', 'imported')
        .is('set_aside_at', null),
      supabase
        .from('tasks')
        .select('id', { count: 'exact', head: true })
        .eq('status', 'open')
        .lte('due_on', today),
    ]);
    return {
      ...(inbox.error ? {} : { inbox: inbox.count ?? 0 }),
      ...(cas.error ? {} : { import: cas.count ?? 0 }),
      ...(tasks.error ? {} : { tasks: tasks.count ?? 0 }),
    };
  } catch {
    return {};
  }
}
