# Lodestar native Codex adapter

This optional adapter supplies Lodestar's startup page, host-bound work
and handoff tools, pending-note capture, and opt-in compaction continuity. It uses
the separately installed Lodestar core through that core's maintained transport.

The adapter and core have independent versions. See `.codex-plugin/plugin.json`
for the adapter version. The 1.5.4 release pairs with Lodestar core 3.1.3.
The cross-platform and release verification workflows specify native archive
qualification against the exact installed packed core from the same source
revision on Windows, Linux, macOS Apple Silicon and macOS Intel. Treat a
successful run on the actual operating system/architecture as evidence;
the workflow definition is not itself proof of host acceptance. The core package's generic plugin includes the short startup page, but lacks this adapter's explicitly bound work/handoff tools and checkpoint recovery hooks. Replacing this adapter would remove those native continuity capabilities. Enable one Lodestar plugin for this host. The
native adapter exposes both host-attested work/handoff tools and the selected
core's checked describe, read, and mutate tools through the same server.

On Codex builds that negotiate MCP 2026-07-28 and connection sharing, compatible
local threads can use one stdio process. Codex opens a separate lease for each
thread and supplies that thread's identity on tool requests. Lodestar checks
host-attested work and handoff against that identity before consuming an
attestation. Closing a thread cancels only operations on its lease; it does not
close peers' connections or change their journals. Older Codex clients still
use the legacy stdio path. This is not an HTTP daemon and does not share across
Codex parent processes or different executor/transport identities.

Startup without a matching explicit work binding shows the core's own page: one
short read-only `lodestar brief`. The page is saved notes, not verified use or a
write basis. `lodestar settings start remind` swaps it for one line, and
`lodestar settings start off` silences it. An older core without that command
gets a routing hint instead. Beginning with 1.5.3, the adapter gives the unbound startup/resume
read 15 seconds within the existing 20-second SessionStart deadline, so a valid
slow project brief no longer fails after eight seconds. The compact fallback
retains its eight-second allowance after the earlier recovery attempt. No
retry, write, or additional background process is introduced.

### What each hook should do

| Hook | Use it for | Routine cost |
| --- | --- | --- |
| SessionStart | Show the core's startup page when unbound. On startup or resume with an explicit matching checkout/session binding, surface that exact current work record and its stored next action. After compact, recover the exact bound work, not a transcript. | One read-only page read when unbound. An exact bound read is read-only. Both fail open: the session goes on, with one line saying what failed. |
| UserPromptSubmit | Keep exact handoff command authorization and recover a pending compact checkpoint if its context was never emitted successfully. | No routine project database call or raw message capture. |
| PreToolUse | Bind the existing continuity tool call to its real session, turn, checkout and arguments. | Only matches named Lodestar tools; no project database mutation. |
| PreCompact | Save one checked checkpoint for a changed semantic work projection, only with an exact opt-in binding. | No database call when unbound; no new receipt when unchanged. A failure is reported and never stops compaction. |
| Stop | Keep the explicit pending-note opt-in. Pre-existing or quoted marker text is not proof that a note belongs in the ledger. | No database call without an explicit note marker. No transcript tail capture. |

For substantive work or a resume, read the existing exact work/handoff record
once. At a material decision, verified milestone, blocker, handoff, or final
completion, update the existing record with the change, evidence and next
action. Read the checked write basis and verify the receipt. No automatic
status writes for ordinary turns, repeated narration or unchanged state.
Prefer a short evidence locator or digest to copied dialogue. A pending note
is for review; it is not authoritative project status.

Compaction writes a local pending generation with the exact work binding and
database identity. The hook clears only that generation after its stdout write
succeeds. A failed read or stdout write leaves the generation available for the
next prompt in the same session. Codex host acceptance and model use require
separate evidence. Each hook shares one deadline across its core calls, and the
local compaction lock releases when its process closes or exits.

The adapter indexes unresolved requests by session, checkout and operation
family. A one-time scan indexes existing journals and puts unreadable JSON in
`requests/quarantined` for repair. Keep that directory and exact journal names
when reconciling old requests. Retries check the original database instance and
epoch. Confirmed payloads remain available for exact duplicates, including
when cold receipts are offline. Stop writers using the older adapter before
switching versions. Before rolling back, settle outstanding requests and retain
the plugin data directory. Rebuild the pending index by moving
`requests/pending-index-v1` to a retained backup path while writers are stopped
before switching forward again.

## Runtime selection

The adapter carries the selected Node executable and package entry through to
every core invocation. The active plugin data directory is `PLUGIN_DATA`, or
`plugins/data/<plugin>-<marketplace>` under the selected Codex home. Its optional
operator-owned `runtime-binding.json` selects the core independently of the
adapter version. A binding under another marketplace identity does not apply.

The binding requires `schema` (1), absolute local `node` and `entry` paths,
`version`, and the lowercase SHA-256 `entry_sha256`. In 1.5.1 it may also include the exact existing local `database` path selected during installation. A conflicting LODESTAR_DB override is rejected. Its package name, version,
entry filename and digest are checked before use. Select the same verified core
as the installed shell launcher; do not copy an old chat-output path merely
because it still exists. Without a binding, the fallback below may select a
different installed package. A process pins its selection once: start a fresh
MCP process, inspect `lodestar_describe.package_version`, and perform a scoped
read after a change. Existing running processes keep their prior selection.

