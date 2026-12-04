// AI Agent Control Center - data and actions for the standalone dashboard.
// Source: the local AI Software House activity log (analytics.mjs). Read-only except the validated, audited actions below.
// If the ecosystem is not installed it returns { available:false, reason } - the UI shows the state, never fake data.
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { pathToFileURL } from 'node:url';
import { existsSync, readdirSync } from 'node:fs';
import { correctModel, tokenTotals, freshOf } from './usage-correct.mjs';

// installed layout: <ai-house>/dashboard/ next to <ai-house>/lib/ ; repository layout: dashboard/ next to ai-house/lib/
const here = dirname(fileURLToPath(import.meta.url));
const ROOT = process.env.AI_HOUSE_ROOT || join(homedir(), '.claude', 'ai-house');
const LIB = process.env.AI_HOUSE_LIB || [join(here, '..', 'lib', 'analytics.mjs'), join(here, '..', 'ai-house', 'lib', 'analytics.mjs'), join(ROOT, 'lib', 'analytics.mjs')].find((p) => existsSync(p)) || join(ROOT, 'lib', 'analytics.mjs');
const MANAGE = LIB.replace(/analytics\.mjs$/, 'manage.mjs');
let M = null;
const mg = async () => (M ||= await import(pathToFileURL(MANAGE).href));
// server texts: ai-house/lib/messages/{en,sk}.json through lib/i18n.mjs (falls back to English keys when the library is not installed)
let I18N = null;
let WL = null; // i18n.withLanguage (pins the language for one request)
export async function i18n() {
  if (!I18N) { const f = LIB.replace(/analytics\.mjs$/, 'i18n.mjs'); try { const m = existsSync(f) ? await import(pathToFileURL(f).href) : null; WL = m && m.withLanguage ? m.withLanguage : null; I18N = m ? { t: m.t, lang: m.currentLanguage } : { t: (k) => k, lang: () => 'en' }; } catch { I18N = { t: (k) => k, lang: () => 'en' }; } }
  return I18N;
}
// the client may ask for a language (the UI language of the host page, e.g. a vendored dashboard whose server config differs): ?lang=sk|en
export async function i18nFor(lang) {
  const base = await i18n(); if (lang !== 'sk' && lang !== 'en') return base;
  return { t: (k, v) => base.t(k, v || {}, lang), lang: () => lang };
}
const langOf = (params) => { const l = params && params.get && params.get('lang'); return l === 'sk' || l === 'en' ? l : null; };
let cache = { at: 0, key: '', data: null };
let lastFresh = 0;
let A = null;
const TTL = 8000;

