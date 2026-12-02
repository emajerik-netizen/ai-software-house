// Screen inventory + handoff sections + static a11y (Extension 5, E1-1).
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as I from '../ai-house/lib/design-inventory.mjs';
import { scan } from '../ai-house/lib/preview.mjs';

const tpl = readFileSync(join(dirname(fileURLToPath(import.meta.url)), '..', 'ai-house', 'templates', 'design', 'SCREENS.md'), 'utf8');
const HEAD = '| ID | Screen | Purpose | User scenario (who, what, why) | Mandatory? | States covered | Platform | Status |\n|---|---|---|---|---|---|---|---|\n';
const md = (rows) => '# x\n\n' + HEAD + rows.join('\n') + '\n\n## Check list\n- [ ] Onboarding\n- [x] Help\n- [ ] Offline (N/A - no offline)\n';

test('template: the sample row is flagged as example, not counted as a screen', () => {
  const r = I.checkInventory(I.parseInventory(tpl));
  assert.equal(r.screens, 0); assert.equal(r.ok, false); assert.equal(r.gaps.example.length, 1);
});
test('complete inventory passes; checklist open count ignores N/A and done', () => {
  const r = I.checkInventory(I.parseInventory(md(['| S-01 | Orders | find | "A clerk searches an order by number." | yes | default, loading, empty, error | web | DRAFT |'])));
  assert.equal(r.ok, true); assert.equal(r.screens, 1); assert.equal(r.checklistOpen, 1);
});
test('every mandatory function needs a scenario (placeholder = gap); optional screens do not', () => {
  const r = I.checkInventory(I.parseInventory(md(['| S-01 | A | p | ... | yes | loading, empty, error | web | DRAFT |', '| S-02 | B | p |  | no | default | web | DRAFT |', '| S-03 | C | p | short | yes | loading, empty, error | web | DRAFT |'])));
  assert.deepEqual(r.gaps.scenario.map((x) => x.id), ['S-01', 'S-03']);
});
test('missing loading / empty / error states, N/A with a reason accepted, bad status and duplicates', () => {
  const r = I.checkInventory(I.parseInventory(md([
    '| S-01 | A | p | "A user does a thing here." | yes | default, loading | web | DRAFT |',
    '| S-02 | B | p | "A user does another thing." | yes | loading, error, empty (N/A - static page) | web | MOCKUP |',
    '| S-02 | C | p | "A user does a third thing." | yes | loading, empty, error | web | WEIRD |'])));
  assert.deepEqual(r.gaps.states.map((x) => [x.id, x.missing.join()]), [['S-01', 'empty,error']]);
  assert.equal(r.gaps.duplicate.length, 1); assert.equal(r.gaps.status[0].status, 'WEIRD');
});
test('no table is a problem', () => { const r = I.checkInventory(I.parseInventory('# nothing')); assert.equal(r.ok, false); assert.equal(r.problems[0].code, 'no-table'); });

test('handoff sections', () => {
  const s = I.handoffSections('# h\n## Screen\nabc\n## States\n- ...\n');
  assert.equal(s.sections.Screen, 'abc'); assert.equal(I.isStubText(s.sections.States), true); assert.equal(I.isStubText('real text'), false);
  assert.equal(I.HANDOFF_SECTIONS.length, 12);
});
test('static a11y: img alt, input labels (for=, wrapping label, aria-label)', () => {
  const html = '<img src="data:image/png;base64,AA" alt=""><img src="data:image/png;base64,AA"><label for="a">A</label><input id="a"><label>B<input></label><input aria-label="c"><input><input type="hidden"><button>x</button>';
  const r = I.a11yStatic(scan(html).tags);
  assert.deepEqual(r['img-alt'], { applicable: 2, failed: 1 }); assert.deepEqual(r['input-labels'], { applicable: 4, failed: 1 });
});
