import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { fileURLToPath } from "node:url";
import { tmpdir } from "node:os";
import { test } from "node:test";
import { validateReport } from "../dist/report.js";

const cli = fileURLToPath(new URL("../dist/cli.js", import.meta.url));
const run = (...args) => execFileSync(process.execPath, [cli, ...args], {encoding:"utf8", cwd:tmpdir()});
test("agent discovers a version-matched working example offline from any directory", () => {
  assert.match(run("--help"), /callbench explain/);
  assert.match(run("report", "--help"), /unchecked behavior/);
  const output = run("explain");
  assert.match(output, /First Save attempt/);
  const match = output.match(/\x60{3}json\n(.*?)\n\x60{3}/s);
  assert.ok(match);
  const manifest = JSON.parse(match[1]);
  validateReport(manifest);
  assert.equal(manifest.artifacts[0].path, "evidence/save.png");
});
