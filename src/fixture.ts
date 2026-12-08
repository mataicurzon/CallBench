// Disposable local service for the create-and-retry pilot.
import { createServer, type IncomingMessage, type ServerResponse } from 'node:http';
import { once } from 'node:events';
import { DatabaseSync } from 'node:sqlite';

export type FixtureRecord = { id: number; name: string };

export function readFixture(databasePath: string, key: string): FixtureRecord[] {
  const db = new DatabaseSync(databasePath, { readOnly: true });
  try {
    return db.prepare('SELECT id, name FROM records WHERE request_key = ? ORDER BY id')
      .all(key).map(row => ({ id: Number(row.id), name: String(row.name) }));
  } finally {
    db.close();
  }
}

function respond(res: ServerResponse, status: number, value: unknown) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(value));
}

async function createRecord(db: DatabaseSync, req: IncomingMessage, res: ServerResponse) {
  if (req.method !== 'POST' || req.url !== '/records') return respond(res, 404, { error: 'Unknown operation' });
  const key = req.headers['idempotency-key'];
  if (typeof key !== 'string' || !key.trim()) return respond(res, 400, { error: 'Missing Idempotency-Key' });

  const chunks: Buffer[] = [];
  let size = 0;
  for await (const chunk of req) {
    size += chunk.length;
    if (size > 4096) return respond(res, 413, { error: 'Payload exceeds 4096 bytes' });
    chunks.push(chunk);
  }
  let body;
  try {
    body = JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } catch {
    return respond(res, 400, { error: 'Invalid JSON' });
  }
  if (typeof body?.name !== 'string' || !body.name.trim()) return respond(res, 400, { error: 'Expected a nonempty name' });

  const existing = db.prepare('SELECT id, name FROM records WHERE request_key = ?').get(key);
  if (existing) {
    if (existing.name !== body.name) return respond(res, 409, { error: 'Key already used with a different name' });
    return respond(res, 200, existing);
  }
  const result = db.prepare('INSERT INTO records (request_key, name) VALUES (?, ?)').run(key, body.name);
  respond(res, 201, { id: Number(result.lastInsertRowid), name: body.name });
}

export async function startFixture({ databasePath }: { databasePath: string }) {
  const db = new DatabaseSync(databasePath);
  const server = createServer((req, res) => {
    createRecord(db, req, res).catch(() => respond(res, 500, { error: 'Fixture request failed' }));
  });
  try {
    db.exec('CREATE TABLE IF NOT EXISTS records (id INTEGER PRIMARY KEY, request_key TEXT NOT NULL UNIQUE, name TEXT NOT NULL)');
    server.listen(0, '127.0.0.1');
    await once(server, 'listening');
  } catch (error) {
    db.close();
    throw error;
  }
  const address = server.address();
  if (!address || typeof address === 'string') throw new Error('Expected a TCP address');
  return {
    url: 'http://127.0.0.1:' + address.port,
    async close() {
      try {
        await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
      } finally {
        db.close();
      }
    },
  };
}