export async function agentsData(o = {}) { await i18n(); const l = o.lang === 'sk' || o.lang === 'en' ? o.lang : null; return WL && l ? WL(l, () => agentsDataInner(o)) : agentsDataInner(o); }
async function agentsDataInner({ days = 30, fresh = false, lang: reqLang = null } = {}) {
  days = Math.min(Math.max(Number(days) || 30, 1), 365);
  if (fresh && Date.now() - lastFresh < 3000) fresh = false; if (fresh) lastFresh = Date.now();
  const tt = await i18nFor(reqLang); const lang = tt.lang(); // the language is read per request: changing config.language takes effect without a restart
  const ckey = days + ':' + lang;
  if (!fresh && cache.data && cache.key === ckey && Date.now() - cache.at < TTL) return cache.data;
  if (!existsSync(LIB)) return { available: false, reason: tt.t('dash.notInstalled') };
  A ||= await import(pathToFileURL(LIB).href);
  // read-time telemetry corrections (F1b/F2b/F4/F5b); no-op when the library already corrected. The second read is cut at build's newest event so both reads see the same log.
  const m0 = A.build({ days }); const upTo = m0.lastEvent;
  const m = correctModel(m0, A.loadEvents({ days }).filter((e) => !upTo || e.ts <= upTo), A);
  const today = A.localDay();
  const weekAgo = A.localDay(Date.now() - 6 * 864e5);
  const pre = A.agentStats(m); const { configs, stats } = pre;
  const fable = A.fableStats(m);
  const graph = A.graphStats(m);
  // "today" / "7 days" / byDay never contain BACKFILL (history written late); tokens are shown as FRESH (input+output+cache_creation), cache reads and processed beside it
  const live = (r) => r.quality !== 'BACKFILL';
  const localDayOf = (ts) => A.localDay(ts);
  const totalsOf = (rows) => { const t = tokenTotals(rows.filter(live)); const bf = rows.filter((r) => !live(r)); return { ...t, backfill: { value: bf.reduce((a, r) => a + (r.fresh != null ? r.fresh : freshOf(r.usage)), 0), processed: bf.reduce((a, r) => a + r.usage.total, 0), events: bf.length }, quality: 'MEASURED', corrected: !!m.corrections }; };
  const slim = (r) => ({ key: r.key, usage: r.usage, usd: r.usd, usdKnown: r.usdKnown, fresh: freshOf(r.usage), cacheRead: r.usage.cache_read || 0 });
  const delegations = delegationsOf(m, today);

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
      tokensToday: totalsOf(m.usage.filter((r) => (r.quality !== 'BACKFILL' ? r.day === today : localDayOf(r.ts) === today))),
      tokens7d: days >= 7 ? totalsOf(m.usage.filter((r) => (r.quality !== 'BACKFILL' ? r.day >= weekAgo : localDayOf(r.ts) >= weekAgo))) : { value: null, quality: 'UNAVAILABLE', reason: tt.t('dash.tokens7d') },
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
      groups: A.groupRunning(m.runs),
      delegations,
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
      byDay: A.usageBy(m, 'day', live).map(slim).sort((a, b) => (a.key < b.key ? -1 : 1)),
      bySession: A.usageBy(m, 'session_id').slice(0, 30).map(slim),
      backfill: m.backfill || { total: 0, fresh: 0, sessions: [] },
    },
    fable,
    telemetryCorrections: m.corrections || null,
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
    approvals: await withApprovalDetails(A.approvalsView(m)),
    manage: existsSync(MANAGE) ? { audit: (await mg()).auditLog(50), backups: (await mg()).listBackups().slice(0, 30), models: (await mg()).MODELS, modes: (await mg()).MODES, levels: (await mg()).LEVELS,
      disabledAgents: (await mg()).disabledAgents() } : null,
    unavailable: [1, 2, 3, 4, 5, 6].map((i) => ({ metric: tt.t('dash.unav.' + i + '.m'), why: tt.t('dash.unav.' + i + '.w') })),
  };
  cache = { at: Date.now(), key: ckey, data };
  return data;
}

// delegations (parent agent -> subagent type) from the tasks; fromRun/toRun pair the latest task's runs when they can be matched in the same session
function delegationsOf(m, today) {
  const out = new Map();
  for (const t of m.tasks || []) {
    const to = t.agent || 'general-purpose'; const from = t.parent_agent || 'ceo'; const k = from + '>' + to;
    const o = out.get(k) || { from, to, count: 0, today: 0, lastTs: null, fromRun: null, toRun: null };
    o.count++; if (String(t.created || '').length && A.localDay(t.created) === today) o.today++;
    if (!o.lastTs || t.created > o.lastTs) {
      o.lastTs = t.created; o.toRun = t.agent_id || null;
      const par = from === 'ceo' ? null : (m.runs || []).filter((r) => r.session_id === t.session_id && r.agent_type === from && r.started && r.started <= t.created && (!r.finished || r.finished >= t.created)).sort((a, b) => (a.started < b.started ? 1 : -1))[0];
      o.fromRun = par ? par.agent_id : null;
    }
    out.set(k, o);
  }
  return [...out.values()].sort((a, b) => b.count - a.count);
}

