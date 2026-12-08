import { randomBytes } from "node:crypto";
import { createServer, type IncomingMessage, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import type { Report } from "./report.js";
import type { ArgumentValue, ReplayDescription, Runner } from "./runner.js";

export interface ViewerOptions {
  report: Report;
  artifacts?: Record<string, { bytes: Uint8Array }>;
  runner?: Runner;
}

export interface ReportViewer {
  url: string;
  close(): Promise<void>;
}

const rasterTypes = new Set(["image/png", "image/jpeg", "image/gif", "image/webp"]);
const inlineTextTypes = new Set(["text/plain", "application/json"]);
const headers = {
  "Cache-Control": "no-store",
  "Content-Security-Policy": "default-src 'none'; style-src 'self'; img-src 'self'; form-action 'self'; base-uri 'none'; frame-ancestors 'none'",
  "Referrer-Policy": "same-origin",
  "X-Content-Type-Options": "nosniff",
};

function send(response: ServerResponse, status: number, type: string, body: string | Uint8Array) {
  response.writeHead(status, { ...headers, "Content-Type": type });
  response.end(body);
}

function escape(text: string): string {
  return text.replace(/[&<>"']/g, (character) => ({
    "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;",
  })[character]!);
}

function json(value: unknown): string {
  return escape(value === undefined ? "No observation recorded" : JSON.stringify(value, null, 2));
}

function field(label: string, value: string | undefined): string {
  return value === undefined ? "" : `<dt>${escape(label)}</dt><dd>${escape(value)}</dd>`;
}

function raster(mediaType: string) {
  return rasterTypes.has(mediaType);
}

function renderEvidence(report: Report, artifactId: string, locator?: string): string {
  const index = report.artifacts.findIndex((artifact) => artifact.id === artifactId);
  if (index < 0) return "";
  const artifact = report.artifacts[index];
  const heading = `<strong>${escape(artifact.id)}</strong> <span class="subtle">${escape(artifact.mediaType)} · declared origin ${escape(artifact.origin)}</span>`;
  const context = `<dl>${field("Location", locator)}${field("Captured", artifact.capturedAt)}</dl>`;
  if (artifact.uri !== undefined) {
    const url = URL.parse(artifact.uri);
    const source = url && (url.protocol === "https:" || url.protocol === "http:")
      ? `<a href="${escape(url.href)}" target="_blank" rel="noopener noreferrer">${escape(artifact.uri)}</a>`
      : escape(artifact.uri);
    return `<li>${heading}${context}<p class="source">${source}</p></li>`;
  }
  const url = `artifact/${index}`;
  const preview = raster(artifact.mediaType)
    ? `<a href="${url}"><img loading="lazy" src="${url}" alt="${escape(artifact.id)}"></a>`
    : `<p><a href="${url}">Open artifact</a></p>`;
  return `<li>${heading}${context}${preview}</li>`;
}

function renderCheck(report: Report, check: Report["checks"][number], index: number, runner?: Runner): string {
  const { operation } = check;
  const invocation = operation.kind !== "command"
    ? `<p>${escape(operation.description ?? operation.kind)}</p>`
    : `<dl>${field("Executable", operation.command.executable)}</dl><p class="label">Arguments</p><pre>${json(operation.command.args)}</pre>`;
  const source = check.expectedFrom
    ? `<p class="subtle">Derived from ${escape(check.expectedFrom.checkId)} at <code>${escape(check.expectedFrom.pointer || "(whole observation)")}</code></p>`
    : "";
  const evidence = (check.evidence ?? []).map(({ artifactId, locator }) =>
    renderEvidence(report, artifactId, locator)).join("");
  return `<article id="check-${index}">
    <div class="check-heading"><h3>${escape(check.id)}</h3><span class="status ${escape(check.status)}">${escape(check.status)}</span></div>
    ${invocation}
    ${check.reason === undefined ? "" : `<p class="reason">${escape(check.reason)}</p>`}
    <div class="observations">
      <div><p class="label">Expected</p><pre>${json(check.expected)}</pre>${source}</div>
      <div><p class="label">Observed</p><pre>${json(check.observed)}</pre></div>
    </div>
    ${evidence ? `<h4>Evidence</h4><ul class="artifacts">${evidence}</ul>` : ""}
    ${replayControl(runner, report, `check-${index}`, check.id)}
  </article>`;
}

