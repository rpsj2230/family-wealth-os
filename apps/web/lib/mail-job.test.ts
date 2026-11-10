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
