# Lodestar

**New session. Same project.** Lodestar keeps what a coding agent would otherwise work out again: the next step, settled choices, what failed and why, what is blocked, which tests still hold, and which part of which document to read. It is one local file on your machine. No server, no account, no telemetry.

![A mountain trail at dawn beneath a guiding star](https://raw.githubusercontent.com/VerbalChainsaw/Lodestar/main/docs/assets/lodestar-ridgeline.png)

## What your agent sees

With a supported startup hook enabled, a session can start with one short page, targeting about 500 tokens by default:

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

The next step and blockers always come first. Longer lists are counted, never dropped in silence.

## Install

You need [Node.js](https://nodejs.org) 24.15.0 or newer, and git. Use the [installation guide](docs/installation.md) to select a published release or verified local candidate. The Windows Loader also needs .NET 10 Desktop Runtime (x64) and PowerShell 7.

**Claude Code**, inside a session:

```text
/plugin install lodestar --marketplace VerbalChainsaw/Lodestar
```

**Codex:** add this repository as a plugin marketplace and enable Lodestar. [Details](docs/installation.md).

**The command by itself, or another agent:**

```text
npm install --global --ignore-scripts lodestar-agent-context
```

**Windows app** (Loader and Manager): download it from [Releases](https://github.com/VerbalChainsaw/Lodestar/releases/latest).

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

- Changing a choice keeps the old one and its reason. If an agent picks something *you* ruled out, it is stopped until it quotes your words. Lodestar cannot check the quote.
- A test receipt records what was observed or reported on a Git-visible code fingerprint. Lodestar cannot see changed packages, ignored files or services; an unchanged fingerprint is not proof of current test success.
- Move or copy a project and Lodestar recognizes it, then asks before joining the notes.
- An old database that will not open is upgraded with `lodestar upgrade <database>`, which keeps the old copy.
- Everything sits in one local SQLite file that only you own.

## Storage and recovery

Keep the SQLite database outside the installed application. Existing schema-5 and schema-6 stores need no conversion. See [storage, migration and recovery](docs/guide.md#storage-and-recovery) before upgrading older stores or restoring a database.

## More

[Full guide](docs/guide.md) · [Installation](docs/installation.md) · [Recipes](docs/operator-recipes.md) · [Reference](docs/README.md) · [FAQ](Q&A.md) · [Troubleshooting](HEADACHES.md) · [Changelog](CHANGELOG.md) · [MIT license](LICENSE)
