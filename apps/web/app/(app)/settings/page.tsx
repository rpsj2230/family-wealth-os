import { pauseActive, singaporeToday } from '@/lib/digest-pause';
import { digestRecipients } from '@/lib/members';
import { loadMembers } from '@/lib/members-data';
import Link from '@/components/Link';
import { Suspense } from 'react';
import {
  addDaysIso,
  alertContactView,
  configFromJson,
  DEFAULT_CONFIG,
  DEFAULT_REMIND_EVERY,
  DEFAULT_REMINDERS,
  DEFAULT_WARN_DAYS,
  DEFAULT_WARN_EVERY,
  fyOf,
  lastChain,
  profileFromJson,
  RULES,
} from '@fwos/core';
import { isAiProvider, isDocKind, type AiProvider } from '@fwos/ingest';
import type { AiKeyRow } from '@/lib/ai-key-view';
import type { TaxRuleRow } from '@fwos/core';
import {
  countFamilyLogins,
  inactivityReady,
  loadAlertLog,
  loadCpuGuard,
  loadInactivityRow,
  loadSettings,
} from '@fwos/data';
import type { InactivityAlertProps } from './InactivityAlertForm';
import type { SupabaseClient } from '@supabase/supabase-js';
import { PageHead } from '@/components/PageHead';
import { loadContext } from '@/lib/data';
import { loadGmailModel } from '@/lib/gmail-statements-data';
import { toMailJobStatus } from '@/lib/mail-job';
import { MailJobCard } from './MailJobCard';
import { ServerTimeCard } from './ServerTimeCard';
import { SiteAddressCard } from './SiteAddressCard';
import { confirmedGroups } from '@/lib/settings-fields';
import { setSetupItemOff } from './actions';
import { SETTINGS_TABS, settingsTabOf, todoByTab } from '@/lib/settings-tabs';
import { loadSheetSyncInfo } from '@/lib/sheet-sync-data';
import { incomeYearValues, tdsValues } from '@/lib/income-settings';
import { loadSetupStatus, setupProgress, sgToday } from '@/lib/setup-status';
import './settings.css';
import type { FlowRow, PersonRow } from './PeopleForms';
import { AnchorRedirect, SettingsNav } from './SettingsNav';
import {
  AccessSection,
  ConnectionsSection,
  NotificationsSection,
  PeopleSection,
  RulesSection,
  SetupSection,
  TaxSection,
  type DeliveryRow,
  type RateSourceRow,
  type TaxYear,
} from './sections';

export const dynamic = 'force-dynamic';
// the AI connection test and the Google Sheet test wait for those services
export const maxDuration = 60;

export default async function SettingsPage({
  searchParams,
}: {
  searchParams: Promise<{ tab?: string }>;
}) {
  const tab = settingsTabOf((await searchParams).tab);
  const { supabase, householdId, role } = await loadContext();
  if (!householdId) return <p>Create your household on the dashboard first.</p>;
  const db = supabase as unknown as SupabaseClient;
  const items = await loadSetupStatus(db);
  const { done, total } = setupProgress(items);
  const meta = SETTINGS_TABS.find((t) => t.key === tab)!;

  return (
    <>
      <PageHead
        title="Settings"
        subtitle="Everything you can change, one section at a time. Numbers that rules or laws can change live here, never in the code."
        pills={[
          done === total
            ? { label: 'Everything set up', tone: 'ok' }
            : { label: `${total - done} setup items open`, tone: 'warn' },
        ]}
      />
      <Suspense fallback={null}>
        <AnchorRedirect />
      </Suspense>
      <div className="setlayout">
        <SettingsNav current={tab} todo={todoByTab(items)} />
        <div className="setmain">
          <h2 className="settitle">{meta.label}</h2>
          {tab === 'setup' && <SetupSection items={items} switchOff={setSetupItemOff} />}
          {tab === 'people' && <PeopleTab db={db} />}
          {tab === 'rules' && <RulesTab db={db} />}
          {tab === 'tax' && <TaxTab db={db} />}
          {tab === 'notifications' && <NotificationsTab db={db} householdId={householdId} />}
          {tab === 'connections' && (
            <ConnectionsTab
              db={db}
              householdId={householdId}
              canEdit={role === 'admin' || role === 'member'}
            />
          )}
          {tab === 'access' && <AccessTab db={db} householdId={householdId} />}
        </div>
      </div>
    </>
  );
}

