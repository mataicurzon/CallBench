import { randomUUID } from "node:crypto";
import { execFile } from "node:child_process";
import { mkdtemp, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";
import { promisify } from "node:util";
import { DatabaseSync } from "node:sqlite";
import { readFixture, startFixture } from "../dist/fixture.js";

const exec = promisify(execFile);
const options = process.argv.slice(2);
const mismatch = options.includes("--mismatch");
const keepFixture = options.includes("--keep-fixture");
const [reportPath = "pilot-report.json", name = "orchard"] = options.filter((item) => !item.startsWith("--"));
const output = resolve(reportPath);
const seed = await mkdtemp(join(tmpdir(), "callbench-pilot-"));
const databasePath = join(seed, "fixture.sqlite");
const key = randomUUID();
let fixture;
let retained = false;

function check(id, operation, expected, observed, passed) {
  return { id, operation, expected, observed, status: passed ? "passed" : "failed" };
}

async function post(id, expectedStatus, expectedId) {
  const args = [
    "--noproxy", "*", "--silent", "--show-error", "--max-time", "5",
    "--write-out", "\n%{http_code}", "--header", "Content-Type: application/json",
    "--header", `Idempotency-Key: ${key}`, "--data", JSON.stringify({ name }),
    new URL("/records", fixture.url).href,
  ];
  const { stdout } = await exec("curl", args);
  const boundary = stdout.lastIndexOf("\n");
  const body = JSON.parse(stdout.slice(0, boundary));
  const status = Number(stdout.slice(boundary + 1));
  const operation = { kind: "command", command: { executable: "curl", args } };
  return check(id, operation, { status: expectedStatus, name, ...(expectedId !== undefined && { id: expectedId }) },
    { status, body }, status === expectedStatus && body.name === name &&
      Number.isInteger(body.id) && (expectedId === undefined || body.id === expectedId));
}

try {
  fixture = await startFixture({ databasePath });
  const before = await readFixture(databasePath, key);
  const readStep = { kind: "native", description: "Read the record through a separate SQLite connection" };
  const absent = check("absent", readStep, 0, before.length, before.length === 0);
  const create = await post("create", 201);
  create.replay = {
    checkId: "create-record", revision: "v1", target: "local-fixture",
    inputs: { name }, editableInputs: ["name"], prerequisites: [],
  };
  const createId = create.observed.body.id;
  const retry = await post("retry", 200, createId);
  if (mismatch) {
    const db = new DatabaseSync(databasePath);
    try {
      db.prepare("UPDATE records SET name = ? WHERE request_key = ?").run(name + "-unexpected", key);
    } finally {
      db.close();
    }
  }
  const rows = await readFixture(databasePath, key);
  const persisted = check("persisted", readStep, { count: 1, id: createId, name },
    { count: rows.length, rows }, rows.length === 1 && rows[0].id === createId && rows[0].name === name);
  if (keepFixture && Number.isInteger(createId)) {
    persisted.replay = {
      checkId: "read-record", revision: "v1", target: "local-fixture",
      inputs: {}, editableInputs: [], prerequisites: ["Original fixture database is available locally"],
    };
  }
  const report = {
    schemaVersion: "0", runId: randomUUID(), producer: "curl and independent SQLite read",
    origin: "agent", environment: "disposable local fixture",
    claims: [{
      id: "idempotency", statement: "Retrying the same create persists exactly one record with the original ID and name",
      checkIds: ["absent", "create", "retry", "persisted"],
    }],
    checks: [absent, create, retry, persisted], artifacts: [],
  };
  await writeFile(output, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  console.log(output);
  if (persisted.replay) {
    const localConfig = join(seed, "reviewer.json");
    await writeFile(localConfig, JSON.stringify({
      runId: report.runId, databasePath, key, expectedId: createId, expectedName: name,
    }, null, 2), { flag: "wx", mode: 0o600 });
    retained = true;
    console.log("Local reviewer configuration:", localConfig);
  }
  if (report.checks.some((result) => result.status !== "passed")) process.exitCode = 1;
} finally {
  try {
    await fixture?.close();
  } finally {
    if (!retained) await rm(seed, { recursive: true, force: true });
  }
}
