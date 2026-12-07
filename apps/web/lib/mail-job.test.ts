import { describe, expect, it } from 'vitest';
import { NO_MAIL_JOB, mailJobWords, startWords, toMailJobStatus } from './mail-job';

const now = new Date('2026-11-04T12:00:00Z');
const on = { ...NO_MAIL_JOB, tokenSaved: true, scheduler: true };

describe('the bank-mail job timer in words', () => {
  it('asks for a token until one is saved', () => {
    expect(mailJobWords(NO_MAIL_JOB, now)).toMatchObject({ tone: 'warn', pill: 'Not set up' });
  });
  it('says when the scheduler is missing', () => {
    expect(mailJobWords({ ...on, scheduler: false }, now).tone).toBe('bad');
  });
  it('reads a start GitHub accepted', () => {
    const w = mailJobWords(
      { ...on, lastStartedAt: '2026-11-04T08:20:00Z', lastHow: 'timer', answerStatus: 204 },
      now,
    );
    expect(w).toMatchObject({ tone: 'ok', pill: 'On' });
    expect(w.line).toMatch(/4 hours ago \(on schedule\); GitHub accepted it/);
  });
  it('explains a refused token in plain words', () => {
    const w = mailJobWords(
      {
        ...on,
        lastStartedAt: '2026-11-04T11:58:00Z',
        answerStatus: 401,
        answerMessage: 'Bad credentials',
      },
      now,
    );
    expect(w).toMatchObject({ tone: 'bad', pill: 'Failing' });
    expect(w.line).toMatch(/did not accept the token/);
    expect(
      mailJobWords({ ...on, lastStartedAt: '2026-11-04T11:58:00Z', answerStatus: 403 }, now).line,
    ).toMatch(/Actions: Read and write/);
  });
  it('waits for an answer just after a start', () => {
    expect(
      mailJobWords({ ...on, lastStartedAt: '2026-11-04T11:59:40Z', answerPending: true }, now).line,
    ).toMatch(/just now; waiting for GitHub’s answer/);
  });
  it('reads the database row, never anything else', () => {
    const s = toMailJobStatus({
      token_saved: true,
      scheduler: true,
      last_how: 'button',
      answer_status: '204',
      token: 'github_pat_should_not_be_here',
    });
    expect(s).toMatchObject({ tokenSaved: true, lastHow: 'button', answerStatus: 204 });
    expect(JSON.stringify(s)).not.toMatch(/github_pat/);
    expect(toMailJobStatus(null)).toEqual(NO_MAIL_JOB);
  });
  it('says what pressing the button did', () => {
    expect(startWords('started').ok).toBe(true);
    expect(startWords('too_soon').ok).toBe(false);
    expect(startWords('no_token').message).toMatch(/token/);
  });
  it('when the site reads the mail itself, no token is asked for', () => {
    const site = { ...NO_MAIL_JOB, tokenSaved: true, scheduler: true, viaSite: true };
    expect(mailJobWords(site, now)).toMatchObject({ tone: 'ok', pill: 'On' });
    expect(mailJobWords(site, now).line).toMatch(/Nothing to set up/);
    const read = mailJobWords(
      { ...site, lastStartedAt: '2026-11-04T08:20:00Z', lastHow: 'timer', answerStatus: 202 },
      now,
    );
    expect(read.line).toMatch(/Last read 4 hours ago \(on schedule\)/);
    expect(
      mailJobWords({ ...site, lastStartedAt: '2026-11-04T11:00:00Z', answerStatus: 401 }, now),
    ).toMatchObject({ tone: 'bad', pill: 'Failing' });
    expect(toMailJobStatus({ via_site: true }).viaSite).toBe(true);
  });
});

describe('the bank-mail job and the server-time guard', () => {
  const site = {
    ...NO_MAIL_JOB,
    tokenSaved: true,
    scheduler: true,
    viaSite: true,
    lastStartedAt: '2026-11-04T08:20:00Z',
    answerStatus: 202,
  };
  it('says the mail is not read while background work is paused, and until when', () => {
    const w = mailJobWords({ ...site, guardStage: 3, guardUntil: '2026-12-31T07:30:00Z' }, now);
    expect(w).toMatchObject({ tone: 'warn', pill: 'Paused' });
    expect(w.line).toContain('until 31 Dec 2026, 07:30 UTC');
    expect(w.line).toContain('last read 4 hours ago');
  });
  it('says it is read less often in slow mode', () => {
    const w = mailJobWords({ ...site, guardStage: 2, guardUntil: '2026-12-31T07:30:00Z' }, now);
    expect(w).toMatchObject({ tone: 'warn', pill: 'Slow mode' });
    expect(w.line).toContain('Check bank mail now still reads them at once');
  });
  it('changes nothing at the alert level, or for a household that asks GitHub', () => {
    expect(mailJobWords({ ...site, guardStage: 1 }, now).pill).toBe('On');
    expect(
      mailJobWords({ ...site, viaSite: false, answerStatus: 204, guardStage: 3 }, now).pill,
    ).toBe('On');
  });
  it('reads the level from the database, and takes none as normal', () => {
    expect(toMailJobStatus({ guard_stage: 3, guard_until: '2026-12-31T07:30:00Z' })).toMatchObject({
      guardStage: 3,
      guardUntil: '2026-12-31T07:30:00Z',
    });
    expect(toMailJobStatus({ via_site: true })).toMatchObject({ guardStage: 0, guardUntil: null });
  });
  it('says why the button did not start the job', () => {
    expect(startWords('paused')).toMatchObject({ ok: false });
    expect(startWords('paused').message).toContain('Server time');
  });
});