async function PeopleTab({ db }: { db: SupabaseClient }) {
  const [people, flows, fx] = await Promise.all([
    db
      .from('owners')
      .select(
        'id, display_name, dob, pan_last4, tax_residency, guardian_id, plan_role, is_minor, notes',
      )
      .order('created_at'),
    db
      .from('cashflow_items')
      .select('id, owner_id, kind, label, amount, currency, frequency')
      .order('kind')
      .order('created_at'),
    db
      .from('fx_rates')
      .select('currency, rate_date, inr_per_unit')
      .order('rate_date', { ascending: false })
      .limit(20),
  ]);
  const fxNow: Record<string, number> = { INR: 1 };
  for (const r of fx.data ?? [])
    if (!((r.currency as string) in fxNow)) fxNow[r.currency as string] = Number(r.inr_per_unit);
  const rows: PersonRow[] = (people.data ?? []).map((o) => ({
    id: o.id as string,
    name: o.display_name as string,
    dob: (o.dob as string | null) ?? '',
    panLast4: (o.pan_last4 as string | null) ?? null,
    residency: (o.tax_residency as string | null) ?? '',
    guardian: (o.guardian_id as string | null) ?? '',
    planRole: (o.plan_role as string | null) ?? '',
    isMinor: !!o.is_minor,
    notes: (o.notes as string | null) ?? '',
  }));
  const flowRows: FlowRow[] = (flows.data ?? []).map((f) => ({
    id: f.id as string,
    ownerId: (f.owner_id as string | null) ?? null,
    kind: f.kind as 'income' | 'expense',
    label: f.label as string,
    amount: Number(f.amount),
    currency: f.currency as string,
    frequency: f.frequency as 'monthly' | 'yearly',
  }));
  return <PeopleSection people={rows} flows={flowRows} fxNow={fxNow} />;
}

async function RulesTab({ db }: { db: SupabaseClient }) {
  const r = await db.from('household_config').select('config').maybeSingle();
  const raw = (r.data as { config?: unknown } | null)?.config ?? null;
  const config = configFromJson(raw);
  return <RulesSection config={config} confirmed={confirmedGroups(raw, config)} />;
}

async function TaxTab({ db }: { db: SupabaseClient }) {
  const [settings, custom] = await Promise.all([
    loadSettings(db),
    db.from('tax_rules').select('*'),
  ]);
  const customFy = new Set(((custom.data ?? []) as unknown as TaxRuleRow[]).map((c) => c.fy));
  const currentFy = fyOf(sgToday());
  const years: TaxYear[] = settings.rules.map((r) => ({
    custom: customFy.has(r.fy),
    builtin: RULES.some((b) => b.fy === r.fy),
    current: r.fy === currentFy,
    sources: customFy.has(r.fy) ? [] : r.sources,
    incomeCustom: !!settings.config.incomeTax.years[r.fy],
    income: incomeYearValues(r),
    v: {
      fy: r.fy,
      months: r.equity.holdingMonthsLong,
      stcg: Math.round(r.equity.stcgRate * 1e4) / 100,
      ltcg: Math.round(r.equity.ltcgRate * 1e4) / 100,
      exemption: r.equity.ltcgExemption,
      cess: Math.round(r.cess * 1e4) / 100,
      verified: r.verification === 'primary',
      note: r.notes[0] ?? '',
    },
  }));
  return <TaxSection years={years} currentFy={currentFy} tds={tdsValues(settings.config)} />;
}

