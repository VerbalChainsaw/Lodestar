# Troubleshooting Lodestar

Use this page with the exact selected package; confirm it with `lodestar --version`. Start with the [installation guide](docs/installation.md), then use the matching recovery path below. `lodestar doctor` reports problems; it does not repair the database.

## `lodestar` is missing or reports the wrong version

First check the version and executable your shell selected. For an exact published or development tarball, use the verified installation procedure in the
[installation guide](docs/installation.md#cli-and-native-skills) and invoke that
exact package. Owned Windows applications upgrade through `Install.cmd`; portable
bundles use `Update.cmd` from a separate verified extraction.

Select the release described by the installation guide. Keep the shell launcher and any native plugin runtime binding on that same
package. Open a new shell or MCP process after changing a binding, then run
`lodestar --version` and inspect native `lodestar_describe` for the selected
`package_version`. A wrapper version identifies the adapter, separately from its core.

If a Git Bash or WSL launcher still points to an older Node or package location, rerun the selected `lodestar setup` plan and apply it. See [Windows and WSL installation](docs/installation.md#windows-and-wsl).

## No database exists

Run `lodestar init` only to create a new schema-6 store. Existing schema-5 stores remain supported without automatic conversion. Do not initialize over an existing store. A schema-4 store requires the inspected conversion and verified backup described in [schema conversion and recovery](docs/schema.md#lifecycle-conversion-and-recovery).

## Setup reports local content or a conflict

First inspect the read-only plan:

```text
lodestar setup --target all
```

Unchanged Lodestar-owned copies upgrade from their installation receipts. Existing content without a matching receipt must be reviewed before using `--replace-local`; replaced bytes are retained. After an interrupted setup, repeat the same command so recovery can settle or report the preserved conflict. An `install_busy` result means another live installer or unresolved lock owns that directory.

## Skill verification fails

```text
lodestar skills verify --target all
```

Inspect the roots returned in the response. Verification covers those selected roots, not every project or plugin directory a host may discover. Native hosts can also reject duplicate skill names or retain already-loaded instructions. Resolve the owning duplicate or stale instruction, then start a fresh host session. See [homes and discovery](docs/installation.md#homes-and-discovery).

## Startup reports incomplete or stale context

Run startup against the intended checkout:

```text
lodestar start --cwd .
```

Inspect `complete`, record errors, project identity, selected installation roots, and source observations. `needs_reinspection` means the current local or package source changed, disappeared, became unreadable, or could not be read stably against its saved observation. Re-read the source and use the returned write basis for any correction. Missing optional context does not block unrelated work whose required inputs are complete.

If the host clips output, use `--output <new-file>` and verify the returned byte count and SHA-256 before relying on the file. Complete argument arrays can be supplied through `--args-file` or `--args-stdin`; see [complete input and output](docs/installation.md#complete-input-and-output).

## A mutation is rejected

Use `lodestar <command> --help --full` in JSON mode, or native `lodestar_describe`, for the current input schema. Read the target again, keep the complete returned basis, and submit a new request against that basis. If the response was lost after commit, retry the exact same request ID and payload; Lodestar replays the stored receipt instead of applying the change twice.

Do not reuse a request ID with changed content. Do not guess missing fields, revisions, database instance IDs, or epochs. See the [contract-5 mutation model](docs/schema.md#mutation-contract).

## `doctor` reports database damage

Run `lodestar doctor` and preserve the exact report. Restore a verified external backup or follow the explicit recovery procedure; do not edit SQLite rows by hand or treat `doctor` as an automatic repair tool. See [storage and recovery limits](docs/limitations.md#storage-and-transactions).

## WSL reaches the wrong project or database

Use the installed one-shot WSL launcher. It invokes Windows Node, forwards the actual working directory, and keeps the SQLite database on the Windows side. Rerun setup when Node or the package moves. Do not open the Lodestar database directly with Linux Node. See [Windows and WSL](docs/installation.md#windows-and-wsl).

## Operational diagnostics

Run `lodestar recovery log` to inspect recent classified failures, setup outcomes and host fallbacks, or `lodestar recovery log --limit 2000 --output <new-file.json>` to export a complete bounded response with its byte/hash receipt. Logs are capped and local, do not contain note text or command arguments, and do not prove whether a write committed. For uncertain saves, use the existing exact-request recovery and receipt guidance; use `doctor` for the selected store. See [logging and recovery](docs/logging.md).
