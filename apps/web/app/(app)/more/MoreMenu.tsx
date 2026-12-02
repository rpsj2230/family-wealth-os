import Link from '@/components/Link';
import { LogOut } from 'lucide-react';
import { PageHead } from '@/components/PageHead';
import { SetupChecklist, type SetupChecklistItem } from '@/components/SetupChecklist';
import { MENU } from '@/lib/menu';
import { OWNER_MENU } from '@/lib/owner-menu';
import './more.css';

/**
 * More tools: the pages used now and then, grouped by what you are doing; on the phone it starts with the menu's doors that are not
 * in the bottom bar (Plan, Reports) and ends with the family guide. Plain props, so a sample page can show it. `owner` adds the
 * entries of this household's own copy of the app (lib/owner-menu.ts): the signed-in page passes it, the public sample does not.
 */
export function MoreMenu({
  signOut,
  setup,
  owner = false,
}: {
  signOut: () => Promise<void>;
  setup?: SetupChecklistItem[] | undefined;
  owner?: boolean;
}) {
  const open = setup?.filter((i) => !i.done).length ?? 0;
  return (
    <>
      <PageHead
        title="More"
        subtitle="Pages you use now and then, grouped by what you are doing."
      />
      {setup && open > 0 && <SetupChecklist items={setup} compact max={3} />}
      {[...MENU, ...(owner ? OWNER_MENU : [])].map((g) => (
        <section
          key={g.title}
          className={`menugroup${g.phoneOnly ? ' phoneonly' : ''}`}
          aria-labelledby={`menu-${g.title.replace(/\W+/g, '-')}`}
        >
          <h2 id={`menu-${g.title.replace(/\W+/g, '-')}`}>{g.title}</h2>
          <ul className="menulist">
            {g.items.map((i) => (
              <li key={i.href}>
                <Link href={i.href} className="menuitem">
                  <i.icon aria-hidden />
                  <span>
                    <strong>{i.label}</strong>
                    <span className="menuhint">{i.hint}</span>
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      ))}
      <form action={signOut} className="menusign">
        <button className="btn ghost" type="submit">
          <LogOut aria-hidden size={16} /> Sign out
        </button>
      </form>
    </>
  );
}
