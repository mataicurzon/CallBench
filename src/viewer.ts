import { randomBytes } from "node:crypto";
import { createServer, type ServerResponse } from "node:http";
import type { AddressInfo } from "node:net";

import type { Report } from "./report.js";

export interface ViewerOptions {
  report: Report;
  artifacts?: Record<string, { bytes: Uint8Array }>;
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
  "Referrer-Policy": "no-referrer",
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
  const heading = `<strong>${escape(artifact.id)}</strong> <span class="subtle">${escape(artifact.mediaType)} · ${escape(artifact.origin)}</span>`;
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

function renderCheck(report: Report, check: Report["checks"][number], index: number): string {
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
  </article>`;
}

function render(report: Report, flagged: Set<number>): string {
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
  return `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><meta name="viewport" content="width=device-width, initial-scale=1">
<title>CallBench · Evidence report</title><link rel="stylesheet" href="viewer.css"></head>
<body><header class="masthead"><div>CallBench</div></header><main>
<p class="label">Verification report</p>
<h1>${escape(report.runId)}</h1>
<dl class="meta">${field("Producer", report.producer)}${field("Origin", report.origin)}${field("Environment", report.environment)}${field("Revision", report.revision)}${field("Started", report.startedAt)}${field("Source run", report.sourceRunId)}</dl>
${limitations ? `<aside><h2>Capture limitations</h2><ul>${limitations}</ul></aside>` : ""}
<section aria-labelledby="claims"><h2 id="claims">Claims</h2>${claims || "<p>No claims recorded.</p>"}</section>
<section aria-labelledby="checks"><h2 id="checks">Checks</h2>${report.checks.map((check, index) => renderCheck(report, check, index)).join("") || "<p>No checks recorded.</p>"}</section>
</main></body></html>`;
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

export async function serveReport({ report, artifacts }: ViewerOptions): Promise<ReportViewer> {
  // A random path limits access to clients that received the open command's URL.
  const root = `/${randomBytes(18).toString("base64url")}/`;
  const flagged = new Set<number>();
  let host: string;
  const server = createServer((request, response) => {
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
    if (request.method !== "GET") {
      send(response, 404, "text/plain", "Not found");
      return;
    }
    switch (request.url) {
      case root: return send(response, 200, "text/html; charset=utf-8", render(report, flagged));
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
