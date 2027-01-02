# Changelog

## 3.1.4 - 2027-01-01

- Qualify saved next actions against their own checkout branch/commit and matching work-event evidence. Stale or legacy actions now remain explicit reconciliation leads rather than silent current instructions.
- Retain completion evidence across reused work IDs; exclude late historical observations and unresolved attempts. Preserve existing record identity, history and open obligations.
- Label open work as reports, include the last reported date and expose exact reconciliation records through CLI and typed orientation. Pair native Codex 1.5.5 with the updated core, with unchanged startup/compaction budgets and no schema migration.

## 3.1.3 - 2026-12-30

- Validate the core reply before a generic startup hook presents project context. Invalid or contradictory output is an unavailable brief, not project information.
- Ship native Codex 1.5.4 with the 15-second unbound startup/resume allowance introduced in 1.5.3 and a skill that points at the matching core. The 20-second host hook and separate compaction budget are unchanged.
- Rebuild the Windows x64 installer bundle and align download routes, versioned guidance and the public product page. Existing databases require no migration from 3.1.2.

## 3.1.2 - 2026-12-23

- Add capped, local, classified CLI/MCP and host-hook diagnostics with explicit recovery, export and opt-out. Preserve child diagnostic and rejected-mutation exit classes across generic MCP.
- Reject malformed or conflicting mutation inputs before creating a database or dispatching a write. Publish and check the separately versioned native Codex adapter archive, paired with core 3.1.2.

## 3.1.1 - 2026-12-23

- Fix the first-save initialization race reproduced after the 3.1.0 merge; concurrent creators read back the winning committed schema instead of rejecting a valid new store.
- Improve installation guidance, WSL onboarding, and published research evidence. Preserve core 3.1 continuity features; native adapter 1.5.1 carries the selected database.
- Integrate late adversarial review findings: exact named-save retry, receipt evidence and freshness, cross-worktree continuity, bounded recall, project-scoped read-only MCP, WSL session identity, clearer ordinary input errors, and diagnostic reporting for missing archived history.
- Keep long saves from holding up other sessions, accept a Windows setup check that finishes at once, and start the WSL launcher under Bash versions before 4.4.
- 3.1.0 was tagged but its publication was canceled before release artifacts were published. See [changes, rationale, evidence and upgrade guide](docs/releases/v3.1.1.md).

## 3.1.0 - 2026-12-23

Short scoped startup pages, one-line material saves, explicit owed-work and blocker semantics, observed/reported test receipts, document/skill cards, project mapping and concise help. Native Codex 1.5.0 preserves authored handoffs and restores bounded context after compaction. Exact pinned record reads tolerate unrelated writes; projection paging stays strict. Contract 5 and existing schema-5/6 stores remain compatible. See [changes, rationale, downloads, verification and planned improvements](docs/releases/v3.1.0.md).

## 3.0.8 - 2026-12-21

Agent startup now explains its first action, exact records and material writeback. See [the release notes](docs/releases/v3.0.8.md).

## 3.0.7 - 2026-12-20

- Share the native Codex stdio helper across compatible local threads using the negotiated MCP protocol and Codex's per-thread connection leases. Closing a thread cancels its own calls without interrupting peers.
- Verify the host's thread ID against the adapter's existing one-time work and handoff attestations. Reject a mismatched thread without consuming the valid attestation.
- Pair with native Codex adapter 1.4.15. Keep the legacy stdio path for older hosts; no HTTP service, database migration, or change to other MCP integrations.

## 3.0.6 - 2026-12-20

- Reconcile the exact receipts for interrupted Loader saves and resume only one previously submitted eligible edit. Preserve explicit CLI and Manager replay.
- Provide opt-in staged maintenance for settled receipts while retaining replay fences and referenced records. No automatic storage conversion.
- Refresh managed Director Protocol reference guidance and pair the release with native Codex adapter 1.4.14. The native changes are version and pairing documentation, not a new hook path.

See the [release notes](docs/releases/v3.0.6.md).

## Native Codex adapter 1.4.13 - 2026-12-17

- Preserve the exact pending request across interrupted compaction and handoff. Before starting another checkpoint, finish or report the pending request for that scope.
- This is a native adapter update. The core package version remains 3.0.5; use the checked core and adapter artifacts together.

## Native Codex adapter 1.4.12 - 2026-12-12

- Correct the adapter description and installation guidance. The executable payload matches 1.4.11.

## Native Codex adapter 1.4.11 - 2026-12-12

- Recover explicitly bound work on startup as well as resume. Unbound startup does not read the project database.

## 3.0.5 - 2026-11-27

- Publish Manager recovery entries only after both journal files are written. Interrupted preparation remains inspectable, not replayable.
- Distinguish missing cold history from corrupt archive evidence; keep installer store inspection on one SQLite snapshot.
- Pair with native adapter 1.4.10 for a bounded, read-only recovery of explicitly bound work on Codex resume.

See the [release notes](docs/releases/v3.0.5.md).

## 3.0.4 - 2026-11-27