function render(report: Report, flagged: Set<number>, reruns: ReadonlyMap<string, string>, runner?: Runner): string {
  const checks = new Map(report.checks.map((check, index) => [check.id, index]));
  const claims = report.claims.map((claim, claimIndex) => {
    const checkLinks = claim.checkIds.flatMap((id) => {
      const index = checks.get(id);
      return index === undefined ? [] : [`<li><a href="#check-${index}">${escape(id)}</a> <span class="status ${escape(report.checks[index].status)}">${escape(report.checks[index].status)}</span></li>`];
    }).join("");
    const needsEvidence = flagged.has(claimIndex);
    return `<article id="claim-${claimIndex}"><h3>${escape(claim.statement)}</h3>
      ${claim.gap === undefined ? "" : `<p class="gap"><strong>Coverage gap</strong> ${escape(claim.gap)}</p>`}
      ${checkLinks ? `<ul class="check-links">${checkLinks}</ul>` : "<p>No checks recorded for this claim.</p>"}
      <form method="post" action="review/${claimIndex}/${needsEvidence ? "clear" : "flag"}">
        ${needsEvidence ? '<p class="gap">Reviewer marked this claim as needing more evidence for this session.</p>' : ""}
        <button>${needsEvidence ? "Clear review flag" : "Mark as needing more evidence"}</button>
      </form>
    </article>`;
  }).join("");
  const limitations = report.limitations?.map((limit) => `<li>${escape(limit)}</li>`).join("");
  return page("Evidence report", `

<p class="label">Verification report</p>
<h1>${escape(report.runId)}</h1>
<dl class="meta">${field("Producer", report.producer)}${field("Declared origin", report.origin)}${field("Environment", report.environment)}${field("Revision", report.revision)}${field("Started", report.startedAt)}${field("Source run", report.sourceRunId)}</dl>
${limitations ? `<aside><h2>Capture limitations</h2><ul>${limitations}</ul></aside>` : ""}
${replayControl(runner, report, "scenario")}
${reruns.size ? `<section><h2>Reruns from this viewer</h2><ul>${Array.from(reruns, ([key, runId]) =>
  `<li><a href="replay/result/${key}">${escape(runId)}</a></li>`).join("")}</ul></section>` : ""}
<section aria-labelledby="claims"><h2 id="claims">Claims</h2>${claims || "<p>No claims recorded.</p>"}</section>
<section aria-labelledby="checks"><h2 id="checks">Checks</h2>${report.checks.map((check, index) => renderCheck(report, check, index, runner)).join("") || "<p>No checks recorded.</p>"}</section>
`);
}

