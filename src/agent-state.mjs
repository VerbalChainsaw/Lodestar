import { existsSync, statSync } from "node:fs";
import path from "node:path";

import { readAgentBootstrap, checkRecordSources, nativeInstructionSources, requiredSourceBundle } from "./bootstrap.mjs";
import { initializeDatabase, normalizeDatabaseBusyError, openDiagnosticDatabase, openReadDatabase,
  openWriteDatabase, readMetadata } from "./database.mjs";
import { sqliteError } from "./database-schema.mjs";
import { codeBasis, matchingOutcome } from "./step-freshness.mjs";
import { checkoutState } from "./place.mjs";
import { orientationStart, savedNextStep, startupBrief } from "./orientation.mjs";
import { diagnoseDatabase } from "./doctor.mjs";
import { decisionMutation, decisionProjection } from "./decision.mjs";
import { handoffMutation, handoffStatus, nativeHandoffEligibility } from "./continuity.mjs";
import { workMutation, workStatus } from "./work.mjs";
import { checkWorkEvidence, validateWorkIntentRecord } from "./work-evidence.mjs";
import { prepareCapture } from "./capture-preparation.mjs";
import { projectAttention, projectInventory } from "./project-attention.mjs";
import { pendingList, pendingMutation } from "./pending.mjs";
import { decorateError, lodestarError } from "./errors.mjs";
import { canonicalStringify, parseJsonText, readStreamComplete, readTextFileComplete } from "./json.mjs";
import { resolveInputPath } from "./paths.mjs";
import { catalogProjection, catalogReconciliation, normalizedRowsResult, resolveIdentity, resolveProject, resolveProjectScope, sameMachinePath, scope } from "./project.mjs";
import { boundCompactData, compactRows, exportRegistry, findRecords, linkedRecords, normalizedForRows, orientationRows, serializedBytes } from "./queries.mjs";
import { deleteRecord, getRecord, getRecordById, getRawRecord, getRecordHistory, normalizeRecord,
  normalizeMutationRequest, projectionWriteBasisReader, putRecord, writeBasis } from "./records.mjs";
import { currentRevision } from "./revisions.mjs";
import { validateLimit, validateOffset } from "./validate.mjs";
import { installationOptions, MUTATION_INPUTS, READ_OPERATIONS } from "./cli-commands.mjs";
import { installationStatus } from "./setup.mjs";
// Upgrading and recovering a store is rare, so its code stays out of every other command.
const upgrade = () => import("./upgrade/schema-migration.mjs");
export { normalizeMachinePath, resolveIdentity, resolveProject } from "./project.mjs";

export const operationResult = (data, options = {}) => ({ data,
  revision: options.revision ?? null, scope: options.scope ?? scope(),
  database_instance_id: options.database_instance_id ?? null,
  database_epoch: options.database_epoch ?? null, request: options.request ?? null,
  ...(options.receipt_id ? { receipt_id: options.receipt_id } : {}),
  more: options.more ?? false, next: options.next ?? [] });
function dbResult(db, data, options = {}) {
  const metadata = readMetadata(db);
  return operationResult(data, { revision: currentRevision(db),
    database_instance_id: metadata.database_instance_id, database_epoch: metadata.database_epoch, ...options });
}
export async function withDatabase(open, file, operation, { read = false } = {}) {
  const db = await open(file);
  try {
    if (read) db.exec("BEGIN");
    const result = operation(db);
    if (read) db.exec("COMMIT");
    return result;
  } catch (error) {
    if (read && db.isTransaction) db.exec("ROLLBACK");
    const identifiers = {};
    try {
      const metadata = readMetadata(db);
      identifiers.database_instance_id = metadata.database_instance_id;
      identifiers.database_epoch = metadata.database_epoch;
    } catch { /* The original database error remains authoritative. */ }
    try { identifiers.revision = currentRevision(db); }
    catch { /* Revision may be unavailable on a damaged database. */ }
    // A raw SQLite failure, such as a damaged page, names itself instead of "could not complete".
    throw decorateError(error?.code === "ERR_SQLITE_ERROR" ? sqliteError(error, file) : normalizeDatabaseBusyError(error, file), identifiers);
  } finally { db.close(); }
}
const cwd = (options) => options["--cwd"] ?? process.cwd();
const callerIdentity = (options) => resolveIdentity({ session: options["--session"],
  agent: options["--agent"], harness: options["--harness"] });
const actorRecord = (identity) => identity.actor ? { id: identity.actor, agent: identity.agent,
  harness: identity.harness, session: identity.session } : null;
