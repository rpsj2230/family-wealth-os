/**
 * The bank-mail job timer (migrations 20261104000100, 20261110000100): the database starts the job that reads bank e-mails every 4
 * hours. Since 20261110000100 it asks the site itself, with a key the database made (nothing to set up); a household without one
 * asks GitHub with a token saved in Settings. What the app may know about it, and the words that say so. Never a token or a key.
 */
import { resetText } from '@fwos/core';

export interface MailJobStatus {
  tokenSaved: boolean;
  tokenSetAt: string | null;
  /** the database's scheduler runs and can call GitHub */
  scheduler: boolean;
  lastStartedAt: string | null;
  lastHow: 'timer' | 'button' | null;
  /** GitHub's answer to the last start: 204 = started */
  answerStatus: number | null;
  answerMessage: string | null;
  /** the last start was sent moments ago and GitHub has not answered yet */
  answerPending: boolean;
  /** the site reads the mail itself (no GitHub, no token needed) */
  viaSite: boolean;
  /** the server-time guard's level (0 normal, 1 alert, 2 slow, 3 stop) and the moment its total starts again; 0 and null when unknown */
  guardStage: number;
  guardUntil: string | null;
}

export const NO_MAIL_JOB: MailJobStatus = {
  tokenSaved: false,
  tokenSetAt: null,
  scheduler: false,
  lastStartedAt: null,
  lastHow: null,
  answerStatus: null,
  answerMessage: null,
  answerPending: false,
  viaSite: false,
  guardStage: 0,
  guardUntil: null,
};

export function toMailJobStatus(row: Record<string, unknown> | null | undefined): MailJobStatus {
  if (!row) return NO_MAIL_JOB;
  const how = row.last_how;
  return {
    tokenSaved: row.token_saved === true,
    tokenSetAt: (row.token_set_at as string | null) ?? null,
    scheduler: row.scheduler === true,
    lastStartedAt: (row.last_started_at as string | null) ?? null,
    lastHow: how === 'timer' || how === 'button' ? how : null,
    answerStatus:
      row.answer_status === null || row.answer_status === undefined
        ? null
        : Number(row.answer_status),
    answerMessage: (row.answer_message as string | null) ?? null,
    answerPending: row.answer_pending === true,
    viaSite: row.via_site === true,
    guardStage: Number.isFinite(Number(row.guard_stage)) ? Number(row.guard_stage) : 0,
    guardUntil: (row.guard_until as string | null) ?? null,
  };
}

/** What a refusal from GitHub means, and what to do about it. */
function refusal(status: number, message: string | null): string {
  if (status === 401)
    return 'GitHub did not accept the token (it may have expired or been deleted). Create a new one and save it here.';
  if (status === 403 || status === 404)
    return 'The token cannot start jobs in this repository. Create it again with access to this repository only and “Actions: Read and write”.';
  return `GitHub answered ${status}${message ? `: ${message}` : ''}.`;
}

export interface MailJobWords {
  tone: 'ok' | 'warn' | 'bad';
  pill: string;
  line: string;
}

/** The state in one pill and one sentence. `now` is passed in so the words can be tested. */
export function mailJobWords(s: MailJobStatus, now: Date = new Date()): MailJobWords {
  if (s.viaSite) return siteWords(s, now);
  if (!s.tokenSaved)
    return {
      tone: 'warn',
      pill: 'Not set up',
      line: 'GitHub’s own schedule runs the job, but GitHub often starts it hours late. Save a token below so it runs every 4 hours on time.',
    };
  if (!s.scheduler)
    return {
      tone: 'bad',
      pill: 'Scheduler missing',
      line: 'A token is saved, but the database’s scheduler is not running, so GitHub’s own schedule still runs the job.',
    };
  const when = s.lastStartedAt ? ago(new Date(s.lastStartedAt), now) : null;
  if (!s.lastStartedAt)
    return {
      tone: 'ok',
      pill: 'On',
      line: 'Saved. The first start is at 20 minutes past the next fourth hour (UTC); press Check bank mail now to try it at once.',
    };
  if (s.answerPending || s.answerStatus === null)
    return {
      tone: 'ok',
      pill: 'On',
      line: `Started ${when}${s.answerPending ? '; waiting for GitHub’s answer' : ''}. The job reads the mail in about a minute.`,
    };
  if (s.answerStatus === 204)
    return {
      tone: 'ok',
      pill: 'On',
      line: `Last started ${when} (${s.lastHow === 'button' ? 'by the button' : 'on schedule'}); GitHub accepted it. Every 4 hours, at 20 past (UTC).`,
    };
  return {
    tone: 'bad',
    pill: 'Failing',
    line: `The last start ${when} was refused. ${refusal(s.answerStatus, s.answerMessage)}`,
  };
}