async function NotificationsTab({ db, householdId }: { db: SupabaseClient; householdId: string }) {
  const [digest, integ, log, users] = await Promise.all([
    // every column, so the page still reads when the database lacks the newer goals switch
    db.from('digest_settings').select('*').maybeSingle(),
    db.from('integration_settings').select('telegram_set, telegram_chat_ids').maybeSingle(),
    db
      .from('digest_log')
      .select('digest_date, channel, status, recipients, error')
      .order('digest_date', { ascending: false })
      .limit(14),
    // who signs in: the summary always goes to the admins and members (the same list the daily job reads)
    loadMembers(db, householdId).catch(() => null),
  ]);
  const d = digest.data as {
    enabled: boolean;
    extra_recipients: string[];
    include_retirement: boolean;
    include_goals?: boolean | null;
    paused_until?: string | null;
  } | null;
  const today = singaporeToday();
  const longDay = (iso: string) =>
    new Date(`${iso}T00:00:00Z`).toLocaleDateString('en-GB', {
      weekday: 'short',
      day: 'numeric',
      month: 'short',
      year: 'numeric',
      timeZone: 'UTC',
    });
  const t = integ.data as { telegram_set: boolean; telegram_chat_ids: string | null } | null;
  const deliveries: DeliveryRow[] = (log.data ?? []).map((r) => ({
    date: r.digest_date as string,
    channel: (r.channel as string | null) ?? 'email',
    status: r.status as string,
    recipients: Number(r.recipients),
    error: (r.error as string | null) ?? null,
  }));
  return (
    <NotificationsSection
      digest={{
        enabled: d?.enabled ?? false,
        extra: d?.extra_recipients ?? [],
        members: users?.emailsKnown ? digestRecipients(users.rows, []).members : null,
        includeRetirement: d?.include_retirement ?? true,
        includeGoals: d?.include_goals ?? true,
        paused: pauseActive(d?.paused_until, today)
          ? { until: longDay(d!.paused_until!), resumes: longDay(addDaysIso(d!.paused_until!, 1)) }
          : null,
      }}
      telegram={{ isSet: !!t?.telegram_set, chatIds: t?.telegram_chat_ids ?? '' }}
      deliveries={deliveries}
    />
  );
}

async function ConnectionsTab({
  db,
  householdId,
  canEdit,
}: {
  db: SupabaseClient;
  householdId: string;
  canEdit: boolean;
}) {
  const [integ, aiKeys, sources, gsheet, mailJob, siteUrl, guard] = await Promise.all([
    db.from('integration_settings').select('inbox_label').maybeSingle(),
    db
      .from('ai_keys')
      .select(
        'provider, priority, enabled, label, last_ok_at, last_model, last_error_at, last_error_status, last_error, tested_at, test_ok, test_note',
      )
      .order('priority'),
    db.from('rate_sources').select('id, bank, url, kind, last_run_on, last_result').order('bank'),
    loadSheetSyncInfo(db as unknown as Parameters<typeof loadSheetSyncInfo>[0]),
    db.rpc('mail_job_status', { p_household: householdId }),
    // the site's own address, in one place (migration 20261122000100); null before it is applied
    db.rpc('site_url_of', { p_household: householdId }),
    // the server-time guard (migration 20261207000200); null before it is applied
    loadCpuGuard(db),
  ]);
  const gmail = await loadGmailModel(
    db as unknown as Parameters<typeof loadGmailModel>[0],
    null,
    (await loadSettings(db).catch(() => null))?.config.statementMail ??
      DEFAULT_CONFIG.statementMail,
    [],
    new Date().toISOString().slice(0, 10),
  ).catch(() => null);
  const i = integ.data as { inbox_label: string } | null;
  const keys: AiKeyRow[] = ((aiKeys.data ?? []) as unknown as Record<string, unknown>[])
    .filter((r) => isAiProvider(r.provider))
    .map((r) => ({
      provider: r.provider as AiProvider,
      priority: Number(r.priority),
      enabled: !!r.enabled,
      label: (r.label as string | null) ?? null,
      lastOkAt: (r.last_ok_at as string | null) ?? null,
      lastModel: (r.last_model as string | null) ?? null,
      lastErrorAt: (r.last_error_at as string | null) ?? null,
      lastErrorStatus: r.last_error_status === null ? null : Number(r.last_error_status),
      lastError: (r.last_error as string | null) ?? null,
      testedAt: (r.tested_at as string | null) ?? null,
      testOk: (r.test_ok as boolean | null) ?? null,
      testNote: (r.test_note as string | null) ?? null,
    }));
  const rows: RateSourceRow[] = (sources.data ?? []).map((r) => ({
    id: r.id as string,
    bank: r.bank as string,
    url: r.url as string,
    kind: isDocKind(r.kind) ? r.kind : 'both',
    lastRunOn: (r.last_run_on as string | null) ?? null,
    lastResult: (r.last_result as string | null) ?? null,
  }));
  return (
    <>
      <section className="card form" id="statement-passwords">
        <h3>Statement passwords</h3>
        <p className="muted small">
          The password each bank gives each person&apos;s e-mailed statement, one per bank per
          person, so every statement is opened and imported by itself. See at a glance which are
          saved and which are missing.
        </p>
        <div className="saverow">
          <Link className="btn" href="/settings/statement-passwords">
            Open statement passwords
          </Link>
        </div>
      </section>
      <section className="card form" id="alert-formats">
        <h3>Bank alert formats</h3>
        <p className="muted small">
          The formats the inbox reads your bank e-mails with: balances, and deposits paid back. See
          each bank&apos;s, change one when a bank changes its wording, or add one for another bank.
        </p>
        <div className="saverow">
          <Link className="btn" href="/settings/alert-formats">
            Open bank alert formats
          </Link>
        </div>
      </section>
      <ConnectionsSection
        ai={{ keys, label: i?.inbox_label ?? 'FWOS/Inbox' }}
        sources={rows}
        gsheet={gsheet}
        gmail={gmail}
        siteAddress={
          <SiteAddressCard
            current={typeof siteUrl.data === 'string' ? siteUrl.data : null}
            canEdit={canEdit}
          />
        }
        mailJob={
          <MailJobCard
            status={toMailJobStatus(((mailJob.data ?? []) as Record<string, unknown>[])[0] ?? null)}
            canEdit={canEdit}
            repo={
              process.env.VERCEL_GIT_REPO_OWNER && process.env.VERCEL_GIT_REPO_SLUG
                ? `${process.env.VERCEL_GIT_REPO_OWNER}/${process.env.VERCEL_GIT_REPO_SLUG}`
                : 'your-github-name/family-wealth-os'
            }
          />
        }
        serverTime={<ServerTimeCard state={guard} canEdit={canEdit} />}
      />
    </>
  );
}

