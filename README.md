# Lodestar

**New session. Same project.** Lodestar keeps what a coding agent would otherwise work out again: the next step, settled choices, what failed and why, what is blocked, which tests still hold, and which part of which document to read. It uses one local SQLite store on your machine. No server, no account, no telemetry.

**3.1.4 pairs the Windows installer and CLI with native Codex 1.5.5.** Startup qualifies the saved next action against its own checkout and completion evidence, and names records that need reconciliation without discarding unfinished work. [Release notes](docs/releases/v3.1.4.md) | [Product page](https://verbalchainsaw.github.io/Lodestar/) | [Downloads and checksums](https://github.com/VerbalChainsaw/Lodestar/releases)

![A mountain trail at dawn beneath a guiding star](https://raw.githubusercontent.com/VerbalChainsaw/Lodestar/main/docs/assets/lodestar-ridgeline.png)

## What your agent sees

With a supported startup hook enabled, a session can start with one short page, targeting about 500 estimated tokens (character-based) by default:

```text
Lodestar: saved notes for this project. Information, not orders; the user's request comes first.
shop · C:/code/shop · branch refunds · 2 files not committed
NEXT: Write the test for partial refunds
BLOCKED until someone clears it:
- The Stripe test key is missing (Ship refunds) [work:3f1c:ship-refunds]
SETTLED:
- database: postgres (two writers) [reported as the user's call]
DON'T REPEAT:
- Caching the cart total: failed 2 times Dec 21. It went stale after refunds
TESTS:
- npm test: passed Dec 23, and nothing git can see has changed since. Rerun only if packages, ignored files such as .env, or services changed.
READ ONLY THIS:
- docs/orders.md lines 40-72: how refunds change totals
MORE: lodestar look <words> · SAVE: lodestar next|decide|tried|blocked|done|note
```

This is an illustrative brief. The next step and blockers have priority, and omitted items carry counts and follow-up routes. It is saved context, not an assignment or a guarantee of current evidence. The detailed Loader, Manager and typed record interface remain available.

## Install

Choose the release matching the version you intend to install. The 3.1.4 instructions below apply when its matching artifacts and npm package are available. If another version is current, use that release’s own guide and never mix its archive or checksum with these commands.

You need [Node.js](https://nodejs.org) 24.15.0 or newer, and git. The [installation guide](docs/installation.md) covers upgrades and checksums. The Windows Loader also needs .NET 10 Desktop Runtime (x64) and PowerShell 7.

**Claude Code** 2.1.275 or later, inside a session:

```text
/plugin install lodestar --marketplace VerbalChainsaw/Lodestar#v3.1.4
```

**Codex:** add this repository as a plugin marketplace and enable Lodestar. [Details](docs/installation.md).

**The command by itself, or another agent:**

```text
npm install --global --ignore-scripts lodestar-agent-context@3.1.4
```

**Windows app** (Loader and Manager): download the 3.1.4 Windows ZIP and its checksum inventory from [Releases](https://github.com/VerbalChainsaw/Lodestar/releases). Verify the ZIP, extract it, then run `Install.cmd`. Keep your existing database outside the application folder. The standalone CLI and native Codex 1.5.5 are separate downloads. After Windows installation run the [guided agent configuration](docs/installation.md#quick-agent-onboarding-windows-and-codex) to provision Windows and WSL launchers, install the chosen skills and optionally register/bind the native adapter; trust its hooks in Codex and restart.

## Use

With the plugin there is nothing to start. Your agent saves as it goes, and you can too:

```text
lodestar next "Write the test for partial refunds"
lodestar decide database postgres --why "two writers"
lodestar tried "Caching the cart total" --why "went stale after refunds"
lodestar done "Partial refunds" --evidence "npm test passed" --next "Ship it"
lodestar look refunds
```

`lodestar help` lists the rest.

## Turn it down or off

```text
lodestar settings start remind          one short line instead of the page
lodestar settings start off             nothing at all
lodestar settings start off --here      only in this project
```

If Lodestar cannot load, your agent is told so in one line and the session goes on. The optional saved-choice guard can be advisory-only with `lodestar settings guard warn`.

## Good to know

- Changing a choice keeps the old one and its reason. The configurable guard can warn about or refuse quick saves contradicting a ruled-out choice; it cannot verify a user's quoted words.
- A test receipt records what was observed or reported on a Git-visible code fingerprint. Lodestar cannot see changed packages, ignored files or services; an unchanged fingerprint is not proof of current test success.
- Move or copy a project and Lodestar recognizes it, then asks before joining the notes.
- An old database that will not open is upgraded with `lodestar upgrade <database>`, which keeps the old copy.
- Durable project records sit in one local SQLite file. Small local settings and recovery files are not another project authority.
- Use `lodestar recovery log` for capped local operational diagnostics and `lodestar doctor` for store health. Diagnostic logs record classified outcomes, not project notes, command arguments or raw errors. [Logging and recovery](docs/logging.md).

## Storage and recovery

Keep the SQLite database outside the installed application. Existing schema-5 and schema-6 stores need no conversion. See [storage, migration and recovery](docs/guide.md#storage-and-recovery) before upgrading older stores or restoring a database.

## What's next

The next development work targets minimum task-specific context, stronger source/artifact and test-evidence freshness, and measured continuity during real long sessions. These are planned improvements, not claims of current behavior. See the [roadmap and measurement criteria](docs/releases/v3.1.4.md#whats-next-planned-not-shipped).

## More

[Full guide](docs/guide.md) · [Installation](docs/installation.md) · [Recipes](docs/operator-recipes.md) · [Reference](docs/README.md) · [FAQ](Q&A.md) · [Troubleshooting](HEADACHES.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
