# Local evidence bundles

From a development checkout with Node 24 and npm, run `npm ci` and `npm run build`. Supply the path to a v0 report:

    node dist/cli.js report contract/v0/examples/passing.json --out passing.cbundle
    node dist/cli.js open passing.cbundle

Report packaging runs offline. It resolves each artifact path beneath the manifest directory, including symlink resolution. URI references remain external. File attachments share a 16 MiB budget. Each bundle contains the validated report, an envelope version, and a list of artifact IDs with base64 bytes. Opening validates the report, matching attachment IDs and SHA-256 digests before passing the report to the local viewer. A digest covers the packaged bytes. Opening a file never runs its replay recipe. The output path must be new.

For literal secret values in the manifest and UTF-8 text, JSON or XML attachments, pass `--redact-file redactions.json`. The file contains an array of strings. Sanitize other formats, including images, traces, and encoded or structured secrets, before building the bundle. If text redactions are requested and binary attachments are present, packaging stops. Keep the redaction configuration private.