- Allow an owned, same-database Windows upgrade when full checks pass apart from explicitly unavailable archived receipts. Keep blocked history visible in the installer and receipt.
- Preserve strict diagnostics, initial installation, migration and non-archive failure checks.

See the [release notes](docs/releases/v3.0.4.md).

## 3.0.3 - 2026-11-27

- Reconcile and test the latest core, offline storage observer, and one-shot chat-evidence review without enabling background ingestion.
- Pair with native Codex adapter 1.4.9: no automatic transcript tails, bounded recovery for changed and explicitly bound pre-compaction work, and one server for native and checked core tools.
- Preserve contract-5 checks, schema compatibility, and exact receipt recovery. No automatic database migration or history deletion.

See the [release notes](docs/releases/v3.0.3.md).

## 3.0.2 - 2026-10-29

- Lean schema-6 receipt storage with explicit archive/recovery boundaries.
- Bounded full diagnostic reporting, exact counts and truthful incomplete health.
- Verified cache generation checks and interrupted restore-receipt reconciliation.
- Current/legacy schema and compressed-receipt compatibility corrections.
- Local candidate only; no npm or GitHub release publication.

## 3.0.1 - 2026-10-14

Release candidate; a source branch does not establish npm or tagged publication.
See the [3.0.1 candidate notes](docs/releases/v3.0.1.md) for local installation
and compatibility.

- Preserve explicit JSON `null` through record create, read, replacement, history
  and exact replay instead of coercing it to an empty object.
- Bound raw interface pagination to the remaining client record budget, retaining
  the core's exact continuation cursor and database revision.
- Report recovery commitment only when a matching successful receipt proves it;
  retain unresolved outcomes and avoid unusable receipt recovery instructions.
- Require complete Manager configuration and request admission before reusing a
  captured recovery context; preserve incomplete prior evidence and capture anew.
- Preserve native dispatch serialization when admitting recovery journals, including
  Unicode and escaped characters in project paths.
- Include the configured CLI file's bytes in runtime source identity, including
  executables with a nonstandard filename.
- Support guarded ordinary-record checkout rebinds within the same canonical
  project, preserving record identity, content, associations, history and replay.
- Replace obsolete dose/roleplay and automatic overengineering guidance in the
  packaged Adderall compatibility skill with bounded project-local routing.
- Bound concurrent test files to four while retaining the per-file deadline and
  behavioral checks for process shutdown, recovery and exact request replay.
- Reject malformed write bases and unsafe asynchronous mutation callbacks before
  accepting persistence; validate portable runtime inventory paths and hashes.
- Preserve native JSON values by rejecting unsupported numbers, duplicate keys,
  excessive nesting and malformed frames before authorization or dispatch.
- Maintain the separate native Codex adapter 1.4.7 in this repository, generate its
  skill from the canonical source, and qualify it against the packed core.
- Keep damaged-record diagnostics distinct from pagination exhaustion and document
  unchanged-content request receipts and their transaction revisions.
- Return revision-pinned continuations for bounded work status/history and pending
  lists; keep non-paginated work commands explicit about unsupported offsets.

Contract 5 and schema 5 are unchanged; existing schema-5 stores need no migration.

## 3.0.0 - 2026-10-02

- Add shared read-only `work prepare-capture` and `work attention` contracts.
  Loader and Manager review creation before separately linking the confirmed
  record to mission/requirements; failed or canceled association retains its ID.
  Recorded observations do not infer passed acceptance. Attention reports each
  section's coverage, with local recovery observed separately.
- Admit active context/dependencies before orientation and use one deterministic
  record/decision order under existing limits. Native integration keeps exact
  required reads or an explicitly counted current-work read catalog.
- Add nested-menu project jump with retained original-scope drafts in Manager.
  Show observed source/build identities and contract/schema support separately
  from release labels and package verification.

- Add optional continuation context associations outside the approved intent hash
  and one bounded read-only continuity projection through `work check`.
  Preserve applicable rejection reasons, dependency gaps, current decision replay,
  exact public reads and separate coverage/acceptance status. Native integration
  checkpoints and their existing preview carry the same projection; old pending
  request bytes resolve before an upgrade.

- Prevent ordinary replacement from overwriting an existing reserved receipt,
  work, decision, pending or alteration record. Preserve exact replay and history.
- Make doctor and normalized reads agree when current semantic metadata is
  missing. Supply literal raw-read arguments without rewriting damaged data.
- Reject invalid UTF-8, duplicate decoded JSON members, lossy consumed control
  numbers and ambiguous multiline CLI output across operator and host readers.
  Preserve uncertain writes and exact recovery files with corrective guidance.
- Reuse one package-use check for Loader and Manager during update, recovery and
  retirement. Explain an unavailable process snapshot before any file move.
- Reuse dependency loads and a locked recovery inventory digest within an
  operation. Index captured migration associations and before-images while
  retaining full reconstruction and integrity checks.

- Preserve project context and dirty drafts across delayed reads and capability
  refreshes; clear an absent selected record after a complete library refresh.
- Keep literal IDs, queries and decision keys exact across both interfaces.
  Reject self-overwriting candidate promotion and superseded acceptance evidence.
