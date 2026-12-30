# The full Lodestar guide

The [README](../README.md) is the one-page version. This is everything else.

**New session. Same project.** Resume a checkout with its decisions, the files behind them and the work still to do.

![A mountain trail at dawn beneath a guiding star — explore Lodestar 3](https://raw.githubusercontent.com/VerbalChainsaw/Lodestar/main/docs/assets/lodestar-ridgeline.png)

**[Explore the splash page](https://verbalchainsaw.github.io/Lodestar/) · [Release versions and downloads](https://github.com/VerbalChainsaw/Lodestar/releases) · [Installation guide](installation.md)**

[Operator recipes](operator-recipes.md) · [Reference](README.md) · [3.1.2 changes and roadmap](releases/v3.1.2.md) · [FAQ](../Q&A.md)

**Version documented: 3.1.2.** Select the matching version in the [release downloads](https://github.com/VerbalChainsaw/Lodestar/releases). The optional native Codex adapter is versioned separately (**1.5.3** in current source; the original 3.1.2 release contains 1.5.2). A supported startup hook can read the short scoped brief. Explicitly bound sessions also recover scoped work and next action on compaction or resume. Older cores without the brief command receive a routing hint. Read the [3.1.2 changes](releases/v3.1.2.md) or [configure the native adapter](installation.md#native-codex-adapter).

Lodestar keeps project context, decisions, evidence, and unfinished work in one
local registry. Open **Loader** to see what needs attention, capture a useful
finding, review a correction, or recover an interrupted save. **Manager** brings
the same operations to a terminal menu. Your coding agent uses the same records
through the one-shot CLI or native integration.

Use it when new sessions keep rediscovering project facts, revisiting settled
decisions, or losing the thread of unfinished work. It provides a current starting
point and a checked correction path. You and your native project instructions
keep authority over the work.

## Meet Loader and Manager

![Lodestar Loader: project navigation, sortable records and a readable inspector in the graphite Windows console](https://raw.githubusercontent.com/VerbalChainsaw/Lodestar/main/site/assets/lodestar3-loader.png)

*Actual Loader application window with demonstration data. [View full size](https://raw.githubusercontent.com/VerbalChainsaw/Lodestar/main/site/assets/lodestar3-loader.png).*

| Loader · Windows desktop | Manager · Terminal menu | CLI · Coding agents |
| --- | --- | --- |
| Browse projects, sort and group records, inspect history, and review changes before saving. | Find records and use guided actions from a text menu. | Retrieve relevant context and make guarded updates through typed commands. |

**One local store.** Decisions, evidence and unfinished work stay available across
all three interfaces. [See the product](https://verbalchainsaw.github.io/Lodestar/#product)
or follow an [operator recipe](operator-recipes.md).

## What the current release adds

The orientation brief explains which continuation matched and which evidence to read next. Write back when something materially changes: record a verified result or blocker on the existing work, or update the handoff at a real transfer. An open report does not mean a process is running.

Lodestar 3.0 adds two ways to work with the same local records. **Loader** is a
separate graphite Windows console for finding projects and records, inspecting
source and history, reviewing corrections, and saving deliberately. Its Health
view shows observed state and offers an explicit doctor check. **Manager** is a
compatible menu interface for the same core operations. Typed discovery, readable
record details, diagnostics, and bounded library continuation help with larger
stores and interrupted work. The Windows package supplies per-user installation,
portable configuration, launchers, and staged updates with recovery.

**Attention** brings unfinished work, pending items, acceptance gaps and missing
context into one project view. **Capture / link** saves knowledge, research or a
result, then reviews its association with the mission or a stable requirement.
The confirmed record stays available if linking is canceled or rejected.
Bounded relevant context brings useful evidence and active dependencies into a
continuation while naming omitted content and the full reads still needed.
See [operator recipes](operator-recipes.md) for these journeys and
[intent and evidence](intent-evidence.md) for interpreting recorded outcomes.

The core remains a one-shot CLI using contract 5. New stores use schema 6;
existing schema-5 stores remain readable and writable without conversion.
A schema-4 store requires an explicit verified conversion to schema 5. Product
version alone does not identify the selected store: check `data.schema_version`
with `lodestar doctor --quick`. See the [schema reference](schema.md) and
[Windows setup instructions](installation.md#windows-loader-and-manager-per-user-installation).

## One local authority

Loader, Manager, CLI and native tools share the same guarded record operations
and Windows-owned SQLite database. Reads inspect saved context and current source
evidence; writes require the observed basis, preserve history and issue receipts.

| Everyday problem | What Lodestar does |
| --- | --- |
| A new session starts from scratch. | Returns relevant saved context, decisions, and work for the current project and checkout. |
| A saved claim outlives its source. | Checks local file and package evidence during ordinary reads and flags claims needing reinspection. |
| An agent guesses how to update a record. | Exposes complete mutation inputs through JSON help and native describe, with a usable write basis from reads. |
| Two updates collide, or a response is lost. | Checks observed revisions, preserves history, and makes exact request retries safe for database effects. |
| Native skill copies drift. | Plans owned updates, preserves displaced bytes, verifies installed files, and reports local conflicts. |
| Project identity changes. | Keeps explicitly mapped member records usable while retaining their origin and history. |
| An agent re-proposes something already settled. | The rejection register surfaces settled subjects; the optional guard can flag or refuse a repeated quick save. Set `lodestar settings guard warn` for advisories only. |

The [2.2.1 release notes](releases/v2.2.1.md) describe the retained rejection
advisories and bounded reads. The [2.1.4 release notes](releases/v2.1.4.md)
cover upgrading a separately cached Codex plugin to the complete package layout.

There is no daemon, telemetry, background indexer, or startup write. Missing optional
context does not stop work whose required inputs are otherwise available. A source
check is evidence at read time; it does not prove the truth of a saved claim.

## Install

Use the 3.1.2 instructions only with its matching available package and checksum inventory. If the release list or npm has a different newest version, follow that version’s documentation instead.

The Windows package requires **Node.js 24.15.0 or newer**, **.NET 10
Desktop Runtime (x64)** and **PowerShell 7**. Download the Windows x64 ZIP and matching SHA-256 inventory from [GitHub Releases](https://github.com/VerbalChainsaw/Lodestar/releases). Verify and extract the complete archive. Run `Install.cmd`,
then open Loader or Manager from the Start Menu.
`Install.ps1 -Mode Plan` shows the selection before installation.
`Setup.cmd` configures portable use. See [installation](installation.md) for
runtime selection, upgrades and recovery.

The CLI alone requires **Node.js 24.15.0 or newer**. On Linux x86_64, use the
[native Linux CLI quickstart](installation.md#native-linux-cli-x86_64) for
a user-local install without Windows or WSL. For an ordinary CLI-only install:

```text
npm install --global --ignore-scripts lodestar-agent-context@3.1.2
```

From your project directory, run `lodestar init` **only for a new store**, then `lodestar start --orientation --cwd .`. The brief describes matching work or explains why none was selected. A fresh install has no project history yet; use the [operator recipes](operator-recipes.md) to capture the first useful decision or result.

Native skills are optional. Run `lodestar setup --target all` to preview changes; use `--apply` only for the targets you select. Inspect the setup plan before applying it. Choose an individual target if you only
use one host. Independently edited skill files are reported for review; they are
not silently overwritten. Start fresh host sessions after installing updated skills.

**Upgrading an existing registry:** follow [storage and recovery](#storage-and-recovery)
before converting an older store. Do not request a migration just to upgrade the
application against an existing schema-5 or schema-6 store. Schema-4 conversion
is explicit and requires inspected preservation evidence and a backup.

Native skill targets are Codex, Claude Code, OpenCode, and Hermes. Other agents and
scripts can use the CLI. The optional Codex plugin exposes structured MCP tools.
Windows and WSL use the same Windows-owned database through the one-shot launcher.
Host discovery, authentication, and actual model use remain separate from package
compatibility; see [installation checks](installation.md) and
[limitations](limitations.md).

## Normal use

The everyday page and quick saves are a concise front end to the same existing authority. Start with `lodestar brief`, then use `lodestar look`, `lodestar next`, `lodestar decide`, `lodestar tried`, `lodestar blocked`, `lodestar done`, or the complete typed commands below. See the [release notes](releases/v3.1.2.md) for the full list and rationale.

```text
lodestar start --cwd .
lodestar get project:example:commands
lodestar find "release process" --scope project:example
lodestar links project:example:commands
```

For project triage, read Attention; for recorded requirements and evidence, check
the selected intent. Replace the example ID with one from the project:

```text
lodestar work attention --cwd .
lodestar work check --cwd . -- knowledge:example-intent
lodestar work prepare-capture --help --full
lodestar put --help --full
```

Loader's Commands search and Manager's action finder use the same typed reference.
Native agents can call `lodestar_describe` for the installed operation declarations.
Follow the literal full-read arguments when a projection reports missing context.

Before a write, read the target and inspect its current basis. Use the installed
help for the operation's complete request and input schema, then preserve the
reviewed request in a UTF-8 file:

```text
lodestar put --file request.json
```

Reads supply the database instance, recovery epoch and target revisions for a
checked save. Repeating the exact request replays its receipt without another
database effect. Reusing a request ID with changed input fails; a stale basis
requires a fresh read and deliberate review.
Loader and Manager preserve uncertain saves for recovery. A confirmed record
stays available if its separate capture/link association fails. See
[operator recipes](operator-recipes.md) for guided capture and uncertain-save
recovery. `delete` retires a record while preserving content and history.

## Commands

| Command | Purpose |
| --- | --- |
| `start` | Read fresh project orientation without writing. |
| `get`, `find`, `links` | Retrieve current, raw, historical, or related records. |
| `put`, `delete` | Apply a checked record update or retirement. |
| `work` | Read work state or record actual progress and outcomes. |
| `decision` | Read and update reasoned decision streams. |
| `handoff` | Preserve and explicitly claim continuity without creating sessions. |
| `pending` | Keep unresolved candidates outside orientation until promotion. |
| `doctor`, `export` | Inspect integrity, produce conversion/recovery preflight evidence, or export exact private recovery evidence. |
| `skills`, `agents` | Verify skill copies or inspect/print agent templates read-only. |
| `init` | Explicitly create, migrate, or promote a recovered store. |
| `setup` | Plan or explicitly install native skills, preserving replaced content and recovering interrupted installs. |
| `recovery` | Inspect retained save journals or replay an exact guarded request deliberately. |
| `manager` | Open the terminal menu against the selected project and store. |

Ordinary `get`, `find`, and linked-peer reads compare local source evidence without
rewriting the saved observation. Inspect claims marked `needs_reinspection` before
depending on them. Invalid required dependencies identify incomplete context.

JSON help and native `lodestar_describe` include complete guarded read/mutation input schemas. For everyday commands, use `lodestar help` or the concise native describe list.
Run `lodestar --help --full` or `lodestar <command> --help --full` for the declarations used by
the CLI and native adapter. Ordinary non-interactive callers retain JSON help; an agent session gets short help unless it requests the full contract. Structured success goes to stdout and failure
to stderr using the same contract-5 envelope.

## Native integration

The optional generic [Codex plugin bundle](../.codex-plugin/plugin.json) provides the automatic
Lodestar skill and three MCP tools:

- `lodestar_describe` returns the maintained operating guide and installed command
  and mutation declarations.
- `lodestar_read` invokes a declared read through the installed one-shot package. Supply the absolute existing checkout as `cwd` (or an explicit supported `--cwd` argument) for project-scoped reads; the server may run elsewhere. Reads do not accept `--output` and never dispatch a record mutation. An ordinary database read may finish SQLite recovery after an interrupted save; doctor and upgrade checks do not recover a journal.
- `lodestar_mutate` accepts the same short request and operation-specific input
  schema used by the CLI.

The **package root is the plugin root**. Codex caches that complete directory so
the adapter and shared core remain together. Do not install `codex-plugin/` alone;
that was the broken layout in 2.1.3 and earlier. Follow the
[optional plugin installation](installation.md#optional-codex-plugin) steps.

The generic adapter itself does not maintain a session cache, a receipt store or its own authority rules. Its package includes host-owned startup hooks; the separate native adapter provides bound-work continuity. It passes actor identity only when an actual host invocation can
supply it; ordinary MCP transport cannot manufacture an authenticated user or
session. Windows and WSL callers still cross the Windows-owned one-shot shim and
never open SQLite from WSL.

The separately versioned [native Codex adapter](../native-codex/README.md) adds
automatic startup context, prompt-bound work and handoff tools, pending-note
capture, and opt-in compaction continuity. It preserves host authorization and
exact-request recovery evidence in the plugin data directory while calling the
same installed core. Its source and compatibility checks now live in this
repository, and its skill is generated from the same maintained instructions.
Choose the integration matching the required capabilities; keep one Lodestar
plugin enabled. See [native installation](installation.md#native-codex-adapter).

## Skills and package integrity

The core set has four complete skills: `codeplan`, `center-audit`,
`ladder-audit`, and `lodestar`. `director-protocol` and `adderall` ship beside it
as an add-on set: `lodestar setup --skills core,director` installs both sets.
[`managed-assets/manifest.json`](../managed-assets/manifest.json) names each maintained
source, entrypoint, distribution owner, source identity, and every payload file's raw
byte length and SHA-256. It is tied directly to contract 5; there is no second
manifest protocol. Private Golden Rules content is not bundled.

`center-multigeometry` is distributed independently by the canonical `center-geo`
skill bundle. Lodestar does not install, verify, or receipt that external skill.

`lodestar skills verify` is read-only. `lodestar setup` plans native installation;
`--apply` performs it. Both share the package manifest and host discovery resolver.
Verification checks known user skill roots, deduplicates physical aliases, and
reports divergent copies. Exact mirrored copies are identified without treating
them as content conflicts. Custom project/plugin roots, permissions, and actual
model selection require native host checks; file verification does not certify them.

Use `--skills center-audit,ladder-audit` with `setup` or `skills verify` to select
only those managed packages after reviewing their sources. Unselected packages,
including intentional local customizations, remain outside that operation. The
result names selected and excluded packages and sets `scope.complete_managed_set`
to false for a partial selection. A passing partial verification certifies only
that reported selection. Setup still reports any selected host launchers; review
the complete plan before applying it. See [client deployment](client-deployment.md).

## Storage and recovery

The current runtime uses schema 6 for new stores and supports normal reads and
writes on schema 5 and 6. Ordinary operations do not create or migrate a store.
The lifecycle owner can preflight, back up, and explicitly convert an inspected
schema-4 store to schema 5. `init --migrate` does not upgrade schema 5 to 6.

**The short way:** close everything that uses the store, then run
`lodestar upgrade <database>`. It checks the store, saves a tested copy beside
it, converts it, and can be run again if it is interrupted. `--check` changes
nothing. The separate commands below do the same steps one at a time.

Schema-5-only binaries refuse schema 6; check compatibility before reverting a
runtime. After current-contract writes, recovery proceeds forward. Promoting a
fully accounted recovered schema-5 image retains its database instance ID and
allocates a new epoch so every old basis fails before replay or mutation.

`doctor --quick` reports schema and metadata without certifying full health.
Full `doctor` validates the selected store and reports incomplete history when
required cold receipt data is offline. It does not restore archives. See
[lean storage and archive handling](lean-storage.md).

For an existing schema-4 store, pause every writer and use a distinct backup path:

```powershell
$db = "$env:LOCALAPPDATA\Lodestar\lodestar.db"
$backup = ".\lodestar-schema4.backup.db"
lodestar doctor --migration-preflight --db $db | Set-Content .\preflight.json -Encoding utf8NoBOM
if ($LASTEXITCODE -ne 0) { throw "Source preflight failed; do not migrate." }
lodestar migration-backup --db $db $backup
if ($LASTEXITCODE -ne 0) { throw "Restore-tested backup failed; preserve any reported destination and do not migrate." }
lodestar doctor --migration-preflight --db $backup | Set-Content .\backup-preflight.json -Encoding utf8NoBOM
if ($LASTEXITCODE -ne 0) { throw "Backup preflight failed; do not migrate." }
node -e "const f=require('fs'),c=require('crypto'),p=JSON.parse(f.readFileSync('preflight.json')).data,b=JSON.parse(f.readFileSync('backup-preflight.json')).data;if(p.logical_digest!==b.logical_digest||p.schema_fingerprint!==b.schema_fingerprint)throw Error('Backup does not match source preflight');f.writeFileSync('migration-request.json',JSON.stringify({v:5,request_id:c.randomUUID(),preflight:p,backup:{path:b.source.path,logical_digest:b.logical_digest,schema_fingerprint:b.schema_fingerprint}},null,2),{flag:'wx',flush:true})"
if ($LASTEXITCODE -ne 0) { throw "Matching migration request was not created; do not migrate." }
lodestar init --migrate --db $db --file .\migration-request.json
lodestar doctor --db $db
```

The SQLite backup API includes committed WAL state; copying only the main database
file is insufficient while a WAL file exists. Migration rechecks the locked source against `preflight` and requires the
restore-inspected backup digest to match. Keep the backup and request until the
converted database and required reads have been verified.

Request creation reserves `migration-request.json` exclusively and flushes its
bytes before dispatch. If it already exists, preserve it and reconcile that exact
request and receipt; do not overwrite it by rerunning the creation step. An
interrupted write may leave an unaccepted partial file, which must be inspected
before selecting a fresh request path.

The helper and recipe stage a completed SQLite backup beside the destination, then
reserve a fresh destination exclusively and copy through its open file handle using
a 64 KiB buffer. Existing destinations, source aliases and competing creators cause
refusal. Copy completion requires successful flushing and restore inspection; the
helper compares the destination's schema and logical digest to its staged snapshot.
The recipe then runs migration preflight on the completed backup. Hard links are
not required. Failure or interruption can leave an incomplete, unaccepted new
destination and a `.lodestar-backup-*` staging directory. Preserve those files for
inspection, select a fresh path for another attempt, and use a backup only after
successful completion and matching migration evidence. Cleanup never deletes the
requested destination.

Storage errors name the database and its storage directory. `database_storage_full`
can mean insufficient free space or SQLite's page limit. Preserve the database,
journals and exact request, resolve capacity, then reconcile the original request
before retrying. `database_recovery_required` means SQLite needs recovery writes
before ordinary read-only inspection can continue. Pause writers and preserve the
database and adjacent journals together; arrange explicit SQLite recovery on
writable local storage. Keep unknown writes unknown until their original request
has been reconciled. Do not delete journals or reset the database to enable a read.

Writers use DELETE journals and synchronous FULL. For Node 24.15.0's Windows SQLite
VFS, the journal-delete method ignores the directory-sync flag that EXTRA adds;
changing FULL to EXTRA supplies no additional directory flush through that VFS.
The configuration remains DELETE/FULL. Recovery of an interrupted process is
verified on disposable stores; retention of the final acknowledged commit after
power loss depends on the filesystem, device and flush behavior and is not proved
by that test. See the [SQLite synchronous contract](https://sqlite.org/pragma.html#pragma_synchronous)
and [Node 24.15.0's SQLite Windows VFS](https://github.com/nodejs/node/blob/v24.15.0/deps/sqlite/sqlite3.c#L53633).

A `content_owner` source using `local_file` or `package_manifest` must still match
its exact locator, byte count, and SHA-256 immediately before write admission. If it
changed, inspect it again and prepare a new logical request. A locator based on
`source_root` also names `source_id`; its `config:lodestar:sources` record revision is
a required mutation precondition, so changing the root configuration invalidates the
old basis.

See [schema](schema.md), [limitations](limitations.md), and the
[2.0.0 release notes](releases/v2.0.0.md).

## Development

To install a tarball you downloaded or built yourself, check it against its checksum inventory first:

```text
npm install --global --ignore-scripts "<download-directory>/lodestar-agent-context-3.1.2.tgz"
```

The [3.0.0 release](https://github.com/VerbalChainsaw/Lodestar/releases/tag/v3.0.0) is retained for historical comparison.

Requires Node.js 24.15.0 or newer and no third-party runtime dependencies.

```text
npm test
npm run pack:check
npm run assets:build -- --source-root <Golden-Rules-root>
```

`assets:build` requires the explicit Golden source root before it updates the four
Golden-owned generated package copies. `assets:check` verifies the packaged raw-byte
manifest without needing a machine-specific source path; add the same `--source-root`
argument when source-to-package verification is required.

## License

MIT. See [LICENSE](../LICENSE).

## Fast project orientation

Use lodestar start --orientation --cwd <checkout> for the first substantive project read. It returns current work, recorded decision values that fit whole, and an exact next action when one checked intent supports it. Record links pin the database revision. Omitted values and incomplete required evidence remain visible as read requirements. Native AGENTS.md and other host instructions retain their normal authority. Full start stays available for full instructions and detailed evidence.

Use lodestar project list for a revision-pinned inventory of registered projects, open work, and unresolved requests. Capture an explicit user-request summary with pending add and its typed request_source identity. A linked answer or a verified work outcome can be recorded with pending resolve. See docs/operator-recipes.md for the exact fields.
