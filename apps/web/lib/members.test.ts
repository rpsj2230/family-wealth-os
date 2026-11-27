import { describe, expect, it } from 'vitest';
import {
  addProblem,
  cleanEmail,
  digestRecipients,
  isRole,
  removeProblem,
  roleChangeProblem,
  sortMembers,
  type MemberRow,
} from './members';

const row = (userId: string, role: MemberRow['role'], email: string | null): MemberRow => ({
  userId,
  role,
  email,
  addedAt: '2026-10-25T00:00:00Z',
  lastSignIn: null,
  invited: false,
});

const one = [
  row('a', 'admin', 'a@x.in'),
  row('m', 'member', 'm@x.in'),
  row('f', 'emergency_viewer', 'f@x.in'),
];
const two = [...one, row('b', 'admin', 'b@x.in')];

describe('household users', () => {
  it('checks roles and addresses', () => {
    expect(isRole('admin')).toBe(true);
    expect(isRole('owner')).toBe(false);
    expect(cleanEmail('  Mum@Example.COM ')).toBe('mum@example.com');
    expect(cleanEmail('not an address')).toBeNull();
  });

  it('lists admins first, then members, then the family login', () => {
    expect(sortMembers([one[2]!, one[1]!, one[0]!]).map((r) => r.userId)).toEqual(['a', 'm', 'f']);
  });

  it('never leaves the household without an admin', () => {
    expect(roleChangeProblem(one, 'a', 'member')).toMatch(/at least one admin/);
    expect(roleChangeProblem(two, 'a', 'member')).toBeNull();
    expect(roleChangeProblem(one, 'm', 'admin')).toBeNull();
    expect(roleChangeProblem(one, 'm', 'member')).toMatch(/already/);
    expect(roleChangeProblem(one, 'gone', 'member')).toMatch(/no longer/);
  });

  it('removes others but not yourself or the last admin', () => {
    expect(removeProblem(one, 'm', 'a')).toBeNull();
    expect(removeProblem(one, 'a', 'a')).toMatch(/yourself/);
    expect(removeProblem(one, 'a', 'm')).toMatch(/at least one admin/);
    expect(removeProblem(two, 'a', 'b')).toBeNull();
  });

  it('refuses an address that already has access', () => {
    expect(addProblem(one, 'm@x.in')).toMatch(/already has access as member/);
    expect(addProblem(one, 'new@x.in')).toBeNull();
    // one Gmail inbox, another spelling
    expect(addProblem([row('g', 'admin', 'someone@gmail.com')], 'some.one@gmail.com')).toMatch(
      /already has access/,
    );
  });

  it('the summary goes to admins and members plus the extras, each address once', () => {
    const r = digestRecipients(
      [...one, row('u', 'member', null)],
      ['M@x.in', 'mum@x.in', 'mum@x.in'],
    );
    expect(r.members.map((m) => m.email)).toEqual(['a@x.in', 'm@x.in']);
    expect(r.extras).toEqual([
      { email: 'm@x.in', alsoMember: true },
      { email: 'mum@x.in', alsoMember: false },
    ]);
    expect(r.total).toBe(3);
    expect(r.unknown).toBe(1);
  });
});
