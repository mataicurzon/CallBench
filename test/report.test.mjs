import assert from "node:assert/strict";
import { readFileSync } from "node:fs";
import test from "node:test";
import { validateReport } from "../dist/report.js";

function example(name = "passing") {
  return JSON.parse(readFileSync(new URL(`../contract/v0/examples/${name}.json`, import.meta.url)));
}

test("accepts the four v0 contract examples", () => {
  for (const name of ["passing", "mismatch", "error", "external"]) validateReport(example(name));
});

test("multiple checks can cite the same artifact", () => {
  const report = example("external");
  report.checks.push({ ...report.checks[0], id: "another-check" });
  validateReport(report);
});

test("reports duplicate IDs and missing references at the offending field", () => {
  for (const collection of ["claims", "checks", "artifacts"]) {
    const report = example("external");
    report[collection].push(report[collection][0]);
    assert.throws(() => validateReport(report), new RegExp(`/${collection}/1/id:`));
  }
  const report = example("external");
  report.claims[0].checkIds.push("absent");
  assert.throws(() => validateReport(report), /\/claims\/0\/checkIds\/1:/);
  report.claims[0].checkIds.pop();
  report.checks[0].evidence[0].artifactId = "missing";
  assert.throws(() => validateReport(report), /\/checks\/0\/evidence\/0\/artifactId:/);
});

test("resolves JSON pointers only against earlier observations", () => {
  const report = example();
  const from = report.checks[1].expectedFrom;
  for (const observed of [0, null]) {
    report.checks[0].observed = observed;
    validateReport(report);
  }
  report.checks[0].observed = { "a/~": [null] };
  from.pointer = "/a~1~0/0";
  validateReport(report);
  for (const pointer of ["a", "/a~2", "/toString", "/a~1~0/length", "/a~1~0/00", "/a~1~0/1"]) {
    from.pointer = pointer;
    assert.throws(() => validateReport(report), /\/checks\/1\/expectedFrom\/pointer:/);
  }
  from.pointer = "";
  for (const id of ["absent", "count", "retry"]) {
    from.checkId = id;
    assert.throws(() => validateReport(report), /\/checks\/1\/expectedFrom\/checkId:/);
  }
});

test("rejects malformed reports before attempting reference checks", () => {
  const report = example();
  delete report.checks[0].observed;
  assert.throws(() => validateReport(report), /checks\/0.*observed/);
  assert.throws(() => validateReport({ ...example(), startedAt: "yesterday" }), /startedAt/);
});
