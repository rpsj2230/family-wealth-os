import { describe, expect, it } from 'vitest';
import { answersAsThisApp, normaliseSiteUrl } from './site-address';

describe('the site’s web address', () => {
  it('reads it the way people type it', () => {
    expect(normaliseSiteUrl('wealth.example.com')).toBe('https://wealth.example.com');
    expect(normaliseSiteUrl(' https://Wealth.Example.com/ ')).toBe('https://wealth.example.com');
    expect(normaliseSiteUrl('https://wealth.example.com/settings?tab=x')).toBe(
      'https://wealth.example.com',
    );
    expect(normaliseSiteUrl('family-wealth-os-nine.vercel.app')).toBe(
      'https://family-wealth-os-nine.vercel.app',
    );
  });

  it('refuses what the scheduler could not call', () => {
    for (const bad of [
      '',
      'http://wealth.example.com',
      'https://localhost',
      'wealth',
      'https://wealth.example.com:8443',
      'https://user:pw@wealth.example.com',
      'ftp://wealth.example.com',
      'https://-bad.example.com',
    ])
      expect(normaliseSiteUrl(bad), bad).toBeNull();
  });

  it('is saved only when this app answers there', async () => {
    const reply = (status: number, body: unknown) =>
      (async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
    expect(await answersAsThisApp('https://a.example.com', reply(200, { supabase: 'ok' }))).toBe(
      true,
    );
    // the database down still proves it is this app
    expect(await answersAsThisApp('https://a.example.com', reply(503, { supabase: 'down' }))).toBe(
      true,
    );
    // a parked domain, someone else's site, a redirect, or no answer at all
    expect(await answersAsThisApp('https://a.example.com', reply(200, { ok: true }))).toBe(false);
    expect(await answersAsThisApp('https://a.example.com', reply(308, {}))).toBe(false);
    expect(await answersAsThisApp('https://a.example.com', reply(404, { supabase: 1 }))).toBe(
      false,
    );
    const offline = (async () => {
      throw new Error('ENOTFOUND');
    }) as unknown as typeof fetch;
    expect(await answersAsThisApp('https://a.example.com', offline)).toBe(false);
  });
});