- Reject ambiguous or invalid binding bytes with public corrective diagnostics,
  while preserving compatible ignored metadata and strict meaningful fields.

- Add explicit first-project and reviewed operator actions to both interfaces,
  cross-project search in Loader, and read-only plan/actual/difference projections
  with stale-evidence checks through `work check`.
- Keep incomplete recovery journals visible, refresh Manager details after Save,
  reject unsupported decision/handoff list limits, and isolate Setup's Node child
  environment from inherited preload and host identity variables.
- Add the separate Windows Loader console and compatible menu Manager for
  inspecting and correcting the same Lodestar store through the one-shot CLI.
- Add typed discovery, dense project and record navigation, readable health and
  provenance, reviewed saves with recovery, diagnostics, and bounded library
  continuation.
- Provide a portable Windows distribution with first-use configuration, launchers,
  and staged updates with interrupted-update recovery. See the [3.0.0 release notes](docs/releases/v3.0.0.md)
  for prerequisites and upgrade steps.
- Keep contract 5 and schema 5. Existing schema-5 stores require no 3.0 migration.

## 2.2.1 - 2026-09-28

- Cover historical member scopes in the rejection advisory so a rebinding
  project still intercepts settled subjects.
- Signal omitted records: limited `work` and `pending` reads now set envelope
  `more`; JSON help declares nested input shapes, global options, and that
  read-only options do not guard mutations.
- Report Git discovery execution failures as typed `project_discovery_failed`
  instead of silently deriving a working-directory identity.
- Document the managed-asset verification invariants in AGENTS.md.

## 2.2.0 - 2026-09-28

- Add guided corrective actions to conflict failures. Update-mode `set`/`remove`
  rules, both decision-conflict sites, the project binding conflicts, and pending
  promotion bindings now name the exact repair instead of leaving a generic hint.
- Add the rejection register convention. A `kind: "rejection"` record records a
  subject the project has settled against; current rejections surface in
  orientation and search, and a write that carries a matching subject receives a
  non-blocking advisory persisted in the acceptance receipt so exact retries
  replay it. Alias reuse that targets a rejection names the owning record.
- Broaden large-read guidance. Bootstrap instructions, the packaged skill, and
  the knowledge reference now cover large responses as well as clipped ones,
  directing callers to `--output` capture before a host truncates.
- Document the repository verification invariants in the managed-assets build
  script docblock.
- Verify migration backup evidence on disk: the claimed backup is opened and
  restore-tested before conversion, and a missing or changed backup is refused.
- Match rejection-advisory subjects with Unicode-aware case folding, never split
  code points when trimming stored reasons, and answer an occupied `--output`
  path with a typed `output_conflict`.
- Keep advisory generation best-effort so unreadable rows can never block an
  accepted write, follow the normalized request inside `put`, reject forbidden
  async transaction callbacks without unhandled rejections, and name the
  pending default read `pending.list` in envelopes.
- Retain the 2.1.4 plugin packaging and invocation corrections. Contract 5 and
  schema 5 are unchanged; no data migration is required.

## 2.1.4 - 2026-09-08

- Fix Codex plugin startup after native installation by making the complete npm
  package the plugin root. Keep the adapter and its single shared core together
  when the host copies the plugin into its cache.
- Ship root plugin/MCP manifests and a local marketplace entry; document migration
  from the incomplete `codex-plugin/` source path and separate cached-plugin upgrades.
- Route WSL-hosted plugin operations through the installed Windows-boundary
  launcher, translating declared paths while retaining complete stdin transport.
- Exercise the declared plugin from an isolated cache in package and release
  checks, including durable writes, reads, retries, and rejected stale updates.
- Retain the automatic invocation correction from 2.1.3. Contract 5 and schema 5
  are unchanged; no data migration is required.

## 2.1.3 - 2026-09-08

- Allow automatic Codex selection of Lodestar by correcting its native invocation
  policy. Version 2.1.2's explicit-only metadata contradicted its automatic-use
  description. Check both maintained and plugin metadata in regression tests.
- Clarify the difference between installed file integrity, native skill discovery,
  and automatic selection during a model task.
- Exercise native setup, installed invocation policy, plugin parity, and preservation
  of user settings and locally edited policy in the packed release checks.
- Automatically include new release notes in documentation checks and verify that
  the plugin version and packaged release notes match the package version.

## 2.1.2 - 2026-09-07

- Publish current product documentation and a static landing page with shared hero artwork.
- Explain the contract-5 upgrade from 1.6, source freshness, guarded corrections, and explicit installation.
- Use the same current-contract packed executable smoke in CI and release verification.
- Resolve physical temporary paths in cross-platform test fixtures.
- Verify exact retries after simultaneous busy refusals without assuming a first-attempt winner.
- Preserve typed SQLite busy refusals during pre-transaction preparation and direct missing-store recovery to explicit initialization.
- Deploy the landing page only after release success and verify its npm install target.
- Retain contract 5 and schema 5; no new database migration is required from 2.x.

## 2.1.1 - 2026-09-07