/** The site reads the mail itself: the database starts it every 4 hours; 202 = the site took the start. */
function siteWords(s: MailJobStatus, now: Date): MailJobWords {
  const when = s.lastStartedAt ? ago(new Date(s.lastStartedAt), now) : null;
  if (!s.scheduler)
    return {
      tone: 'bad',
      pill: 'Scheduler missing',
      line: 'The database’s scheduler is not running, so the mail is read only when you press Check bank mail now.',
    };
  // the server-time guard holds the site's own jobs back: say so before anything else
  const until = s.guardUntil ? resetText(s.guardUntil) : 'the month’s server time starts again';
  if (s.guardStage >= 3)
    return {
      tone: 'warn',
      pill: 'Paused',
      line: `Paused by the server-time guard until ${until}: the site reads no bank e-mails for now${when ? ` (last read ${when})` : ''}. See Server time below.`,
    };
  if (s.guardStage === 2)
    return {
      tone: 'warn',
      pill: 'Slow mode',
      line: `Slowed by the server-time guard until ${until}: the site reads your bank e-mails less often${when ? ` (last read ${when})` : ''}. Check bank mail now still reads them at once.`,
    };
  if (!s.lastStartedAt)
    return {
      tone: 'ok',
      pill: 'On',
      line: 'This site reads your bank e-mails every 4 hours, at 20 past (UTC). Nothing to set up; press Check bank mail now to read them at once.',
    };
  if (s.answerPending || s.answerStatus === null)
    return {
      tone: 'ok',
      pill: 'On',
      line: `Started ${when}. The site reads the mail in about a minute.`,
    };
  if (s.answerStatus === 202)
    return {
      tone: 'ok',
      pill: 'On',
      line: `Last read ${when} (${s.lastHow === 'button' ? 'by the button' : 'on schedule'}). Every 4 hours, at 20 past (UTC), on this site.`,
    };
  return {
    tone: 'bad',
    pill: 'Failing',
    line: `The last start ${when} did not reach the site (it answered ${s.answerStatus}${s.answerMessage ? `: ${s.answerMessage}` : ''}).`,
  };
}

function ago(t: Date, now: Date): string {
  const min = Math.max(0, Math.round((now.getTime() - t.getTime()) / 60_000));
  if (min < 1) return 'just now';
  if (min < 60) return `${min} min ago`;
  const h = Math.round(min / 60);
  if (h < 48) return `${h} hour${h === 1 ? '' : 's'} ago`;
  return `${Math.round(h / 24)} days ago`;
}

/** The answer to "Check bank mail now", in words. */
export function startWords(result: string): { ok: boolean; message: string } {
  switch (result) {
    case 'started':
      return {
        ok: true,
        message:
          'Started. The mail is read in about a minute; new statements show on the Inbox page.',
      };
    case 'too_soon':
      return { ok: false, message: 'It was started less than two minutes ago. Try again shortly.' };
    case 'no_token':
      return {
        ok: false,
        message: 'Save a GitHub token first (Settings → Connections → Bank e-mails on time).',
      };
    case 'no_scheduler':
      return { ok: false, message: 'The database cannot call GitHub here (no scheduler).' };
    case 'paused':
      return {
        ok: false,
        message:
          'Not started: the site’s background work is paused until the month’s server time starts again (Settings → Connections → Server time).',
      };
    default:
      return { ok: false, message: 'That did not work. Try again.' };
  }
}
