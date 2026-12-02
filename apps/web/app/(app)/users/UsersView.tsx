import Link from '@/components/Link';
import { ActionForm, type ActionResult } from '@/components/ActionForm';
import { PageHead } from '@/components/PageHead';
import { ROLES, roleLabel, sortMembers, type MemberRow, type Role } from '@/lib/members';
import './users.css';

type Act = (p: ActionResult | null, f: FormData) => Promise<ActionResult>;

export interface UsersActions {
  addUser: Act;
  changeRole: Act;
  removeUser: Act;
  resendLink: Act;
}

const day = (iso: string | null) =>
  iso
    ? new Date(iso).toLocaleDateString('en-GB', {
        day: 'numeric',
        month: 'short',
        year: 'numeric',
        timeZone: 'Asia/Singapore',
      })
    : null;

const TONE: Record<Role, string> = { admin: 'info', member: 'ok', emergency_viewer: '' };

function RoleSelect({ value, name = 'role' }: { value?: Role; name?: string }) {
  return (
    <select name={name} defaultValue={value ?? 'member'} aria-label="What they can do">
      {ROLES.map((r) => (
        <option key={r.key} value={r.key}>
          {r.label}
        </option>
      ))}
    </select>
  );
}

/** Who can sign in to the household, what each can do, and (for an admin) adding, changing and removing them. */
export function UsersView({
  rows,
  me,
  isAdmin,
  emailsKnown,
  actions,
  notificationsHref = '/settings?tab=notifications',
  sample = false,
}: {
  rows: MemberRow[];
  me: string;
  isAdmin: boolean;
  emailsKnown: boolean;
  actions: UsersActions;
  notificationsHref?: string;
  sample?: boolean;
}) {
  const list = sortMembers(rows);
  const count = (r: Role) => rows.filter((x) => x.role === r).length;
  const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;
  return (
    <>
      <PageHead
        title="Users and admins"
        subtitle="Who can sign in to this household, and what each person can do."
        pills={[
          { label: plural(count('admin'), 'admin', 'admins'), tone: 'info' },
          { label: plural(count('member'), 'member', 'members'), tone: 'ok' },
          { label: plural(count('emergency_viewer'), 'family login', 'family logins') },
        ]}
      />

      {!emailsKnown && (
        <p className="notice warn" role="status">
          Addresses cannot be shown: the site is missing its Supabase service key
          (SUPABASE_SERVICE_ROLE_KEY on Vercel). Adding and removing users also needs it.
        </p>
      )}

      <section className="card" aria-labelledby="users-h">
        <h2 id="users-h">People who can sign in</h2>
        <ul className="userlist">
          {list.map((u) => {
            const you = u.userId === me;
            return (
              <li key={u.userId} className="userrow" data-testid="user-row">
                <div className="userhead">
                  <span className="useremail">
                    {u.email ?? 'Address not shown'}
                    {you && <span className="pill">You</span>}
                  </span>
                  <span className={`pill ${TONE[u.role]}`}>{roleLabel(u.role)}</span>
                </div>
                <p className="muted small usermeta">
                  Added {day(u.addedAt)} ·{' '}
                  {u.lastSignIn ? `last signed in ${day(u.lastSignIn)}` : 'has not signed in yet'}
                  {u.role !== 'emergency_viewer' && ' · gets the daily summary'}
                </p>
                {isAdmin && (
                  <details className="useredit">
                    <summary>Change</summary>
                    <ActionForm
                      action={actions.changeRole}
                      submit="Save role"
                      keepAfterSave
                      disabled={sample}
                    >
                      <input type="hidden" name="user_id" value={u.userId} />
                      <RoleSelect value={u.role} />
                    </ActionForm>
                    <ActionForm
                      action={actions.resendLink}
                      submit="E-mail a link to set a password"
                      busy="Sending…"
                      keepAfterSave
                      disabled={sample}
                    >
                      <input type="hidden" name="user_id" value={u.userId} />
                    </ActionForm>
                    {!you && (
                      <ActionForm
                        action={actions.removeUser}
                        submit="Remove"
                        busy="Removing…"
                        disabled={sample}
                      >
                        <input type="hidden" name="user_id" value={u.userId} />
                        <label className="tick">
                          <input type="checkbox" name="confirm" required /> Yes, remove{' '}
                          {u.email ?? 'this person'} from the household
                        </label>
                      </ActionForm>
                    )}
                  </details>
                )}
              </li>
            );
          })}
        </ul>
        {!isAdmin && <p className="muted small">Only an admin can add, change or remove users.</p>}
      </section>

      {isAdmin && (
        <section className="card" aria-labelledby="add-h">
          <h2 id="add-h">Add a user</h2>
          <p className="muted small">
            A new address gets its own login and an e-mail with a link to choose a password. An
            address that already has a login keeps its password.
          </p>
          <ActionForm
            action={actions.addUser}
            submit="Add user"
            busy="Adding…"
            primary
            className="formrow adduser"
            disabled={sample}
          >
            <label className="fld">
              <span className="fld-label">E-mail address</span>
              <input
                name="email"
                type="email"
                required
                placeholder="name@example.com"
                autoComplete="off"
              />
            </label>
            <label className="fld">
              <span className="fld-label">What they can do</span>
              <RoleSelect />
            </label>
            <label className="tick">
              <input type="checkbox" name="send" defaultChecked /> E-mail them a link to set a
              password
            </label>
          </ActionForm>
        </section>
      )}

      <section className="card" aria-labelledby="roles-h">
        <h2 id="roles-h">What each role can do</h2>
        <dl className="roles">
          {ROLES.map((r) => (
            <div key={r.key}>
              <dt>{r.label}</dt>
              <dd className="muted small">{r.hint}</dd>
            </div>
          ))}
        </dl>
        <p className="muted small">
          Admins and members get the daily summary e-mail. To send it to someone who does not sign
          in, add them as an extra recipient in{' '}
          <Link href={notificationsHref}>Settings › Notifications</Link>. Removing someone keeps
          their login but it no longer opens this household.
        </p>
      </section>
    </>
  );
}
