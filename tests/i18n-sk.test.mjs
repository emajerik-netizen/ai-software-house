// Slovak UI completeness: every T()/TF()/TP() key of the dashboard has a Slovak entry (and no unused or duplicate entries), plural forms,
// relative times, Intl number / date formats, server texts (per request language), CLI (`aih models`, help) and the validation messages.
import { test, before, after } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, writeFileSync, mkdirSync, copyFileSync, readdirSync } from 'node:fs';
import { join } from 'node:path';
import { spawn } from 'node:child_process';
import vm from 'node:vm';
import http from 'node:http';
import { REPO, tempHome, run, seedClaude, baseEnv, aihRunIn, withFakeClaude } from './helpers.mjs';
import { t as msg } from '../ai-house/lib/i18n.mjs';
import { APPROVAL_KINDS } from '../ai-house/lib/manage.mjs';

const read = (f) => readFileSync(join(REPO, f), 'utf8');
const SK = JSON.parse(read('dashboard/i18n/sk.json'));
const JS = read('dashboard/agenti.js') + '\n' + read('dashboard/preview-view.js') + '\n' + read('dashboard/factory-view.js') + '\n' + read('dashboard/design-view.js') + '\n' + read('dashboard/compare-view.js') + '\n' + read('dashboard/shell.js') + '\n' + read('dashboard/mc/nav-model.js') + '\n' + read('dashboard/mc/graph.js') + '\n' + read('dashboard/mc/graph-model.js') + '\n' + read('dashboard/index.html');
const INSTALL = join(REPO, 'scripts', 'install.mjs');

