import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ACCESS_CHOICES, accessChoicesFor, accessValue, fallbackFields, fieldsFromDraft, wizardTemplates } from './new-agent-flow.ts';
import { NEW_AGENT_FLOW_KEY, readNewAgentFlow, saveNewAgentFlow } from './sidebar-preferences.ts';

const memory = () => { const data = new Map(); return { getItem: (k) => data.get(k) ?? null, setItem: (k, v) => void data.set(k, v), removeItem: (k) => void data.delete(k), data }; };
const template = (id, available = true) => ({ id, name: id.toUpperCase(), role: `${id} role`, description: `${id} description`, instructions: `${id} instructions`, available });

test('three plain choices, the safe one first and recommended', () => {
  assert.deepEqual(ACCESS_CHOICES.map((c) => c.value), ['ask', 'accept_edits', 'full_access']);
  assert.equal(ACCESS_CHOICES.filter((c) => c.recommended).length, 1);
  assert.equal(ACCESS_CHOICES[0].recommended, true);
});

test('only the owner can loosen approvals, and full access needs Claude or Codex', () => {
  assert.deepEqual(accessChoicesFor('claude', false).map((c) => c.value), ['ask']);
  assert.deepEqual(accessChoicesFor('claude', true).map((c) => c.value), ['ask', 'accept_edits', 'full_access']);
  assert.deepEqual(accessChoicesFor('codex', true).map((c) => c.value), ['ask', 'accept_edits', 'full_access']);
  assert.deepEqual(accessChoicesFor('cursor', true).map((c) => c.value), ['ask', 'accept_edits']);
  assert.deepEqual(accessChoicesFor(null, true).map((c) => c.value), ['ask', 'accept_edits']);
});

test('a mode the flow does not offer shows as the safe choice', () => {
  const choices = accessChoicesFor('claude', true);
  assert.equal(accessValue('plan', choices), 'ask');
  assert.equal(accessValue('full_access', accessChoicesFor('cursor', true)), 'ask');
  assert.equal(accessValue('accept_edits', choices), 'accept_edits');
});

test('step 2 starts from a draft, or the sentence alone', () => {
  assert.deepEqual(fieldsFromDraft({ name: 'N', title: 'T', instructions: 'I' }, '  job  '), { name: 'N', title: 'T', description: 'job', instructions: 'I', approval_mode: 'ask' });
  assert.deepEqual(fallbackFields(' Plan my week '), { name: 'New agent', title: '', description: 'Plan my week', instructions: 'You help with this job: Plan my week', approval_mode: 'ask' });
  assert.equal(fallbackFields('   ').instructions, '');
});

test('step 1 offers at most four available templates', () => {
  const all = [template('a'), template('b', false), template('c'), template('d'), template('e'), template('f')];
  assert.deepEqual(wizardTemplates(all, (x) => x).map((t) => t.id), ['a', 'c', 'd', 'e']);
});

test('the flow is off until it is switched on, and off again removes the key', () => {
  const storage = memory();
  assert.equal(readNewAgentFlow(storage), false);
  saveNewAgentFlow(true, storage);
  assert.equal(storage.data.get(NEW_AGENT_FLOW_KEY), 'two-step');
  assert.equal(readNewAgentFlow(storage), true);
  saveNewAgentFlow(false, storage);
  assert.equal(readNewAgentFlow(storage), false);
  assert.equal(storage.data.has(NEW_AGENT_FLOW_KEY), false);
  assert.equal(readNewAgentFlow(null), false);
});