function page(title: string, body: string, prefix = ""): string {
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>CallBench · ${escape(title)}</title><link rel="stylesheet" href="${prefix}viewer.css"></head>
<body><header class="masthead"><div>CallBench</div></header><main>${body}</main></body></html>`;
}

const style = `
:root { color-scheme: light; font: 16px/1.55 Inter, system-ui, sans-serif; color: #172524; background: #f4f6f3; }
* { box-sizing: border-box; }
body { margin: 0; }
.masthead { background: #183934; color: #fff; font-weight: 700; }
.masthead div, main { max-width: 880px; margin: auto; padding: 0 24px; }
.masthead div { padding-top: 15px; padding-bottom: 15px; }
main { padding-top: 34px; padding-bottom: 64px; }
h1 { font-size: clamp(1.8rem, 4vw, 2.8rem); margin: 0 0 16px; line-height: 1.15; }
h2 { font-size: 1.35rem; margin: 0 0 12px; }
h3 { font-size: 1.02rem; margin: 0; }
h4 { margin: 20px 0 5px; }
h1, h3, p, pre, dd { overflow-wrap: anywhere; }
section, aside { margin-top: 28px; }
article { background: #fff; padding: 18px 20px; margin: 10px 0; border: 1px solid #d7e0d9; border-radius: 10px; scroll-margin: 16px; }
article:target { border: 2px solid #2b6756; }
p { margin: 8px 0; }
a { color: #185d4b; text-underline-offset: 3px; }
.replay { margin-top: 18px; }
.replay-field { display: grid; gap: 4px; margin: 10px 0; max-width: 30rem; }
input, select { font: inherit; padding: 5px 8px; }
button { font: inherit; color: #185d4b; padding: 4px 10px; border: 1px solid #9cb4aa; border-radius: 5px; background: #fff; cursor: pointer; }
.meta { display: grid; grid-template-columns: max-content auto; gap: 2px 12px; }
dt, .label, .subtle { color: #4c605a; }
dt { font-weight: 600; }
dd { margin: 0; }
.label { font-size: .78rem; font-weight: 700; letter-spacing: .05em; text-transform: uppercase; }
.check-heading { display: flex; justify-content: space-between; align-items: flex-start; gap: 16px; }
.status { display: inline-block; border-radius: 20px; font-size: .75rem; padding: 2px 10px; font-weight: 650; background: #e8eeea; color: #344941; }
.passed { background: #dff1e7; color: #14533a; }
.failed, .error { background: #f8e5e1; color: #852c23; }
.gap, .reason { border-left: 3px solid #87621c; padding-left: 10px; color: #644b20; }
.observations { display: grid; grid-template-columns: repeat(2, minmax(0, 1fr)); gap: 12px; }
pre { margin: 3px 0; padding: 10px; background: #f0f4f0; border-radius: 5px; white-space: pre-wrap; font: .83rem/1.5 ui-monospace, monospace; }
.check-links, .artifacts { padding-left: 20px; }
.check-links li { margin: 4px 0; }
img { max-width: 100%; max-height: 28rem; object-fit: contain; }
.source { font-family: ui-monospace, monospace; }
@media (max-width: 560px) { .observations { grid-template-columns: minmax(0, 1fr); } main, .masthead div { padding-left: 16px; padding-right: 16px; } }
`;

export async function serveReport({ report, artifacts, runner }: ViewerOptions): Promise<ReportViewer> {
  // A random path limits access to clients that received the open command's URL.
  const root = `/${randomBytes(18).toString("base64url")}/`;
  const flagged = new Set<number>();
  let host: string;
  const reruns = new Map<string, string>();
  const replay = createReplayRoutes(root, report, reruns, runner);
  async function handle(request: IncomingMessage, response: ServerResponse) {
    if (request.headers.host !== host) {
      send(response, 404, "text/plain", "Not found");
      return;
    }
    const path = request.url?.startsWith(root) ? request.url.slice(root.length) : "";
    if (request.method === "POST" && request.headers.origin === `http://${host}`) {
      const review = /^review\/(0|[1-9][0-9]*)\/(flag|clear)$/.exec(path);
      if (review && report.claims[Number(review[1])]) {
        const index = Number(review[1]);
        if (review[2] === "flag") flagged.add(index);
        else flagged.delete(index);
        response.writeHead(303, { ...headers, Location: `${root}#claim-${index}` });
        response.end();
        return;
      }
    }
    if (path.startsWith("replay/") && runner) {
      if (request.method === "POST" && request.headers.origin !== `http://${host}`) {
        send(response, 403, "text/plain", "Replay requires this viewer origin");
        return;
      }
      await replay(request, response, path.slice("replay/".length));
      return;
    }
    if (request.method !== "GET") {
      send(response, 404, "text/plain", "Not found");
      return;
    }
    switch (request.url) {
      case root: return send(response, 200, "text/html; charset=utf-8", render(report, flagged, reruns, runner));
      case `${root}viewer.css`: return send(response, 200, "text/css; charset=utf-8", style);
      case `${root}api/report`: return send(response, 200, "application/json", JSON.stringify(report));
    }
    const match = /^artifact\/(0|[1-9][0-9]*)$/.exec(path);
    const artifact = match ? report.artifacts[Number(match[1])] : undefined;
    if (artifact?.path === undefined || artifacts === undefined || !Object.hasOwn(artifacts, artifact.id)) {
      send(response, 404, "text/plain", "Artifact unavailable");
      return;
    }
    const { bytes } = artifacts[artifact.id];
    const type = artifact.mediaType;
    if (!raster(type) && !inlineTextTypes.has(type)) {
      response.setHeader("Content-Disposition", "attachment");
      send(response, 200, "application/octet-stream", bytes);
      return;
    }
    send(response, 200, type, bytes);
  }
  const server = createServer((request, response) => {
    handle(request, response).catch(() => {
      if (response.headersSent) response.destroy();
      else send(response, 500, "text/plain", "Viewer request failed");
    });
  });
  await new Promise<void>((resolve, reject) => {
    server.once("error", reject);
    server.listen(0, "127.0.0.1", () => {
      host = `127.0.0.1:${(server.address() as AddressInfo).port}`;
      server.off("error", reject);
      resolve();
    });
  });
  return {
    url: `http://${host!}${root}`,
    close: () => new Promise<void>((resolve, reject) => {
      server.close((error) => error ? reject(error) : resolve());
    }),
  };
}

function errorMessage(error: unknown) {
  return error instanceof Error ? error.message : "Unable to replay this check";
}

function replayControl(runner: Runner | undefined, report: Report, scope: string, stepId?: string): string {
  let reason: string;
  if (stepId === undefined ? !report.scenario : !report.checks.find((check) => check.id === stepId)?.replay) {
    reason = "This report has no registered replay recipe for this item.";
  } else if (!runner) {
    reason = "No local runner is available in this viewer.";
  } else {
    try {
      runner.describeReplay(report, stepId);
      return `<p class="replay"><a href="replay/${scope}">Edit and rerun ${stepId ? "check" : "scenario"}</a></p>`;
    } catch (error) {
      reason = errorMessage(error);
    }
  }
  return `<p class="subtle replay">${escape(reason)}</p>`;
}

function editor(report: Report, root: string, scope: string, description: ReplayDescription, values: URLSearchParams, error?: string) {
  const fields = Object.entries(description.fields).map(([name, field]) => {
    const label = escape(name);
    const original = String(description.effectiveArgs[name]);
    const current = values.get(name) ?? original;
    if (!field.editable) return `<p>${label} <code>${escape(original)}</code> (fixed)</p>`;
    const input = field.type === "boolean"
      ? `<select name="${label}"><option ${current === "true" ? "selected" : ""}>true</option>
        <option ${current === "false" ? "selected" : ""}>false</option></select>`
      : `<input name="${label}" type="text" value="${escape(current)}">`;
    return `<label class="replay-field">${label} ${input}<small>Original: ${escape(original)}</small></label>`;
  }).join("");
  return page("Edit replay", `<a href="${root}">Original report</a><h1>Edit replay</h1>
    <dl>${field("Source run", report.runId)}${field("Target", "Local registered check")}
    ${field("Registration", description.checkId)}${field("Revision", description.revision)}${field("Seed", description.seed)}</dl>
    ${error ? `<p role="alert" class="reason">${escape(error)}</p>` : ""}
    <form method="post" action="${root}replay/${scope}">${fields}<button>Preview run</button></form>`, root);
}

async function readOverrides(request: IncomingMessage, description: ReplayDescription, values: URLSearchParams) {
  if (request.headers["content-type"]?.split(";")[0] !== "application/x-www-form-urlencoded") {
    throw new Error("Expected a replay form");
  }
  let body = "";
  let tooLarge = false;
  request.setEncoding("utf8");
  for await (const chunk of request) {
    if (tooLarge) continue;
    body += chunk;
    tooLarge = body.length > 16_384;
  }
  if (tooLarge) throw new Error("Replay form is too large");
  const overrides = Object.create(null) as Record<string, ArgumentValue>;
  for (const [name, value] of new URLSearchParams(body)) {
    if (!description.editableInputs.includes(name)) throw new Error(`Input ${name} is fixed or unknown`);
    if (values.has(name)) throw new Error(`Input ${name} was provided more than once`);
    values.set(name, value);
    const { type } = description.fields[name];
    if (type === "number" && (!value.trim() || !Number.isFinite(Number(value)))) {
      throw new Error(`Input ${name} must be a finite number`);
    }
    if (type === "boolean" && value !== "true" && value !== "false") {
      throw new Error(`Input ${name} must be true or false`);
    }
    overrides[name] = type === "number" ? Number(value) : type === "boolean" ? value === "true" : value;
  }
  return overrides;
}

function checkSummary(check: Report["checks"][number] | undefined) {
  if (!check) return "<p>Check absent from this run</p>";
  return `<p>Verdict: ${escape(check.status)}</p>${check.reason ? `<p>${escape(check.reason)}</p>` : ""}
    <p class="label">Expected</p><pre>${json(check.expected)}</pre>
    <p class="label">Observed</p><pre>${json(check.observed)}</pre>`;
}

function comparison(root: string, original: Report, result: Report, oldInputs: ReplayDescription["effectiveArgs"], stepId?: string) {
  const newChecks = new Map(result.checks.map((check) => [check.id, check]));
  const originalChecks = new Map(original.checks
    .filter((check) => !stepId || stepId === check.id || newChecks.has(check.id))
    .map((check) => [check.id, check]));
  const checks = [...new Set([...originalChecks.keys(), ...newChecks.keys()])].map((id) => `<article><h3>${escape(id)}</h3>
    <div class="observations"><div><p class="label">Original</p>${checkSummary(originalChecks.get(id))}</div>
    <div><p class="label">Rerun</p>${checkSummary(newChecks.get(id))}</div></div></article>`).join("");
  return page("Compare runs", `<a href="${root}">Original report</a><h1>Compare runs</h1>
    <div class="observations"><div><p class="label">Original</p><p>${escape(original.runId)}</p>
    <p class="label">Inputs</p><pre>${json(oldInputs)}</pre></div>
    <div><p class="label">Observed by local runner</p><p>${escape(result.runId)}</p>
    <p class="label">Inputs</p><pre>${json(result.scenario?.effectiveArgs)}</pre></div></div>
    <section><h2>Check results</h2>${checks}</section>`, root);
}

function createReplayRoutes(root: string, report: Report, reruns: Map<string, string>, runner: Runner | undefined) {
  type Pending = { stepId?: string; overrides: Record<string, ArgumentValue>; original: ReplayDescription };
  const pending = new Map<string, Pending>();
  const results = new Map<string, string>();

  return async (request: IncomingMessage, response: ServerResponse, path: string) => {
    if (!runner) return send(response, 404, "text/plain", "No local runner available");
    const html = (status: number, body: string) => send(response, status, "text/html; charset=utf-8", body);
    const runToken = /^run\/([A-Za-z0-9_-]+)$/.exec(path)?.[1];
    if (request.method === "POST" && runToken) {
      const requestToRun = pending.get(runToken);
      pending.delete(runToken);
      if (!requestToRun) return send(response, 404, "text/plain", "This replay preview is no longer available");
      try {
        const { stepId, overrides, original } = requestToRun;
        const result = await runner.rerun(report, { stepId, overrides });
        reruns.set(runToken, result.runId);
        results.set(runToken, comparison(root, report, result, original.effectiveArgs, stepId));
        response.writeHead(303, { ...headers, Location: `${root}replay/result/${runToken}` });
        response.end();
      } catch (error) {
        html(422, page("Replay failed", `<a href="${root}">Original report</a><h1>Replay failed</h1>
          <p class="reason">${escape(errorMessage(error))}</p>`, root));
      }
      return;
    }
    const resultToken = /^result\/([A-Za-z0-9_-]+)$/.exec(path)?.[1];
    if (request.method === "GET" && resultToken) {
      const result = results.get(resultToken);
      if (result) return html(200, result);
    }
    const index = /^check-(0|[1-9][0-9]*)$/.exec(path)?.[1];
    const stepId = index === undefined ? undefined : report.checks[Number(index)]?.id;
    if (path !== "scenario" && stepId === undefined) return send(response, 404, "text/plain", "Replay unavailable");
    let original: ReplayDescription;
    try {
      original = runner.describeReplay(report, stepId);
    } catch (error) {
      return html(422, page("Replay unavailable", `<a href="${root}">Original report</a>
        <h1>Replay unavailable</h1><p class="reason">${escape(errorMessage(error))}</p>`, root));
    }
    const values = new URLSearchParams();
    if (request.method === "GET") return html(200, editor(report, root, path, original, values));
    if (request.method !== "POST") return send(response, 405, "text/plain", "Method not allowed");
    try {
      const overrides = await readOverrides(request, original, values);
      const preview = runner.describeReplay(report, stepId, overrides);
      const key = randomBytes(18).toString("base64url");
      if (pending.size >= 32) pending.delete(pending.keys().next().value!);
      pending.set(key, { stepId, overrides, original });
      html(200, page("Preview replay", `<a href="${root}replay/${path}">Edit inputs</a><h1>Preview replay</h1>
        <dl>${field("Target", "Local registered check")}${field("Registration", preview.checkId)}
        ${field("Revision", preview.revision)}${field("Seed", preview.seed)}</dl>
        <div class="observations"><div><p class="label">Original inputs</p><pre>${json(original.effectiveArgs)}</pre></div>
        <div><p class="label">Effective inputs</p><pre>${json(preview.effectiveArgs)}</pre></div></div>
        <form method="post" action="${root}replay/run/${key}"><button>Run check</button></form>`, root));
    } catch (error) {
      html(422, editor(report, root, path, original, values, errorMessage(error)));
    }
  };
}