test('every T / TF / TP key and data-i18n text has a Slovak entry; TP entries carry three forms; no duplicate or unused keys', () => {
  const used = new Set(); const missing = [];
  for (const m of JS.matchAll(/\bT([FP]?)\(\s*('(?:[^'\\]|\\.)*'|"(?:[^"\\]|\\.)*")(?:\s*,\s*('(?:[^'\\]|\\.)*'))?/g)) {
    if (m[2] === "'one'" || m[2] === "'many'") continue; // the TP definition itself
    const key = eval(m[1] === 'P' ? m[3] : m[2]); used.add(key); // TP(one, many, n): the dictionary entry is the "many" text
    if (!(key in SK)) missing.push(key);
    if (m[1] === 'P') assert.equal(String(SK[key]).split('|').length, 3, 'TP needs "one|few|many": ' + key);
  }
  for (const m of JS.matchAll(/data-i18n(?:-aria)?="([^"]*)"/g)) { used.add(m[1]); if (!(m[1] in SK)) missing.push(m[1]); }
  assert.deepEqual(missing, [], 'missing Slovak entries');
  const raw = read('dashboard/i18n/sk.json'); const seen = new Set(); const dup = [];
  for (const m of raw.matchAll(/^  ("(?:[^"\\]|\\.)*"):/gm)) { if (seen.has(m[1])) dup.push(m[1]); seen.add(m[1]); }
  assert.deepEqual(dup, [], 'duplicate keys');
  // keys used through a variable (T(kind), T(c), T(String(status)), the page title / demo banner via shell.js)
  const dynamic = new Set(['success', 'partial', 'fail', 'cancelled', 'ask', 'deny', 'other', 'passed', 'failed', 'unused', 'builtin', 'reads', 'fable', 'max-mode', 'permissions', 'mcp', 'architecture', 'destructive', 'migration', 'production', 'extra-usage', 'install', 'advisor', 'plan', 'design', 'acceptance', 'signing', 'release',
    'Backlog', 'Ready', 'In Progress', 'Blocked', 'Review', 'Testing', 'Approval', 'Done', 'Failed', 'Unknown', 'AI Software House - Control Center', 'DEMO DATA – synthetic, not real telemetry']);
  assert.deepEqual(Object.keys(SK).filter((k) => !used.has(k) && !dynamic.has(k)), [], 'unused Slovak entries');
  // the audited English leftovers are translated
  for (const [k, v] of Object.entries({ Sessions: 'Relácie', Ready: 'Pripravené', 'In Progress': 'Rozpracované', Done: 'Hotové', Thinking: 'Uvažovanie', Skills: 'Zručnosti', 'Docs-only': 'Len dokumentácia', Effort: 'Úsilie', 'Graphify-first': 'Najprv Graphify', 'Human Owner': 'Ľudský vlastník', Theme: 'Téma', 'Requested by': 'Žiadateľ', 'Reports to': 'Nadriadený', 'Live agents': 'Live agenti', 'Audit log': 'Auditný záznam' })) assert.equal(SK[k], v, k);
});

// run dashboard/agenti.js in a stub DOM to reach its formatting helpers (window.AIH_TEST exposes them)
function load(lang) {
  const noop = () => {}; const win = { AIH_LANG: lang, AIH_I18N: lang === 'sk' ? SK : {}, AIH_TEST: true, addEventListener: noop };
  const ctx = vm.createContext({ window: win, document: { addEventListener: noop, querySelector: () => null, hidden: false }, location: { search: '' }, URLSearchParams, Intl, Date, console, setTimeout, clearTimeout, setInterval, CSS: { escape: (x) => x } });
  vm.runInContext(read('dashboard/agenti.js'), ctx); return win.__aihTest;
}
const ws = (s) => String(s).replace(/[\s  ]+/g, ' ');

test('Slovak plurals: 1 / 2-4 / 5+ (and the English one / many)', () => {
  const sk = load('sk'); const en = load('en');
  const things = (n) => sk.TP('{0} thing is waiting for you', '{0} things are waiting for you', n);
  assert.equal(things(1), 'Na teba čaká 1 vec'); assert.equal(things(2), 'Na teba čakajú 2 veci'); assert.equal(things(4), 'Na teba čakajú 4 veci'); assert.equal(things(5), 'Na teba čaká 5 vecí'); assert.equal(things(11), 'Na teba čaká 11 vecí');
  const failed = (n) => sk.TP('...and 1 more failed task', '...and {0} more failed tasks', n);
  assert.equal(failed(1), '...a ďalšia zlyhaná úloha'); assert.equal(failed(3), '...a ďalšie 3 zlyhané úlohy'); assert.equal(failed(7), '...a ďalších 7 zlyhaných úloh');
  assert.equal(sk.TP('{0} active subordinate is reporting progress', '{0} active subordinates are reporting progress', 1), '1 aktívny podriadený hlási priebeh');
  assert.equal(sk.TP('{0} active subordinate is reporting progress', '{0} active subordinates are reporting progress', 3), '3 aktívni podriadení hlásia priebeh');
  assert.equal(sk.TP('{0} active subordinate is reporting progress', '{0} active subordinates are reporting progress', 6), '6 aktívnych podriadených hlási priebeh');
  assert.equal(sk.TP('1 item with your own baseline (MANUAL)', '{0} items with your own baseline (MANUAL)', 2), '2 položky s tvojím odhadom bez AI (ručne zadané)');
  assert.equal(sk.TP('1 item with your own baseline (MANUAL)', '{0} items with your own baseline (MANUAL)', 9), '9 položiek s tvojím odhadom bez AI (ručne zadané)');
  assert.equal(sk.TP('Daily token usage over the last day', 'Daily token usage over the last {0} days', 7), 'Denná spotreba tokenov za posledných 7 dní');
  assert.equal(sk.TP('Daily token usage over the last day', 'Daily token usage over the last {0} days', 3), 'Denná spotreba tokenov za posledné 3 dni');
  assert.equal(en.TP('{0} thing is waiting for you', '{0} things are waiting for you', 1), '1 thing is waiting for you'); assert.equal(en.TP('{0} thing is waiting for you', '{0} things are waiting for you', 3), '3 things are waiting for you');
});

test('Slovak relative times and Intl formats (decimal comma, mil. / tis., "1,23 $", dates)', () => {
  const sk = load('sk'); const en = load('en');
  const ago = (min) => new Date(Date.now() - min * 60000 - 5000).toISOString();
  assert.equal(sk.relT(ago(5)), 'pred 5 min'); assert.equal(sk.relT(ago(120)), 'pred 2 h'); assert.equal(sk.relT(ago(1)), 'pred 1 min'); assert.equal(en.relT(ago(5)), '5 min ago');
  assert.equal(sk.TF('{0} s ago', 7), 'pred 7 s'); assert.equal(sk.TF('{0} d ago', 3), 'pred 3 d');
  assert.equal(ws(sk.fmtTok(1234567)), '1,2 mil.'); assert.equal(ws(sk.fmtTok(15000)), '15 tis.'); assert.equal(en.fmtTok(1234567), '1.2 M'); assert.equal(en.fmtTok(15000), '15 k');
  assert.equal(ws(sk.fmtUsd(1.234)), '≈ 1,23 $'); assert.equal(en.fmtUsd(1.234), '≈ $1.23');
  assert.equal(ws(sk.pct(0.256)), '25,6 %'); assert.equal(en.pct(0.256), '25.6 %');
  assert.equal(ws(sk.fmtDay('2026-11-30')), '30. 11. 2026'); assert.equal(sk.fmtDay('not a day'), 'not a day');
  sk.st.expert = true; assert.equal(ws(sk.fmtTok(1234567)), '1,23 mil.'); assert.equal(ws(sk.fmtUsd(0.5)), '0,500 $');
});

// ---- server: texts per request language (config.language is re-read, no restart) ----
let child, port, home, root;
const req = (path, { method = 'GET', headers = {}, body } = {}) => new Promise((resolve, reject) => {
  const r = http.request({ host: '127.0.0.1', port, path, method, headers: { Host: `127.0.0.1:${port}`, ...headers } }, (res) => { let d = ''; res.on('data', (c) => (d += c)); res.on('end', () => resolve({ status: res.statusCode, text: d })); });
  r.on('error', reject); if (body) r.write(body); r.end();
});
before(async () => {
  home = tempHome(); root = join(home, '.claude', 'ai-house'); mkdirSync(join(root, 'events'), { recursive: true });
  for (const f of ['pricing.json', 'org.json']) copyFileSync(join(REPO, 'ai-house', 'defaults', f), join(root, f));
  writeFileSync(join(root, 'config.json'), JSON.stringify({ language: 'sk' }));
  child = spawn(process.execPath, [join(REPO, 'dashboard', 'server.mjs'), '--port', '0', '--no-open'], { env: baseEnv(home), stdio: ['ignore', 'pipe', 'pipe'] });
  port = await new Promise((resolve, reject) => { let buf = ''; const t = setTimeout(() => reject(new Error('server did not start: ' + buf)), 10000); child.stdout.on('data', (c) => { buf += c; const m = /127\.0\.0\.1:(\d+)\//.exec(buf); if (m) { clearTimeout(t); resolve(Number(m[1])); } }); child.stderr.on('data', (c) => { buf += c; }); });
});
after(() => child && child.kill());

test('server texts follow config.language per request: telemetry reason, unavailable list, usage quality, errors, i18n.js', async () => {
  let d = JSON.parse((await req('/api/agents?fresh')).text);
  assert.match(d.telemetry.reason, /Zatiaľ žiadne udalosti/); assert.match(d.unavailable[0].metric, /Skutočne fakturované/); assert.match(d.usage.quality, /nie je to faktúra/);
  assert.match((await req('/i18n.js')).text, /AIH_LANG="sk"/);
  const bad = await req('/api/agents/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' }); assert.equal(bad.status, 403); assert.equal(JSON.parse(bad.text).error, 'chýba token');
  // switch to English without restarting the server
  writeFileSync(join(root, 'config.json'), JSON.stringify({ language: 'en' }));
  d = JSON.parse((await req('/api/agents?fresh')).text); assert.match(d.telemetry.reason, /No events yet/); assert.match(d.unavailable[0].metric, /Actually billed cost/);
  assert.match((await req('/i18n.js')).text, /AIH_LANG="en"/); assert.equal(JSON.parse((await req('/api/agents/config', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}' })).text).error, 'missing token');
  writeFileSync(join(root, 'config.json'), JSON.stringify({ language: 'sk' }));
});

test('server t(): Slovak for sample texts, English fallback for a missing key, machine codes untouched', () => {
  assert.match(msg('tel.stale', {}, 'sk'), /staršia ako 24 h/); assert.match(msg('rec.unused', { id: 'x', days: 30 }, 'sk'), /Agent x sa za 30 dní nepoužil/); assert.match(msg('appr.note', {}, 'sk'), /Rozhodnutie v GUI/);
  assert.equal(msg('rec.unused', { id: 'x', days: 30 }, 'en'), 'Agent x was not used in 30 days - consider merging it or sharpening its description.'); assert.equal(msg('no.such.key', {}, 'sk'), 'no.such.key');
});

test('CLI in Slovak: `aih models`, errors, help and validation messages honour config.language; English stays the default', () => {
  const h = tempHome(); const c = seedClaude(h); const env = withFakeClaude(h, []);
  assert.equal(run(INSTALL, ['--yes'], { home: h, env }).code, 0);
  const A = (args) => aihRunIn(h, args, env);
  assert.match(A(['models']).out, /Models by role \(tier\)/); assert.match(A(['help']).out, /aih - AI Software House launcher/);
  const cf = join(c, 'ai-house', 'config.json'); const cfg = JSON.parse(readFileSync(cf, 'utf8')); cfg.language = 'sk'; writeFileSync(cf, JSON.stringify(cfg, null, 2) + '\n');
  const m = A(['models']); assert.equal(m.code, 0, m.err); assert.match(m.out, /Modely podľa rolí \(stupňov\) – zdroj: anthropic – dostupnosť ešte nebola skontrolovaná/); assert.match(m.out, /\(dodaný model\)/); assert.match(m.out, /Zmena: aih models set <stupeň>=<id-modelu>/);
  const bad = A(['models', 'set', 'bogus=sonnet']); assert.notEqual(bad.code, 0); assert.match(bad.err, /neznámy stupeň "bogus"/);
  const nokn = A(['models', 'set', 'top=brand-new']); assert.match(nokn.err, /nie je v zozname zistených modelov/);
  const ok = A(['models', 'set', 'standard=haiku']); assert.equal(ok.code, 0, ok.err); assert.match(ok.out, /Platí pre nové relácie \(nová relácia Claude Code\)/);
  assert.match(A(['help']).out, /spúšťač AI Software House/); assert.match(A(['status']).out, /AI House · režim .* · orchestrácia ZAP · telemetria/);
  assert.match(A(['mode', 'TURBO']).err, /Chyba: Režim musí byť ECO, BALANCED alebo MAX\./);
  assert.match(A(['rate', 'x', '9']).err, /Chyba: Hodnotenie musí byť 1–5\./);
  assert.match(A(['agent', 'register', 'ab!', '--dept', 'x']).err, /Neplatný názov agenta/);
  // machine-read output stays English whatever the language: ids and "OK ..." lines
  const item = A(['item', 'start', 'Test task', '--level', 'L2']); assert.equal(item.code, 0, item.err); assert.match(item.out.trim(), /^W-\d{8}-[0-9a-f]{6}$/);
  assert.match(A(['item', 'done', item.out.trim(), 'success']).out, /^OK W-/); assert.match(A(['approval']).out, /^Pending: 0/);
});

// ---- Extension 4 / P1a additions (independent QA, task A5): namespaces, guard texts, approval kinds ----
const MSG = join(REPO, 'ai-house', 'lib', 'messages');
const loadMsg = (n) => JSON.parse(readFileSync(join(MSG, n + '.json'), 'utf8'));
const ph = (s) => [...String(s).matchAll(/\{([A-Za-z0-9_]+)\}/g)].map((m) => m[1]).sort().join(',');

test('message files: every <ns>.en.json has a <ns>.sk.json twin (and vice versa) with the same keys and {placeholders}; keys carry their namespace prefix', () => {
  const files = readdirSync(MSG).filter((f) => f.endsWith('.json')).map((f) => f.slice(0, -5));
  const nsEn = files.filter((f) => /^[a-z][a-z0-9-]*\.en$/.test(f)).map((f) => f.slice(0, -3));
  const nsSk = files.filter((f) => /^[a-z][a-z0-9-]*\.sk$/.test(f)).map((f) => f.slice(0, -3));
  assert.deepEqual(nsEn.sort(), nsSk.sort(), 'namespace file without a twin');
  assert.ok(nsEn.includes('factory') && nsEn.includes('models'), 'expected namespaces factory + models');
  for (const ns of nsEn) {
    const en = loadMsg(ns + '.en'), sk = loadMsg(ns + '.sk');
    assert.deepEqual(Object.keys(en).filter((k) => !(k in sk)), [], ns + ': keys missing in sk');
    assert.deepEqual(Object.keys(sk).filter((k) => !(k in en)), [], ns + ': keys only in sk');
    for (const k of Object.keys(en)) {
      assert.ok(k.startsWith(ns + '.'), `${ns}: key without prefix: ${k}`);
      assert.equal(ph(sk[k]), ph(en[k]), `${ns}: placeholders differ for ${k}`);
      assert.ok(String(sk[k]).trim() && String(en[k]).trim(), `${ns}: empty text for ${k}`);
    }
  }
});

test('base messages: every English key has a Slovak twin with the same {placeholders}; every guard.* reason used by the hooks exists in en and sk', () => {
  const en = loadMsg('en'), sk = loadMsg('sk');
  assert.deepEqual(Object.keys(en).filter((k) => !(k in sk)), [], 'base en keys missing in sk');
  for (const k of Object.keys(en)) assert.equal(ph(sk[k]), ph(en[k]), 'placeholders differ for ' + k);
  const used = new Set();
  for (const f of ['guard.mjs', 'guard-win.mjs']) for (const m of readFileSync(join(REPO, 'ai-house', 'hooks', f), 'utf8').matchAll(/'(guard\.(?:deny|ask)\.[a-z_]+)'/g)) used.add(m[1]);
  assert.ok(used.has('guard.deny.store') && used.has('guard.deny.dashboard_token') && used.has('guard.ask.project_agents'), 'new Extension 4 reasons are used');
  assert.deepEqual([...used].filter((k) => !(k in en) || !(k in sk)), [], 'guard reasons without en/sk text');
  for (const k of ['guard.deny.store', 'guard.deny.store_shell', 'guard.deny.agent_import', 'guard.deny.project_agents', 'guard.ask.project_agents', 'guard.deny.dashboard_token', 'guard.ask.dashboard_token']) assert.notEqual(sk[k], en[k], 'Slovak text differs from English: ' + k);
});

test('literal t("ns.key") calls in ai-house/ resolve to an entry in BOTH languages (no silent English fallback in the Slovak UI)', () => {
  const tabs = {}; for (const f of readdirSync(MSG)) tabs[f.slice(0, -5)] = loadMsg(f.slice(0, -5));
  const walk = (d) => readdirSync(d, { withFileTypes: true }).flatMap((e) => e.isDirectory() ? walk(join(d, e.name)) : /\.mjs$/.test(e.name) ? [join(d, e.name)] : []);
  const miss = [];
  for (const f of walk(join(REPO, 'ai-house'))) for (const m of readFileSync(f, 'utf8').matchAll(/\bt\(\s*(['"`])([a-z][a-z0-9-]*\.[A-Za-z0-9_.-]*[A-Za-z0-9_-])\1/g)) {
    const k = m[2]; const ns = k.split('.')[0];
    const en = [tabs[ns + '.en'], tabs.en].some((x) => x && k in x), sk = [tabs[ns + '.sk'], tabs.sk].some((x) => x && k in x);
    if (!en || !sk) miss.push(`${f.slice(REPO.length + 1)}: ${k} (en:${en} sk:${sk})`);
  }
  assert.deepEqual(miss, [], 'keys used in code without text');
});

test('approval kinds: the new v3 kinds are known, product-bound ones are listed, `fable` stays an accepted alias', () => {
  for (const k of ['plan', 'design', 'acceptance', 'signing', 'release', 'advisor', 'fable']) assert.ok(APPROVAL_KINDS.includes(k), k);
  const md = read('docs/MANUAL.md'); for (const k of ['plan', 'design', 'acceptance', 'signing', 'release']) assert.ok(md.includes('`' + k + '`'), 'MANUAL mentions kind ' + k);
});

// A5-I1 (fixed): the Approvals list renders badge(T(r.kind)) (dashboard/agenti.js), but dashboard/i18n/sk.json has no entry for the
// v3 kinds, so a Slovak user sees the English words plan/design/acceptance/signing/release/advisor.
test('dashboard/i18n/sk.json translates every approval kind the Approvals list can show', () => {
  const kinds = APPROVAL_KINDS.filter((k) => k !== 'other' || !(k in SK));
  assert.deepEqual(kinds.filter((k) => !(k in SK)), [], 'approval kinds without a Slovak dashboard label');
  for (const k of ['plan', 'design', 'acceptance', 'signing', 'release', 'advisor']) assert.ok(SK[k] && SK[k] !== k, k);
});