const ACTIONS = {
  'item/update': (b, X) => X.itemUpdate(b.id, b.patch || {}, 'owner'),
  'item/add': (b, X) => X.itemStart({ title: b.title, level: b.level, project: b.project, estimateMin: b.estimateMin, estimateSource: 'owner', by: 'owner' }),
  // the approval record stores decidedVia 'gui'; the request facts (user agent, Sec-Fetch-*) go to the audit log through manage.audit.
  // Every decision needs ctx.strictOk (own Origin + Sec-Fetch-Site: same-origin, checked by the server).
  'approval/decide': async (b, X, ctx = {}) => {
    const a = typeof X.getApproval === 'function' ? X.getApproval(b.id) : null;
    // every approval decision needs the strict check (own Origin + Sec-Fetch-Site: same-origin), not only gui-only kinds
    if (!ctx.strictOk) throw Object.assign(new Error('forbidden'), { status: 403 });
    // a BASELINE approval is bound to the sha256 of one picture: approving it needs the picture on disk to still have exactly that hash (re-checked here, not only in the browser)
    if (a && b.decision === 'APPROVED' && a.kind === 'design' && a.subject && a.subject.stage === 'baseline') {
      let sha = null; try { sha = (await DA.compareImage(await designCtx(), String(a.subject.productId || ''), String(a.subject.previewId || ''))).sha256; } catch { sha = null; }
      if (!sha || sha !== a.subject.rev) throw httpErr(409, 'SHA_MISMATCH', 'conflict');
    }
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
  // Extension 4 / P1b: app preview. The ticket only lets ONE sandboxed iframe fetch ONE preview (token needed; no strictOk - it changes nothing).
  'preview-ticket': (b) => previewTicket(b),
  // the owner's verdict on a preview: same strict check as approval/decide (own Origin + Sec-Fetch-Site: same-origin)
  'preview-review': (b, X, ctx = {}) => previewReviewAction(b, ctx),
  // ONE decision for every waiting preview of a design set (Design Studio -> Previews); same strict check, all-or-nothing, `expect` = the ids the owner saw
  'preview-review-set': (b, X, ctx = {}) => previewReviewSetAction(b, ctx),
};
export async function agentsAction(path, body, ctx = {}) {
  if (!Object.hasOwn(ACTIONS, path)) throw Object.assign(new Error('unknown action'), { code: 'INVALID' }); const fn = ACTIONS[path];
  const result = await fn(body || {}, await mg(), ctx); cache = { at: 0, key: '', data: null };
  return { ok: true, result };
}
export async function agentsGet(path, params) { await i18n(); const l = langOf(params); return WL && l ? WL(l, () => agentsGetInner(path, params)) : agentsGetInner(path, params); }
async function agentsGetInner(path, params) {
  const X = await mg();
  if (path === 'prompt') return X.agentPrompt(String(params.get('name') || ''));
  if (path === 'export') return X.exportConfig();
  if (path === 'previews') return previewsData(params);
  const L = langOf(params);
  if (path === 'factory') return factoryCtx(L).then(FA.factoryList);
  if (path === 'factory-product') return factoryCtx(L).then((c) => FA.factoryProduct(c, String(params.get('id') || ''))).catch((e) => { throw safeErr(e); });
  if (path === 'design-compare') return designCtx(L).then((c) => DA.designCompare(c, String(params.get('id') || ''))).catch((e) => { throw safeErr(e); });
  if (path === 'design') return designCtx(L).then(DA.designList);
  if (path === 'design-product') return designCtx(L).then((c) => DA.designProduct(c, String(params.get('id') || ''), params.get('days'))).catch((e) => { throw safeErr(e); });
  throw Object.assign(new Error('not found'), { code: 'INVALID' });
}

// ---------------------------------------------------------------- Extension 4 / P1b: app preview
// Library files are loaded lazily from the same folder as analytics.mjs; a missing file (older install) gives an empty preview tab.
let DEMO = false; let DEMO_DATA = null; let PV = null; let ST = null;
// Factory tab (P1d): data functions live in factory-api.mjs; this builds their read-only context
const FA = await import('./factory-api.mjs');
const DA = await import('./design-api.mjs'); // Design Studio (E3): the same read-only context, with the demo design data in demo mode
async function designCtx(lang) { return { ...(await factoryCtx(lang)), demo: DEMO && DEMO_DATA ? DEMO_DATA.design || null : null }; }
async function factoryCtx(lang) { return { lib: (n) => lib(n), mg, tt: await i18nFor(lang), analytics: async () => (A ||= await import(pathToFileURL(LIB).href)), demo: DEMO && DEMO_DATA ? DEMO_DATA.factory || null : null }; }
// GET /api/agents/preview-image?product=&preview= -> { buf, sha256 } of a PNG (token + route checks are in server.mjs); throws { status, code } on any refusal
export async function previewImage(product, preview) { return DA.compareImage(await designCtx(), String(product || ''), String(preview || '')); }
export function setDemo(on, data) { DEMO = !!on; DEMO_DATA = data || null; }
const libFile = (n) => LIB.replace(/analytics\.mjs$/, n);
const lib = async (n) => { const f = libFile(n); if (!existsSync(f)) return null; try { return await import(pathToFileURL(f).href); } catch { return null; } };
const pv = async () => (PV ||= await lib('preview.mjs'));
const fstore = async () => (ST ||= await lib('factory-store.mjs'));
const httpErr = (status, code, message) => Object.assign(new Error(message || 'not found'), { status, code });
// store / preview errors -> a safe HTTP error (machine code only, never paths or file contents)
function safeErr(e) {
  if (e && e.name === 'PreviewError') return Object.assign(new Error(e.status === 404 ? 'not found' : e.status === 429 ? 'too many requests' : e.status === 409 ? 'conflict' : 'invalid request'), { status: e.status || 400, code: e.code });
  if (e && e.name === 'StoreError') return httpErr(e.code === 'NOT_FOUND' ? 404 : 400, e.code);
  return e;
}
const clip = (v, n) => (v == null ? null : String(v).replace(/[\u0000-\u001f\u007f]/g, ' ').trim().slice(0, n));
const s8 = (v) => String(v).toLowerCase().replace(/[^A-Za-z0-9]/g, '').slice(0, 8) || null; // the short session id shown to the owner (the same 8 characters the default set id uses)
const slim = (m) => ({ id: m.id, artifact: m.artifact ? clip(m.artifact, 20) : null, title: clip(m.title, 120), screen: clip(m.screen, 40), iteration: Number(m.iteration) || 1, supersedes: m.supersedes || null, kind: m.kind, status: m.status, ts: m.ts, note: clip(m.note, 300),
  themes: Array.isArray(m.themes) ? m.themes : ['light'], frames: Array.isArray(m.frames) ? m.frames : ['phone', 'tablet', 'desktop'], claimedBy: clip(m.claimedBy, 60), set: m.set ? clip(m.set, 40) : null, setLabel: m.set && m.setLabel ? clip(m.setLabel, 60) : null, session: m.session ? s8(m.session) : null, approvalId: m.approvalId || null, version: m.version || 1,
  review: m.review ? { verdict: m.review.verdict, comment: clip(m.review.comment, 300), at: m.review.at, via: m.review.via } : null });
function group(list) { // newest first, grouped by screen (the screen with the newest preview first)
  const rows = list.slice().sort((a, b) => (a.ts < b.ts ? 1 : a.ts > b.ts ? -1 : (Number(b.id.slice(2)) - Number(a.id.slice(2)))));
  const map = new Map(); for (const m of rows) { const k = m.screen || ''; if (!map.has(k)) map.set(k, []); map.get(k).push(slim(m)); }
  return [...map].map(([screen, items]) => ({ screen, items }));
}
// design sets of one product (one design round / Claude session each), newest first. set null = older designs made before sets existed.
function setsOf(list) {
  const map = new Map();
  for (const m of list) {
    const k = m.set || null; let s = map.get(k);
    if (!s) { s = { id: k, label: null, count: 0, pending: 0, decidable: 0, latest: '', session8: null }; map.set(k, s); }
    s.count++; if (m.status === 'in-review') { s.pending++; if (m.approvalId && !['screenshot', 'diff'].includes(m.artifact)) s.decidable++; }
    if (m.ts > s.latest) s.latest = m.ts;
    if (!s.label && m.setLabel) s.label = clip(m.setLabel, 60);
    if (!s.session8 && m.session) s.session8 = s8(m.session);
  }
  return [...map.values()].sort((a, b) => (a.latest < b.latest ? 1 : a.latest > b.latest ? -1 : 0));
}
function pickSet(sets, want) {
  if (want === '_none') return sets.find((s) => s.id === null) ? null : (sets[0] ? sets[0].id : null);
  return sets.find((s) => s.id === want) ? want : (sets[0] ? sets[0].id : null);
}
function inSet(list, setId) { return list.filter((m) => (m.set || null) === setId); }
function productBody(list, wantSet) {
  const sets = setsOf(list); const set = pickSet(sets, wantSet);
  return { sets, set, screens: group(inSet(list, set)) };
}
export async function previewsData(params) {
  const want = String((params && params.get && params.get('product')) || '');
  const wantSet = String((params && params.get && params.get('set')) || '');
  if (DEMO) {
    const all = DEMO_DATA.previews; const prods = DEMO_DATA.products.map((p) => { const l = all.filter((x) => x.manifest.product === p.id); return { id: p.id, name: p.name, count: l.length, latest: l.map((x) => x.manifest.ts).sort().pop() }; }).sort((a, b) => (a.latest < b.latest ? 1 : -1));
    const product = prods.find((x) => x.id === want) ? want : prods[0].id;
    return { available: true, demo: true, products: prods, product, ...productBody(all.filter((x) => x.manifest.product === product).map((x) => x.manifest), wantSet) };
  }
  const P = await pv(), S = await fstore();
  if (!P || !S) return { available: true, demo: false, products: [], product: null, sets: [], set: null, screens: [] };
  const products = [];
  try {
    for (const e of S.listProducts().slice(0, 100)) {
      try { const l = P.listPreviews(e.id); if (l.length) products.push({ id: e.id, name: clip(e.name, 80), count: l.length, latest: l.map((x) => x.ts).sort().pop() }); } catch { /* one broken product must not hide the others */ }
    }
  } catch { return { available: true, demo: false, products: [], product: null, sets: [], set: null, screens: [] }; }
  products.sort((a, b) => (a.latest < b.latest ? 1 : -1));
  const product = products.find((x) => x.id === want) ? want : products[0] ? products[0].id : null;
  let body = { sets: [], set: null, screens: [] }; if (product) {
    try {
      const list = P.listPreviews(product); body = productBody(list, wantSet); const byId = new Map(list.map((m) => [m.id, m]));
      // per picture: can it be part of a whole-set decision? (reason: no-approval | approval = not waiting any more | mismatch | bytes = the file changed). The view builds `expect` from decidable pictures only.
      if (typeof P.previewDecidability === 'function') for (const g of body.screens) for (const it of g.items) { if (it.status !== 'in-review' || ['screenshot', 'diff'].includes(it.artifact)) continue; const r = P.previewDecidability(product, byId.get(it.id)); it.decidable = !r; it.reason = r || null; }
    } catch { body = { sets: [], set: null, screens: [] }; }
  }
  return { available: true, demo: false, products, product, ...body };
}

// ---- tickets
const DEMO_TTL = 60000; const demoTickets = new Map();
export async function previewTicket(b) {
  const product = String(b.product || ''), preview = String(b.preview || ''), theme = b.theme === 'dark' ? 'dark' : b.theme === 'light' || b.theme == null ? 'light' : null;
  if (!theme) throw httpErr(400, 'INVALID_THEME', 'invalid request');
  const P = await pv(); if (!P) throw httpErr(404, 'NOT_FOUND');
  if (DEMO) {
    const hit = DEMO_DATA.previews.find((x) => x.manifest.product === product && x.manifest.id === preview);
    if (!hit) throw httpErr(404, 'NOT_FOUND');
    const { randomBytes } = await import('node:crypto'); const now = Date.now();
    for (const [k, v] of demoTickets) if (v.exp <= now) demoTickets.delete(k);
    if (demoTickets.size >= 50) throw httpErr(429, 'TOO_MANY_TICKETS', 'too many requests');
    const ticket = randomBytes(32).toString('hex'); demoTickets.set(ticket, { hit, theme, exp: now + DEMO_TTL });
    return { ticket, expiresAt: new Date(now + DEMO_TTL).toISOString(), ttlMs: DEMO_TTL, theme, previewId: preview };
  }
  try { return P.issueTicket(product, preview, theme); } catch (e) { throw safeErr(e); }
}
// GET /preview-frame/<ticket> -> { status, headers, body }. Success headers are exactly previewHeaders(); errors are plain text without details.
export async function previewFrame(ticket) {
  const P = await pv();
  const plain = (status) => ({ status, headers: { 'Content-Type': 'text/plain; charset=utf-8', 'Cache-Control': 'no-store', 'X-Content-Type-Options': 'nosniff', 'Content-Security-Policy': "default-src 'none'; sandbox", 'X-Frame-Options': 'SAMEORIGIN' }, body: status === 410 ? 'Expired / Platnosť vypršala' : 'Preview not available / Náhľad nie je dostupný' });
  if (!P) return plain(404);
  try {
    if (DEMO) {
      const key = /^[a-f0-9]{64}$/.test(String(ticket)) ? String(ticket) : null; const tk = key && demoTickets.get(key); if (key) demoTickets.delete(key);
      if (!tk) return plain(404); if (tk.exp <= Date.now()) return plain(410);
      const out = P.renderPreview({ ...tk.hit.manifest, kind: 'mockup-html' }, Buffer.from(tk.hit.html, 'utf8'), { theme: tk.theme });
      return { status: 200, headers: P.previewHeaders(out.contentType), body: out.buf };
    }
    const r = P.redeemTicket(String(ticket));
    return { status: 200, headers: P.previewHeaders(r.contentType), body: r.buf };
  } catch (e) { return plain(e && e.name === 'PreviewError' && [404, 409, 410].includes(e.status) ? e.status : 404); }
}

// ---- owner verdict
export async function previewReviewAction(b, ctx = {}) {
  if (DEMO) throw httpErr(403, 'DEMO', 'demo mode is read-only');
  if (!ctx.strictOk) throw httpErr(403, 'FORBIDDEN', 'forbidden');
  const P = await pv(); if (!P) throw httpErr(404, 'NOT_FOUND');
  let out;
  try {
    const emit = await (async () => { const L = await lib('../hooks/lib.mjs'); return L && L.emit ? (ev) => L.emit({ ...ev, source: 'gui', quality: 'MEASURED' }) : undefined; })();
    out = P.previewReview(String(b.product || ''), String(b.preview || ''), String(b.verdict || ''), typeof b.comment === 'string' ? b.comment : '', { decidedVia: 'gui', by: 'owner', emit });
  } catch (e) { throw safeErr(e); }
  try { const X = await mg(); X.audit('preview.review.source', { preview: out.manifest.id, via: 'gui', origin: ctx.origin || 'absent', secFetchSite: clip(ctx.secFetch && ctx.secFetch.site, 20) }, 'owner'); } catch { /* the verdict is already recorded */ }
  return slim(out.manifest);
}

const SET_SLUG_RE = /^[a-z0-9][a-z0-9-]{0,39}$/;
export async function previewReviewSetAction(b, ctx = {}) {
  if (DEMO) throw httpErr(403, 'DEMO', 'demo mode is read-only');
  if (!ctx.strictOk) throw httpErr(403, 'FORBIDDEN', 'forbidden');
  const P = await pv(); if (!P) throw httpErr(404, 'NOT_FOUND');
  const S = await fstore();
  const product = String(b.product || ''), set = String(b.set || ''), verdict = String(b.verdict || ''), comment = typeof b.comment === 'string' ? b.comment : '';
  if (!S || !S.PRODUCT_ID_RE.test(product)) throw httpErr(400, 'INVALID_PRODUCT', 'invalid request');
  if (set !== '_none' && !SET_SLUG_RE.test(set)) throw httpErr(400, 'INVALID_SET', 'invalid request');
  if (!P.VERDICTS.includes(verdict)) throw httpErr(400, 'INVALID_VERDICT', 'invalid request');
  if (verdict === 'changes' && !comment.trim()) throw httpErr(400, 'COMMENT_REQUIRED', 'invalid request');
  const expect = b.expect;
  if (!Array.isArray(expect) || !expect.length || expect.length > P.MAX_PREVIEWS || expect.some((x) => typeof x !== 'string' || !P.PREVIEW_ID_RE.test(x)) || new Set(expect).size !== expect.length) throw httpErr(400, 'INVALID_EXPECT', 'invalid request');
  let out;
  try {
    const emit = await (async () => { const L = await lib('../hooks/lib.mjs'); return L && L.emit ? (ev) => L.emit({ ...ev, source: 'gui', quality: 'MEASURED' }) : undefined; })();
    out = P.previewReviewSet(product, set, verdict, comment, expect, { decidedVia: 'gui', by: 'owner', emit });
  } catch (e) { throw safeErr(e); }
  try { const X = await mg(); for (const r of out.results) X.audit('preview.review.source', { preview: r.id, via: 'gui', batchId: out.batchId, origin: ctx.origin || 'absent', secFetchSite: clip(ctx.secFetch && ctx.secFetch.site, 20) }, 'owner'); } catch { /* the verdicts are already recorded */ }
  return { batchId: out.batchId, verdict: out.verdict, decided: out.decided, results: out.results, synced: out.synced, manifestPending: out.manifestPending };
}

// ---- Approvals: WHAT the owner approves (security finding N1) - decoded plan and command lines of a plan approval, link target of a design approval
async function approvalDetail(r) {
  const pid = r && r.subject && r.subject.productId; if (!pid) return null;
  if (r.kind === 'design') {
    const base = { kind: 'design', productId: pid, previewId: (r.subject && r.subject.previewId) || null };
    // the design set + screen of the picture, so the Approvals tab can group a whole set into ONE card (decided in the Design Studio)
    if (!(r.subject && r.subject.stage) && /^p-\d{3,5}$/.test(String(base.previewId))) {
      try { const P = await pv(); const m = P ? P.getPreview(pid, base.previewId).manifest : null; if (m) return { ...base, set: m.set ? clip(m.set, 40) : null, setLabel: m.set && m.setLabel ? clip(m.setLabel, 60) : null, screen: clip(m.screen, 40) }; } catch { /* the card stays a plain one */ }
    }
    // a baseline approval shows WHAT is approved: the picture (loaded by the view through preview-image) and the sha256 the approval is bound to
    if (r.subject && r.subject.stage === 'baseline' && /^p-\d{3,5}$/.test(String(base.previewId)) && /^[a-f0-9]{64}$/.test(String(r.subject.rev))) {
      let m = null; try { const P = await pv(); m = P ? P.getPreview(pid, base.previewId).manifest : null; } catch { m = null; }
      return { ...base, stage: 'baseline', sha: r.subject.rev, screen: m ? clip(m.screen, 40) : null, theme: m && m.capture ? clip(m.capture.theme, 10) : null, width: m && m.capture && m.capture.viewport ? Number(m.capture.viewport.width) || null : null };
    }
    return base;
  }
  if (r.kind !== 'plan') return null;
  const S = await fstore(); if (!S) return null;
  const p = S.getProduct(pid); if (!p) return null;
  // a pending approval will lock the CURRENT proposal; a decided one shows what was locked. matches = the approval still covers what is shown.
  const locked = r.status !== 'PENDING' && !!p.lockedBy && String(p.lockedBy.approvalId) === String(r.id); // only the approval that really locked the plan may show the locked data
  const src = r.status === 'PENDING' ? p.commandsProposed : (locked && p.commandsLocked ? Object.fromEntries(Object.entries(p.commandsLocked).map(([g, argv]) => [g, { argv, line: p.commandsProposed && p.commandsProposed[g] && p.commandsProposed[g].line }])) : p.commandsProposed);
  const commands = Object.entries(src || {}).slice(0, 30).map(([gate, c]) => ({ gate, line: clip(c.line, 200), argv: (c.argv || []).slice(0, 64).map((a) => clip(a, 1000)), argvCut: (c.argv || []).slice(0, 64).reduce((n, a) => n + Math.max(0, String(a == null ? '' : a).trim().length - 1000), 0), standard: (() => { try { return !!S.isStandardArgv(p, gate, c.argv); } catch { return false; } })() }));
  let matches = null; try { matches = !!(r.subject.planHash && r.subject.commandsHash && r.subject.planHash === S.hashPlan(p) && p.commandsProposed && r.subject.commandsHash === S.hashCommands(p.commandsProposed)); } catch { matches = null; }
  const pl = p.planLocked && locked ? p.planLocked : S.planInputsOf(p);
  return { kind: 'plan', productId: pid, product: clip(p.name, 80), level: pl.level || null, ui: !!pl.ui, authDataPii: !!pl.authDataPii, targets: (pl.targets || []).slice(0, 20).map((t) => clip(t, 40)), commands, matches };
}
async function withApprovalDetails(view) {
  try {
    const requests = [];
    for (const r of view.requests) {
      let detail = null;
      if (r && (r.kind === 'plan' || r.kind === 'design')) { try { detail = DEMO ? (DEMO_DATA.details[r.id] || null) : await approvalDetail(r); } catch { detail = null; } }
      requests.push(detail ? { ...r, detail } : r);
    }
    return { ...view, requests };
  } catch { return view; }
}
