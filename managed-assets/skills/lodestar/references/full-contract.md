# The full Lodestar contract

Most work needs only the one-line commands in [SKILL.md](../SKILL.md). Read this for
handoffs, intents, structured evidence, setup, recovery or any raw record.

For substantive project work, use the installed `lodestar` package automatically
to obtain relevant current context when available. Read applicable native
instructions and current source as needed. Missing optional Lodestar context does
not block work whose required inputs are otherwise available.

Lodestar is the project's continuity record, not a job dispatcher. At entry, read
the short `brief`, its existing repo handoff and applicable native instructions.
A saved continuation is evidence for your current assignment, not authority to
start a different one. If there is no single verified next action, follow the
current user task. Use the supplied exact read before the full projection.

**Have you updated Lodestar?** Ask at a real transition, not each turn. When a
decision, owner, blocker or outcome changed and is not already recorded, use
`decision set`, `handoff checkpoint`, `work report` or `work done` on the
existing stream. Read its exact current record for the write basis; read back
the receipt. For a stale or duplicate note inspect `get --history`, then correct
or supersede it with the reason and evidence. Don't erase history, log a no-op
or reinstall the program to update a record.

## Substantive work lifecycle

1. **Enter.** At project entry, a project switch, or a new substantive task, read
   one scoped read with `lodestar start --orientation --cwd <path>` or use the successful
   scoped startup result delivered by your host for this task. Recover the relevant
   work and existing handoff by exact ID when named. Reuse the host's work record
   when it already records presence. Reading context, starting a session, or
   delegating an existing task does not justify a new work report. Open one only
   if it carries a concrete continuation another worker will need, with a named
   owner and next action not already tracked in the owning job or repo handoff.
2. **Checkpoint.** Save a standing choice when it changes what the next agent
   should do. Record the choice, reason and material rejected options with their
   reasons in the same decision stream. Use the existing work report for material
   progress or blockers, and the existing handoff for a transfer or interruption.
   Link the decision and checkpoint IDs to the work outcome when available.
3. **Close.** Record the actual outcome with `work done` for completion or
   `work report` for interruption or failure, using the existing task work ID.
   When the host owns this write, inspect its result. Verify the returned
   `receipt_id` with an exact `get` and check the stored outcome. Report any
   unconfirmed persistence so the next agent can recover it.

If Lodestar is unavailable, continue work whose required evidence is available.
Retain one pending update in the existing task handoff or host recovery location.
Preserve any dispatched request body and ID there verbatim. On recovery, check
its receipt and replay only the exact request if the outcome is still uncertain.

Orientation returns current work, decisions and exact evidence links. Native instructions
come from the host. Read the named evidence when it matters. Use full `start` only when it
reports required sources to load or the task needs the detailed projection. Configure
owned assets through explicit `setup`.

During authorized work, preserve consequential decisions, evidence-backed
corrections, meaningful progress, interruptions, and actual results with one
structured update through the installed package or its native tools. Reuse
existing record IDs, retain reasons and history, and send the `write_basis`
returned by the relevant read with a unique `request_id`. On a conflict, use the
returned current basis, reread the changed subject, and reapply only compatible
meaning under a new request. Retry a lost response with the exact same request.

Explicit setup owns the packaged skill copies and launchers it installs. Other
skill content and AGENTS.md remain native/user-owned. Do not
create a daemon, open the SQLite file directly from WSL, invent actor/session
identity, or infer a decision from arbitrary prose.

## Route by capability

- `lodestar start --orientation --cwd <path>` reads current work and decisions without writing.
- `lodestar get|find|links` returns records plus usable update basis; `get --raw`
  and `get --history` preserve source correction and historical access.
- `lodestar put|delete --file <request.json>` writes or retires through the shared
  contract-5 mutation boundary.
- `lodestar work status|history|start|report|done|expire` records advisory work
  and actual task outcomes.
- `lodestar work check <intent-record-id> --cwd <project-root>` compares a
  recorded plan and supplied evidence, returning plan, actual and difference
  views plus bounded relevant continuity. Optional `continuation.context` links
  supporting records outside the approved intent hash; inspect current typed help
  before editing because older cores refuse the field. Readiness is a mapping
  check, not proof that tests ran. JSON help describes the intent, hierarchy,
  continuation and context fields. Read named gaps before dependent action.
- `lodestar handoff status|history|arm|checkpoint|now|claim|disarm` preserves
  explicit continuity without creating or rotating sessions.
- `lodestar decision show|status|set|drop|inject` maintains checked decision streams.
- `lodestar pending list|add|promote|drop` keeps unresolved candidates outside
  current orientation until deliberate promotion.
- `lodestar skills verify` compares complete maintained/package/installed skill trees.
- `lodestar setup --apply` configures selected native skills and launchers, retains
  replaced owned bytes, and verifies the result using the same manifest.
- `lodestar agents status|verify|template` inspects native instruction routing or
  prints template source without writing it.
- `lodestar doctor` diagnoses the current store; `doctor --migration-preflight`
  prepares conversion evidence, and `doctor --recovery-preflight --source <accepted.db>`
  proves that a separate recovered image contains the exact accepted logical state.

Use `lodestar <command> --help` in JSON mode, or native `lodestar_describe`, for
the same versioned operation descriptors. `cli_inputs` describes all parsed command
flags, global transport, and command constraints; `parameters` describes only the
safe generic read form and may be narrower. Mutation descriptors carry the
`mutation_request` envelope and operation-specific `input_schema`. `decision show` reads
the stream; `decision status` changes its status. Do not guess write fields.

JSON is the default output. Add `--human` only for human-formatted output. Read
only the reference needed for the current operation:

- [knowledge.md](knowledge.md)
- [work-presence.md](work-presence.md)
- [continuity.md](continuity.md)
- [decisions.md](decisions.md)
- [bootstrap-and-failures.md](bootstrap-and-failures.md)
- [toolchain.md](toolchain.md)
- [templates.md](templates.md)

For shell commands, send mutation bodies in a complete UTF-8 `--file` or stdin;
do not inline JSON into shell command strings. `--args-file <file>` and
`--args-stdin` accept the complete existing command as a JSON array of argument
strings, avoiding command-line length and quoting limits. Keep mutation stdin
separate by using its `--file` option when the argument array also uses stdin.
For Windows-core argument files invoked from WSL, use Windows-visible absolute
paths from Lodestar's responses, including WSL UNC paths.

When a response is large or a host clips it, repeat the read with `--output <new-file>` and
verify the returned byte count and SHA-256 before reading the complete UTF-8
envelope. Output files are created without overwriting existing files. A lost
mutation response requires the exact same request body and ID; never repeat an
external action merely because its ledger response was lost.

For a new accepted task following completed work, update the host-bound current
intent and continuation before implementation; an unrelated task note does not
change that binding. Preserve prior outcomes/history, mark new results unverified,
and confirm the current `work check` reflects the accepted work. See
[continuity.md](continuity.md) for capture and automatic resume.

## Normal correction path

1. Read current orientation or the exact record.
2. Inspect the changed source and decide the corrected meaning.
3. Submit one logical update with the returned basis and complete semantics.
4. If persistence fails, report it and retry the same request safely.
5. A later session receives the corrected current record automatically.

When the separate native Codex hook adapter is installed and its tools are
available, use the host-bound work and handoff inputs described in
[work-presence.md](work-presence.md) and
[continuity.md](continuity.md). The generic MCP plugin does not expose
those hooks or tools. Native `LODESTAR NOTE:` capture redacts and deduplicates
notes, limits capture to three per message, and stores unresolved candidates
outside startup knowledge; it does not turn conversation text into authority.
