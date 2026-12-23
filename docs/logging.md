# Local operational diagnostics and recovery log

**Local, classified diagnostics only.** Lodestar keeps at most two 128 KiB JSON-lines generations (256 KiB total) in the user's native application-data `Lodestar/operational-log` directory (`lodestar/operational-log` on Linux). No server, database schema, package dependency or background process is added. The selected project database and its receipt journal remain the sole record and recovery authority.

```text
lodestar recovery log
lodestar recovery log --limit 2000
lodestar recovery log --limit 2000 --output <new-file.json>
```

The last command uses the existing complete response-file receipt with byte count and SHA-256. Reads do not create or change the log. A missing log reports availability false; unsafe, inaccessible or oversized logs produce `operational_log_unreadable` with a correction path. A damaged record is skipped and counted, not returned raw. The current generation preserves interrupted bytes as a separately rejected record, so the next append remains readable. Rotation replaces only the older log generation and never unrelated files.

Rows contain a timestamp, opaque generated correlation, operation category, boundary, classified outcome and error code, exit status/category, fallback type and elapsed milliseconds. They do not contain notes, command arguments, request/session IDs, raw errors, environment values, paths or output. CLI and its generic MCP tool call can carry the same opaque correlation; they are distinct boundaries, not two accepted writes. Host-level fallback rows use fixed categories even if the selected core cannot be loaded. Normal startup absence/off settings are not errors. Both the native plugin and core npm distribution use the exact same standalone sink; WSL's Windows core uses Windows application data, while a WSL-side host that fails before launching the core records its fallback in its own native Linux application-data directory. The log deliberately does not combine independent OS-local directories.

Logging runs after the response and outside the database transaction/write lock. A short best-effort log lock serializes append/rotation. Dead lock owners are recovered by removing only their unique marker; partial trailing data is separated. Contention, disabled logging, missing or unsafe storage cannot change the original result or save. The log may have gaps: it is not a write receipt, a complete audit trail, a durability guarantee after abrupt OS loss or a substitute for exact-request recovery. Use `recovery list` and exact receipt reads for uncertain writes.

Set `LODESTAR_OPERATION_LOG_DISABLE=1` to disable new log writes. Test fixtures select isolated application data; the ordinary repository test runner disables logging, and the focused logging fixture enables it in a private temporary home.

## Design and evidence

**Center Audit:** At 8d4b4da, a harmless malformed CLI command and a quick doctor read against a nonexistent temporary database emitted correct typed error envelopes (exit 2 and 3) but created no classified durable log. Trace: `runCli` catches and serializes typed errors; `boundedDiagnosticValue` limits envelope values, while the recovery journal is an exact-request owner rather than an operations log. Generic MCP validation and startup hook fallbacks could occur before CLI invocation. The missing sink was at the one-shot/host response boundary, not SQLite.

**CodePlan2 / Reverse CodePlan:** Keeping only stderr and existing exact receipt files preserves zero new I/O but cannot recover prior transient failures or pre-entry host failures. Logging inside SQLite would tie diagnostics to unavailable/locked storage, add a state authority and slow saves. A separately running observer would add a daemon and deployment friction. Chosen: one small standalone bounded native file sink, included by both packaging owners, with classified-only writes after the one-shot/host operation, and explicit read/export via the existing recovery command. The strongest objection is extra filesystem work per invocation; logs use a strict cap and short lock outside the store, never convert logging failure into a producer failure. A disabled environment leaves existing logs readable.

**MCP validation correction:** Explicit request_id must be a nonempty string; invalid input is rejected before dispatch. Top-level and argument IDs must match if both supplied (one canonical logical request); duplicated/invalid/missing named options reject, inline syntax is accepted, option terminator preserves literal note text. Nonboolean describe full and unknown operations reject with bounded typed error metadata. Generic and native MCP preserve -32000 RPC error shape and structured code/action; no unbounded unknown operation is echoed.

**Verification on Windows, Node 24.15.0:** `node --test test/operational-log.test.mjs`, 7/7 pass. Actual temporary-home CLI confirmed classified failure, setup plan, save/replay revision equality, no private strings, read/export hash and no log mutation; inaccessible log left successful save/replay status unchanged; two rotations respected cap; simulated killed writer and partial record kept next valid receipt; actual generic/native MCP denied null/numeric/blank/conflicting/duplicated/missing/50KB unknown input before DB creation and honored identical/inline/legacy/literal arguments; core+generic adapter correlation matched; actual generic/native startup failure and native MCP degraded binding logged classified-only fallback while JSON remained parseable.

No real profile/store changes, no publish or install. The new sink is a diagnostic support boundary independent from the existing database and native adapter state. No full suite or paid checks were run.