async function input(options, io, resource) {
  const text = options["--file"] ? await readTextFileComplete(resolveInputPath(options["--file"]), { resource })
    : await readStreamComplete(io.stdin, { resource });
  return parseJsonText(text, { resource });
}
// A pinned read of one record holds as long as that record has not changed. Lists
// and comparisons still need the whole store at one revision.
function checkRecordRevision(db, id, options) {
  try { checkReadRevision(db, options); }
  catch (error) {
    const asked = Number(options["--at-revision"]);
    if (error.code !== "read_revision_conflict" || asked > currentRevision(db)) throw error;
    const { revision } = normalizeRecord(getRecord(db, id));
    if (revision <= asked) return;
    throw lodestarError("read_revision_conflict", "This record changed after the requested revision.",
      { identifiers: { id, expected_revision: asked, record_revision: revision, current_revision: currentRevision(db) },
        action: "Read it again without --at-revision, or use get --history for what it held before." });
  }
}
function checkReadRevision(db, options) {
  const asked = options["--at-revision"];
  if (asked === undefined) return;
  const actual = currentRevision(db);
  if (!Number.isSafeInteger(Number(asked)) || Number(asked) < 0) throw lodestarError("invalid_input", "Read revision must be a nonnegative safe integer.");
  if (Number(asked) !== actual) throw lodestarError("read_revision_conflict", "The database changed between requested pages.",
    { identifiers: { expected_revision: Number(asked), current_revision: actual }, action: "Restart the read at the current revision; do not combine different projections." });
}
function sourceConfiguration(db) {
  if (!db.prepare("SELECT id FROM records WHERE id='config:lodestar:sources'").get()) return null;
  return normalizeRecord(getRecord(db, "config:lodestar:sources"));
}
function withBasis(db, record, project = null, readBasis = options => writeBasis(db, options)) {
  const applicability = record.semantics?.applicability ?? {};
  return { ...record, write_basis: readBasis({
    projectScope: record.kind === "project" ? record.id : applicability.project === null ? null
      : (project?.scope ?? applicability.project ?? record.scope),
    checkout: project?.checkout_root ?? applicability.checkout ?? null,
    targets: [{ kind: "record", id: record.id },
      ...(record.sources.some(({ metadata }) => metadata?.locator?.base === "source_root")
        ? [{ kind: "record", id: "config:lodestar:sources" }] : []),
      ...(project?.binding_preconditions ?? []).map(({ target }) => target)] }) };
}
function recordReadEvidence(db, records) {
  return records.filter((record) => record.sources.some(({ metadata }) =>
    ["local_file", "package_manifest"].includes(metadata?.kind))).map((record) => {
    const locators = record.sources.map(({ metadata }) => metadata?.locator);
    const applicability = record.semantics.applicability;
    const project = locators.some((locator) => ["project_root", "checkout_root"].includes(locator?.base))
      ? resolveProjectScope(db, applicability.project ?? record.scope, applicability.checkout) ?? {} : {};
    if (project.id) {
      const data = normalizeRecord(getRecordById(db, project.id)).data;
      project.root = data.roots?.[0] ?? data.root;
    }
    const config = locators.some((locator) => locator?.base === "source_root") ? sourceConfiguration(db)?.data ?? {} : {};
    const sourceRoots = Object.fromEntries((config.skill_source_roots ?? []).map(({ id, locator }) => [id, locator]));
    return { record, project, sourceRoots };
  });
}
function withProjectBoundary(db, cwdValue, identity, operation) {
  let project;
  try {
    project = resolveProject(db, cwdValue);
    return operation(project);
  } catch (error) {
    throw decorateError(error, { project: project?.scope ?? null,
      cwd: project?.cwd ?? cwdValue, session: identity?.session ?? null,
      actor: identity?.actor ?? null });
  }
}
export function startProjection(db, project, identity, { topic = null, compact = false, orientation = false } = {}) {
  const scopes = [...new Set([project.scope, ...(project.historical_scopes ?? [])])];
  const appliesToCheckout = (record) => !record.semantics?.applicability?.checkout
    || sameMachinePath(record.semantics.applicability.checkout, project.checkout_root);
  const selected = normalizedForRows(db, orientationRows(db, scopes));
  const context = new Map(selected.records.filter(appliesToCheckout)
    .map((record) => [record.id, { ...record, selection_reason: "orientation" }]));
  const recordErrors = [...(project.record_errors ?? []), ...selected.record_errors];
  const dependencyTargets = new Map();
  if (topic) for (const projectScope of scopes) {
    const found = findRecords(db, topic, { scope: projectScope });
    recordErrors.push(...found.record_errors);
    for (const record of found.records) {
      if (appliesToCheckout(record) && !context.has(record.id)) {
        context.set(record.id, { ...record, selection_reason: "topic" });
      }
    }
  }
  if (topic) {
    const global = findRecords(db, topic, { scope: "global" });
    recordErrors.push(...global.record_errors);
    for (const record of global.records) {
      if (!scopes.includes(record.semantics?.applicability?.project)
        || !appliesToCheckout(record) || context.has(record.id)) continue;
      context.set(record.id, { ...record, selection_reason: "topic" });
    }
  }
  // Follow only explicit dependency links. This is a graph of selected evidence,
  // not a second manually maintained orientation list.
  const dependencyLoads = new Map();
  for (const record of context.values()) for (const link of record.links) {
    if (!["depends-on", "requires"].includes(link.relationship) || context.has(link.to_id)) continue;
    dependencyTargets.set(link.to_id, { kind: "record", id: link.to_id });
    let loaded = dependencyLoads.get(link.to_id);
    if (!loaded) {
      const rows = db.prepare("SELECT * FROM records WHERE id=?").all(link.to_id);
      loaded = { missing: rows.length === 0, dependency: normalizedForRows(db, rows) };
      dependencyLoads.set(link.to_id, loaded);
    }
    const { dependency } = loaded;
    recordErrors.push(...dependency.record_errors);
    if (loaded.missing) recordErrors.push({ code: "record_not_found",
      message: "A required context dependency does not exist.",
      identifiers: { id: link.to_id, required_by: record.id },
      action: "Restore the named dependency or correct the explicit relationship." });
    for (const peer of dependency.records) {
      if (!["current", "unresolved"].includes(peer.semantics.lifecycle)) {
        recordErrors.push({ code: "required_dependency_unavailable",
          message: "A required context dependency is not current or unresolved.",
          identifiers: { id: peer.id, required_by: record.id, lifecycle: peer.semantics.lifecycle },
          action: "Restore a current or unresolved dependency or correct the explicit relationship." });
        continue;
      }
      if (!appliesToCheckout(peer)) {
        recordErrors.push({ code: "required_dependency_unavailable",
          message: "A required context dependency does not apply to this checkout.",
          identifiers: { id: peer.id, required_by: record.id,
            checkout: peer.semantics.applicability.checkout },
          action: "Bind the dependency to this checkout or correct the explicit relationship." });
        continue;
      }
      context.set(peer.id, { ...peer, selection_reason: `dependency:${record.id}` });
    }
  }
  const readBasis = compact ? projectionWriteBasisReader(db) : undefined;
  const applicable = orientation ? [...context.values()]
    : [...context.values()].map((record) => withBasis(db, record, project, readBasis));
  const subjects = new Map();
  for (const record of applicable) if (record.semantics?.subject) {
    const members = subjects.get(record.semantics.subject) ?? [];
    members.push(record.id); subjects.set(record.semantics.subject, members);
  }
  const config = sourceConfiguration(db);
  const decisions = decisionProjection(db, project, null, { details: !orientation });
  const work = workStatus(db, project, false, null, 0, { details: !orientation });
  const handoff = handoffStatus(db, project, identity, { details: !orientation });
  const pending = pendingList(db, project, null, 0, { details: !orientation });
  const catalog = orientation ? { record_errors: [] } : catalogProjection(db, project, config, { details: !compact });
  let checkedNextAction = false;
  const intents = [];
  if (!compact) {
    const inventory = normalizedRowsResult(db, "SELECT id FROM records WHERE type='knowledge' AND scope IN ("
      + scopes.map(() => "?").join(",") + ") AND json_type(content_json,'$.value.intent') IS NOT NULL "
      + "AND json_extract(content_json,'$._lodestar.semantics.lifecycle')='current' ORDER BY id", ...scopes);
    recordErrors.push(...inventory.record_errors);
    for (const record of inventory.records.filter(appliesToCheckout)) {
      try { validateWorkIntentRecord(project, record); intents.push(record); }
      catch (error) {
        if (error.code !== "invalid_intent_contract") throw error;
        recordErrors.push({ code: error.code, identifiers: { id: record.id } });
      }
    }
    if (intents.length === 1 && intents[0].data?.continuation?.active_requirement_ids?.length) {
      const checked = checkWorkEvidence(db, project, intents[0].id);
      checkedNextAction = checked.complete && checked.continuity.complete
        && checked.continuation.active_requirement_ids.every(id => checked.delta.requirements.some(
          row => row.id === id && !row.subtree_ready_to_review && row.status !== "stale_intent"));
    }
  }
  recordErrors.push(...decisions.record_errors, ...work.record_errors,
    ...handoff.record_errors, ...pending.record_errors, ...catalog.record_errors);
  const uniqueErrors = [...new Map(recordErrors.map((error) => [canonicalStringify(error), error])).values()];
  const targets = [...(project.binding_preconditions ?? []).map(({ target }) => target),
    ...dependencyTargets.values()];
  if (config) targets.push({ kind: "record", id: config.id });
  return dbResult(db, { project, required: [], context: applicable, record_errors: uniqueErrors,
    complete: uniqueErrors.length === 0,
    conflicts: [...subjects].filter(([, ids]) => ids.length > 1).map(([subject, candidates]) => ({ subject, candidates })),
    decisions, active_work: work.records, handoff, pending: pending.count,
    ...(orientation ? { unresolved_requests: pending.records.filter(record => record.data?.request_source).length } : {}),
    coverage: applicable.length ? "saved_context_available" : "no_saved_orientation",
    intents, checked_next_action: checkedNextAction,
    ...(!orientation ? { write_basis: writeBasis(db,
      { projectScope: project.scope, checkout: project.checkout_root, targets }) } : {}),
    source_configuration: config,
    catalog_projection: catalog }, { scope: scope(project, identity) });
}
async function hydrateStart(result, identity, options = {}) {
  const project = result.data.project, config = result.data.source_configuration?.data ?? {};
  const native = await nativeInstructionSources(project.cwd, identity.harness);
  const cache = new Map();
  const required = await requiredSourceBundle([...(config.instruction_sources ?? []), ...native], { cache });
  const currentNative = await nativeInstructionSources(project.cwd, identity.harness);
  if (JSON.stringify(currentNative.map(({ locator }) => locator)) !== JSON.stringify(native.map(({ locator }) => locator))) {
    required.complete = false;
    for (const source of required.sources) { source.status = "unstable"; delete source.text; }
    required.next.push("Native instruction membership changed while reading; repeat this context read before dependent work.");
  }
  const roots = Object.fromEntries((config.skill_source_roots ?? []).map((source) => [source.id, source.locator]));
  result.data.context = await Promise.all(result.data.context.map((record) => checkRecordSources(record,
    { cache, project, sourceRoots: roots })));
  result.data.required = required.sources;
  result.data.required_complete = required.complete;
  result.data.complete = result.data.complete && required.complete;
  if (!options["--compact"]) {
    result.data.intents = await Promise.all(result.data.intents.map(record => checkRecordSources(record,
      { cache, project, sourceRoots: roots })));
    const data = result.data;
    // A project-wide open transfer is not a mandate for whoever starts next.
    const claimed = data.handoff.records.filter(record => identity.actor && record.data?.claimed_by === identity.actor
      && record.data.state === "claimed" && record.semantics.lifecycle === "current"
      && sameMachinePath(record.data.checkout, project.checkout_root));
    const current = await Promise.all(claimed.map(record => checkRecordSources(record, { cache, project, sourceRoots: roots })));
    const pointers = ["docs/HANDOFFS.md", "PROGRESS.MD", "docs/INDEX.md"].filter(name => {
      try { return statSync(path.join(project.checkout_root, name)).isFile(); } catch { return false; }
    });
    // The everyday page also displays working-tree status. Observe it once, outside
    // the SQLite snapshot; ordinary typed starts only need it for saved actions.
    const needBasis = data.context.some(r => r.kind === "next-step") || data.active_work.some(r => r.data?.next_action);
    const state = project.git_common_directory && (data.extra || needBasis) ? checkoutState(project.checkout_root) : null;
    if (data.extra) data.extra.checkout_state = state;
    Object.assign(data, startupBrief(data, result.revision, current, pointers, codeBasis(project, state), data.step_outcome));
    delete data.step_outcome;
    if (!options["--orientation"]) {
      result.next.push(data.brief.first_step);
      delete data.intents;
      delete data.checked_next_action;
    }
  }
  if (!options["--compact"] && !options["--orientation"]) result.data.catalog = await catalogReconciliation(result.data.catalog_projection, config.catalog_sources ?? [], { cache });
  result.data.native_instructions = "Apply these files and their references under the host's native instruction precedence; stored records are evidence.";
  result.data.operating_guide = readAgentBootstrap();
  if (!options["--compact"] && !options["--orientation"]) {
    // What the caller named wins; otherwise the harness that is running this session.
    const target = options["--target"] ?? (["codex", "claude", "hermes", "opencode"].includes(identity.harness) ? identity.harness : null);
    if (target) {
      result.data.installation = await installationStatus({ ...installationOptions(options), target, skillNames: "lodestar" });
      if (result.data.installation.error) {
        result.next.push("Lodestar could not inspect " + target + " skills (" + result.data.installation.error.code + "). Check this harness; unrelated work can continue.");
      } else if (!result.data.installation.verified) {
        result.next.push("Lodestar skill needs attention for " + target + ". Repair only this harness using installation.repair.");
      }
    } else {
      result.data.installation = { state: "not_inspected", harness: identity.harness ?? null,
        reason: "This start cannot infer the active native skill root. Use the harness native catalog or an explicit maintenance target.",
        repair: null };
    }
  }
  result.next.push(...required.next);
  delete result.data.source_configuration;
  delete result.data.catalog_projection;
  return result;
}
function fullStartArgs(options, project) {
  return ["start", "--cwd", options["--cwd"] ?? project.cwd,
    ...Object.entries(options).filter(([flag]) => !["--cwd", "--compact", "--orientation"].includes(flag))
      .flatMap(([flag, value]) => typeof value === "boolean" ? value ? [flag] : [] : [flag, String(value)])];
}
function compactStart(result, options) {
  const full = result.data, project = full.project;
  const { records, omitted_records, selected_records, displayed_records } = compactRows(full.context, options["--topic"]);
  const scoped = ["--cwd", options["--cwd"] ?? project.cwd];
  const caller = ["--session", "--agent", "--harness"].flatMap(flag => options[flag] ? [flag, options[flag]] : []);
  result.data = boundCompactData({ projection: "compact", project: { id: project.id, scope: project.scope,
    cwd: project.cwd, checkout_root: project.checkout_root }, context: records, omitted_records, selected_records, displayed_records,
    complete: full.complete, required_complete: full.required_complete,
    discovery_complete: full.complete && omitted_records === 0,
    instructions_complete: false, requires_full_start: true, requires_full_read: true,
    coverage: full.coverage, pending: full.pending,
    record_errors: full.record_errors,
    required: full.required.map(source => ({ id: source.id, locator: source.locator,
      path: source.path, status: source.status, required: source.required,
      bytes: source.bytes, sha256: source.sha256,
      omitted_fields: Object.keys(source).filter(field => !["id", "locator", "path", "status", "required", "bytes", "sha256"].includes(field)),
      requires_full_start: true })),
    full_read_args: fullStartArgs(options, project),
    read_pointers: { decisions: ["decision", "show", ...scoped], active_work: ["work", "status", ...scoped],
      handoff: ["handoff", "status", ...scoped, ...caller], pending: ["pending", "list", ...scoped] },
    omitted_fields: ["project_details", "record_bodies", "operating_guide", "native_instructions", "decisions", "active_work",
      "handoff", "catalog", "installation", "conflicts", "write_basis"] });
  if (serializedBytes(result.next) > 4096) {
    result.data.omitted_next_count = result.next.length; result.data.omitted_fields.push("next"); result.next = [];
    result.data = boundCompactData(result.data);
  }
  return result;
}
function findPageArgs(result, options, revision, offset = result.offset, compact = false) {
  // Put every literal query after --, including short aliases such as -h.
  return [...(result.all ? ["--all"] : []),
    ...(options["--scope"] === undefined ? [] : ["--scope", options["--scope"]]),
    ...(options["--kind"] === undefined ? [] : ["--kind", options["--kind"]]),
    ...(options["--history"] ? ["--history"] : []),
    ...(compact ? ["--compact"] : []),
    ...(options["--match"] === undefined ? [] : ["--match", options["--match"]]),
    ...(options["--explain"] ? ["--explain"] : []),
    ...(result.limit === null ? [] : ["--limit", String(result.limit), "--offset", String(offset)]),
    "--at-revision", String(revision), ...(result.all ? [] : ["--", result.query])];
}
function mutationResult(db, result, project = null, identity = null) {
  return dbResult(db, result.data, { ...result, scope: scope(project, identity) });
}
// One read transaction for every startup projection. `extra` adds rows the short
// page needs, seen at the same revision as the rest.
export async function readStart(database, options, extra = null) {
  const identity = callerIdentity(options);
  const requested = cwd(options);
  const directory = resolveInputPath(requested, { name: "cwd" });
  const result = await withDatabase(openReadDatabase, database, (db) => {
    checkReadRevision(db, options);
    try {
      if (!statSync(directory).isDirectory()) {
        throw Object.assign(new Error("Not a directory"), { code: "ENOTDIR" });
      }
    } catch (error) {
      throw lodestarError("invalid_path", "The project cwd must name an existing, accessible directory.", {
        identifiers: { cwd: requested, cause_code: error.code ?? null,
          session: identity.session, actor: identity.actor },
        action: "Choose an existing directory and retry.",
        cause: error,
      });
    }
    return withProjectBoundary(db, directory, identity, (project) => {
      const projection = startProjection(db, project, identity,
        { topic: options["--topic"], compact: options["--compact"] === true, orientation: options["--orientation"] === true });
      if (extra) projection.data.extra = extra(db, project);
      if (!options["--compact"]) {
        const recorded = savedNextStep(projection.data.context, project.checkout_root);
        if (recorded) projection.data.step_outcome = matchingOutcome(db, project, recorded.record);
      }
      return projection;
    });
  }, { read: true });
  return hydrateStart(result, identity, options);
}
export async function dispatch(command, { options, positionals }, database, io) {
  if (command === "repack") {
    const storageOptions = ["--keep-receipts", "--min-receipt-bytes"].map(flag => {
      const value = options[flag];
      if (value === undefined) return undefined;
      if (!/^(?:0|[1-9][0-9]*)$/u.test(value)) throw lodestarError("invalid_input", flag + " needs a nonnegative integer.");
      return Number(value);
    });
    const { repackStore } = await import("./storage-maintenance.mjs");
    const data = await repackStore(database, resolveInputPath(positionals[0]), ...storageOptions);
    return operationResult(data, data);
  }
  if (command === "migration-backup") return operationResult(await (await upgrade()).createMigrationBackup(database, resolveInputPath(positionals[0])));
  if (command === "init") {
    if (options["--migrate"] && options["--promote-recovery"]) throw lodestarError("invalid_input", "Choose conversion or recovery promotion.");
    const bootstrap = options["--migrate"] || options["--promote-recovery"] ? null : readAgentBootstrap();
    const data = options["--migrate"] ? await (await upgrade()).migrateDatabase(database, { request: await input(options, io, "migration_input") })
      : options["--promote-recovery"] ? await (await upgrade()).promoteRecoveredDatabase(database, { request: await input(options, io, "recovery_input") })
        : { ...await initializeDatabase(database), bootstrap };
    return withDatabase(openReadDatabase, database, (db) => dbResult(db, data), { read: true });
  }
  if (command === "doctor" && options["--storage"]) {
    if (["--quick", "--migration-preflight", "--recovery-preflight", "--source"].some(flag => options[flag])) {
      throw lodestarError("invalid_input", "--storage is a standalone doctor view.");
    }
    const { storageReport } = await import("./storage-maintenance.mjs");
    return withDatabase(openReadDatabase, database, db => dbResult(db, storageReport(db)), { read: true });
  }
  if (command === "doctor" && options["--migration-preflight"] && options["--recovery-preflight"]) {
    throw lodestarError("invalid_input", "Choose conversion or recovery preflight.");
  }
  if (command === "doctor" && options["--quick"] && (options["--migration-preflight"] || options["--recovery-preflight"])) {
    throw lodestarError("invalid_input", "--quick cannot replace conversion or recovery preflight validation.");
  }
  if (command === "doctor" && options["--source"] && !options["--recovery-preflight"]) {
    throw lodestarError("invalid_input", "--source applies only to recovery preflight.");
  }
  if (command === "doctor" && options["--recovery-preflight"] && !options["--source"]) {
    throw lodestarError("missing_argument", "Recovery preflight requires --source <accepted.db>.");
  }
  if (command === "doctor" && options["--migration-preflight"]) return operationResult(await (await upgrade()).migrationPreflight(database));
  if (command === "doctor" && options["--recovery-preflight"]) {
    const source = resolveInputPath(options["--source"]);
    if (!existsSync(source)) throw lodestarError("database_not_found", "The --source database does not exist.", { identifiers: { database: source }, action: "Give the path of the accepted database." });
    return operationResult(await (await upgrade()).recoveryPreflight(database, source));
  }
  if (command === "doctor") return withDatabase(openDiagnosticDatabase, database, (db) => {
    const result = diagnoseDatabase(db, { database, quick: options["--quick"] === true });
    let metadata = {}, revision = null;
    try { metadata = readMetadata(db); revision = currentRevision(db); } catch { /* Doctor reports missing metadata. */ }
    return operationResult(result, { revision, database_instance_id: metadata.database_instance_id,
      database_epoch: metadata.database_epoch });
  }, { read: true });
  if (command === "project") {
    if (positionals[0] !== "list") throw lodestarError("invalid_input", "Use lodestar project list.");
    const limit = validateLimit(options["--limit"], { fallback: 20 });
    const offset = validateOffset(options["--offset"] ?? "0");
    return withDatabase(openReadDatabase, database, db => {
      checkReadRevision(db, options);
      const revision = currentRevision(db), data = projectInventory(db, revision, limit, offset);
      const nextOffset = offset + data.projects.length, more = nextOffset < data.total;
      return dbResult(db, data, { more, next: more ? [{ command: "project", args: ["project", "list",
        "--limit", String(limit), "--offset", String(nextOffset), "--at-revision", String(revision)] }] : [] });
    }, { read: true });
  }
  if (command === "start") {
    if (options["--compact"] && options["--orientation"]) {
      throw lodestarError("invalid_input", "Choose one start projection.");
    }
    const hydrated = await readStart(database, options);
    if (options["--orientation"]) return orientationStart(hydrated,
      [...fullStartArgs(options, hydrated.data.project), ...(options["--at-revision"] === undefined
        ? ["--at-revision", String(hydrated.revision)] : [])]);
    return options["--compact"] ? compactStart(hydrated, options) : hydrated;
  }
  if (["get", "find", "links", "export"].includes(command)) {
    let evidence = [];
    const result = await withDatabase(openReadDatabase, database, (db) => {
      if (command === "get" && !options["--raw"] && !options["--history"]) checkRecordRevision(db, positionals[0], options);
      else checkReadRevision(db, options);
      if (command === "get") {
        if (options["--raw"] && options["--history"]) throw lodestarError("invalid_input", "Choose raw inspection or history for one get.");
        try {
          const data = options["--raw"] ? getRawRecord(db, positionals[0]) : options["--history"]
            ? getRecordHistory(db, positionals[0]) : withBasis(db, normalizeRecord(getRecord(db, positionals[0])));
          if (!options["--raw"] && !options["--history"]) evidence = recordReadEvidence(db, [data]);
          return dbResult(db, data);
        } catch (error) {
          throw decorateError(error, { write_basis: writeBasis(db,
            { targets: [{ kind: "record", id: positionals[0] }] }) });
        }
      }
      if (command === "find") {
        if (Boolean(options["--all"]) === Boolean(positionals.length)) {
          throw lodestarError("invalid_input", "Provide exactly one nonempty query or --all.");
        }
        const result = findRecords(db, positionals[0], { scope: options["--scope"], type: options["--kind"],
          limit: options["--limit"], offset: options["--offset"], history: options["--history"] ?? false,
          all: options["--all"] ?? false, compact: options["--compact"] ?? false,
          match: options["--match"] ?? "contains", explain: options["--explain"] ?? false });
        result.records = result.records.map((record) => withBasis(db, record));
        if (!options["--history"]) evidence = recordReadEvidence(db, result.records);
        const revision = currentRevision(db);
        return dbResult(db, { query: result.query, all: result.all, records: result.records, record_errors: result.record_errors,
          complete: result.record_errors.length === 0,
          ...(result.match_policy ? { match_policy: result.match_policy } : {}),
          ...(options["--compact"] ? { full_read_args: ["find", ...findPageArgs(result, options, revision)] } : {}) },
        { more: result.truncated,
          next: result.truncated ? [{ command: "find", args: findPageArgs(result, options, revision,
            result.offset + result.limit, options["--compact"] ?? false) }] : [] });
      }
      if (command === "links") {
        const result = linkedRecords(db, positionals[0], { limit: options["--limit"], offset: options["--offset"] });
        for (const link of result.links) if (link.peer) link.peer = withBasis(db, link.peer);
        evidence = recordReadEvidence(db, result.links.map(({ peer }) => peer).filter(Boolean));
        const revision = currentRevision(db);
        return dbResult(db, { id: result.id, links: result.links, record_errors: result.record_errors,
          complete: result.record_errors.length === 0 }, { more: result.truncated,
          next: result.truncated ? [{ command: "links", args: [positionals[0], "--limit", String(result.limit),
            "--offset", String(result.offset + result.limit), "--at-revision", String(revision)] }] : [] });
      }
      return dbResult(db, exportRegistry(db).document);
    }, { read: true });
    const cache = new Map();
    await Promise.all(evidence.map(async ({ record, project, sourceRoots }) => {
      Object.assign(record, await checkRecordSources(record, { cache, project, sourceRoots }));
    }));
    if (command === "find" && options["--compact"]) {
      const { records, omitted_records, selected_records, displayed_records } = compactRows(result.data.records, result.data.query, options["--match"] ?? "contains");
      result.data = boundCompactData({ ...result.data, records, omitted_records,
        selected_records: selected_records + result.data.record_errors.length, displayed_records,
        match_status: selected_records + result.data.record_errors.length ? "matches_found" : "no_matches",
        discovery_complete: result.data.complete && !result.more && omitted_records === 0, projection: "compact",
        requires_full_read: true, omitted_fields: ["record_bodies", "write_basis"] });
      if (serializedBytes(result.next) > 4096) {
        result.data.omitted_next_count = result.next.length; result.data.omitted_fields.push("next"); result.next = [];
        result.data = boundCompactData(result.data);
      }
    }
    return result;
  }
  if (["put", "delete"].includes(command)) {
    const request = normalizeMutationRequest(await input(options, io, `${command}_input`));
    return withDatabase(openWriteDatabase, database, (db) => {
      try { return mutationResult(db, command === "put" ? putRecord(db, request, { database })
        : deleteRecord(db, request, { database })); }
      catch (error) { throw decorateError(error, { project: request.project_scope ?? null,
        actor: request.actor?.id ?? null, session: request.actor?.session ?? null }); }
    });
  }
  if (["work", "handoff", "decision", "pending"].includes(command)) {
    const action = positionals[0] ?? (command === "pending" ? "list" : command === "decision" ? "show" : "status");
    const operationName = `${command}.${action}`;
    const read = Object.hasOwn(READ_OPERATIONS, operationName);
    if (!read && !Object.hasOwn(MUTATION_INPUTS, operationName)) {
      throw lodestarError("unknown_operation", "Unsupported domain operation.", { identifiers: { operation: operationName },
        action: `Use lodestar ${command} --help for supported operations.` });
    }
    if (read && (action === "check" ? positionals.length !== 2
      : positionals.length > (["decision.show", "work.attention"].includes(operationName) ? 2 : 1))) {
      throw lodestarError("missing_argument", "The read received the wrong number of positional arguments.", {
        identifiers: { operation: operationName, actual: positionals.length },
        action: action === "check" ? "Use work check <intent-record-id> [--cwd <path>]."
          : `Use lodestar ${command} --help for the read form.`,
      });
    }
    if (operationName === "work.check" && (options["--limit"] !== undefined || options["--offset"] !== undefined || options["--file"] !== undefined)) {
      throw lodestarError("unknown_option", "The work check read does not accept --limit, --offset or --file.", {
        identifiers: { operation: operationName }, action: "Use work check <intent-record-id> [--cwd <path>] [--at-revision <n>].",
      });
    }
    if (options["--session-only"] && (operationName !== "handoff.status" ||
      ["--limit", "--offset", "--file"].some((name) => options[name] !== undefined))) {
      throw lodestarError("invalid_input", "--session-only is an exact handoff status read and does not accept paging or a file.");
    }
    const caller = callerIdentity(options);
    const captureDraft = operationName === "work.prepare-capture" ? await input(options, io, "capture_draft") : null;
    if (read) return withDatabase(openReadDatabase, database, (db) => {
      checkReadRevision(db, options);
      return withProjectBoundary(db, cwd(options), caller, (project) => {
        const limit = options["--limit"] === undefined ? null : validateLimit(options["--limit"], {});
        const offset = options["--offset"] === undefined ? 0 : validateOffset(options["--offset"]);
        if (offset && limit === null) throw lodestarError("invalid_input", "--offset requires --limit for this domain page.");
        const data = command === "decision" ? decisionProjection(db, project, positionals[1] ?? null, { limit, offset })
          : command === "work" ? action === "check"
            ? checkWorkEvidence(db, project, positionals[1])
            : action === "prepare-capture" ? prepareCapture(db, project, captureDraft)
              : action === "attention" ? projectAttention(db, project, positionals[1] ?? null)
                : workStatus(db, project, action === "history", limit, offset)
            : command === "handoff" ? options["--session-only"] ? nativeHandoffEligibility(db, project, caller, options["--session"])
              : handoffStatus(db, project, caller, { history: action === "history", limit, offset })
              : pendingList(db, project, limit, offset);
        return dbResult(db, data, { scope: scope(project, caller), more: data?.more === true,
          ...(operationName === "work.check" ? { next: data.next } : {}),
          ...(data.more && ["work", "handoff", "decision", "pending"].includes(command) ? { next: [{ command,
            args: [action, ...(positionals[1] ? [positionals[1]] : []), "--cwd", project.cwd,
              "--limit", String(limit), "--offset", String(offset + limit), "--at-revision", String(currentRevision(db))] }] } : {}) });
      });
    }, { read: true });
    const request = normalizeMutationRequest(await input(options, io, `${command}_${action}_input`), { actor: actorRecord(caller) });
    if (positionals.length > 1) throw lodestarError("invalid_input", "Mutation arguments belong in the structured request input.");
    const actor = request.actor ? { actor: request.actor.id, agent: request.actor.agent ?? "agent",
      harness: request.actor.harness ?? null, session: request.actor.session ?? null } : caller;
    // A shell may report a user reference, but cannot authenticate a host message.
    if ([request.input.direction, request.input.destination?.input?.direction]
      .some((direction) => direction?.attribution === "host_observed") && !io.hostObservedDirection) {
      throw lodestarError("invalid_input", "Plain CLI direction may use asserted attribution only.");
    }
    return withDatabase(openWriteDatabase, database, (db) => {
      return withProjectBoundary(db, cwd(options), actor, (project) => {
        const operation = { decision: decisionMutation, work: workMutation, handoff: handoffMutation, pending: pendingMutation }[command];
        return mutationResult(db, operation(db, project, actor, action, request, { database, project }), project, actor);
      });
    });
  }
  throw lodestarError("unknown_command", "The requested command is not part of Lodestar.");
}
