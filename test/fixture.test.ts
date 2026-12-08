import test from 'node:test';
import assert from 'node:assert/strict';
import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { DatabaseSync } from 'node:sqlite';
import { startFixture, readFixture } from '../src/fixture.ts';

test('create, retry and verify through a separate database connection in two isolated scenarios', async () => {
  const dir = await mkdtemp(join(tmpdir(), 'callbench-fixture-'));
  try {
    for (const name of ['orchard', 'cedar']) {
      const databasePath = join(dir, name + '.db');
      const fixture = await startFixture({ databasePath });
      try {
        const key = 'sample-key';
        assert.deepEqual(readFixture(databasePath, key), []);
        const create = (name: string) => fetch(fixture.url + '/records', {
          method: 'POST', headers: { 'Idempotency-Key': key, 'content-type': 'application/json' },
          body: JSON.stringify({ name }),
        });
        const first = await create(name);
        const retry = await create(name);
        assert.equal(first.status, 201);
        assert.equal(retry.status, 200);
        const record = await first.json();
        assert.deepEqual(await retry.json(), record);
        assert.equal(record.name, name);
        assert.deepEqual(readFixture(databasePath, key), [record]);
        assert.equal((await create('different')).status, 409);
        const db = new DatabaseSync(databasePath);
        try {
          db.prepare('UPDATE records SET name = ? WHERE request_key = ?').run('changed', key);
        } finally {
          db.close();
        }
        assert.deepEqual(readFixture(databasePath, key), [{ id: record.id, name: 'changed' }]);
      } finally {
        await fixture.close();
      }
    }
  } finally {
    await rm(dir, { recursive: true, force: true });
  }
});
