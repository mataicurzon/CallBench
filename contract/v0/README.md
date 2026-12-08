# Reporting contract v0

Validate a manifest with a JSON Schema Draft 2020-12 validator against report.schema.json. The JSON string "0" identifies this version. Each file in examples/ is a standalone fictional manifest. The external artifact URL illustrates a reference and has no live payload.

Claims connect requested behavior to checks by ID. The checks array records execution order. For each completed check, expected and observed contain JSON values, including zero and null. Omitting observed means the observation was unavailable. Failed assertions retain the mismatch, while an execution error or skip records its reason. If an expected value comes from an earlier check, expectedFrom identifies that check and a JSON Pointer within its observation. An empty pointer selects the whole observation.

A report's origin describes who supplied it. Use runner for direct CallBench execution, ci for CI records, agent for agent-supplied results, and human for manual submissions. Each artifact records its own origin. A gap explains any unverified part of a claim. Reported check statuses leave the final review decision to the reviewer.

Registered fixture runs include scenario. External reports can omit it. A child run sets sourceRunId to its parent. Optional replay metadata names a locally registered check and its revision. The runner resolves permitted inputs and credentials from local configuration.

Packaging code should enforce unique IDs within each array, resolve references, and check artifact paths and bytes. These cross-record and filesystem checks are outside JSON Schema. Bundle-local artifacts receive a SHA-256 digest during packaging. A URI may point to external evidence.

Run the contract tests from the repository root with Python and jsonschema >=4.18:

    python -m unittest discover -s contract/v0