The native adapter exposes the read-only `lodestar_runtime_status` tool even
when the core cannot bind. In that case discovery labels the runtime degraded;
the status reports which generic tools are missing and the next repair step.
Native work and handoff tools stay discoverable. A `bound` response only proves
the adapter can load the core's tool catalog; use a scoped read to check the store.
Do not infer success from a shorter tool list or stop unrelated work over a
Lodestar binding issue.

Explicit paired `LODESTAR_NODE` and `LODESTAR_ENTRY` selections remain supported
and must agree with an existing binding. On Windows, discovery searches installed Node runtimes under
the user's `.local/opt` directory. The Node process used to start Codex hooks may
be different; it must not silently replace the selected core runtime.

Version 1.4.6 repaired that handoff. Earlier adapters could locate the intended
package but execute it with the hook's Node process, producing an incorrect
launcher-repair warning during startup.

Automatic discovery is qualified on Windows. For native Linux or macOS use
explicit paired `LODESTAR_NODE` and `LODESTAR_ENTRY` overrides in the host's own
environment to select the actual installed core. Compare the resulting
`lodestar_runtime_status` and database identity with the CLI. Package fixtures
are not natural host lifecycle events; Linux/macOS host acceptance requires
separate evidence. The
separate generic MCP plugin retains its own supported Windows/WSL routing.

Version 1.4.8 changes startup to a routing hint without loading project records.
Version 1.4.7 added bounded JSON/protocol admission, decimal and duplicate-key
validation, hook failure handling, and qualification of the complete independent
plugin archive. Its skill payload is generated from the core repository's
canonical managed Lodestar skill; do not edit the generated copy here.

## Installation and state

For an existing `personal` installation, point its existing `lodestar` source
entry at this complete native directory. Install or upgrade using
`codex plugin add lodestar@personal --json`. Keep the same plugin
identity and preserve its data directory, including pending requests and
attestations. Do not remove the plugin or clear its data as an upgrade step.

For a new installation, extract the verified native archive to a durable local
directory or use this directory in a maintained Git checkout. The directory
containing `.agents/plugins/marketplace.json` is the native marketplace root:

```text
codex plugin marketplace add "<absolute-native-directory>"
codex plugin add lodestar@lodestar-native --json
```

Use the existing identity for an upgrade; switching to `lodestar-native` is not
an upgrade procedure for a `personal` installation. Keep one active Lodestar
plugin. Install/select the shared Lodestar core separately. The native archive
does not bundle a core, a database, credentials or plugin data.

Restart Codex after an upgrade to load the new MCP server process. Hook scripts
and the selected core are also checked directly during installation validation.

Automatic bound startup, resume and compaction continuity require an explicit existing
`.omx/lodestar-compaction.json` in the checkout. Set version `1`, the exact
absolute `project_root`, the real Codex `session_id`, and an existing checked
`intent_record_id`. If you use a disposable database, its optional absolute
`database` must be inside that checkout. Installing the adapter does not create
or activate a binding. Do not guess the session or choose an unrelated intent.

On startup or resume with a matching binding, the hook performs one read of that exact intent, with a
five-second core-call budget. It supplies the stored objective and next action,
not new permissions or proof. If the binding or store is unavailable, the turn
continues and tells the operator what to check. If the complete card will not
fit the hook delivery budget, it gives the complete-read pointer instead of
silently trimming the card. There is no receipt write; unbound starts and
wrong-session events do not read the core.

Codex may require the owner to review changed hooks in Settings → Hooks
(or `/hooks` in the CLI). The tests below run the real hook executable and
disposable core, not natural hook delivery by an already running Desktop app.

## Verification

Set `LODESTAR_ENTRY` to the installed core's `lodestar.mjs` and `LODESTAR_NODE`
to its Node executable, then run `node --test tests/*.test.mjs` from this native
directory. The lifecycle integration tests use disposable databases and exercise
authorization, exact replay, stale-write refusal, session isolation, redaction,
and handoff recovery. Runtime-selection coverage checks the executable actually
used across the adapter/transport boundary.

From the repository root, build a separate native archive and test its extracted
payload against an already installed, exact candidate core:

```text
node scripts/build-native-codex.mjs <new-output-directory>
node scripts/smoke-native-codex.mjs <archive-path-from-builder> <packed-core-directory>/lodestar.mjs
```

The builder writes the archive and `SHA256SUMS`, refuses existing output artifacts,
and verifies both generated skill copies. The smoke verifies the checksum,
extracts an isolated cache, initializes MCP and runs the included tests against
the selected core. Node.js 24.15.0 or newer and `tar` are required for these build
and qualification commands. Native archive contents remain outside the core npm
payload. Release records must identify both native archive checksum and core
artifact checksum/version; a GitHub source push alone is not a published release.

Windows installation qualification does
not establish fresh Linux or macOS host acceptance.
