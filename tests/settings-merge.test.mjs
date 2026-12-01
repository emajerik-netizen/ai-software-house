import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mergeSettings, stripOurs, serialize, isOurs } from '../scripts/merge-settings.mjs';
import { upsertBlock, removeBlock, MARK_BEGIN } from '../scripts/common.mjs';

const NODE = '/opt/node/bin/node'; const AIH = '/home-x/.claude/ai-house';
const seed = () => ({
  permissions: { allow: ['Bash(ls)'], deny: ['Edit(~/x/**)'] }, theme: 'dark', enabledPlugins: { a: true },
  hooks: { PreToolUse: [{ matcher: 'Bash', hooks: [{ type: 'command', command: 'echo foreign' }] }], Notification: [{ hooks: [{ type: 'command', command: 'say hi' }] }] },
});

test('merge is idempotent: second run is byte-identical', () => {
  const once = serialize(mergeSettings(seed(), { node: NODE, aih: AIH }));
  const twice = serialize(mergeSettings(JSON.parse(once), { node: NODE, aih: AIH }));
  assert.equal(twice, once);
});

test('merge keeps foreign hooks, permissions and other keys', () => {
  const out = mergeSettings(seed(), { node: NODE, aih: AIH });
  assert.deepEqual(out.permissions, seed().permissions);
  assert.equal(out.theme, 'dark');
  assert.deepEqual(out.enabledPlugins, { a: true });
  assert.deepEqual(out.hooks.Notification, seed().hooks.Notification);
  assert.deepEqual(out.hooks.PreToolUse[0], seed().hooks.PreToolUse[0]);
  const ours = out.hooks.PreToolUse.filter((e) => e.hooks.every(isOurs));
  assert.equal(ours.length, 2);
  assert.ok(out.hooks.SessionStart[0].hooks[0].command.includes(`"${NODE}" "${AIH}/hooks/session-init.mjs"`));
});

test('merge replaces our older entries (different paths) instead of duplicating them', () => {
  const old = mergeSettings(seed(), { node: '/old/node', aih: '/old/.claude/ai-house' });
  const upd = mergeSettings(old, { node: NODE, aih: AIH });
  const cmds = JSON.stringify(upd);
  assert.ok(!cmds.includes('/old/'));
  assert.equal(upd.hooks.SessionStart.length, 1);
});

test('stripOurs removes only AI House entries and restores the foreign set', () => {
  const merged = mergeSettings(seed(), { node: NODE, aih: AIH });
  assert.deepEqual(stripOurs(merged), seed());
});

test('stripOurs keeps foreign hooks that share an entry with ours', () => {
  const s = { hooks: { Stop: [{ hooks: [{ type: 'command', command: 'echo mine' }, { type: 'command', command: `"${NODE}" "${AIH}/hooks/telemetry.mjs"` }] }] } };
  assert.deepEqual(stripOurs(s).hooks.Stop[0].hooks, [{ type: 'command', command: 'echo mine' }]);
});

test('merge on empty settings creates only hooks', () => {
  const out = mergeSettings({}, { node: NODE, aih: AIH });
  assert.deepEqual(Object.keys(out), ['hooks']);
  assert.equal(Object.keys(out.hooks).length, 13);
});

test('CLAUDE.md block: upsert is idempotent and remove restores the text', () => {
  for (const base of ['', '# Notes\n', '# Notes\nno trailing newline']) {
    const once = upsertBlock(base, 'block text\n');
    assert.equal(upsertBlock(once, 'block text\n'), once);
    assert.equal(once.split(MARK_BEGIN).length - 1, 1);
    const back = removeBlock(once);
    assert.equal(back.trimEnd(), base.trimEnd());
  }
  const changed = upsertBlock(upsertBlock('# Notes\n', 'first\n'), 'second\n');
  assert.ok(changed.includes('second') && !changed.includes('first'));
});
