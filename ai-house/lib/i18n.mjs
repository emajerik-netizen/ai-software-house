// AI Software House - tiny i18n for hook and CLI messages. t(key, vars) -> string.
// Language comes from config.language ('en' default, 'sk'); a missing key falls back to English, then to the key itself.
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { homedir } from 'node:os';

const here = dirname(fileURLToPath(import.meta.url));
const load = (lang) => { try { return JSON.parse(readFileSync(join(here, 'messages', lang + '.json'), 'utf8')); } catch { return {}; } };
const cache = {};

export function currentLanguage() {
  const root = process.env.AI_HOUSE_ROOT || join(homedir(), '.claude', 'ai-house');
  try { const l = JSON.parse(readFileSync(join(root, 'config.json'), 'utf8')).language; return l === 'sk' ? 'sk' : 'en'; } catch { return 'en'; }
}

export function t(key, vars = {}, lang = currentLanguage()) {
  cache.en ||= load('en');
  if (lang !== 'en') cache[lang] ||= load(lang);
  let s = (cache[lang] && cache[lang][key]) ?? cache.en[key] ?? key;
  for (const [k, v] of Object.entries(vars)) s = s.split('{' + k + '}').join(String(v));
  return s;
}
