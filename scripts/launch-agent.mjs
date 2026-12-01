// macOS LaunchAgent for the Control Center (optional, user level, default OFF). Pure functions, no side effects.
// The server binds to 127.0.0.1 only; the agent just starts it at login (RunAtLoad), it does not restart it on exit.
import path from 'node:path';
const join = path.posix.join; // the plist is macOS-only: always POSIX paths, whatever OS runs the code

export const LAUNCH_AGENT_LABEL = 'com.ai-software-house.dashboard';
export const launchAgentPath = (home) => join(home, 'Library', 'LaunchAgents', LAUNCH_AGENT_LABEL + '.plist');
export const bootoutCommand = () => `launchctl bootout gui/$(id -u)/${LAUNCH_AGENT_LABEL}`;
const esc = (v) => String(v).replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;');

export function launchAgentPlist({ node, aih }) {
  const args = [node, join(aih, 'dashboard', 'server.mjs'), '--no-open', '--pid-file', join(aih, 'state', 'dashboard.pid.json')];
  const log = join(aih, 'state', 'dashboard.log');
  return `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
  <key>Label</key>
  <string>${LAUNCH_AGENT_LABEL}</string>
  <key>ProgramArguments</key>
  <array>
${args.map((x) => `    <string>${esc(x)}</string>`).join('\n')}
  </array>
  <key>RunAtLoad</key>
  <true/>
  <key>KeepAlive</key>
  <false/>
  <key>ProcessType</key>
  <string>Background</string>
  <key>StandardOutPath</key>
  <string>${esc(log)}</string>
  <key>StandardErrorPath</key>
  <string>${esc(log)}</string>
</dict>
</plist>
`;
}
