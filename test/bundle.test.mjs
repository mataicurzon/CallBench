import assert from "node:assert/strict";
import { test } from "node:test";
import { mkdtemp, readFile, rm, symlink, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { readBundle, writeBundle } from "../dist/bundle.js";

async function fixture(t) {
  const dir = await mkdtemp(join(tmpdir(), "cb-bundle-"));
  t.after(() => rm(dir, {recursive:true, force:true}));
  const source = join(dir, "fixture.json");
  const out = join(dir, "result.cbundle");
  const artifact = join(dir, "observations.txt");
  const report = JSON.parse(await readFile(new URL("../contract/v0/examples/external.json", import.meta.url), "utf8"));
  const [first] = report.checks;
  report.checks.push({...first, id:"second"});
  report.claims[0].checkIds.push("second");
  report.artifacts[0] = {id:"screen", origin:"agent", mediaType:"text/plain", path:"observations.txt"};
  report.environment = "auth/token-123";
  await writeFile(artifact, "redact token-123 from output");
  await writeFile(source, JSON.stringify(report));
  return {source, out, artifact, report, dir};
}
test("two checks share portable text evidence and redaction is applied to both manifest and bytes", async t => {
  const {source, out, artifact} = await fixture(t);
  await writeBundle(source, out, {redact:["token-123"]});
  await rm(artifact);
  await rm(source);
  const opened = await readBundle(out);
  assert.equal(opened.report.environment, "auth/[REDACTED]");
  assert.equal(opened.report.checks.length, 2);
  assert.equal(opened.artifacts.screen.bytes.toString(), "redact [REDACTED] from output");
  const modified = JSON.parse(await readFile(out, "utf8"));
  modified.attachments[0].data = Buffer.from("different").toString("base64");
  await writeFile(out, JSON.stringify(modified));
  await assert.rejects(readBundle(out), /digest/);
});
test("both entry points reject a dangling artifact pointer", async t => {
  const {source, out, report} = await fixture(t);
  report.checks[0].evidence[0].artifactId = "gone";
  await writeFile(source, JSON.stringify(report));
  await assert.rejects(writeBundle(source, out), /artifactId/);
  await writeFile(out, JSON.stringify({bundleVersion:1, report, attachments:[]}));
  await assert.rejects(readBundle(out), /artifactId/);
});
test("unavailable and outside-root attachments never publish a partial bundle", async t => {
  const {source, artifact, out, dir} = await fixture(t);
  await rm(artifact);
  await assert.rejects(writeBundle(source, out), /supply the file/);
  await symlink(join(dir, ".."), artifact);
  await assert.rejects(writeBundle(source, out), /outside manifest directory/);
  await assert.rejects(readFile(out), {code:"ENOENT"});
});
