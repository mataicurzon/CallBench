# Local create-and-retry fixture

Run `node --test test/fixture.test.ts` with Node 24. The test exercises two names and removes its temporary databases on completion.

Create a scenario in an empty temporary directory. Pass a new database file path to `startFixture({databasePath})`; initialization creates an empty table. The returned `url` is a loopback HTTP origin. POST JSON `{"name":"orchard"}` to `/records` with an `Idempotency-Key` header. A new key receives 201 and an object containing numeric `id` and string `name`. An identical retry receives 200 and the original object. A reused key with a different name receives 409.

Call `readFixture(databasePath, key)` before sending and after the retry. Each call opens a separate read-only SQLite connection and returns all matching rows. For an edited run use a fresh directory, key, and name (for example `cedar`). Close the HTTP listener with `await fixture.close()`. The scenario owner controls retention and cleanup of the database so a later read can check the same persisted state. The test demonstrates an intentional stored-value mismatch using its disposable database.