- Share the read-operation declaration between CLI dispatch and MCP. Reject the
  misleading decision.status read route, which could previously reach a mutation.
- Publish the actual generic record and domain mutation schemas through JSON help
  and native describe. Keep MCP input schemas valid for object-based tool clients;
  return core execution failures as tool errors with complete recovery envelopes.
- Route native domain writes through the checkout in their observed basis. Preserve
  complete absence/conflict bases, including long valid identifiers.
- Refresh local source evidence on ordinary get, find, and linked-record reads
  without rewriting stored observations. Include source-root configuration in the
  basis, and accept read-only freshness annotations in full-record round trips.
- Report retired or wrong-checkout required dependencies as incomplete context;
  filter inapplicable seeds before following their dependencies.
- Make explicit canonical project mappings usable for fact correction, work, and
  handoff updates while preserving origin scopes and rejecting unrelated projects.
- Reject non-string data-removal keys before writes and preserve literal JSON
  __proto__ keys during shallow data merges. Retain contract 5 and schema 5.

## 2.1.0 - 2026-09-07

- Discover standard Windows/Git Bash and WSL launcher destinations during setup.
  Return the maintained operating guide and fresh installation health with a scoped
  repair command at startup, without changing read-only startup semantics.
- Carry complete command arrays through UTF-8 files or stdin, and support complete
  output files with byte length and SHA-256 receipts. Native reads use stdin for
  arguments so Windows command-line limits do not clip long requests.
- Translate declared Git Bash path arguments and preserve opaque argument values.
  Keep managed skill bytes stable through Git checkouts regardless of autocrlf.
- Accept structured JSON with a leading BOM; preserve Unicode and data line endings.
  Reject duplicate decoded keys, lossy decimal conversion, and malformed UTF-8
  before mutation. Validate MCP controls while accepting standard request metadata.
- Retain contract 5, schema 5, one mutation owner, and exact-request receipt replay.

## 2.0.2 - 2026-09-07

- Validate recovery operation paths, inventories, and preserved backup bytes before
  restoring, settling, or cleaning up interrupted installations.
- Keep lock ownership readable after abrupt process exit. Flush journal, receipt,
  staged payload, and launcher backup files before publishing their replacements.
- Detect changed displaced skills and launcher targets before publication; preserve
  newer edits and reject launcher destinations overlapping skills or recovery state.
- Track launcher ownership with the existing installation receipts so unchanged
  owned launchers upgrade without repeated forced replacement.
- Make explicit WSL home selection isolate caller host overrides while preserving
  explicit per-host options. Keep contract 5 and schema 5 unchanged.

## 2.0.1 - 2026-09-06

- Ship explicit native installation planning and application with retained backups,
  recovery journals, and repeatable upgrades through the same package manifest.
- Detect divergent discovered skill copies while recognizing physical aliases and
  identical mirrors; expose the exact verification scope and selected host homes.
- Repair WSL global-option and filesystem-argument routing and protect custom
  launchers during replacement. Update the installed WSL acceptance check.
- Document actual native startup checks separately from file-byte verification.

## Unreleased

## 2.0.0 - 2026-09-06

- Replace the schema-4 compatibility runtime with one contract-5 read/write model,
  explicit database instance and recovery epoch, checked target bases, idempotent
  receipts, retained history, and connection-level writer fences.
- Make project orientation read-only and fresh. Remove startup-cache, hook,
  attestation, session-tail, automatic initialization, and private-governance fallback
  paths.
- Preserve exact raw records and associations, reject unsafe numeric JSON before
  rounding, attach explicit semantics and evidence metadata, and retire records without
  physically deleting their history.
- Add one explicit, backup-verified schema-4 conversion and forward schema-5 recovery
  promotion that allocates a new epoch. Historical schema converters no longer ship in
  production.
- Route generic, decision, work, handoff, and pending writes through the same admitted
  mutation owner. Revision and event order, rather than timestamps, determine accepted
  state.
- Replace the Codex hook integration with a native automatic skill and three thin MCP
  tools derived from the installed package's command, request, and mutation schemas.
- Retain all seven managed skills. Record each maintained source and distribution owner
  plus exact raw byte membership and SHA-256 in the contract-5 manifest. Remove the
  bundled private Golden Rules payload.
- Preserve the Windows-owned one-shot boundary for Windows shells, MSYS/Cygwin, and WSL.

- Single-pass find and links traversal: the selected rows are assembled into
  the final normalized envelope exactly once instead of being parsed into
  throwaway summaries and then re-fetched and re-parsed by the caller. On a
  20,000-record registry, unbounded `find` dropped from ~1.19s to ~0.78s.
- The find rank and filter use one pass over the aliases table (a
  grouped CTE) instead of per-row correlated EXISTS subqueries, preserving
  the exact/prefix/substring rank semantics.
- Read assembly prepares one statement per batch size instead of one per
  batch, removing ~70 statement compilations from a 20K-record find.

## 1.6.0 - 2026-08-28

