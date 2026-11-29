/**
 * The two architecture drawings of the Technical overview: the site while it runs, and how a change reaches this site, the
 * template and other households. Hand-drawn SVG on a 1000-wide grid, coloured by the app's theme (tech-overview.css), so they
 * read in light and dark alike.
 */

function Arrows() {
  return (
    <defs>
      <marker
        id="ta-end"
        viewBox="0 0 10 10"
        refX="9"
        refY="5"
        markerWidth="7"
        markerHeight="7"
        orient="auto-start-reverse"
      >
        <path d="M0 0 L10 5 L0 10 z" className="ta-head" />
      </marker>
      <marker
        id="ta-key"
        viewBox="0 0 10 10"
        refX="9"
        refY="5"
        markerWidth="7"
        markerHeight="7"
        orient="auto-start-reverse"
      >
        <path d="M0 0 L10 5 L0 10 z" className="ta-head-key" />
      </marker>
    </defs>
  );
}

/** A box with a bold first line and smaller lines under it, centred. */
function Box({
  x,
  y,
  w,
  h,
  title,
  lines = [],
  keyed = false,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  lines?: string[];
  keyed?: boolean;
}) {
  const cx = x + w / 2;
  const top = y + h / 2 - (lines.length * 18) / 2 + 4;
  return (
    <g>
      <rect
        x={x}
        y={y}
        width={w}
        height={h}
        rx={10}
        className={keyed ? 'ta-box ta-keybox' : 'ta-box'}
      />
      <text x={cx} y={top} textAnchor="middle" className="ta-title">
        {title}
      </text>
      {lines.map((l, i) => (
        <text key={l} x={cx} y={top + 19 + i * 18} textAnchor="middle" className="ta-line">
          {l}
        </text>
      ))}
    </g>
  );
}

function Zone({
  x,
  y,
  w,
  h,
  title,
}: {
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
}) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx={14} className="ta-zone" />
      <text x={x + w / 2} y={y + 26} textAnchor="middle" className="ta-zonetitle">
        {title}
      </text>
    </g>
  );
}

/** The site while it runs: who calls whom. */
export function RuntimeDiagram() {
  const services = [
    {
      x: 20,
      title: 'Gmail',
      lines: ['reads bank e-mails', 'and fund statements (IMAP)', 'sends the summary (SMTP)'],
    },
    {
      x: 265,
      title: 'AI providers',
      lines: ['Anthropic · OpenRouter', 'Groq · Gemini · NVIDIA', 'read what rules cannot'],
    },
    {
      x: 510,
      title: 'Market data',
      lines: ['AMFI, mfapi.in: fund prices', 'Frankfurter: exchange rates', 'each morning'],
    },
    {
      x: 755,
      title: 'Other services',
      lines: ["banks' rate pages", 'Google Sheets · Telegram', 'WhatsApp share links'],
    },
  ];
  return (
    <figure className="ta-fig">
      <div className="ta-scroll">
        <svg
          viewBox="0 0 1000 560"
          role="img"
          aria-label="The site while it runs: you reach the Next.js app on Vercel, which reads and writes the Supabase database as you. The database's scheduler calls the site's jobs every four hours and each morning; the jobs save their results and call Gmail, the AI providers, the market-data services and the other services."
        >
          <Arrows />
          <Box x={20} y={90} w={150} h={90} title="You and family" lines={['browser or phone']} />

          <Zone x={230} y={30} w={350} h={350} title="Vercel · functions in Sydney" />
          <Box
            x={255}
            y={90}
            w={300}
            h={90}
            title="Next.js app"
            lines={['pages and server actions', 'as the signed-in member']}
          />
          <Box
            x={255}
            y={250}
            w={300}
            h={100}
            title="Scheduled jobs"
            lines={[
              'inbox: bank e-mails, statements',
              'daily: prices, summary e-mail',
              'with the service key',
            ]}
            keyed
          />

          <Zone x={650} y={30} w={330} h={350} title="Supabase · Sydney" />
          <Box
            x={675}
            y={90}
            w={280}
            h={90}
            title="Postgres 17 database"
            lines={['row-level security, every table', 'plus Auth for the logins']}
          />
          <Box
            x={675}
            y={250}
            w={280}
            h={100}
            title="Scheduler"
            lines={['pg_cron + pg_net', 'calls the site with its key']}
            keyed
          />

          {/* you → the app */}
          <line x1={170} y1={135} x2={253} y2={135} className="ta-edge" markerEnd="url(#ta-end)" />
          <text x={211} y={125} textAnchor="middle" className="ta-label">
            HTTPS
          </text>
          {/* the app ↔ the database */}
          <line
            x1={557}
            y1={135}
            x2={673}
            y2={135}
            className="ta-edge"
            markerStart="url(#ta-end)"
            markerEnd="url(#ta-end)"
          />
          <text x={615} y={125} textAnchor="middle" className="ta-label">
            reads, writes
          </text>
          {/* the scheduler → the jobs */}
          <line
            x1={675}
            y1={300}
            x2={557}
            y2={300}
            className="ta-edge ta-keyedge"
            markerEnd="url(#ta-key)"
          />
          <text x={615} y={290} textAnchor="middle" className="ta-label ta-keylabel">
            every 4 h
          </text>
          <text x={615} y={318} textAnchor="middle" className="ta-label ta-keylabel">
            each morning
          </text>
          {/* the jobs → the database */}
          <line x1={555} y1={262} x2={673} y2={174} className="ta-edge" markerEnd="url(#ta-end)" />
          <text x={642} y={232} className="ta-label">
            saves results
          </text>
          {/* the jobs (and the app) call out */}
          <line x1={405} y1={350} x2={405} y2={410} className="ta-edge" />
          <text x={415} y={398} className="ta-label">
            calls out
          </text>
          <line x1={132} y1={410} x2={868} y2={410} className="ta-edge" />
          {services.map((s) => (
            <g key={s.title}>
              <line
                x1={s.x + 112}
                y1={410}
                x2={s.x + 112}
                y2={438}
                className="ta-edge"
                markerEnd="url(#ta-end)"
              />
              <Box x={s.x} y={440} w={225} h={100} title={s.title} lines={s.lines} />
            </g>
          ))}
        </svg>
      </div>
      <figcaption>
        Pages run on Vercel and read the database as you. The jobs also run on the site, but the
        database starts them: its scheduler calls them every four hours and each morning, with a key
        only the site knows. Only the jobs and a few pages call outside services.
      </figcaption>
    </figure>
  );
}

