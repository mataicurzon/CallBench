# CallBench

CallBench gives reviewers a local browser view of evidence from API calls, tests, and other checks. An agent can use its existing tools and package the resulting evidence for a reviewer.

The proof of concept uses TypeScript on Node.js 24. The disposable HTTP pilot stores its records in SQLite. Evidence is exchanged in versioned JSON bundles.

From a checkout with the pilot changes:

```sh
npm ci
npm test
node dist/cli.js --help
node dist/cli.js explain
```

See the [local pilot walkthrough](docs/local-pilot.md) to produce a report with curl, inspect it, and retry the registered check with an edited input.