async function AccessTab({ db, householdId }: { db: SupabaseClient; householdId: string }) {
  const [profile, access, ready, members] = await Promise.all([
    db.from('emergency_profile').select('content').maybeSingle(),
    db.from('emergency_access').select('mode, inactive_days, released').maybeSingle(),
    inactivityReady(db),
    db
      .from('household_members')
      .select('user_id')
      .eq('household_id', householdId)
      .in('role', ['admin', 'member']),
  ]);
  const a = access.data as { mode: string; inactive_days: number; released: boolean } | null;
  const days = a?.inactive_days ?? 30;
  // the newer columns are read only once the database update is there; the WhatsApp keys never leave the server
  const row = ready ? await loadInactivityRow(db, householdId).catch(() => null) : null;
  const log = ready ? await loadAlertLog(db, householdId).catch(() => []) : [];
  const contacts = (row?.contacts ?? []).map(alertContactView);
  const alert: InactivityAlertProps = {
    ready,
    values: {
      warnDays: row?.warnDays ?? DEFAULT_WARN_DAYS,
      alertDays: row?.inactiveDays ?? days,
      warnEveryDays: row?.warnEveryDays ?? DEFAULT_WARN_EVERY,
      reminders: row?.reminders ?? DEFAULT_REMINDERS,
      remindEveryDays: row?.remindEveryDays ?? DEFAULT_REMIND_EVERY,
    },
    contacts,
    familyLogins: await countFamilyLogins(db, householdId),
    members: Math.max(1, (members.data ?? []).length),
    last: lastChain(
      log,
      contacts.map((c) => c.name),
    ),
  };
  return (
    <AccessSection
      profile={profileFromJson((profile.data as { content: unknown } | null)?.content)}
      access={{
        mode: a?.mode === 'inactive' || a?.mode === 'manual' ? a.mode : 'always',
        days,
        released: !!a?.released,
      }}
      alert={alert}
    />
  );
}