- Batch the record fetch paths: startup context, find, links, decisions,
  pending, and work lists now assemble records with a constant number of
  queries instead of one query per record. Measured on a 1,000-record
  registry: `start` ~118ms -> ~44ms, `find` ~134ms -> ~24ms.
- Default the write metadata instead of rejecting it: `put` without
  `content.state` stores `known`; a source without `metadata` or
  `metadata.inspection` stores `not_inspected`. Explicit states still
  validate. The knowledge and inspection axes remain the full record model.
- Default `find` omits reserved `startup-snapshot` cache records (an explicit
  `--kind startup-snapshot` still finds them).
- `find --limit <n> --offset <m>` paginates, and a truncated page reports the
  exact next command with the correct offset (previously `next` repeated the
  same first page).
- The Codex hooks fail soft: a missing or broken Lodestar runtime no longer
  blocks session start, and a host that omits identity fields no longer blocks
  prompt submission.
- Remove the empty `available` stub from the startup envelope (a leftover of
  the retired budget mechanism).
- Remove the startup-budget mechanism entirely. `start` always returns every
  optional record; there is no `--startup-budget`, no caller target, and no
  truncation surface. `more` and `next` stay in the envelope but never fire for
  startup.
- Remove the Stop hook's decision/DEAD/SUPERSEDED ledger capture: the ledger
  changes only through explicit `lodestar decision` commands, never from parsing
  a final message. NOTE markers still quarantine as pending candidates.
- Remove the retired v0.7 generation-store importer (`lodestar import`, the
  `legacy-v070` modules, import tests, and the migration guide). The registry
  is schema v4 with one internal migration path; there is no legacy-store
  bridge and no import command.
- Remove the release hero-image gate: CI no longer requires or attaches the
  launch hero to GitHub releases. The artwork stays in `docs/assets` for the
  README and historical release notes.
- Grow the managed skill payload additively: the `adderall` skill joins the
  canonical set, and the current reference material is restored (`center-audit`
  compact-mode and worked-example references, `director-protocol` agent config,
  `ladder-audit` README). Nothing in the payload was removed or shrunk.
- Harden marker attribute parsing: the quoted-value matcher is now the
  unambiguous `(?:[^"\\]|\\.)*` form, removing the ReDoS-shaped overlap
  between escape and plain-character alternatives (CodeQL high).

## 1.5.0 - 2026-08-27

- Remove Lodestar's ownership of external skill directories and AGENTS.md files.
  `lodestar skills` is now read-only verification, and `lodestar agents` is now
  read-only status, verification, and template output.
- Retire skill install, sync, migration, replacement, removal, client bootstrap-file
  writes, and AGENTS.md apply/remove paths from the core CLI and implementation.
- Remove Lodestar's own startup-budget policy. `start` returns all optional context by
  default; the `LODESTAR_STARTUP_BUDGET` environment and `config`-record budget sources
  are gone, and only an explicit per-call `--startup-budget` can target optional
  projection size. Required governance, decisions, and handoff state stay complete.
- Drop the dead bounded-input reader family and other unreferenced helpers from
  `src/json.mjs` and `src/validate.mjs`; stream safety tests now run against the live
  `readStreamComplete` path used by `put` and handoff input.
- Add the golden-rule marker vocabulary to decisions. Current decisions carry an
  `accepted` status by default or an explicit `blocked` status
  (`decision set --status blocked`, `decision status <key> accepted|blocked`);
  projections render `[DECISION ... status=ACCEPTED|BLOCKED]`,
  `[SUPERSEDED key=... by=...]`, and `[DEAD key=...]` markers. Every dead item
  also renders the negation sentence — `<old> is DEAD; do not propose, use, or
  restore it. Use <current>. Reason: ...` — so a kill is unmissable and cannot
  silently resurface. The Stop hook captures the same bracketed markers from an
  agent's final message into the ledger with host identity, redaction, and
  idempotent dedup; unknown bare keys quarantine as pending candidates.
- Enforce kill authority: direct CLI writes are Director-issued (default
  `--authority director`) and stay closed to revival — a different session's
  `decision set` of a killed value is rejected with `dead_decision_revival`
  (replacement values always allowed; the killing session can revive).
  Hook-captured markers are agent-issued (`--authority agent`) and reopen by
  evidence. Closed kills render `reopen=director`; pre-authority kills replay
  as open.
- Unify the marker technology in one grammar (`src/markers.mjs`): the same
  definition formats projections and parses capture, with canonical kinds
  (`DECISION`, `DEAD`, `SUPERSEDED`, `NOTE`), attribute order
  (`key`, `status`, `by`, `value`, `date`, `reason`, `reopen`, `text`),
  one bare-or-quoted value rule, case-insensitive `status` parsing, and
  documented placement (ledger markers in the startup projection; candidates in
  `pending`). Notes now use the canonical `[NOTE text="..."]` marker; the
  historical `LODESTAR NOTE:` line is tolerated by capture.

## 1.4.3 - 2026-08-19

- Accept UTF-8 BOM-prefixed hook input at the executable boundary so Windows hosts can
  deliver `UserPromptSubmit` and `Stop` events without failing before JSON dispatch.
