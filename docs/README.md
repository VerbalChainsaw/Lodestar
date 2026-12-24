# Lodestar guides and contract

Current startup and maintenance guide: [3.1.2 changes and roadmap](releases/v3.1.2.md).

Start with [installation](installation.md) for Loader, Manager or CLI setup, then
use [operator and agent recipes](operator-recipes.md) for first project, capture,
resume, missing context, source review and uncertain saves.

| Need | Reference |
| --- | --- |
| Start here | [One-page README](../README.md) |
| See the product and choose an interface | [Full guide](guide.md) |
| Install, upgrade or recover | [Installation and startup](installation.md) |
| Inspect Attention, capture and link evidence, or settle a save | [Operator and agent recipes](operator-recipes.md) |
| Interpret requirements, outcomes and context gaps | [Intent and evidence](intent-evidence.md) |
| Understand records, identity and storage | [Schema](schema.md) |
| Check supported guarantees | [Limitations](limitations.md) |
| Find common answers | [FAQ](../Q&A.md) |
| Diagnose an installation or command failure | [Troubleshooting](../HEADACHES.md) |
| Inspect or export bounded local operational diagnostics | [Logging and recovery](logging.md) |
| What changed, why, verification and what's next in 3.1.2 | [3.1.2 changes and roadmap](releases/v3.1.2.md) |
| Read what shipped in 3.0.8 | [3.0.8 release notes](releases/v3.0.8.md) |
| Read the original 3.0.0 release | [3.0.0 release notes](releases/v3.0.0.md) |

For the full typed read/mutation contract and accepted write fields, use the installed typed reference:
`lodestar --help --full`, `lodestar <command> --help --full`, or native `lodestar_describe`.
Loader's Commands search and Manager's action finder expose the same declarations.
The everyday quick commands have a separate concise usage reference (`lodestar help`). These guides explain the workflow; the installed typed reference owns the guarded command schemas.

## Shared implementation contract

Lodestar has one installed one-shot executable, one local SQLite
database (Windows-owned for Windows and WSL; Linux-local for the native Linux CLI), one contract-5 JSON envelope, and one guarded mutation owner. The
one-shot core has no daemon, App Server calls, session rotation,
startup cache, or private governance payload. The Claude Code and Codex plugin adds one small hook
(`hosts/session-hook.mjs`) that calls the core for the startup page and test
receipts; `lodestar settings start off` silences it. The optional native Codex adapter
supplies startup context, prompt authorization, guarded host-bound tools, pending
note capture, and opt-in compaction continuity. The host owns hook delivery; the
core remains a one-shot record service. See the
[native adapter installation](installation.md#native-codex-adapter) for its hook
behavior, data ownership, and separate activation requirements.

`start`, `get`, `find`, and `links` are ordinary reads. They return project and
checkout identity, source observations, current records, conflicts, and the basis
needed for a later checked update. Work, decision, handoff, pending, generic put, and
retirement mutations all pass through the same receipt, precondition, transaction,
revision, and writer-fence path.

The generic Codex integration is a native skill plus MCP adapter. Its tool schemas import the
same command, mutation-input, request, and contract declarations as the CLI. The
adapter spawns the installed package for each call and owns no durable state.
The separately versioned native adapter retains its own host authorization and
exact-request recovery files in Codex's plugin data directory. Those files support
delivery to the same core; they are not a second project record store. Both plugin
skill distributions are generated from the maintained Lodestar skill.

The separate Windows Loader console and compatible menu Manager use this same core.
See [installation](installation.md), [schema](schema.md), [limitations](limitations.md),
and the [3.1.2 release notes](releases/v3.1.2.md). Explicit full JSON command help exposes complete
mutation inputs. Ordinary local-source reads flag changed evidence without rewriting
saved observations; explicit canonical project mappings preserve usable correction paths.

Maintainers should use the [publishing guide](publishing.md) for package release,
landing-page deployment, and verification order.
