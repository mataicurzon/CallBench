import { readFile } from "node:fs/promises";
import { readBundle } from "../dist/bundle.js";
import { createReadOnlyRegistration, createRecordRegistration } from "../dist/pilot.js";
import { createRunner } from "../dist/runner.js";
import { serveReport } from "../dist/viewer.js";

const [bundlePath, localConfigPath] = process.argv.slice(2);
if (!bundlePath) {
  console.error("Usage: node examples/open-pilot.mjs <bundle> [local-reviewer.json]");
  process.exit(2);
}

const bundle = await readBundle(bundlePath);
const registrations = [createRecordRegistration()];
if (localConfigPath) {
  // Only an operator-supplied local configuration can select the retained fixture.
  const config = JSON.parse(await readFile(localConfigPath, "utf8"));
  if (config.runId !== bundle.report.runId) {
    throw new Error("Local fixture configuration belongs to another report");
  }
  registrations.push(createReadOnlyRegistration(config));
}

const viewer = await serveReport({ ...bundle, runner: createRunner(registrations) });
console.log(viewer.url);