- Exercise both affected events through the spawned hook process rather than only calling
  the in-process handler, closing the gap that hid executable-boundary failures.

## 1.4.2 - 2026-08-19

- Remove client-invented context limits from the Codex adapter. Session startup now
  inherits Lodestar's core budget resolver exactly like every other client.
- Add a universal governance rule requiring evidence and an authoritative owning
  boundary before any cap, truncation, omission, client policy, or behavioral
  restriction is introduced.
- Required information may never be silently truncated or treated as complete. Optional
  context may be omitted only when the omission is explicit, exact, addressable, and
  recoverable; startup context now carries a closing completeness marker.

## 1.4.1 - 2026-08-15

- Establish `g:lodestar:required-governance` as the sole required global operating
  doctrine, generated from `managed-assets/governance.json` together with the complete
  human-readable recovery copy in `docs/GOLDEN-RULES.md`.
- Raise Lodestar's general startup default from 16 KiB to 24 KiB so the canonical
  governance still leaves the doctor's required 4 KiB of project headroom. Explicit
  host budgets remain authoritative; the Codex adapter keeps its measured 16 KiB limit.
- Harden Codex startup and stop-hook recovery against oversized continuity content while
  preserving complete required governance under the adapter's explicit host boundary.
- Make the package bootstrap the canonical source for minimal native agent files. The
  shipped `AGENTS.md` stub now matches that bootstrap byte for byte, so changes to the
  supported Lodestar commands cannot leave an older hand-written redirect behind.
- State the ownership boundary explicitly: a project may keep its durable operating
  rules in a full native agent file, or use the minimal Lodestar bootstrap when startup
  is proven to carry every required rule. It must not maintain both as competing
  rulebooks.
- Reject retired handoff verbs anywhere in published model-facing assets. This catches
  stale instructions such as `handoff save`, `handoff validate`, and `handoff clear`
  before they can be installed into Codex, Claude, Hermes, or OpenCode clients.

## 1.4.0 - 2026-08-14

- The startup budget is yours to set. 16 KiB is about 4K tokens — generous for a small
  local model, negligible for a 200K-context host — and it was applied uniformly to
  every host with no way to change it. It is now a default, not a wall.
- Four sources, most immediate to most durable: `--startup-budget`,
  `LODESTAR_STARTUP_BUDGET`, a project `config` record, a global `config` record. A
  project setting beats a machine one because it is the narrower statement.
- `start` states the budget in force and where it came from, in `data.budget`, so a
  raise is deliberate and visible rather than silent drift. That visibility is what keeps
  the budget a forcing function now that it is adjustable.
- `doctor` measures against the configured budget instead of its own copy of the number,
  and reports against the strictest budget any project in the registry runs under.
- A budget outside 8 KiB–256 KiB is treated as a typo and ignored, so a stray value can
  neither strangle startup nor quietly defeat the bound.
- `config` records are never projected as context — carrying one would spend the budget
  describing the budget.

## 1.3.0 - 2026-08-14

- `start` never refuses to run. Required records larger than the 16 KiB budget used to
  throw `resource_limit`, which stopped every session in the project over a marking
  mistake often made somewhere else entirely — a global record is charged to all
  projects. Startup now demotes instead, in a fixed order, and always returns.
- Shedding demotes to a stub rather than deleting. Every record the projection cannot
  carry is still named by `id`, `name` and `kind` in `data.available`, so one
  `lodestar get` recovers exactly the right one. Dropping records outright and pointing
  at `lodestar find --limit 50` made the agent search and re-read more than the budget
  ever saved, which is the opposite of what a bounded projection is for.
- Shed in value order: optional context, then advisory work, then stubs of optional
  records, then required records, and the governance record last. A required record's
  content now outranks an optional record's name.
- `put` reports the startup cost of marking a record required, naming the heaviest
  project affected. It reports and never refuses, so a bulk import cannot fail partway.

## 1.2.7 - 2026-08-14

- Measure the startup budget where it is actually spent. `doctor` only ever counted
  global required records, but `start` sheds on the global total *plus* the project's
  own. A registry could report healthy while its heaviest project sat a few hundred
  bytes from refusing to start — the exact outage the check exists to predict. It now
  reports the worst project, its startup cost, and how many bytes remain.
- Stop `doctor` from disagreeing with itself. `startup_budget.healthy` compared against
  half the budget while the issue fired below 4 KiB of headroom, so an ordinary registry
  printed `"healthy": false` nested inside `"healthy": true` with an empty issue list
  and nothing to act on. One threshold now drives both.
- Name the way out in every continuity refusal. `handoff_not_armed`,
  `handoff_conflict` on an armed lane, and `handoff_pending` on disarm each state a
  rule and used to stop there; an agent reading only the rule concludes the operation is
  impossible and abandons Lodestar for the raw CLI. Each now carries the command that
  resolves it.
- Answer `lodestar help` and `lodestar version`. Only `--help` and `--version` worked,
  so the two commands anyone types first returned `unknown_command`.

## 1.2.6 - 2026-08-14

