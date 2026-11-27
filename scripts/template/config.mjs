// The template: a clean copy of this app for another household. It has the code and an empty database, and none of this
// household's data. build.mjs makes it from the files tracked on main, using the lists below. leak-check.mjs then refuses it if
// anything private is left. This folder stays on main and is never copied into the template.

/**
 * Paths copied into the template. A trailing "/" takes the whole folder. Nothing else on main is copied, so a new top-level folder
 * stays private until it is added here.
 */
export const INCLUDE = [
  'apps/web/',
  'packages/',
  'workers/',
  'supabase/config.toml',
  'supabase/migrations/',
  'supabase/tests/',
  'scripts/backup/',
  'scripts/db/',
  'scripts/check-private-data.sh',
  'scripts/db-url.sh',
  'scripts/restore-drill.sh',
  '.env.example',
  '.gitignore',
  '.nvmrc',
  '.prettierignore',
  '.prettierrc',
  'eslint.config.mjs',
  'package.json',
  'pnpm-lock.yaml',
  'pnpm-workspace.yaml',
  'tsconfig.base.json',
  // the jobs a household needs; the by-hand fixes of this household's own records stay out, and so do the database job (each
  // deploy updates the database) and the keep-awake job (the site's own scheduler keeps a free Supabase project active)
  '.github/workflows/backup.yml',
  '.github/workflows/ci.yml',
  '.github/workflows/digest.yml',
  '.github/workflows/inbox.yml',
  '.github/workflows/market-data.yml',
  '.github/workflows/rates.yml',
  '.github/workflows/restore-drill.yml',
  '.github/workflows/selftest.yml',
  '.github/workflows/statements.yml',
  // guides to the app itself, not to this household
  'docs/DEFINITIONS.md',
  'docs/INVESTMENTS-DESIGN.md',
  'docs/SETTINGS.md',
  'docs/TAX-HARVESTING-GUIDE.md',
  'docs/UI-GUIDE.md',
  'docs/runbooks/backup-and-restore.md',
  'docs/runbooks/bank-rates.md',
  'docs/runbooks/change-domain.md',
  'docs/runbooks/database-updates.md',
  'docs/runbooks/daily-summary.md',
  'docs/runbooks/fund-statement-priority.md',
  'docs/runbooks/gmail-statements.md',
  'docs/runbooks/google-inactive-account.md',
  'docs/runbooks/google-sheet-sync.md',
  'docs/runbooks/history-import.md',
];

/** Files inside those folders that are still left out. */
export const EXCLUDE = [
  // this household's backup key: each household makes its own (DEPLOY.md, step 9)
  /^scripts\/backup\/PUBLIC_KEY$/,
  // the maintainer's own pages and their menu entries: the deployment guide stays in this app only (the template gets an
  // empty owner-menu.ts from scripts/template/files)
  /^apps\/web\/app\/\(app\)\/deploy-guide\//,
  /^apps\/web\/lib\/owner-menu\.ts$/,
];

const WORKFLOWS = /^\.github\/workflows\//;

/**
 * Exact text swapped for a placeholder, in this order. These run before the names below. `in` limits a rule to the matching paths.
 */
