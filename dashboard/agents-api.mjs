// AI Agent Control Center - data and actions for the standalone dashboard.
// Source: the local AI Software House activity log (analytics.mjs). Read-only except the validated, audited actions below.
// If the ecosystem is not installed it returns { available:false, reason } - the UI shows the state, never fake data.
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { existsSync, readdirSync } from 'node:fs';

// installed layout: <ai-house>/dashboard/ next to <ai-house>/lib/ ; repository layout: dashboard/ next to ai-house/lib/
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.AI_HOUSE_ROOT || join(homedir(), '.claude', 'ai-house');
const LIB = process.env.AI_HOUSE_LIB || [join(here, '..', 'lib', 'analytics.mjs'), join(here, '..', 'ai-house', 'lib', 'analytics.mjs'), join(ROOT, 'lib', 'analytics.mjs')].find((p) => existsSync(p)) || join(ROOT, 'lib', 'analytics.mjs');
const MANAGE = LIB.replace(/analytics\.mjs$/, 'manage.mjs');
let M = null;
const mg = async () => (M ||= await import(pathToFileURL(MANAGE).href));
// server texts: ai-house/lib/messages/{en,sk}.json through lib/i18n.mjs (falls back to English keys when the library is not installed)
let I18N = null;
export async function i18n() {
  if (!I18N) { const f = LIB.replace(/analytics\.mjs$/, 'i18n.mjs'); try { const m = existsSync(f) ? await import(pathToFileURL(f).href) : null; I18N = m ? { t: m.t, lang: m.currentLanguage } : { t: (k) => k, lang: () => 'en' }; } catch { I18N = { t: (k) => k, lang: () => 'en' }; } }
  return I18N;
}
let cache = { at: 0, key: '', data: null };
let lastFresh = 0;
let A = null;
const TTL = 8000;

export async function agentsData({ days = 30, fresh = false } = {}) {
  days = Math.min(Math.max(Number(days) || 30, 1), 365);
  if (fresh && Date.now() - lastFresh < 3000) fresh = false; if (fresh) lastFresh = Date.now();
  const tt = await i18n(); const lang = tt.lang(); // the language is read per request: changing config.language takes effect without a restart
  const ckey = days + ':' + lang;
  if (!fresh && cache.data && cache.key === ckey && Date.now() - cache.at < TTL) return cache.data;
  if (!existsSync(LIB)) return { available: false, reason: tt.t('dash.notInstalled') };
  A ||= await import(pathToFileURL(LIB).href);
  const m = A.build({ days });
  const today = A.localDay();
  const weekAgo = A.localDay(Date.now() - 6 * 864e5);
  const pre = A.agentStats(m); const { configs, stats } = pre;
  const fable = A.fableStats(m);
  const graph = A.graphStats(m);
  const sum = (rows) => rows.reduce((a, r) => a + r.usage.total, 0);
  const slim = (r) => ({ key: r.key, usage: r.usage, usd: r.usd, usdKnown: r.usdKnown });

  const data = {
    available: true,
    generated: m.generated,
    days,
    telemetry: A.telemetryStatus(m),
    config: m.config,
    subscription: A.subscription(m),
    overview: {
      activeSessions: m.sessions.filter((s) => s.status === 'RUNNING' || s.status === 'WAITING').length,
      runningAgents: m.runs.filter((r) => r.status === 'RUNNING').length,
      tokensToday: { value: sum(m.usage.filter((r) => r.day === today)), quality: 'MEASURED' },
      tokens7d: days >= 7 ? { value: sum(m.usage.filter((r) => r.day >= weekAgo)), quality: 'MEASURED' } : { value: null, quality: 'UNAVAILABLE', reason: tt.t('dash.tokens7d') },
      tasksDone: m.tasks.filter((t) => t.status === 'DONE').length,
      tasksOpen: m.tasks.filter((t) => t.status === 'IN_PROGRESS').length,
      approvals: m.approvals.length,
      escalations: m.escalations.length,
      graphs: { count: graph.graphs.length, stale: graph.graphs.filter((g) => g.ageHours > 72).length },
    },
    live: {
      sessions: m.sessions.filter((s) => s.status !== 'COMPLETED').sort((a, b) => (a.lastActivity < b.lastActivity ? 1 : -1)),
      agents: m.runs.filter((r) => ['RUNNING', 'STALE', 'UNKNOWN'].includes(r.status)).sort((a, b) => (a.started < b.started ? 1 : -1)).map((r) => {
        const st = stats[r.agent_type]; const n = st ? st.done : 0;
        return { ...r, eta: n >= 3 && st.median_ms ? { typical_ms: st.median_ms, n, quality: 'ESTIMATED', basis: tt.t('dash.etaBasis') } : { typical_ms: null, n, quality: 'UNAVAILABLE', reason: n ? tt.t('dash.etaOnly', { n }) : tt.t('dash.etaNone') } };
      }),
      recent: m.runs.filter((r) => r.status === 'COMPLETED').sort((a, b) => (a.finished < b.finished ? 1 : -1)).slice(0, 15),
    },
    org: { departments: configs.departments, people: configs.people, agents: configs.agents.map((a) => ({ ...a, stats: stats[a.id] })), builtIn: Object.values(stats).filter((s) => s.builtIn) },
    tasks: m.tasks.sort((a, b) => (a.created < b.created ? 1 : -1)).slice(0, 300),
    sessions: m.sessions.sort((a, b) => (a.started < b.started ? 1 : -1)).slice(0, 200),
    usage: {
      quality: tt.t('dash.usageQuality'),
      byFamily: A.usageBy(m, 'family').map(slim),
      byModel: A.usageBy(m, 'model').map(slim),
      byAgent: A.usageBy(m, 'agent').map(slim),
      byProject: A.usageBy(m, 'project').map(slim),
      byMode: A.usageBy(m, 'mode').map(slim),
      byDay: A.usageBy(m, 'day').map(slim).sort((a, b) => (a.key < b.key ? -1 : 1)),
      bySession: A.usageBy(m, 'session_id').slice(0, 30).map(slim),
    },
    fable,
    graph,
    quality: {
      tests: m.tests.slice(-100).reverse(),
      approvals: m.approvals.slice(-100).reverse(),
      escalations: m.escalations.slice(-50).reverse(),
      skills: m.skills,
    },
    attention: A.attention(m),
    improvements: A.improvements(m, pre),
    timeSavings: A.timeSavings(m),
    effectiveness: A.effectiveness(m, pre),
    approvals: A.approvalsView(m),
    manage: existsSync(MANAGE) ? { audit: (await mg()).auditLog(50), backups: (await mg()).listBackups().slice(0, 30), models: (await mg()).MODELS, modes: (await mg()).MODES, levels: (await mg()).LEVELS,
      disabledAgents: (await mg()).disabledAgents() } : null,
    unavailable: [1, 2, 3, 4, 5, 6].map((i) => ({ metric: tt.t('dash.unav.' + i + '.m'), why: tt.t('dash.unav.' + i + '.w') })),
  };
  cache = { at: Date.now(), key: ckey, data };
  return data;
}

