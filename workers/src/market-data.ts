/* eslint-disable no-console */
/**
 * Daily market-data job from GitHub Actions (run by hand): fund prices, exchange rates and the day's valuation. The job itself is the
 * site's (apps/web/lib/jobs/market.ts), which the site's own scheduler runs every morning before the summary.
 */
import { createClient } from '@supabase/supabase-js';
import { runMarketJob } from '../../apps/web/lib/jobs/market';

const url = process.env.SUPABASE_URL;
const key = process.env.SUPABASE_SERVICE_ROLE_KEY;
if (!url || !key) {
  console.error('SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are required');
  process.exit(2);
}
const db = createClient(url, key, { auth: { persistSession: false } });
await runMarketJob(db, new Date().toISOString().slice(0, 10), (line) => console.log(line));
