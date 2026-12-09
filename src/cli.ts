#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { readBundle, writeBundle } from "./bundle.js";

import { validateReport } from "./report.js";

const help = `Usage:
  callbench report <manifest.json> --out <report.cbundle> [--redact-file <secrets.json>]
  callbench open <report.cbundle> [--no-browser]
  callbench explain

Package evidence you already collected for human review. Open the bundle in a local browser.
Run callbench explain before verification to choose observations to retain.
Example: callbench report manifest.json --out run.cbundle
The redaction file is a JSON array of literal sensitive strings.
`;

const reportHelp = `Usage: callbench report <manifest.json> --out <report.cbundle> [--redact-file <secrets.json>]
Package a v0 manifest and its local evidence into a new offline bundle for human review.
Start with the requested acceptance criteria. Link each observation to a check, preserve
failures and retries, and name any unchecked behavior. Run callbench explain for examples.
Example: callbench report manifest.json --out run.cbundle
`;

async function explain() {
  const guide = await readFile(new URL("../docs/reporting-evidence.md", import.meta.url), "utf8");
  const example = JSON.parse(await readFile(new URL("../contract/v0/examples/external.json", import.meta.url), "utf8"));
  validateReport(example);
  const screenshot = example.artifacts.find(item => item.id === "screen");
  if (!screenshot) throw new Error("Installed example is missing the screenshot artifact");
  delete screenshot.uri;
  screenshot.path = "evidence/save.png";
  validateReport(example);
  process.stdout.write(guide.trimEnd() + "\n\n## Example v0 manifest\n\nPlace your screenshot at evidence/save.png beside the manifest, inside the evidence directory. Use path for local attachments. Use uri for external references that stay outside the bundle.\n\n```json\n" + JSON.stringify(example, null, 2) + "\n```\n");
}

async function main([command, ...args]: string[]) {
  if ((!command || ["-h", "--help", "help"].includes(command)) || args.includes("--help")) {
    process.stdout.write(command === "report" ? reportHelp : help);
    return;
  }
  if (command === "explain") {
    if (args.length) throw new Error("Usage: callbench explain");
    await explain();
    return;
  }
  if (command === "report") {
    const { values, positionals } = parseArgs({args, allowPositionals: true, options: {
      out: {type: "string"}, "redact-file": {type: "string"}
    }});
    if (positionals.length !== 1 || !values.out) throw new Error("Usage: callbench report <manifest.json> --out <report.cbundle>");
    const redact: unknown = values["redact-file"] ? JSON.parse(await readFile(values["redact-file"], "utf8")) : [];
    if (!Array.isArray(redact) || redact.some(x => typeof x !== "string" || !x)) throw new Error("--redact-file must contain a JSON array of nonempty strings");
    await writeBundle(positionals[0], values.out, {redact});
    console.log(values.out);
    return;
  }
  if (command === "open") {
    const {values, positionals} = parseArgs({args, allowPositionals: true, options: {"no-browser": {type: "boolean"}}});
    if (positionals.length !== 1) throw new Error("Usage: callbench open <report.cbundle>");
    const bundle = await readBundle(positionals[0]);
    const viewerModule = "./viewer.js";
    const {serveReport} = await import(viewerModule);
    const server = await serveReport(bundle);
    console.log(server.url);
    if (!values["no-browser"]) {
      const program = process.platform === "darwin" ? "open" : process.platform === "win32" ? "rundll32.exe" : "xdg-open";
      const browserArgs = process.platform === "win32" ? ["url.dll,FileProtocolHandler", server.url] : [server.url];
      const browser = spawn(program, browserArgs, {stdio: "ignore", detached: true});
      browser.on("error", () => console.error("Open the URL above in a browser."));
      browser.unref();
    }
    for (const signal of ["SIGINT", "SIGTERM"] as const) process.once(signal, () => void server.close());
    return;
  }
  throw new Error(`Unknown command: ${command}. Run callbench --help.`);
}

main(process.argv.slice(2)).catch(error => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