const ACTIONS = {
  'item/update': (b, X) => X.itemUpdate(b.id, b.patch || {}, 'owner'),
  'item/add': (b, X) => X.itemStart({ title: b.title, level: b.level, project: b.project, estimateMin: b.estimateMin, estimateSource: 'owner', by: 'owner' }),
  // decidedVia 'gui' + the request facts (user agent, Sec-Fetch-*) go to the audit log through manage.audit; the approval record itself has no field for them
  // (manage.mjs is not changed here - reported as an API gap). Every decision needs ctx.strictOk (own Origin + Sec-Fetch-Site: same-origin, checked by the server).
  'approval/decide': (b, X, ctx = {}) => {
    const a = typeof X.getApproval === 'function' ? X.getApproval(b.id) : null;
    // every approval decision needs the strict check (own Origin + Sec-Fetch-Site: same-origin), not only gui-only kinds
    if (!ctx.strictOk) throw Object.assign(new Error('forbidden'), { status: 403 });
    const r = X.approvalDecide(b.id, b.decision, b.note, 'owner', { via: 'gui' });
    const clean = (v, n) => String(v || '').replace(/[\u0000-\u001f\u007f]/g, ' ').slice(0, n);
    try { X.audit('approval.decide.source', { approval: b.id, via: 'gui', origin: ctx.origin || 'absent', ua: clean(ctx.ua, 120), secFetchSite: clean(ctx.secFetch?.site, 20), secFetchMode: clean(ctx.secFetch?.mode, 20), secFetchDest: clean(ctx.secFetch?.dest, 20) }, 'owner'); } catch { /* the decision is already recorded */ }
    return r;
  },
  'outcome': (b, X) => X.setOutcome(b.task, b.result, b.note, 'owner'),
  'baseline': (b, X) => X.setBaseline(b.task, b.minutes, b.note, 'owner', b.reviewMin),
  'ack': (b, X) => X.ackTasks(b.ids ?? b.id, 'owner'),
  'rating': (b, X) => X.setRating(b.run, b.score, b.note, 'owner'),
  'config': (b, X) => X.setConfig(b.patch || {}, 'owner'),
  'agent/model': (b, X) => X.setAgentModel(b.name, b.model, 'owner'),
  'agent/active': (b, X) => X.setAgentActive(b.name, !!b.active, 'owner'),
  'backup/restore': (b, X) => X.restoreBackup(b.id, 'owner'),
};
export async function agentsAction(path, body, ctx = {}) {
  if (!Object.hasOwn(ACTIONS, path)) throw Object.assign(new Error('unknown action'), { code: 'INVALID' }); const fn = ACTIONS[path];
  const result = fn(body || {}, await mg(), ctx); cache = { at: 0, key: '', data: null };
  return { ok: true, result };
}
export async function agentsGet(path, params) {
  const X = await mg();
  if (path === 'prompt') return X.agentPrompt(String(params.get('name') || ''));
  if (path === 'export') return X.exportConfig();
  throw Object.assign(new Error('not found'), { code: 'INVALID' });
}
