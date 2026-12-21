import { serializedBytes } from "./queries.mjs";

function section(rows, map, bytes, readArgs = null) {
  const items = [];
  let remaining = bytes;
  for (const row of rows) {
    if (items.length === 8) break;
    const value = map(row);
    const size = serializedBytes(value) + 1;
    if (size > remaining) continue;
    items.push(value);
    remaining -= size;
  }
  return { items, omitted_count: rows.length - items.length, ...(readArgs ? { read_args: readArgs } : {}) };
}

function whole(fields, key, value, allowed = true) {
  if (value === undefined || value === null) return fields;
  if (allowed && serializedBytes(value) <= 640) return { ...fields, [key]: value };
  return { ...fields, read_required: true };
}

// Only stored, current continuation can supply a task. Discovery is never an assignment.
export function startupBrief(full, revision, mine, repoReads) {
  const get = id => ["get", "--at-revision", String(revision), "--", id];
  const valid = full.complete && full.decisions.conflicts.length === 0 && full.conflicts.length === 0;
  const intent = full.intents.length === 1 && full.intents[0];
  const handoff = mine.length === 1 && mine[0];
  let nextAction = null;
  if (valid && intent && full.checked_next_action && intent.claim_status === "as_recorded"
      && intent.data.continuation?.next_action) {
    nextAction = whole({ id: intent.id, read_args: get(intent.id) }, "text", intent.data.continuation.next_action);
  } else if (valid && !full.intents.length && handoff && handoff.claim_status === "as_recorded") {
    const open = handoff.data.checkpoint?.unresolved_work;
    if (open?.length === 1 && typeof open[0] === "string" && open[0].trim())
      nextAction = whole({ id: handoff.id, read_args: get(handoff.id) }, "text", open[0]);
  }
  const first = nextAction
    ? "Read the exact continuation below and check it against your current assignment before proceeding."
    : repoReads.length ? `No single verified next action. Check ${repoReads[0]} in this checkout against your current assignment.`
      : "No single verified next action or standard repo handoff found. Use your current assignment; the scoped lookup below shows recorded leads.";
  const reason = nextAction ? (intent ? "checked_intent" : "claimed_handoff") : !valid ? "conflicting_or_incomplete_evidence"
    : full.intents.length > 1 || mine.length > 1 ? "multiple_continuations" : full.intents.length || mine.length ? "no_current_unambiguous_step" : "no_assigned_continuation";
  return { next_action: nextAction, brief: {
    purpose: "Lodestar carries project decisions, evidence and unfinished work between sessions; it does not assign work.",
    first_step: first, basis: reason, read_first: repoReads,
    lookup: ["work", "attention", "--cwd", full.project.cwd, "--at-revision", String(revision)],
    write_back: "If a decision, blocker, outcome or owner changed, update the existing decision, work or handoff ID. Read its receipt; do not create presence records or log unchanged work.",
  } };
}

export function orientationStart(result, fullReadArgs) {
  const full = result.data;
  const pinned = ["--at-revision", String(result.revision)];
  const read = id => ["get", ...pinned, "--", id];
  const scoped = ["--cwd", full.project.cwd, ...pinned];
  const focus = "Values are recorded evidence. Read the named sources or exact records before relying on omitted evidence.";
  if (serializedBytes([fullReadArgs, scoped, full.project.id, full.project.scope]) > 1600) {
    result.next = ["Use the same working directory and read its exact records with scoped help."];
    result.data = { projection: "orientation", complete: false, required_complete: full.required_complete,
      instructions_complete: false, coverage: "request_arguments_exceed_orientation_budget", guidance: focus };
    return result;
  }
  const mayUseValues = full.complete && full.decisions.conflicts.length === 0;
  const activeWork = section(full.active_work, record => whole({
    id: record.id, revision: record.revision, status: record.data?.status,
    owner: record.data?.actor ?? null, read_args: read(record.id),
  }, "description", record.data?.description, mayUseValues), 1650, ["work", "status", ...scoped]);
  const decisions = section([...full.decisions.blocked, ...full.decisions.facts], decision => whole({
    id: decision.event_id, key: decision.key, status: decision.status, read_args: read(decision.event_id),
  }, "value", decision.value, mayUseValues && decision.provenance_status !== "legacy_unverified"),
  1650, ["decision", "show", ...scoped]);
  const context = section(full.context, record => ({
    id: record.id, kind: record.kind, revision: record.revision,
    ...(record.claim_status ? { claim_status: record.claim_status } : {}), read_args: read(record.id),
  }), 1100);
  const required = section(full.required, source => ({
    id: source.id, path: source.path ?? source.locator, status: source.status,
    required: source.required, authority: source.authority,
  }), 1500);
  const issues = section(full.record_errors, issue => ({
    code: issue.code, ...(issue.identifiers?.id ? { read_args: read(issue.identifiers.id) } : {}),
  }), 650);
  const omitted = [activeWork, decisions, context, required, issues].some(value => value.omitted_count > 0);
  const nextAction = omitted ? null : full.next_action;
  const brief = omitted ? { ...full.brief, first_step: "Partial orientation: use the exact scoped reads for omitted records before selecting work." } : full.brief;
  const needsInstructions = !full.required_complete || required.omitted_count > 0
    || full.required.some(source => source.required && !(source.path ?? source.locator));
  result.data = {
    projection: "orientation",
    project: { id: full.project.id, scope: full.project.scope, cwd: full.project.cwd },
    complete: full.complete && !full.decisions.conflicts.length && !omitted,
    brief,
    required_complete: full.required_complete,
    instructions_complete: false,
    requires_full_start: needsInstructions,
    coverage: full.coverage, context, required, issues, active_work: activeWork, decisions,
    decision_conflict_count: full.decisions.conflicts.length,
    pending: { count: full.pending, unresolved_requests: full.unresolved_requests, read_args: ["pending", "list", ...scoped] },
    next_action: nextAction, intent_count: full.intents.length,
    continuation_read_args: ["work", "attention", ...scoped],
    full_read_args: fullReadArgs,
    guidance: focus,
  };
  result.next = [brief.first_step, ...(needsInstructions ? ["Read the complete required sources before the action that depends on them."] : [])];
  return result;
}
