import type { Metadata } from 'next';
import { UsersView } from '@/app/(app)/users/UsersView';
import { DemoShell } from '@/components/DemoShell';
import type { MemberRow } from '@/lib/members';
import { sampleSave } from '../sample-actions';

export const metadata: Metadata = {
  title: 'Sample users and admins',
  robots: { index: false, follow: false },
};

const ROWS: MemberRow[] = [
  {
    userId: 'u1',
    email: 'asha@example.com',
    role: 'admin',
    addedAt: '2026-10-25T02:00:00Z',
    lastSignIn: '2026-11-05T01:30:00Z',
    invited: false,
  },
  {
    userId: 'u2',
    email: 'ravi@example.com',
    role: 'member',
    addedAt: '2026-10-25T02:05:00Z',
    lastSignIn: '2026-11-02T12:10:00Z',
    invited: false,
  },
  {
    userId: 'u3',
    email: 'family@example.com',
    role: 'emergency_viewer',
    addedAt: '2026-10-28T08:00:00Z',
    lastSignIn: null,
    invited: true,
  },
];

/** Public preview of the Users page with invented people: nothing private is read and nothing is saved. */
export default function DemoUsers() {
  return (
    <DemoShell>
      <UsersView
        rows={ROWS}
        me="u1"
        isAdmin
        emailsKnown
        sample
        notificationsHref="/demo/settings?tab=notifications"
        actions={{
          addUser: sampleSave,
          changeRole: sampleSave,
          removeUser: sampleSave,
          resendLink: sampleSave,
        }}
      />
    </DemoShell>
  );
}
