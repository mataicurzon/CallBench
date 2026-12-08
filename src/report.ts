import { Ajv2020 } from "ajv/dist/2020.js";
import { fullFormats } from "ajv-formats/dist/formats.js";
import { readFileSync } from "node:fs";

export type JsonValue = null | boolean | number | string | JsonValue[] | { [key: string]: JsonValue };
export type Origin = "agent" | "ci" | "runner" | "human";
type Inputs = Record<string, JsonValue>;

export interface Claim {
  id: string;
  statement: string;
  checkIds: string[];
  gap?: string;
}

export interface Replay {
  checkId: string;
  revision: string;
  target: string;
  inputs: Inputs;
  editableInputs: string[];
  prerequisites: string[];
  credentialRefs?: string[];
}

export type Operation =
  | { kind: "command"; command: { executable: string; args: string[] }; description?: string }
  | { kind: "manual" | "native"; description: string };

export interface Check {
  id: string;
  status: "passed" | "failed" | "error" | "skipped";
  operation: Operation;
  expected: JsonValue;
  observed?: JsonValue;
  expectedFrom?: { checkId: string; pointer: string };
  reason?: string;
  evidence?: { artifactId: string; locator?: string }[];
  replay?: Replay;
}

export interface Artifact {
  id: string;
  mediaType: string;
  origin: Origin;
  path?: string;
  uri?: string;
  sha256?: string;
  capturedAt?: string;
}

export interface Report {
  schemaVersion: "0";
  runId: string;
  sourceRunId?: string;
  producer: string;
  origin: Origin;
  revision?: string;
  environment?: string;
  startedAt?: string;
  limitations?: string[];
  claims: Claim[];
  checks: Check[];
  artifacts: Artifact[];
  scenario?: { checkId: string; revision: string; seed: string; effectiveArgs: Inputs };
}

const ajv = new Ajv2020({ strictTypes: false, strictRequired: false, ownProperties: true });
ajv.addFormat("date-time", fullFormats["date-time"]);
const schema = JSON.parse(readFileSync(new URL("../contract/v0/report.schema.json", import.meta.url), "utf8"));
const matchesSchema = ajv.compile<Report>(schema);

function collectIds(records: { id: string }[], collection: string): Set<string> {
  const ids = new Set<string>();
  records.forEach(({ id }, index) => {
    if (ids.has(id)) throw new Error(`/${collection}/${index}/id: duplicate ID ${JSON.stringify(id)}`);
    ids.add(id);
  });
  return ids;
}

function hasPointer(value: JsonValue, pointer: string): boolean {
  if (pointer === "") return true;
  if (!pointer.startsWith("/") || /~(?![01])/.test(pointer)) return false;
  for (const encoded of pointer.slice(1).split("/")) {
    const key = encoded.replaceAll("~1", "/").replaceAll("~0", "~");
    if (value === null || typeof value !== "object" || !Object.hasOwn(value, key)) return false;
    if (Array.isArray(value)) {
      if (!/^(0|[1-9][0-9]*)$/.test(key)) return false;
      value = value[Number(key)];
    } else {
      value = value[key];
    }
  }
  return true;
}

export function validateReport(value: unknown): asserts value is Report {
  if (!matchesSchema(value)) throw new Error(ajv.errorsText(matchesSchema.errors, { dataVar: "report" }));

  collectIds(value.claims, "claims");
  const checkIds = collectIds(value.checks, "checks");
  const artifactIds = collectIds(value.artifacts, "artifacts");
  value.claims.forEach((claim, i) => {
    claim.checkIds.forEach((id, j) => {
      if (!checkIds.has(id)) throw new Error(`/claims/${i}/checkIds/${j}: unknown check ${JSON.stringify(id)}`);
    });
  });

  const observations = new Map<string, JsonValue>();
  value.checks.forEach((check, i) => {
    check.evidence?.forEach(({ artifactId }, j) => {
      if (!artifactIds.has(artifactId)) {
        throw new Error(`/checks/${i}/evidence/${j}/artifactId: unknown artifact ${JSON.stringify(artifactId)}`);
      }
    });
    if (check.expectedFrom) {
      const { checkId, pointer } = check.expectedFrom;
      const observed = observations.get(checkId);
      if (observed === undefined) {
        throw new Error(`/checks/${i}/expectedFrom/checkId: ${JSON.stringify(checkId)} has no earlier observation`);
      }
      if (!hasPointer(observed, pointer)) {
        throw new Error(`/checks/${i}/expectedFrom/pointer: ${JSON.stringify(pointer)} does not resolve in ${JSON.stringify(checkId)}`);
      }
    }
    if (check.observed !== undefined) observations.set(check.id, check.observed);
  });
}
