#!/usr/bin/env node
import { spawn } from "node:child_process";
import { readFile } from "node:fs/promises";
import { parseArgs } from "node:util";
import { readBundle, writeBundle } from "./bundle.js";

const help = `Usage:
  callbench report <manifest.json> --out <report.cbundle> [--redact-file <secrets.json>]
  callbench open <report.cbundle> [--no-browser]

Package existing evidence for review, or open a portable report in a local browser.
The redaction file is a JSON array of literal sensitive strings.
`;

async function main([command, ...args]: string[]) {
  if ((!command || ["-h", "--help", "help"].includes(command)) || args.includes("--help")) {
    process.stdout.write(help);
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
