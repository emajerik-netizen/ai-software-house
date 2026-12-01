// Windows autostart for the Control Center (optional, per user, default OFF). Pure functions, no side effects.
// Chosen mechanism: a small .cmd file in the per-user Startup folder (%APPDATA%\Microsoft\Windows\Start Menu\Programs\Startup).
// Why not a Scheduled Task: it needs no registry or Task Scheduler write, no elevation, can be seen and deleted by the user in Explorer,
// and uninstall is a plain file removal checked by hash. ASSUMPTION: `schtasks /Create /SC ONLOGON` may require an elevated prompt
// on some systems (not verified); the Startup folder never does.
// The server binds to 127.0.0.1 only; the script just calls `house.mjs dashboard --background --no-open` (hidden process, no browser).
import path from 'node:path';

export const STARTUP_FILE = 'ai-house-dashboard.cmd';
export const startupDir = (appdata) => path.win32.join(appdata, 'Microsoft', 'Windows', 'Start Menu', 'Programs', 'Startup');
export const startupPath = (appdata) => path.win32.join(startupDir(appdata), STARTUP_FILE);

// Paths are written with backslashes inside double quotes; the installer already refused " % ! $ ` ' and line breaks in them.
export function startupScript({ node, aih }) {
  const w = (p) => String(p).replace(/\//g, '\\');
  const house = path.win32.join(w(aih), 'bin', 'house.mjs');
  return ['@echo off', 'rem AI Software House: starts the local Control Center (127.0.0.1) in the background at login.',
    'rem Created by the AI House installer. Remove it with: node scripts\\install.mjs --dashboard-autostart=off (or the uninstaller).',
    `"${w(node)}" "${house}" dashboard --background --no-open >nul 2>&1`, ''].join('\r\n');
}

// For reference / docs only (never executed by the installer or the tests): the Scheduled Task alternative.
export const schtasksCreateArgs = ({ node, aih, taskName = 'AI Software House Dashboard' }) => ['/Create', '/TN', taskName, '/SC', 'ONLOGON', '/RL', 'LIMITED', '/F',
  '/TR', `"${node}" "${aih}\\bin\\house.mjs" dashboard --background --no-open`];
