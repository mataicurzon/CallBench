import assert from 'node:assert/strict';
import test from 'node:test';
import { createRunner } from '../dist/runner.js';

test('validates a recorded replay before setup and preserves independently linked results', async () => {
  let calls = 0;
  const runner = createRunner([{
    checkId: 'fixture', revision: 'v1', defaultSeed: 'empty',
    args: {
      name: { type: 'string', default: 'orchard', editable: true },
      limit: { type: 'number', default: 1, editable: false },
    },
    async execute(args) {
      calls++;
      return {
        claims: [],
        checks: [{ id: 'name', operation: { kind: 'native', description: 'Verify recorded name' },
          status: 'passed', expected: args.name, observed: args.name }],
        artifacts: [],
      };
    },
  }]);
  const original = await runner.run('fixture', 'v1');
  assert.throws(() => runner.rerun(original, { overrides: { limit: 2 } }), /Argument is fixed: limit/);
  assert.throws(() => runner.rerun(original, { overrides: { name: 5 } }), /Argument name must be a string/);
  assert.throws(() => runner.rerun({ ...original, scenario: { ...original.scenario, revision: 'missing' } }), /Unavailable local check revision/);
  assert.equal(calls, 1);
  const [exact, edited] = await Promise.all([runner.rerun(original), runner.rerun(original, { overrides: { name: 'cedar' } })]);
  assert.equal(exact.checks[0].observed, 'orchard');
  assert.equal(edited.checks[0].observed, 'cedar');
  assert.equal(exact.sourceRunId, original.runId);
  assert.equal(edited.sourceRunId, original.runId);
  assert.equal(new Set([original.runId, exact.runId, edited.runId]).size, 3);
});

test('reports a cooperative deadline after registration cleanup', async () => {
  let cleaned = false;
  const runner = createRunner([{
    checkId: 'fixture', revision: 'v1', defaultSeed: 'empty', args: {}, timeoutMs: 5,
    async execute(_args, { signal }) {
      const hold = setTimeout(() => {}, 1000);
      try {
        await new Promise((_, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true }));
      } finally {
        clearTimeout(hold);
        cleaned = true;
      }
    },
  }]);
  const report = await runner.run('fixture', 'v1');
  assert.equal(cleaned, true);
  assert.equal(report.checks[0].status, 'error');
  assert.match(report.checks[0].reason, /timed out/);
});
