# Installation and startup

Version documented: **Lodestar 3.1.2**, paired native Codex **1.5.3** in current source. Use the matching v3.1.2 entry in the [release list and SHA-256 checksums](https://github.com/VerbalChainsaw/Lodestar/releases) when available. It supplies the Windows ZIP, CLI tarball and separately versioned native Codex adapter (`lodestar-native-codex-1.5.2.tgz`). The original v3.1.2 release contains adapter 1.5.2. For the 1.5.3 startup repair, build the separate `lodestar-native-codex-1.5.3.tgz` from current source as described in the publishing guide; keep the existing core and selected database. The newest published entry may be an earlier version. If the matching release is unavailable, build and verify the matching local archives using the [publishing guide](publishing.md); do not use an older archive under a 3.1.2 filename.

For **Loader or Manager on Windows**, install Node.js 24.15.0 or newer, the .NET 10
Desktop Runtime (x64), and PowerShell 7. Verify and extract the whole Windows ZIP,
run `Install.cmd`, then open Loader or Manager from the Start Menu. See
[per-user installation](#windows-loader-and-manager-per-user-installation) for
planning, selected paths, upgrades and recovery. `Setup.cmd` supports portable use.

For the **CLI and native agent skills**, use Node.js 24.15.0 or newer and the
package procedure below. Application installation, skill installation and host
activation are distinct steps. Automatic continuity through a separately prepared
host hook requires that host's explicit activation and a natural runtime event;
CLI installation and native skill setup do not activate host hooks. The 3.1.2 generic Codex and Claude Code plugins include startup hooks, while the separate native Codex adapter provides opt-in bound-work compaction continuity.

## Quick agent onboarding: Windows and Codex

There are three separate outcomes: a working core and database, installed agent
skills and launchers, and an enabled host plugin with trusted lifecycle hooks.
The Windows ZIP provides a guided one-shot configuration command after either
ordinary installation or portable setup. It does not install system dependencies.

From the installed application directory (normally
`%LOCALAPPDATA%\Programs\Lodestar`), in PowerShell 7:

```powershell
.\Lodestar.cmd --version
.\Configure-Agents.ps1
.\Configure-Agents.ps1 -Apply
```

By default it targets Codex and installs the Lodestar skill, including a generated
Git Bash launcher. For Claude Code, Hermes or OpenCode select `-Target claude`,
`-Target hermes`, `-Target opencode`, or `-Target all` deliberately. To install
the broader standard skill set, add `-Skills core`. The command first plans
unchanged/local skill ownership; `-ReplaceLocal` is only for reviewed local
differences. PowerShell users can invoke the installed `Lodestar.cmd` directly,
or install the global npm CLI separately if they want `lodestar` on PATH.
The guided setup uses the selected installed Node and database, not a second store.

**WSL:** add `-Wsl` to discover the default installed distro's user home without
typing a UNC path. Use `-Distribution Ubuntu` (replace Ubuntu with the exact
name from `wsl --list --quiet`) to select another distro. The generated launcher
uses Windows Node and defaults to the same selected Windows database, including
custom database paths. The script resolves existing WSL aliases to their actual skill paths, verifies the selected skill copies and checks that the WSL launcher opens the same database instance and epoch. If Linux does not already include `~/.local/bin` on PATH,
add it to your shell's configuration and open a fresh shell. The absolute
launcher works immediately. For a different host/profile inside WSL, use the
explicit setup paths in [Windows and WSL](#windows-and-wsl).

```powershell
.\Configure-Agents.ps1 -Wsl
.\Configure-Agents.ps1 -Wsl -Apply
```

**Native Codex CLI/Desktop:** also download and checksum-verify
the adapter archive matching the intended version (`lodestar-native-codex-1.5.3.tgz` for current source), then extract the complete adapter into a durable
directory. Supply the directory containing `.codex-plugin/plugin.json`:

```powershell
.\Configure-Agents.ps1 -NativeAdapterRoot "C:\Apps\Lodestar-native"
.\Configure-Agents.ps1 -NativeAdapterRoot "C:\Apps\Lodestar-native" -Apply
```

Combine with `-Wsl` if needed. The script uses the installed Codex command to
register the native marketplace and plugin, binds the exact core executable,
entry, version, digest and selected database, and reads back the installed
plugin. For a Desktop-only Codex installation, use `-CodexCommand` with the
existing bundled Codex executable if it is not on PATH. CLI and Desktop share
an installation only when they use the same Codex home; verify the actual Desktop
plugin list. For an existing marketplace with the same source path it retains
that identity; otherwise update the existing marketplace to the new verified
adapter first. It never installs a second active Lodestar plugin. A prior
runtime binding is preserved when refreshed; different database selections
need deliberate reconciliation.

**Turn on and verify hooks:** enabling the plugin is not the same as trusting
its hooks. In Codex CLI use `/hooks` to review and trust the Lodestar definitions.
In Desktop use its plugin and hook review controls (or the same-profile CLI);
ensure Lodestar is enabled, then restart Codex. If the host is configured to
allow managed hooks only, non-managed plugin hooks will not run. Review the
[OpenAI hook trust requirements](https://developers.openai.com/plugins/build/plugins#bundled-hooks).
Lodestar does not bypass this approval. In a new actual project session:

1. Call `lodestar_runtime_status` for the native adapter; it must say bound.
2. Call `lodestar_describe` and `lodestar_read` for `doctor --quick`. Compare
   core version and database instance/epoch with `Lodestar.cmd doctor --quick`.
3. Open a fresh session in a checkout with saved records. Confirm the startup
   brief appears; set `lodestar settings start on` if desired. For an empty
   project save one useful note, then use `lodestar brief` to verify it.
4. Follow [bound compaction setup](operator-recipes.md#resume-missing-context-and-packet-preview)
   for per-project/session continuity. Hook installation alone does not activate
   a binding or prove a natural compaction event.

No subscription or additional service is required. If a script reports an
unavailable host, an edited local asset or a missing runtime, fix the named
cause and repeat the same setup. Do not create a second database to make an
installation check green.
## Local package installation

Compare each downloaded archive against its entry in `SHA256SUMS.txt`. In the commands below, replace `<download-directory>` with the folder that holds your downloads. They also work with archives you built yourself.

The local package build produces `lodestar-agent-context-3.1.2.tgz`; the Windows
release builder produces `Lodestar-3.1.2-win-x64.zip`. Use the matching release downloads with their checksum inventory or the exact, checksummed local builds:

```powershell
Get-FileHash -LiteralPath "<download-directory>/lodestar-agent-context-3.1.2.tgz" -Algorithm SHA256
Get-FileHash -LiteralPath "<download-directory>/Lodestar-3.1.2-win-x64.zip" -Algorithm SHA256
```

Use the tarball for CLI/native skills or extract the whole ZIP for Loader and
Manager. Keep the database outside the application and preserve the selected
`interfaces.json`. Existing schema-5 stores need no patch migration. Updating
the app and installing native skills are deliberate operations; restart native
host sessions after an owned skill update. Local build and installation checks
are distinct from public release verification in the [publishing guide](publishing.md).

## CLI and native skills

When version 3.1.2 is available in npm, install it using `npm install --global --ignore-scripts lodestar-agent-context@3.1.2`. Until then install the matching local tarball as shown below. From the checkout, run `lodestar brief` for a short view, or `lodestar start --orientation --cwd .` for the typed orientation. Run `lodestar init` first only when creating a new store. You need no host skill for CLI-only use.

To install from a downloaded tarball, use its absolute path. The following example includes optional host skills; preview setup before applying it, and skip `init` when using an existing store:

```text
npm install --global --ignore-scripts "<download-directory>/lodestar-agent-context-3.1.2.tgz"
lodestar setup --target all
lodestar setup --target all --apply
lodestar init
lodestar skills verify --target all
lodestar doctor
lodestar start --cwd .
```

Use `lodestar init` only when creating a new store. An existing schema-5 store
needs no 3.0 migration. An older schema-4 store requires the explicit
[migration/recovery procedure](guide.md#storage-and-recovery); setup never
changes a database. The older published tarball remains available from the
[3.0.0 GitHub release](https://github.com/VerbalChainsaw/Lodestar/releases/tag/v3.0.0).

To use an isolated CLI package, verify `lodestar-agent-context-3.1.2.tgz`
against `SHA256SUMS.txt`, then install it in a new directory.
Replace the placeholders with your selected paths and invoke that exact package:

```text
npm install --prefix "<local-package-directory>" --ignore-scripts "<download-directory>/lodestar-agent-context-3.1.2.tgz"
# Linux/macOS:
"<local-package-directory>/node_modules/.bin/lodestar" --db "<existing-database>" start --cwd "<project-root>"
# Windows PowerShell (use the actual npm launcher):
& "<local-package-directory>/node_modules/.bin/lodestar.ps1" --db "<existing-database>" start --cwd "<project-root>"
```

This read uses an existing schema-5 store. New-store creation remains an explicit
`init` operation, and native skill installation remains an explicit `setup`
operation. Local package installation alone does not activate a native host.

`setup` without `--apply` is a read-only plan. Choose codex, claude, opencode,
hermes, or all. Missing skills are installed; unchanged owned copies upgrade
using the previous install receipt. Existing content without a matching receipt
requires review and explicit `--replace-local`. Replaced content is retained.
The installer never rewrites host instructions, credentials, plugins, or settings.

Each physical skill has a lock, installation receipt, and interruption journal
under `.lodestar-install` beside its native discovery root. For Hermes, a unique
existing skill in a category keeps that path; setup does not add a flat duplicate.
Its state and retained backups remain outside the complete Hermes `skills` root.
Flat installations retain their existing receipt locations. This keeps backup
SKILL.md files outside native discovery and stages replacements on the same filesystem.
Repeat the same setup command after interruption. A complete published payload is
settled; otherwise the displaced old tree is restored before retry. Changed
interrupted state is reported for inspection rather than overwritten. An active
installer returns `install_busy`; retry after it exits. Stale locks are reclaimed
only when their owning local process is no longer present.

Recovery validates the operation's distinct staging and backup names, complete
file inventories, and preserved backup bytes before mutation. A malformed journal,
changed backup, or changed destination is retained and reported as a conflict.
Nested Hermes recovery also binds the selected skill and exact physical target
to its native discovery root, even while the displaced target is absent. Genuine
multiple physical copies remain an ambiguity requiring reconciliation.
An incomplete or changed staged copy is kept at its unique path outside native
discovery and reported as `recoveries[].retained_stage`; the verified original can
still be restored and installation retried. Only a complete matching staged payload
is discarded during recovery.
Ownership in new locks is encoded in the filename so a partial JSON write cannot
strand recovery. Intact older locks are supported; an unreadable legacy lock needs
inspection because its process ownership cannot be established safely.

Setup preflights selected content before replacement. Replacement is atomic per
directory rename and recoverable per skill, not transactional across all hosts.
Run upgrades between host sessions and start fresh sessions afterward because
hosts may retain already-loaded instructions.

Journal and receipt files, staged skill files, and launcher recovery copies are
flushed before publication. Abrupt process exit is regression-tested. Physical
power-loss recovery is not certified: directory metadata and rename durability
depend on the filesystem, including Windows-to-WSL transport. The installer locks
serialize cooperating setup processes; content checks are not an OS-level
compare-and-swap against arbitrary external writers.

## Native Linux CLI (x86_64)

Use Node.js 24.15.0 or newer with npm, and the verified CLI tarball from the
matching release. This installs into a new user-local prefix and
does not change global npm packages, PATH, or host agent settings.

```sh
(
  set -eu
  archive='/absolute/path/to/lodestar-agent-context-3.1.2.tgz'
  expected_sha256='REPLACE_WITH_SHA256_FROM_ARTIFACT_INVENTORY'
  printf '%s  %s\n' "$expected_sha256" "$archive" | sha256sum --check --strict

  prefix="$HOME/.local/opt/lodestar-3.1.2"
  if [ -e "$prefix" ] || [ -L "$prefix" ]; then
    printf 'Choose an unused prefix: %s\n' "$prefix" >&2
    exit 1
  fi
  npm install --offline --ignore-scripts --no-audit --no-fund --prefix "$prefix" "$archive"
  "$prefix/node_modules/.bin/lodestar" --version
)
```

With that prefix, initialize a **new** Linux-local registry, then check it from
the project checkout. Use a distinct unused database path if one already exists
or follow [storage and recovery](guide.md#storage-and-recovery) for upgrades.

```sh
cli="$HOME/.local/opt/lodestar-3.1.2/node_modules/.bin/lodestar"
db="$HOME/.local/share/lodestar/lodestar.db"
"$cli" init --db "$db"
"$cli" start --cwd "$PWD" --db "$db"
"$cli" doctor --db "$db"
```

Without `--db`, the native default is
`${XDG_DATA_HOME:-$HOME/.local/share}/lodestar/lodestar.db`. Use a Linux-local
filesystem for the registry. Do not point Linux Node at a Windows-owned or
network-share SQLite database. For WSL with the existing Windows registry, use
the [one-shot Windows launcher](#windows-and-wsl) instead. This quickstart
covers the native CLI only; it does not qualify the terminal Manager or agent
activation on Linux. The desktop Loader package is Windows-only.

## Native macOS CLI (Intel and Apple Silicon)

Install the native-architecture Node.js 24.15.0 or newer and npm. The same
verified CLI tarball contains the JavaScript core for both architectures;
there is no macOS Loader build. The standard macOS checksum utility is
`shasum` rather than GNU `sha256sum`.

```sh
(
  set -eu
  archive='/absolute/path/to/lodestar-agent-context-3.1.2.tgz'
  expected_sha256='REPLACE_WITH_SHA256_FROM_ARTIFACT_INVENTORY'
  printf '%s  %s\n' "$expected_sha256" "$archive" | shasum -a 256 -c

  prefix="$HOME/.local/opt/lodestar-3.1.2"
  if [ -e "$prefix" ] || [ -L "$prefix" ]; then
    printf 'Choose an unused prefix: %s\n' "$prefix" >&2
    exit 1
  fi
  npm install --offline --ignore-scripts --no-audit --no-fund --prefix "$prefix" "$archive"
  "$prefix/node_modules/.bin/lodestar" --version
)
```

The native database default is
`$HOME/Library/Application Support/Lodestar/lodestar.db`. Keep that store on
the local Mac filesystem. From the project checkout, use the installed
launcher; run `init` only when deliberately creating a new database.

```sh
cli="$HOME/.local/opt/lodestar-3.1.2/node_modules/.bin/lodestar"
db="$HOME/Library/Application Support/Lodestar/lodestar.db"
"$cli" init --db "$db"
"$cli" start --cwd "$PWD" --db "$db"
"$cli" doctor --db "$db"
```

The cross-platform workflows specify separate standard Intel and Apple Silicon
runner checks for the installed launcher and paired native archive. Check the
actual run for that revision before claiming either architecture was qualified.
These controlled package fixtures still do not prove that the macOS Codex host
delivered a natural lifecycle event.

## Windows Loader and Manager: per-user installation

Download `Lodestar-3.1.2-win-x64.zip` and `SHA256SUMS.txt` from the matching v3.1.2 entry in the [GitHub release list](https://github.com/VerbalChainsaw/Lodestar/releases). Check the archive against its matching hash. Extract the whole
archive to a separate directory. This is a framework-dependent Windows package. Install
the **.NET 10 Desktop Runtime (x64)**, **PowerShell 7**, and **Node.js 24.15.0 or newer**
separately before first use. The package does not install these prerequisites.
It bundles no code-signing identity or automatic updater. Verify the archive and
scripts before trusting or explicitly unblocking a Windows download.

Run `Install.cmd` for an ordinary per-user installation. It checks the selected
runtime and database, installs to `%LOCALAPPDATA%\Programs\Lodestar`, and creates
Start Menu entries for Loader and Manager plus one owned HKCU uninstall entry.
`-DesktopShortcut` adds a Loader desktop shortcut. It requires no administrator
access and creates no service, autostart entry, PATH edit or background updater.
Existing `interfaces.json` is preserved byte-for-byte. The database stays outside
the app; the default is `%LOCALAPPDATA%\Lodestar\lodestar.db`. This explicit Install
operation creates that store if absent. Neither app creates a store merely on launch.

Inspect the resolved plan or select different paths:

```powershell
pwsh -NoProfile -File .\Install.ps1 -Mode Plan
pwsh -NoProfile -File .\Install.ps1 -Destination "C:\Apps\Lodestar" -DatabasePath "C:\Data\lodestar.db" -NodePath "C:\Tools\node.exe"
```

An owned upgrade that keeps its existing current-schema store may proceed if
the only incomplete checks are archived receipts that cannot currently be
accessed. The installer warns and records their count. It does not restore or
modify them, and full doctor continues to report incomplete historical
validation. A fresh install, store change, migration, or any other database
diagnostic error still blocks.
Full read-only validation of a large existing store can take several minutes.
Each check defaults to a 20-minute deadline. For a large store, pass
`-DatabaseValidationTimeoutMinutes 60` to Install or Recover to allow up to 60
minutes per check. The selected deadline appears in Plan output. The option
accepts whole minutes from 1 through 35791, within the process timer's supported
range. Every integrity and semantic check still runs. Initialization and migration
retain their separate 120-second deadlines.

Plan reads and validates without initializing or migrating data. The database must
be external to the app, payload and update folders. Reparse-point paths, conflicting
ownership and changed payload bytes are refused with the failed stage and next action.

### Upgrade, recover and uninstall

Close Loader, Manager and all database writers. Extract the next release separately
and run its `Install.cmd` with the same destination. To adopt one old verified portable
bundle, explicitly pass `-PreviousInstallation "C:\Apps\OldLodestar"`; its original
directory remains and its configuration/store selection are preserved. Unknown or
ambiguous state is retained for review. This does not replace global npm packages or
install/activate agent skills or native hooks.

An existing schema-5 store needs no conversion. The supported schema-4 conversion
requires `-MigrateDatabase`, an independently verified backup and a retained exact
request before mutation. Unsupported, corrupt and future databases are refused.
Application rollback never reverses a database conversion. Close writers first and
retain the independent backup; file inventories alone do not prove a usable backup.

```powershell
pwsh -NoProfile -File .\Install.ps1 -MigrateDatabase
pwsh -NoProfile -File .\Install.ps1 -Mode Recover -Destination "C:\Apps\Lodestar"
```

Recover reconciles the recorded selection, application transaction and exact saved
migration request. Keep the receipt, stage, previous bundle, backup and request until
reconciliation succeeds. Controlled recovery artifacts sit beside the selected app
and database; diagnostics identify their paths. Preserve changed or unknown files.
No blind new logical request is issued to settle an uncertain earlier mutation.

Uninstall through Windows Installed Apps or the installed `Install.ps1 -Mode Uninstall`.
It removes unchanged owned application files and registration. The database, retained
configuration and recovery evidence survive. Changed inventory, foreign files or
changed registration produce a conflict and corrective action. A later reinstall
uses the retained selection unless you explicitly choose a new one.

`Install.cmd` pauses after failure only when called without arguments. Other launchers
and calls with arguments return their exit code immediately. To keep output visible,
invoke them in an existing terminal. No launcher modifies PowerShell execution policy
or unblocks downloads. Inspect and trust the verified scripts before explicit unblocking;
the distribution `README.txt` explains checksums and Windows download marks.

### Portable use

1. Run `Setup.cmd` in the extracted directory. It checks the prerequisites and
   uses the standard existing Lodestar database when present; otherwise it asks
   for an absolute database path. Node is found from your installed runtime or
   selected with `-NodePath`. To create a new
   store, pass `-DatabasePath "C:\Data\lodestar.db" -InitializeDatabase` explicitly;
   choose an absent database outside the app folder with an existing parent directory.
   Neither app creates a store when it opens, and Setup refuses to overwrite an
   existing `interfaces.json`.
2. Run `Loader.cmd` for the Windows console or `Manager.cmd` for the terminal
   menu. Both read the configured `interfaces.json` and use the same database.
   Keep that configuration with the portable directory.
3. For a later portable release, close Loader and Manager, extract the new ZIP
   into a separate directory, then run
   `Update.cmd "C:\path\to\existing app"` from the new release
   directory. The updater stages and validates the
   replacement, preserves the configured store and local configuration, and
   retains the prior validated bundle. If an update is interrupted, run
   `pwsh -NoProfile -File .\Update.ps1 -Mode Recover -Destination "C:\path\to\existing app"`
   from the new release folder. Recovery follows the saved transaction journal;
   it does not downgrade a successfully completed update. Keep the transaction
   folders until recovery reports its outcome. Each launcher supports `--help`.

`Lodestar.cmd` invokes the configured core/store with literal arguments. The CLI
launcher rejects attempts to override its binding; invoke the selected core explicitly
when deliberately choosing another database. Owned installations use `Install` for
updates and recovery; portable `Update` refuses those targets so their ownership receipt
and Windows registration remain coherent. Downgrades and unsupported store schemas
are refused before staging. Each launcher supports `--help`.

The apps invoke the packaged CLI as one-shot operations. The database
remains a separate Windows-owned file; do not copy only its main SQLite file as a
backup while a WAL file may be present. An older schema-4 store still needs the
[explicit migration/recovery procedure](guide.md#storage-and-recovery).
The [3.0.0 release notes](releases/v3.0.0.md) describe the interface changes.

## Homes and discovery

By default verification uses the current process environment, including CODEX_HOME,
CLAUDE_CONFIG_DIR, HERMES_HOME, XDG_CONFIG_HOME, and OPENCODE_CONFIG_DIR. An explicit
`--home` selects another user's home and isolates inherited host overrides. Use
`--hermes-home`, `--codex-home`, `--claude-home`, `--xdg-config-home`,
`--opencode-root`, and `--codex-root` for explicit routing. The last two
options accept the actual skills directory, not its parent configuration
directory. For example, if `OPENCODE_CONFIG_DIR` is `C:/Profiles/oc`, pass
`--opencode-root C:/Profiles/oc/skills` when selecting an explicit `--home`.
For Hermes, `--hermes-home` is the profile directory containing `skills`.

Always inspect the returned roots. A newly launched terminal may inherit different
environment values from an already-running desktop app. On Windows Hermes defaults
to LOCALAPPDATA/hermes unless its invocation sets HERMES_HOME. A portable Hermes
home and the platform default may both need installation if both are used.

OpenCode also discovers shared Claude and agents skill directories. Setup updates
existing discovered copies of owned skills together; it does not delete another
host's skill merely because it is also visible to OpenCode. Physical aliases are
processed once. Identical mirrors are reported; divergent copies fail verification.
Hermes additionally checks nested skill names. Its native loader rejects ambiguous
names even when their content matches, so setup reports those collisions for
deliberate retirement or scoping before any replacement.

File verification covers the reported user roots. Before declaring host startup
ready, inspect that host's native discovery, skill enablement, active plugins,
global instructions, and any configured additional or project-specific roots.
Legacy instructions can still demand retired commands even when skills are current.
Replace only the stale owning passages, preserving unrelated user instructions.
Do not enable an old Lodestar plugin alongside the current native skill.

Lodestar's Codex metadata explicitly sets `policy.allow_implicit_invocation: true`
in `agents/openai.yaml`. This makes the skill eligible for automatic selection on
relevant project work. It does not launch a background service or guarantee that
every prompt invokes Lodestar. A host-level disabled skill remains disabled.
Native instructions such as `AGENTS.md` still apply alongside Lodestar's context.

Version 2.1.3 corrects a policy defect: 2.1.2 shipped with `allow_implicit_invocation: false`, despite the skill's
automatic-use description. That prevented implicit Codex invocation. Restarting
or reinstalling that uncorrected package does not change its policy. When checking
an upgrade, inspect the invocation policy in the installed metadata, verify the
native loader reports Lodestar as enabled, then exercise a fresh relevant task
without mentioning the skill. File and manifest verification alone cannot prove
automatic selection.

## Claude Code plugin

When the matching version's release is available, add the repository marketplace
pinned to its tag and enable Lodestar from your Claude Code session:

```text
/plugin marketplace add VerbalChainsaw/Lodestar#v3.1.2
/plugin install lodestar@lodestar
```

Check the [Claude Code plugin installation reference](https://code.claude.com/docs/en/plugins/install)
for the host's marketplace commands and scope options. To try a copy you built
yourself, use its package root instead of the marketplace tag. Enable only the intended plugin, inspect
its hooks in the host, and start a fresh session. The generic startup hook can
load the short page; the separate native Codex adapter's bound checkpoint and
restoration behavior is not a Claude Code capability. Claude Code's
`--init-only --plugin-dir <package-root>` can exercise startup hooks without
asking a model to complete a task. Use an isolated profile and selected test
database for this check, then inspect the host's hook output for the real next
step. Claude Desktop configuration is separate; an available MCP server does not
prove Claude Desktop has been configured, enabled, or invoked. Lodestar is optional.

## Optional Codex plugin

The skill and CLI work without the optional MCP plugin. `lodestar setup` installs
native skills and launchers; it does not enable a plugin or modify Codex settings.
For 3.1.2, add the complete installed package's root as a
local marketplace, replacing the placeholder with its absolute path:

```text
codex plugin marketplace add "<local-package-directory>/node_modules/lodestar-agent-context"
codex plugin add lodestar@lodestar
```

Once the matching 3.1.2 release is available, the marketplace source is
`VerbalChainsaw/Lodestar --ref v3.1.2`. Use the tag only after its matching release is listed. The included
`.agents/plugins/marketplace.json` points to the package root. This is also the root
for custom marketplace entries. Node.js 24.15.0 or newer must be available to the
host. Initialize or select the intended Lodestar store through the CLI first.

For a Codex host running inside WSL, install the Windows CLI and its WSL launcher
first, as described below. Both Linux Node for the MCP adapter and the `lodestar`
WSL launcher must be on that host's PATH. The adapter delegates each operation to
the launcher so SQLite stays on Windows; it does not create a separate Linux store.

Version 2.1.4 moves `.codex-plugin/plugin.json` and `.mcp.json` to the package root.
The old `codex-plugin/` directory alone omitted the shared core when Codex cached
it, so plugin installation could report success while its server failed to start.
Update custom marketplace paths to the complete package root and reinstall the
plugin. A global npm upgrade cannot refresh a separately cached Codex plugin.

Keep one active Lodestar plugin installation. Inspect existing plugin IDs and
capabilities before switching marketplaces. A separately versioned native host
adapter may provide opt-in compaction checkpoints, context restoration and
session-bound tools through the shared installed CLI. The generic package includes the short startup page but does not provide the separate adapter's bound-work continuity tools and hooks. It is not a feature-equivalent replacement.
Keep such an adapter when those capabilities are required, upgrade its shared CLI,
and verify its compatibility. Do not infer the core version from an adapter's own
version number or enable both integrations under the same skill/server name.

When deliberately switching equivalent integrations, disable or remove the prior
plugin through Codex and retain its pending request evidence. Keep
native skill enablement under your own host settings; installation does not
override a disabled skill or remove user-owned instructions. Start a fresh task
and verify `lodestar_describe`, `lodestar_read`, and `lodestar_mutate` are available.
The release checks exercise the isolated cached runtime; actual model selection
still depends on the task and host configuration.

## Native Codex adapter

The separate `native-codex/` plugin supplies capabilities beyond the generic MCP
plugin. Native adapter **1.5.3** is paired with core **3.1.2**; the original published core release bundled the separately versioned 1.5.2 adapter.
The adapter source, generated skill, tests and packaging live in this repository;
the core npm tarball remains a separate installation. The
[adapter guide](../native-codex/README.md) owns its runtime and test details.

Its declared hooks have these effects:

- `SessionStart` shows a scoped short page on unbound startup or resume (or a routing hint for older cores). An explicit matching checkout and session binding restores the current work and next action. A failed read leaves the turn usable.
- `UserPromptSubmit` records exact authorization for mutating handoff tools. `PreToolUse` verifies that handoff admission and binds advisory work reports to the actual session, turn and checkout. Work start/done reports do not require a separate spoken user authorization. This is not a general project audit gate.
- `Stop` captures only explicitly marked notes for review, subject to the
  adapter's bounds and redaction.
- `PreCompact` checkpoints and subsequent startup restores bounded context only
  for an explicitly activated project/session compaction binding.

The host owns event delivery. Installing files, listing hooks, or passing synthetic
tests does not prove that a natural Desktop compaction event has run. Enable only
the intended Lodestar plugin and retain Codex's own hook trust and skill settings.

For a new installation, first install the verified core, then register the
verified native archive's extracted plugin root or the repository's `native-codex`
directory. Replace the path with its absolute location:

```text
codex plugin marketplace add "<checkout>/native-codex"
codex plugin add lodestar@lodestar-native
```

For an existing installation such as `lodestar@personal`, retain that marketplace
and plugin name. Update its existing marketplace source to the verified native
plugin root and reinstall that same selector. Do not switch to the example's
marketplace or remove the installed plugin merely to upgrade it. Codex's plugin
data directory retains pending requests, attestations and compaction evidence;
preserve it through upgrades. A global core upgrade alone does not refresh the
cached native plugin. Restart Codex after reinstalling to load the new server.

Windows discovery selects the newest numerically ordered Node installation under
`<home>/.local/opt` that contains both `node.exe` and the Lodestar package entry.
Set **both** `LODESTAR_NODE` and `LODESTAR_ENTRY` to select a different runtime and
installed core explicitly. Do not infer that the hook's own Node executable, a
CLI shim, or a Loader configuration selects that pair. Do not infer native host acceptance from generic CLI/MCP support.
On native Linux or macOS, choose an explicit paired runtime and existing local
database for the Codex CLI process (replace paths with your actual selection):

```sh
export LODESTAR_NODE="$(command -v node)"
export LODESTAR_ENTRY="$HOME/.local/opt/lodestar-3.1.2/node_modules/lodestar-agent-context/lodestar.mjs"
# Optional: select the same existing local database as the CLI.
export LODESTAR_DB="/absolute/path/to/your/lodestar.db"
codex
```

These variables must reach the process that runs plugin hooks and MCP. A
Desktop process launched outside that shell may have a different environment;
verify its runtime rather than assuming the exports took effect. Verify
`lodestar_runtime_status` is bound, then use `lodestar_describe` and
`lodestar_read` for `doctor --quick` to compare the selected core, database
instance and epoch with the CLI. Keep the existing binding if it names the
correct store; explicit overrides that conflict with it are not replacements.
For WSL with a Windows-owned store use the Windows launcher below, not native
Linux Node pointed at the Windows database. The workflow package checks alone
do not establish natural native hook delivery on these hosts.

## Windows and WSL

The package manager installs the Windows CLI. Setup discovers the standard launcher
from the selected home: `<home>/.local/bin/lodestar` for Windows Git Bash, or the
same location in a Windows-visible WSL home. No hand-written launcher is needed. The guided Windows setup discovers the default or selected distro automatically, and sets the launcher default to the same selected database. For the low-level setup command, use --launcher-db with the existing absolute Windows database when you want a specific default.
Native Unix package-manager installation continues to own its executable. Explicit
launcher options select a custom destination:

```text
lodestar setup --target codex --posix-shim <Git-Bash-launcher-path> --apply
lodestar setup --target all --home <Windows-visible-WSL-home> --hermes-home <Windows-visible-Hermes-home> --wsl-shim <Windows-visible-launcher-path> --apply
```

Unchanged launchers with matching installation receipts upgrade automatically.
Review unowned or edited launchers and use `--replace-local` to replace their exact
observed content with a retained backup. The first upgrade from a release without
launcher receipts may require this review. Launcher paths must be outside managed
skill trees and recovery metadata. The launcher records the installing Node executable
and package path; rerun setup when moving the installation or replacing Node.

WSL invokes Windows Node for each operation. The shim translates declared path
arguments regardless of global option order and supplies the actual WSL working
directory. The database stays on a Windows filesystem and is never opened by
Linux Node. The generator rejects Linux-filesystem database paths.

Exercise both `lodestar skills verify` and `lodestar --human skills verify`, then
run `lodestar start --cwd <the-same-project>` from different launch directories.
The reported home and project identity must remain correct. A successful JSON
envelope means the operation ran; inspect `verified`, `healthy`, source completeness,
and the returned scope before claiming successful installation or startup.

## Startup self-check and operating guidance

`start` includes `operating_guide` from the maintained package bootstrap and
`installation` from the same resolver and plan used by setup. The MCP description
also exposes that guide. A missing or outdated owned asset yields a repair command
as an argument array; an agent already authorized to configure Lodestar can run it.
Local edits and ambiguous copies require review. Startup does not perform writes
or convert an installation warning into a failure of otherwise complete context.

The check reports its selected homes, skills, and launcher paths. It does not
certify additional project/plugin roots or the host's model, authentication, or
skill-selection settings. Host options supported by setup also scope the startup
check. Inspect the returned scope when a host has multiple homes.
Packaged Git Bash and WSL launchers forward their actual path on ordinary startup
and setup. Explicit `--home` selects another layout; pass `--wsl-shim` or
`--posix-shim` as well when that layout uses a custom launcher. Those selections
remain in the returned repair command.

## Complete input and output

Use UTF-8 files or stdin for mutation documents. A leading UTF-8 BOM and CRLF JSON
formatting are accepted; Unicode and line endings inside data strings retain their
meaning. Malformed UTF-8, duplicate decoded keys, unsafe integers, and decimal tokens
that would change meaning during numeric conversion fail before mutation. Store
arbitrary-precision numeric values as strings when exact JSON numbers cannot carry
them through the runtime.

For argument values too large or awkward for shell quoting, put the complete
argument array in a UTF-8 JSON file:

```json
["start", "--cwd", "C:/Projects/example", "--target", "codex"]
```

```text
lodestar --args-file arguments.json
```

`--args-stdin` reads the same array from stdin. These transport switches must be
the entire outer invocation; put all command, database, host, and output options
inside the array. Expansion happens once. If stdin carries the argument array,
provide a mutation body using `--file`. The native MCP read adapter uses this same
stdin transport, avoiding Windows command-line size limits.

The array is consumed by the Windows core when using WSL or Git Bash launchers.
Paths inside it must therefore be Windows-visible paths, including WSL UNC paths.
Include the intended `--cwd` and host options explicitly: the launcher translates
the outer argument-file path but does not inspect or rewrite its JSON contents.

If a host clips tool output, request a complete response file:

```text
lodestar start --cwd . --output complete-context.json
```

The destination must not already exist. It is reserved before dispatch and receives
the full UTF-8 success envelope. Stdout returns a compact descriptor with its path,
byte length, and SHA-256. Read the file completely and verify the descriptor; do not
infer missing context from a clipped display. A failed operation writes its complete
error envelope to the same file and returns the same descriptor inside the error
envelope on stderr, so verify the descriptor before using the file rather than
discarding it. Only an interrupted process can leave an empty or partial file.
If a mutation's response is lost after commit, retry the exact saved request to
recover its receipt without duplicating the effect.

## Agent contract discovery and recovery

Use `lodestar <command> --help --full` in 3.1.2, or native `lodestar_describe`, for
the complete mutation envelope and operation input schema. `decision show` reads
the stream; `decision status` changes its status. Do not guess write fields.

CLI dispatch and MCP use the same read-operation declaration and mutation schemas.
Native domain mutations use the checkout in the supplied write basis. Core execution
errors arrive as MCP tool results with `isError: true` and the complete structured
recovery envelope, so the caller can inspect and correct the request.

An explicit project mapping keeps historical member records editable through their
fresh canonical basis. Work events and handoff packets retain the original record
scope. A changed binding invalidates a prior basis; reread before correcting it.

## Local 3.0.1 candidate

This retained heading preserves links from the [3.0.1 candidate notes](releases/v3.0.1.md). For the current package, use the [3.1.2 procedure](#local-package-installation) above; do not install a different package under an old checksum.

For coordinated deployment to existing clients, see [client deployment and rollback](client-deployment.md). Keep package identity, cached plugin identity, custom skills and actual client execution proof separate.

## Local 3.0.2 candidate

This historical heading preserves links from the [3.0.2 candidate notes](releases/v3.0.2.md). Use the current [3.1.2 artifact procedure](#local-package-installation) for the new package.

## Local 3.0.7 candidate

Retained for historical links. Use the [local package installation procedure](#local-package-installation) with the version and checksums of your selected release.
