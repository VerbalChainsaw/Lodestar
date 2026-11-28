import assert from 'node:assert/strict';
import test from 'node:test';
import { fixture } from './helpers/contract.mjs';

const actor = { id: 'agent:session', agent: 'agent', session: 'session', harness: 'test' };
async function setup(t) {
  const f = await fixture(t);
  await f.create('project:test', 'project', { roots: [f.root] }, 'project:test');
  f.change = async (action, input) => f.cli(['decision', action, '--cwd', f.root], await f.request(input,
    [{ kind: 'record', id: 'project:test' }, { kind: 'decision', scope: 'project:test', key: input.key ?? '__injection__' }], 'project:test', actor));
  return f;
}

test('decision history allows reasoned A to B to A and deduplicates identical explanations', async (t) => {
  const f = await setup(t);
  for (const [value, reason] of [['A', 'Initial evidence'], ['B', 'Changed evidence'], ['A', 'New observation supports A']]) {
    const result = await f.change('set', { key: 'build:Choice_A', value, reason, status: 'accepted' });
    assert.equal(result.code, 0, JSON.stringify(result.value));
  }
  const before = await f.cli(['decision', 'show', 'build:Choice_A', '--cwd', f.root]);
  assert.equal(before.value.data.facts[0].value, 'A');
  const repeat = await f.change('set', { key: 'build:Choice_A', value: 'A', reason: 'New observation supports A', status: 'accepted' });
  assert.equal(repeat.code, 0, JSON.stringify(repeat.value));
  assert.equal(repeat.value.data.changed, false);
  const after = await f.cli(['decision', 'show', 'build:Choice_A', '--cwd', f.root]);
  assert.equal(after.value.data.dead.length, before.value.data.dead.length);
  const corrected = await f.change('set', { key: 'build:Choice_A', value: 'A', reason: 'Corrected evidence explanation', status: 'accepted' });
  assert.equal(corrected.value.data.changed, true);
});

test('rejected options and reasons survive a guarded decision write and later startup read', async (t) => {
  const f = await setup(t);
  const args = ['decision', 'show', 'recovery', '--cwd', f.root];
  const before = await f.cli(args);
  const rejected = [{ option: 'Background retry worker', reason: 'Requires a persistent process' },
    { option: 'Second ledger', reason: 'Splits authoritative state' }];
  const request = { v: 5, request_id: 'recovery-decision', write_basis: before.value.data.write_basis,
    input: { key: 'recovery', value: 'Keep one pending handoff', reason: 'Use the existing recovery owner',
      status: 'accepted', rejected_alternative: rejected } };
  const writeArgs = ['decision', 'set', '--cwd', f.root, '--session', 'writer', '--agent', 'fixture'];
  const saved = await f.cli(writeArgs, request);
  assert.equal(saved.code, 0, JSON.stringify(saved.value));
  const receipt = await f.cli(['get', saved.value.receipt_id]);
  assert.equal(receipt.value.data.id, saved.value.receipt_id);
  const retry = await f.cli(writeArgs, request);
  assert.equal(retry.value.request.replayed, true);
  assert.equal(retry.value.receipt_id, saved.value.receipt_id);

  const reader = ['--session', 'reader', '--agent', 'fixture-reader'];
  const shown = await f.cli([...args, ...reader]);
  const startup = await f.cli(['start', '--cwd', f.root, ...reader]);
  assert.equal(shown.value.scope.actor, 'fixture-reader:reader');
  assert.equal(startup.value.scope.actor, shown.value.scope.actor);
  for (const result of [shown.value.data, startup.value.data.decisions]) {
    assert.deepEqual(result.facts[0].rejected_alternative, rejected);
    for (const { option, reason } of rejected) {
      assert.ok(result.projection.includes(option));
      assert.ok(result.projection.includes(reason));
    }
  }
});

test('user boundaries require actual supplied direction to revise across any session', async (t) => {
  const f = await setup(t);
  const direction = { kind: 'user', attribution: 'asserted', reference: 'user:1', instruction: 'Keep the source intact.' };
  assert.equal((await f.change('set', { key: 'source', value: 'keep', reason: 'User scope', status: 'accepted', direction })).code, 0);
  const refused = await f.change('set', { key: 'source', value: 'rewrite', reason: 'Agent preference', status: 'accepted' });
  assert.notEqual(refused.code, 0);
  assert.equal((await f.cli(['decision', 'show', 'source', '--cwd', f.root])).value.data.facts[0].value, 'keep');
  const forged = await f.change('set', { key: 'source', value: 'rewrite', reason: 'Changed direction', status: 'accepted',
    direction: { ...direction, attribution: 'host_observed' } });
  assert.notEqual(forged.code, 0);
  assert.equal((await f.change('set', { key: 'source', value: 'rewrite', reason: 'User revised scope', status: 'accepted',
    direction: { ...direction, reference: 'user:2', instruction: 'Now revise the source.' } })).code, 0);
});

test('decision status and explicit successor preserve their checked head', async (t) => {
  const f = await setup(t);
  assert.equal((await f.change('set', { key: 'build', value: 'old', reason: 'Initial', status: 'accepted' })).code, 0);
  assert.equal((await f.change('status', { key: 'build', reason: 'Missing prerequisite', status: 'blocked' })).code, 0);
  const blocked = await f.cli(['decision', 'show', 'build', '--cwd', f.root]);
  assert.equal(blocked.value.data.blocked[0].value, 'old');
  const result = await f.change('drop', { key: 'build', reason: 'Replacement available', status: 'superseded', successor: { key: 'build:new', value: 'new' } });
  assert.equal(result.code, 0, JSON.stringify(result.value));
  assert.match(JSON.stringify((await f.cli(['decision', 'show', 'build', '--cwd', f.root])).value.data), /build:new/);
});

test('decision keys reject malformed spelling instead of silently conflating it', async (t) => {
  const f = await setup(t);
  for (const key of [' leading', 'trailing ', 'bad\nkey']) {
    await assert.rejects(() => f.change('set', { key, value: 'x', reason: 'x', status: 'accepted' }));
  }
});

test('decision_conflict actions teach the predecessor rules', async (t) => {
  const f = await setup(t);
  const conflict = await f.change('set', { key: 'fresh', value: 'v', reason: 'r', status: 'accepted',
    supersedes_event_id: null });
  assert.notEqual(conflict.code, 0);
  assert.match(JSON.stringify(conflict.value), /decision_conflict/);
  assert.match(JSON.stringify(conflict.value), /supersedes_event_id/);
  assert.equal((await f.change('set', { key: 'fresh', value: 'v', reason: 'r', status: 'accepted' })).code, 0);
});

test('decision_conflict actions teach the resolved-heads rule', async (t) => {
  const f = await setup(t);
  await f.create('note:head', 'note', { text: 'x' });
  const body = await f.request({ key: 'fresh-heads', value: 'v', reason: 'r', status: 'accepted',
    resolved_heads: ['note:head'] },
  [{ kind: 'record', id: 'project:test' }, { kind: 'record', id: 'note:head' },
    { kind: 'decision', scope: 'project:test', key: 'fresh-heads' }], 'project:test', actor);
  const conflict = await f.cli(['decision', 'set', '--cwd', f.root], body);
  assert.notEqual(conflict.code, 0);
  assert.match(JSON.stringify(conflict.value), /decision_conflict/);
  assert.match(JSON.stringify(conflict.value), /heads/);
});
