#!/usr/bin/env node
// Snapshot from the status line (at most once a minute): subscription usage (rate_limits) and the cost at API list prices.
// rate_limits = MEASURED (Pro/Max only, after the first response); cost.total_cost_usd = API-equivalent price, NOT an invoice.
import { statSync, writeFileSync, mkdirSync } from 'node:fs';
import { join } from 'node:path';
import { readStdin, emit, loadConfig, projectOf, STATE_DIR } from './lib.mjs';
const mark = join(STATE_DIR, 'statusline.last');
try { if (Date.now() - statSync(mark).mtimeMs < 60000) process.exit(0); } catch { /* first run */ }
const d = await readStdin();
if (!loadConfig().activityLog || process.env.AI_HOUSE_TELEMETRY === '0') process.exit(0);
try { mkdirSync(STATE_DIR, { recursive: true }); writeFileSync(mark, ''); } catch { process.exit(0); }
const rl = d.rate_limits || {};
emit({ type: 'subscription.snapshot', session_id: d.session_id, project: projectOf(d.workspace?.current_dir || d.cwd || '').key,
  model: d.model?.id, source: 'statusline', quality: rl.five_hour ? 'MEASURED' : 'UNAVAILABLE',
  meta: {
    five_hour_pct: rl.five_hour?.used_percentage, five_hour_resets: rl.five_hour?.resets_at,
    seven_day_pct: rl.seven_day?.used_percentage, seven_day_resets: rl.seven_day?.resets_at,
    api_equivalent_usd: d.cost?.total_cost_usd, api_equivalent_quality: 'DERIVED (list price, not billed)',
    context_pct: d.context_window?.used_percentage, version: d.version, agent: d.agent?.name,
  } });