/** How a change reaches this site, the template and other households. */
export function DeliveryDiagram() {
  return (
    <figure className="ta-fig">
      <div className="ta-scroll">
        <svg
          viewBox="0 0 1000 330"
          role="img"
          aria-label="From a change to a live site: a push to main deploys your site, whose build applies new database changes first. Template sync copies main into the blank template with its own history after a privacy check. The Update a household button sends only the template to a household's own repository, whose Vercel deploys it and updates its database."
        >
          <Arrows />
          {/* your project */}
          <Box
            x={20}
            y={40}
            w={200}
            h={80}
            title="Your repository"
            lines={['GitHub · main', 'private']}
          />
          <Box
            x={300}
            y={40}
            w={280}
            h={80}
            title="Vercel build"
            lines={['1 · apply new database changes', '2 · build the site']}
          />
          <Box
            x={660}
            y={40}
            w={320}
            h={80}
            title="Your site and database"
            lines={['Vercel · Supabase, both in Sydney']}
          />
          <line x1={220} y1={80} x2={298} y2={80} className="ta-edge" markerEnd="url(#ta-end)" />
          <text x={259} y={70} textAnchor="middle" className="ta-label">
            push
          </text>
          <line x1={580} y1={80} x2={658} y2={80} className="ta-edge" markerEnd="url(#ta-end)" />
          <text x={619} y={70} textAnchor="middle" className="ta-label">
            goes live
          </text>

          {/* main → the template */}
          <line
            x1={120}
            y1={120}
            x2={120}
            y2={218}
            className="ta-edge ta-keyedge"
            markerEnd="url(#ta-key)"
          />
          <text x={134} y={164} className="ta-label ta-keylabel">
            Template sync:
          </text>
          <text x={134} y={182} className="ta-label ta-keylabel">
            cleaned, privacy-checked
          </text>

          {/* the template → households */}
          <Box
            x={20}
            y={220}
            w={200}
            h={80}
            title="Template (blank)"
            lines={['own history · no data']}
            keyed
          />
          <Box
            x={300}
            y={220}
            w={280}
            h={80}
            title="Update a household"
            lines={['Preview, then Send', 'no main history · nothing private']}
            keyed
          />
          <Box x={660} y={220} w={150} h={80} title="Their repository" lines={['their GitHub']} />
          <Box
            x={830}
            y={220}
            w={150}
            h={80}
            title="Their site"
            lines={['their Vercel', 'and Supabase']}
          />
          <line
            x1={220}
            y1={260}
            x2={298}
            y2={260}
            className="ta-edge ta-keyedge"
            markerEnd="url(#ta-key)"
          />
          <text x={259} y={250} textAnchor="middle" className="ta-label ta-keylabel">
            you press
          </text>
          <line x1={580} y1={260} x2={658} y2={260} className="ta-edge" markerEnd="url(#ta-end)" />
          <text x={619} y={250} textAnchor="middle" className="ta-label">
            their token
          </text>
          <line x1={810} y1={260} x2={828} y2={260} className="ta-edge" markerEnd="url(#ta-end)" />
        </svg>
      </div>
      <figcaption>
        A push to <code>main</code> goes live on your site after its build has updated your
        database. The same push refreshes the blank template, which has a history of its own. A
        household gets it only when you press the button, and its own Vercel then deploys it and
        updates its own database. A household never has access to your repository.
      </figcaption>
    </figure>
  );
}