- Stop a claimed recovery from wedging a project. A baton that has been handed to a
  successor is already delivered, but it kept blocking `handoff now` for every session
  except that successor, and no other session could take the claim over. If the
  successor never saved its own baton — it crashed, the host closed, or it was never
  the intended reader — the project could never save continuity again, with no command
  to recover.
- Guard only what is worth guarding: an *unclaimed* recovery written by another session.
  A pending baton is self-resolving, because the next session in the project claims it.
- Let a session supersede its own undelivered baton instead of failing with
  `A pending or claimed project recovery is owned by another session`, which named the
  wrong situation when the owner was the caller.
- Accept the continuity phrase however it is typed. `$handoff now`, `/handoff now`,
  `Handoff Now`, `lodestar handoff now` and `handoff now.` are the same command, but only
  the exact lowercase spelling was authorized, so agents that habitually prefix a sigil
  were refused and fell back to the raw CLI. The whole prompt must still be the command
  and nothing else — `don't handoff now` and `handoff now please` remain unauthorized.

## 1.2.5 - 2026-08-14

- Recognize a tool however the host namespaces it. `lodestar_x`,
  `lodestar__lodestar_x` and `lodestar/lodestar_x` are the same tool, but an
  attestation was bound to the exact spelling the hook happened to receive. A
  mismatch surfaced as `Invalid, expired, mismatched, or replayed host attestation`,
  which says nothing about naming and makes a working plugin look broken.
- Compare the canonical tool name on both sides of the attestation, so a token minted
  under one spelling still executes under another while remaining bound to its
  session, turn, cwd, and arguments.

## 1.2.4 - 2026-08-14

- Let a resumed session read its own baton. `lodestar_handoff_status` mutates nothing
  but still required the exact spoken phrase, so checking continuity — the first thing
  an agent does on resume — was denied and surfaced only as
  `Missing host attestation`. Reads are now attested directly; every command that
  writes a lane still requires the phrase.
- Fail closed instead of crashing when the plugin data directory cannot be written. A
  hook that throws takes the host session with it.

## 1.2.3 - 2026-08-14

- Give advisory work the same host-attested identity continuity already used. Codex
  injects no session id into spawned shells, so every identity-requiring write failed
  with `identity_required` and work presence was dead in the harness it was built for.
  `lodestar_work_start|done|status` now carry the exact host session.
- Keep concurrent sessions distinct. Work records are keyed by actor, so any shell-side
  guess at the caller captured another session's marker and the next write erased it.
  The CLI now refuses without an explicit `--session` rather than guessing.
- Stop redaction corrupting its own output. A secret pattern with no capture group
  passed the match offset to the replacer, writing it into the text as `9[REDACTED]`.
- Derive the Codex plugin version from its manifest instead of a literal, so an
  installed build cannot claim a release it is not.

## 1.2.2 - 2026-08-13

- Name the largest required records when startup exceeds its 16 KiB budget. `start`
  is the first command of every session, so the failure previously stopped all work
  without saying which record to shrink.
- Bound the pending review queue to a rolling window of 100 candidates per project
  and report every eviction. A queue past a few screens is one nobody triages.
- Add `doctor.checks.startup_budget`, measured on the bytes `start` actually
  serializes, with a `startup_budget_low` warning raised while there is still room
  to act.
- Add `lodestar pending list|add|promote|drop`, a quarantine scope startup never
  reads, so capture costs the startup budget nothing and only promotion spends it.

## 1.2.1 - 2026-08-13

- Remove three deleted instruction templates from the packaged reference table.
  They named private projects and pointed at files the package no longer ships.
- Fail the release check when packaged documentation cites a template that is not
  in the artifact.

## 1.2.0 - 2026-08-13

- Generate one required governance record and one canonical bootstrap from the
  managed assets, return the rule on every startup, and transactionally manage
  explicitly configured client bootstrap files alongside the skill payload.
- Fold work presence, continuity, and durable decisions into the Lodestar
  umbrella skill while keeping one executable and one SQLite authority.
- Bundle the managed client skills and instruction templates in the Lodestar
  package, with one `skills install|sync|verify|remove` lifecycle for Codex,
  Claude, Hermes, and OpenCode.
- Add session-isolated `handoff arm|status|checkpoint|now|disarm`, atomic
  next-session startup claiming, append-only `decision` events, and deterministic
  FACTS/DEAD startup projection.
- Import supported historical knowledge, work, decision, continuity, and current
  Lodestar state through one checksummed, backup-first, idempotent manifest.
- Keep WSL skill staging and backups on the Linux filesystem, translate client
  roots at the one-shot shim boundary, and verify the installed shim is
  executable before returning success.
- Preflight and stage the complete managed-skill batch before client mutation,
  compensate handled cross-client failures in reverse order, and keep each
  stage on its destination filesystem.
- Exercise the packed package through every public command family, the real
  Codex MCP stdio transport, real AgentLink subprocess delegation, and a
  disposable live-scale latency/concurrency benchmark.
- Open the current-schema migration probe read-only and document the exact
  mutation boundary for startup, schema migration, state, and skill commands.

## 1.1.0 - 2026-08-13

