// Rules for the Shorts step (lib/shorts.ts) that are not about drawing.
// Run: npx tsx --test lib/shorts.test.ts

import { test } from 'node:test';
import assert from 'node:assert/strict';

test('autoPickProblem: shorts are found by themselves once per new final cut, never over chosen ones', async () => {
    const { autoPickProblem } = await import('./shorts');
    const ok = { notesApproved: true, finalReady: true, finalCurrent: true, finalAt: 1000, busy: false, suggestedFor: null, chosen: 0 };
    assert.equal(autoPickProblem(ok), null);
    assert.equal(autoPickProblem({ ...ok, suggestedFor: 500 }), null, 'found again on a newer final cut');
    assert.match(autoPickProblem({ ...ok, suggestedFor: 1000 })!, /already found/);
    assert.match(autoPickProblem({ ...ok, chosen: 2 })!, /already chosen/);
    assert.match(autoPickProblem({ ...ok, busy: true })!, /running/);
    assert.match(autoPickProblem({ ...ok, finalCurrent: false })!, /out of date/);
    assert.match(autoPickProblem({ ...ok, finalReady: false })!, /no final cut/);
    assert.match(autoPickProblem({ ...ok, notesApproved: false })!, /notes/);
});
