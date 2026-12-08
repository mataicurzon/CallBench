import assert from 'node:assert/strict';
import test from 'node:test';
import { DatabaseSync } from 'node:sqlite';
import { createRecordRegistration } from '../dist/pilot.js';
import { createRunner } from '../dist/runner.js';
import { validateReport } from '../dist/report.js';

test('proves HTTP retry idempotency with an independent SQLite read and edited rerun', async () => {
  const runner = createRunner([createRecordRegistration()]);
  const original = await runner.run('create-record', 'v1');
  const modified = await runner.rerun(original, { overrides: { name: 'cedar' } });
  for (const report of [original, modified]) {
    validateReport(report);
    assert.ok(report.checks.every(check => check.status === 'passed'));
    assert.equal(report.checks.find(check => check.id === 'persisted').observed.count, 1);
  }
  assert.equal(original.checks.find(check => check.id === 'persisted').observed.name, 'orchard');
  assert.equal(modified.checks.find(check => check.id === 'persisted').observed.name, 'cedar');
  assert.equal(modified.sourceRunId, original.runId);
});

test('reports a storage mismatch after both HTTP requests succeed', async () => {
  const runner = createRunner([createRecordRegistration({
    afterRetry(databasePath, key) {
      const db = new DatabaseSync(databasePath);
      try {
        db.prepare('UPDATE records SET name = ? WHERE request_key = ?').run('wrong', key);
      } finally {
        db.close();
      }
    },
  })]);
  const report = await runner.run('create-record', 'v1');
  validateReport(report);
  assert.equal(report.checks.find(check => check.id === 'retry').status, 'passed');
  const persisted = report.checks.find(check => check.id === 'persisted');
  assert.equal(persisted.status, 'failed');
  assert.equal(persisted.expected.name, 'orchard');
  assert.equal(persisted.observed.name, 'wrong');
});

test('reports duplicate persisted rows despite matching create and retry IDs', async () => {
  const runner = createRunner([createRecordRegistration({
    afterRetry(databasePath, key) {
      const db = new DatabaseSync(databasePath);
      try {
        db.exec('ALTER TABLE records RENAME TO originals; CREATE TABLE records AS SELECT * FROM originals');
        db.prepare('INSERT INTO records SELECT id + 1, request_key, name FROM originals WHERE request_key = ?').run(key);
      } finally {
        db.close();
      }
    },
  })]);
  const report = await runner.run('create-record', 'v1');
  validateReport(report);
  assert.equal(report.checks.find(check => check.id === 'retry').status, 'passed');
  const persisted = report.checks.find(check => check.id === 'persisted');
  assert.equal(persisted.status, 'failed');
  assert.equal(persisted.expected.count, 1);
  assert.equal(persisted.observed.count, 2);
});
