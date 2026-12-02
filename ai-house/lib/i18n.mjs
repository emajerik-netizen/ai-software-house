// AI Software House - tiny i18n for hook and CLI messages. t(key, vars) -> string.
// Language comes from config.language ('en' default, 'sk'); a missing key falls back to English, then to the key itself.
//
// NAMESPACE CONTRACT (so independent modules never edit each other's message files):
//   - The base files messages/en.json and messages/sk.json hold the legacy keys ("cli.h.status1", "fail:...", "tel.stale", ...).
//   - A module may own a namespace: its keys all start with "<ns>." and live in messages/<ns>.en.json + messages/<ns>.sk.json
//     (ns = [a-z][a-z0-9-]*, e.g. factory, models, preview). The namespace of a key is the text before its first ".".
//   - Lookup order for t("<ns>.x.y", ..., lang): <ns>.<lang>.json -> <lang>.json (base) -> <ns>.en.json -> en.json -> the key itself.
//     A missing namespace file is fine (treated as empty). Files are loaded lazily, once per process.
//   - Every key of <ns>.en.json needs a Slovak twin in <ns>.sk.json with the same {placeholders} (tests check this per namespace).
//   - Owners: factory = factory-store/factory-cli; models = models-cli (task A2); preview = preview-cli (task B1).
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';
import { AsyncLocalStorage } from 'node:async_hooks';

const here = dirname(fileURLToPath(import.meta.url));
const NS_RE = /^([a-z][a-z0-9-]*)\./;
const cache = new Map();
const load = (name) => {
  if (!cache.has(name)) { let v = {}; try { v = JSON.parse(readFileSync(join(here, 'messages', name + '.json'), 'utf8')); } catch { /* missing or invalid file = empty */ } if (!v || typeof v !== 'object' || Array.isArray(v)) v = {}; cache.set(name, v); }
  return cache.get(name);
};

// A caller (the dashboard server) may pin the language for one request (the client asks ?lang=sk): everything run inside withLanguage() uses it.
const pinned = new AsyncLocalStorage();
export const withLanguage = (lang, fn) => (lang === 'sk' || lang === 'en' ? pinned.run(lang, fn) : fn());
export function currentLanguage() {
  const p = pinned.getStore(); if (p) return p;
  const root = process.env.AI_HOUSE_ROOT || join(homedir(), '.claude', 'ai-house');
  try { const l = JSON.parse(readFileSync(join(root, 'config.json'), 'utf8')).language; return l === 'sk' ? 'sk' : 'en'; } catch { return 'en'; }
}

export function t(key, vars = {}, lang = currentLanguage()) {
  const ns = NS_RE.exec(String(key))?.[1];
  const tables = [];
  if (lang !== 'en') { if (ns) tables.push(load(ns + '.' + lang)); tables.push(load(lang)); }
  if (ns) tables.push(load(ns + '.en'));
  tables.push(load('en'));
  let s = key;
  for (const tb of tables) if (Object.hasOwn(tb, key)) { s = tb[key]; break; }
  for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(String(v));
  return s;
}
