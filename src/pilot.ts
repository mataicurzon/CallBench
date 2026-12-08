import { mkdtemp, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { isDeepStrictEqual } from 'node:util';
import { readFixture, startFixture } from './fixture.js';
import type { Registration } from './runner.js';
import type { Check, JsonValue } from './report.js';

const statement = 'Retrying a create with the same key persists exactly one record with the returned ID and submitted name';

function checked(id: string, description: string, expected: JsonValue, observed: JsonValue): Check {
  return {
    id, operation: { kind: 'native', description }, expected, observed,
    status: isDeepStrictEqual(expected, observed) ? 'passed' : 'failed',
  };
}

async function submit(url: string, key: string, name: string, signal: AbortSignal) {
  const response = await fetch(url + '/records', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'idempotency-key': key },
    body: JSON.stringify({ name }),
    signal,
  });
  const body: { id?: unknown } = await response.json();
  return { status: response.status, id: typeof body.id === 'number' ? body.id : null };
}

export function createRecordRegistration(options: {
  afterRetry?: (databasePath: string, key: string) => void;
} = {}): Registration {
  return {
    checkId: 'create-record',
    revision: 'v1',
    defaultSeed: 'empty',
    args: {
      name: {
        type: 'string', editable: true, default: 'orchard',
        validate: value => typeof value === 'string' && value.trim() && value.length <= 120
          ? undefined : 'Provide a nonempty name of at most 120 characters',
      },
    },
    async execute(args, { runId, signal }) {
      const directory = await mkdtemp(join(tmpdir(), 'callbench-fixture-'));
      const databasePath = join(directory, 'fixture.sqlite');
      const key = runId;
      const name = String(args.name);
      const checks: Check[] = [];
      const absent = 'Read SQLite for matching rows before the first request';
      const post = 'POST /records with name ' + JSON.stringify(name) + ' and Idempotency-Key ' + key;
      const persisted = 'Read SQLite through an independent connection after retry';
      const skip = (id: string, description: string, expected: JsonValue, reason: string): Check => ({
        id, operation: { kind: 'native', description }, expected, reason, status: 'skipped',
      });
      try {
        const fixture = await startFixture({ databasePath });
        try {
          checks.push(checked('before', absent, 0, readFixture(databasePath, key).length));
          const created = await submit(fixture.url, key, name, signal);
          checks.push(checked('create-status', post, 201, created.status));
          checks.push(checked('create-id', post, true, created.id !== null));
          if (created.status !== 201 || created.id === null) {
            checks.push(skip('retry', post, { status: 200 }, 'First create did not return the expected status and ID'));
            checks.push(skip('persisted', persisted, { count: 1, name }, 'The create-and-retry sequence did not complete'));
          } else {
            const retried = await submit(fixture.url, key, name, signal);
            checks.push(checked('retry', post, { status: 200, id: created.id }, retried));
            options.afterRetry?.(databasePath, key);
            const rows = readFixture(databasePath, key);
            const result = { count: rows.length, id: rows[0]?.id ?? null, name: rows[0]?.name ?? null };
            checks.push(checked('persisted', persisted, { count: 1, id: created.id, name }, result));
          }
        } finally {
          await fixture.close();
        }
      } finally {
        await rm(directory, { recursive: true, force: true });
      }
      return {
        claims: [{ id: 'idempotency', statement, checkIds: checks.map(check => check.id) }],
        checks,
        artifacts: [],
      };
    },
  };
}

export function createReadOnlyRegistration(options: {
  databasePath: string;
  key: string;
  expectedId: number;
  expectedName: string;
}): Registration {
  const { databasePath, key, expectedId, expectedName } = options;
  return {
    checkId: 'read-record', revision: 'v1', defaultSeed: 'existing', args: {},
    async execute() {
      const rows = readFixture(databasePath, key);
      const observed = { count: rows.length, id: rows[0]?.id ?? null, name: rows[0]?.name ?? null };
      const check = checked('persisted', 'Read existing fixture through an independent SQLite connection',
        { count: 1, id: expectedId, name: expectedName }, observed);
      return { claims: [{ id: 'persisted', statement: 'The fixture still contains exactly one matching record', checkIds: [check.id] }], checks: [check], artifacts: [] };
    },
  };
}
