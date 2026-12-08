import { createHash } from "node:crypto";
import { open, realpath, link, unlink } from "node:fs/promises";
import { basename, dirname, isAbsolute, join, relative, resolve, sep } from "node:path";
import { randomUUID } from "node:crypto";
import { validateReport, type Report } from "./report.js";

const MiB = 1024 * 1024;
const budget = 16 * MiB;
const maxBundle = 32 * MiB;
interface Attachment { id: string; data: string }
const sha256 = (bytes: Uint8Array) => createHash("sha256").update(bytes).digest("hex");

async function readLimited(path: string, limit: number): Promise<Buffer> {
  const file = await open(path, "r");
  try {
    const info = await file.stat();
    if (!info.isFile() || info.size > limit) throw new Error(`${path}: expected a regular file of at most ${limit} bytes`);
    const bytes = Buffer.alloc(info.size + 1);
    let count = 0;
    while (count < bytes.length) {
      const { bytesRead } = await file.read(bytes, count, bytes.length - count);
      if (!bytesRead) break;
      count += bytesRead;
    }
    if (count !== info.size) throw new Error(`${path}: size changed during packaging`);
    return bytes.subarray(0, count);
  } finally { await file.close(); }
}

function redactText(value: string, secrets: string[]): string {
  for (const secret of secrets) value = value.replaceAll(secret, () => "[REDACTED]");
  return value;
}

function redactValues(value: unknown, secrets: string[]): unknown {
  if (typeof value === "string") return redactText(value, secrets);
  if (Array.isArray(value)) return value.map(item => redactValues(item, secrets));
  if (value && typeof value === "object") return Object.fromEntries(Object.entries(value).map(
    ([key, item]) => [redactText(key, secrets), redactValues(item, secrets)]
  ));
  return value;
}

export async function writeBundle(manifestPath: string, outPath: string, options: {redact?: string[]} = {}): Promise<void> {
  const secrets = [...new Set(options.redact ?? [])].sort((a,b) => b.length - a.length);
  if (secrets.some(secret => !secret || "[REDACTED]".includes(secret))) throw new Error("Redaction values must be nonempty and distinct from the replacement marker");
  const source: unknown = JSON.parse((await readLimited(manifestPath, 2 * MiB)).toString("utf8"));
  validateReport(source);
  const root = await realpath(dirname(resolve(manifestPath)));
  const redacted = redactValues(source, secrets);
  validateReport(redacted);
  const attachments: Attachment[] = [];
  let remaining = budget;
  for (const [index, artifact] of source.artifacts.entries()) {
    if (!artifact.path) continue;
    if (isAbsolute(artifact.path)) throw new Error(`artifacts[${index}].path: use a relative path inside the manifest directory`);
    const file = await realpath(resolve(root, artifact.path)).catch(() => { throw new Error(`artifacts[${index}].path: cannot resolve ${artifact.path}; supply the file or remove its reference`); });
    const rel = relative(root, file);
    if (rel === ".." || rel.startsWith(".." + sep) || isAbsolute(rel)) throw new Error(`artifacts[${index}].path: outside manifest directory`);
    let bytes = await readLimited(file, remaining);
    if (artifact.sha256 && artifact.sha256 !== sha256(bytes)) throw new Error(`artifacts[${index}].sha256: source digest mismatch`);
    if (secrets.length) {
      if (!/^(text\/|application\/(json|xml)(;|$))/.test(artifact.mediaType)) throw new Error(`artifacts[${index}]: pre-sanitize binary evidence and use a separate manifest before packaging with text redactions`);
      bytes = Buffer.from(redactText(new TextDecoder("utf-8", {fatal: true}).decode(bytes), secrets));
    }
    remaining -= bytes.length;
    if (remaining < 0) throw new Error("Redacted artifacts exceed bundle budget");
    redacted.artifacts[index].sha256 = sha256(bytes);
    attachments.push({ id: redacted.artifacts[index].id, data: bytes.toString("base64") });
  }
  const payload = JSON.stringify({bundleVersion: 1, report: redacted, attachments});
  if (Buffer.byteLength(payload) > maxBundle) throw new Error("Bundle exceeds size limit");
  const temp = join(dirname(outPath), "." + basename(outPath) + "." + randomUUID());
  const file = await open(temp, "wx", 0o600);
  try {
    try { await file.writeFile(payload); } finally { await file.close(); }
    await link(temp, outPath);
  } finally { await unlink(temp); }
}

export async function readBundle(path: string): Promise<{report: Report; artifacts: Record<string, {bytes: Uint8Array}>}> {
  const parsed = JSON.parse((await readLimited(path, maxBundle)).toString("utf8"));
  if (parsed?.bundleVersion !== 1 || !Array.isArray(parsed.attachments)) throw new Error("Unsupported or malformed bundle");
  const report: unknown = parsed.report;
  validateReport(report);
  const expected = new Map(report.artifacts.filter(a => a.path).map(a => [a.id, a]));
  const artifacts: Record<string, {bytes: Uint8Array}> = Object.create(null);
  let remaining = budget;
  for (const item of parsed.attachments) {
    const ref = expected.get(item?.id);
    if (!ref || typeof item.data !== "string") throw new Error("Unexpected, duplicate or malformed attachment");
    const bytes = Buffer.from(item.data, "base64");
    remaining -= bytes.length;
    if (remaining < 0 || bytes.toString("base64") !== item.data || ref.sha256 !== sha256(bytes)) throw new Error(`Invalid attachment data or digest for ${item.id}`);
    artifacts[item.id] = {bytes};
    expected.delete(item.id);
  }
  if (expected.size) throw new Error("Missing bundled attachment: " + [...expected.keys()].join(", "));
  return {report, artifacts};
}
