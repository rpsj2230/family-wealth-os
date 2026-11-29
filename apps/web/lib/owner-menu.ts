import { BookOpenCheck, Network } from 'lucide-react';
import type { MenuGroup } from './menu';

/**
 * More-menu entries that exist in this household's own copy of the app only. The template replaces this file with an empty
 * list (scripts/template/files/apps/web/lib/owner-menu.ts) and leaves out the pages they open, so no household's copy has
 * them. Shown on the signed-in More page only, never on the public sample (/demo/more).
 */
export const OWNER_MENU: MenuGroup[] = [
  {
    title: 'This system',
    items: [
      {
        href: '/tech-overview',
        label: 'Technical overview',
        hint: 'How the app is built: architecture drawings, schedules, technology, outside services and libraries.',
        icon: Network,
      },
      {
        href: '/deploy-guide',
        label: 'Deployment guide',
        hint: 'How this app, the template and other households fit together; setting one up; sending it updates.',
        icon: BookOpenCheck,
      },
    ],
  },
];
