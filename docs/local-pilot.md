# Verify a create-and-retry handoff

The example uses curl against a disposable local HTTP fixture. It records the first create, a same-key retry, and a separate SQLite observation. The SQLite connection checks that exactly one row exists and that the stored ID and name agree with the first response.

From a built checkout with Node 24 and curl available:

```sh
node examples/create-pilot-report.mjs pilot-report.json orchard
node dist/cli.js report pilot-report.json --out pilot.cbundle
node dist/cli.js open pilot.cbundle
```

Open the idempotency claim and confirm that both HTTP responses and the SQLite check are visible. Check that the report identifies the result as supplied by the agent. Share the bundle with another reviewer and verify they can inspect it without the fixture database.

To enable the pilot's registered replay, start the viewer with the pilot launcher:

```sh
node examples/open-pilot.mjs pilot.cbundle
```

Open the printed URL. Select the create check and change the name to `cedar`. Confirm that the fresh scenario uses the edited name for both calls and that the independent read observes `cedar`. The edited result should link to the original report.

To reread the original row, create a separate report with `--keep-fixture`, package it, and pass the printed local reviewer configuration as the second argument to `open-pilot.mjs`. The registered persisted check then reads the retained database without starting a new scenario. The configuration and database stay local. When finished, delete the temporary directory printed by the producer if you no longer need to reread the fixture.

For the failure case, create a second report with an intentionally different stored value:

```sh
node examples/create-pilot-report.mjs pilot-mismatch.json orchard --mismatch
node dist/cli.js report pilot-mismatch.json --out pilot-mismatch.cbundle
node dist/cli.js open pilot-mismatch.cbundle
```

The example writes the mismatch report and exits with status 1. Both HTTP checks should pass. The persisted check should show `orchard` as expected and `orchard-unexpected` as observed. Record the bundle names, revision, and reproduction results in issue #7. Compare time to a decision, unsupported claims caught, clarification requests, and successful reruns when piloting with a second reviewer.