export const REPLACE = [
  // GitHub jobs: the new household's Supabase project comes from repository variables (DEPLOY.md, step 8)
  {
    in: WORKFLOWS,
    from: 'https://imrrsvpqdazjojeescwl.supabase.co',
    to: '${{ vars.SUPABASE_URL }}',
  },
  { in: WORKFLOWS, from: 'imrrsvpqdazjojeescwl', to: '${{ vars.SUPABASE_PROJECT_REF }}' },
  {
    in: WORKFLOWS,
    from: /sb_publishable_[A-Za-z0-9_-]+/g,
    to: '${{ vars.SUPABASE_PUBLISHABLE_KEY }}',
  },
  { in: WORKFLOWS, from: 'docs/NEEDS-FROM-YOU.md A8', to: 'DEPLOY.md, step 10' },
  { in: WORKFLOWS, from: 'docs/runbooks/setup-vercel-supabase.md Part D', to: 'DEPLOY.md, step 8' },
  {
    in: /^scripts\/db-url\.sh$/,
    from: '${SUPABASE_PROJECT_REF:-imrrsvpqdazjojeescwl}',
    to: '${SUPABASE_PROJECT_REF:?set SUPABASE_PROJECT_REF, the first part of the Supabase project address}',
  },
  // a new household's scheduler address: none until the app saves its own, which it does when the household is made
  { in: /^supabase\/migrations\//, from: "'https://wealth.rupash.indevs.in'", to: 'null' },
  // this household's addresses and accounts, anywhere else
  { from: 'https://imrrsvpqdazjojeescwl.supabase.co', to: 'https://your-project-ref.supabase.co' },
  { from: 'imrrsvpqdazjojeescwl', to: 'your-project-ref' },
  { from: 'https://family-wealth-os-nine.vercel.app', to: 'https://your-app.vercel.app' },
  { from: 'family-wealth-os-nine.vercel.app', to: 'your-app.vercel.app' },
  { from: 'wealth.rupash.indevs.in', to: 'wealth.example.com' },
  { from: 'rupash.indevs.in', to: 'example.com' },
  { from: 'indevs.in', to: 'example.com' },
  { from: 'rpsj2230', to: 'your-github-name' },
  { in: /^docs\//, from: '₹43.01 L', to: '₹12.50 L' },
  // a household's nightly backup runs once it has its own backup key (DEPLOY.md, Step 9); until then it is skipped, not failed
  {
    in: /^\.github\/workflows\/backup\.yml$/,
    from: '  backup:\n    runs-on: ubuntu-latest',
    to: "  backup:\n    if: vars.BACKUP_AGE_PUBLIC_KEY != ''\n    runs-on: ubuntu-latest",
  },
];

/**
 * People's names in examples and tests, each swapped for an invented one. Case is kept (RUPASH → RUSTAM). The length and the
 * first letters are kept too, so lines keep their layout and lists sorted by name keep their order. Spellings that the code treats
 * as one name (Shalender and SHELENDRA, Omveer and OMVIR, Bhole and bhola) map to spellings that are still one name. A third
 * entry 'word' matches whole words only, for names that sit inside ordinary words ("Atul" is in "congratulate").
 */
export const NAMES = [
  ['Rupash', 'Rustam'],
  ['Ragini', 'Rachna'],
  ['Advika', 'Adrika'],
  ['Viraj', 'Virat'],
  ['Shivani', 'Shiksha'],
  ['Shalender', 'Sharender'],
  ['Shelendra', 'Sherendra'],
  ['Somesh', 'Sonali'],
  ['Pratap', 'Pranav'],
  ['Shyamvir', 'Shyamlal'],
  ['Omveer', 'Omkaar'],
  ['Omvir', 'Omkar'],
  ['Bhole', 'Bhave'],
  ['Bhola', 'Bhava'],
  ['Ravinder', 'Ravikant'],
  ['Krunal', 'Kishan'],
  ['Dhansukh', 'Dhanveer'],
  ['Sirsaganj', 'Sultanpur'],
  ['Atul', 'Atin', 'word'],
  ['Amit', 'Aman', 'word'],
  ['Anup', 'Anuj', 'word'],
  ['Swati', 'Sweta', 'word'],
];

/**
 * Private words written only as SHA-256 hashes (of the lower-case word), so this file does not repeat them. The leak check refuses
 * the template if any word in it hashes to one of these.
 */
export const HASHED_WORDS = [
  '7c1c1c13e777359f34dfb9934407f68dcffba285880f8bb9d11923cfcae1fd8a',
  'a8a4b001a481b398175c784144bb2109b00b995f515dbf0042cb2a6600676db6',
  '9328469bb200b528ab968fbc6fb80a78077050732b3b87a372b992c1c8d67b5b',
];

/** Changes to one file's content after the swaps above. */
export const TRANSFORM = {
  'apps/web/vercel.json': (text) => {
    const json = JSON.parse(text);
    // each new site picks its own region in Vercel (DEPLOY.md, Step 3), near its own Supabase project
    delete json.regions;
    // The template branch never deploys by itself, anywhere. A household's own repository deploys when you push an update to
    // it (scripts/template/push-to-client.sh, DEPLOY.md, Step 7). This household's own site (main) deploys on every push.
    json.git = { ...json.git, deploymentEnabled: { template: false } };
    return `${JSON.stringify(json, null, 2)}\n`;
  },
};