- Unify startup context, durable knowledge, advisory work presence, and
  cross-session handoff behind one `lodestar` executable and one JSON envelope.
- Add monotonic database and record revisions allocated inside every mutation
  transaction.
- Normalize Windows and WSL project paths and cross the Windows-owned one-shot
  runtime boundary from WSL.
- Preserve original direct-content and wrapped record forms through one
  universal output adapter.
- Replace specialized continuity persistence with typed universal records;
  schema-v2 migration drops its old tables only when all are empty.
- Include the Lodestar Codex plugin for one startup injection and the validated,
  redacted natural `handoff now` flow.
- Retire old service, discovery, successor-creation, and separate-suite runtime
  surfaces.
- Rebuild the GitHub and npm front page and publish the packed executable with
  cross-platform verification.
- Normalize WSL, MSYS, and Cygwin path arguments at the Windows process
  boundary, including `--db`, `--file`, and legacy import sources.
- Route WSL execution through `/init` so Lodestar remains available when a
  second distro changes the shared `WSLInterop` binary-format registration.
- Enforce the 16 KiB startup budget before transaction commit, cap oversized
  handoff heads, report exact omitted counts, and roll back an unreturned
  handoff claim.
- Make the complete test suite portable across Windows, Linux, and macOS
  fixtures under the required Node 24.15 runtime.

## 1.0.3 - 2026-07-31

- Put the central original-to-1.0 product comparison near the top of the
  GitHub and npm front page.
- Credit the original Lodestar for proving structured project context while
  explaining, in first person, why the reduced SQLite architecture is the
  stronger product for Lodestar's current job.
- Show the concrete reduction from custom generations, lifecycle machinery,
  installers, readiness claims, provider experiments, and multiple executables
  to one database, one CLI, direct facts, and provider-neutral JSON.
- Keep every runtime command, schema, database behavior, migration contract,
  package file, dependency boundary, and executable identical to 1.0.2.

## 1.0.2 - 2026-07-31

- Publish a clearer GitHub and npm front page with an honest product summary,
  direct install path, current verification badges, and the zero-setup first
  write contract above the fold.
- Add original launch hero and social-card artwork plus reusable announcement
  copy.
- Attach both launch graphics to the GitHub release alongside the exact npm
  tarball and checksums.
- Improve npm discovery metadata without adding dependencies, executables, or
  runtime behavior.
- Keep the database schema, storage behavior, CLI commands, migration contract,
  and all other runtime semantics identical to 1.0.1.

## 1.0.1 - 2026-07-31

- Remove the mandatory first-run setup step: the first structurally valid
  `lodestar put` now initializes an absent or resumable zero-byte database
  before writing.
- Keep invalid first writes, every read-only command, help, version, and
  deletion against a missing registry side-effect free.
- Reuse the existing exclusive reservation, bounded busy window, and SQLite
  transactions so overlapping first writers cannot replace the winning
  registry. Contention beyond that bound remains an explicit, retryable
  `database_busy` error.
- Keep `lodestar init` as an optional idempotent command for deliberately
  creating an empty registry or retrieving the bootstrap contract.

## 1.0.0 - 2026-07-31

- Replace the v0.7 generation platform with one local SQLite database.
- Publish one JSON-first executable, `lodestar`, with nine commands.
- Store records, exact aliases, explicit links, and source observations in five
  small tables.
- Keep `known`, `known_empty`, `unavailable`, `unknown`, and `stale` distinct.
- Add bounded deterministic search, one-hop link retrieval, canonical export,
  read-only diagnostics, and atomic put/delete transactions.
- Add a read-only, one-way v0.7 importer with dry-run, integrity validation,
  deterministic identifier mapping, loss reporting, and source-change checks.
- Harden no-replace database creation, SQLite byte/timestamp constraints,
  bounded diagnostics and growing-file reads, fail-closed stored JSON,
  incremental export limits, bounded migration reporting, concurrent imports,
  explicit unknown-commit handling with exact database identifiers, and exact
  v0.7 Unicode shard compatibility.
- Reject forged SQLite reserved-schema objects, enforce byte-exact streaming
  through typed-array intrinsic checks, make error normalization total for
  hostile in-process values, and keep JSON error codes aligned with exit
  status.
- Preserve published database reservations across definite failures, separate
  rollback-confirmed import failures from ambiguous commits, and make doctor
  apply the complete stored-value contract used by public reads.
- Preserve legacy locator paths and available locator-health observations as
  explicit source rows without converting path probes into content claims;
  report every ambiguous, orphaned, or unretained observation exactly once.
- Validate packaged documentation links and every public help path without
  touching database state.
- Remove generations, commit pointers, writer heartbeats, snapshots,
  quarantine, readiness scoring, project discovery, provider experiments,
  installer logic, benchmark commands, and every executable except `lodestar`.

## Retired v0.x platform

Versions 0.4.0 through 0.7.0 implemented the earlier generation-based context
platform. Their detailed changelogs, release notes, architecture, and package
artifacts remain available in their git tags and published GitHub releases.
They are not retained as dormant runtime code in Lodestar 1.0.
