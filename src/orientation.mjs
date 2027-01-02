import { stepIssue } from "./step-freshness.mjs";
import { sameMachinePath } from "./project.mjs";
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

const newest = (rows) => [...rows].sort((a, b) => (b.revision ?? 0) - (a.revision ?? 0));
const brief = (value, limit) => typeof value === "string" && value.trim() && serializedBytes(value) <= limit ? value : undefined;

// `lodestar next` keeps one step per checkout. Another worktree's step is a lead,
// so it is named as such and never outranks this checkout's own.
export function savedNextStep(context, checkout) {
  const steps = newest(context.filter(({ kind, data }) => kind === "next-step" && typeof data?.text === "string"));
  const own = steps.find(({ data }) => data.checkout && sameMachinePath(data.checkout, checkout));
  const step = own ?? steps[0];
  return step ? { record: step, elsewhere: own ? null : step.data.checkout ?? null } : null;
}

// Only stored, current continuation can supply a task. Discovery is never an assignment.
export function startupBrief(full, revision, mine, repoReads, now, outcome) {
  const commit = value => typeof value === "string" && /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/u.test(value) ? value : null;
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
  // The newer of the two wins: a step someone just wrote down beats an older plan.
  const step = savedNextStep(full.context, full.project.checkout_root);
  // An unqualified lead remains inspectable; do not quietly recertify it from a
  // later note, unrelated outcome, or the current checkout's latest place row.
  const issue = step && stepIssue(step.record, now, full.project, outcome);
  let reconcile = issue ? { record: step.record, reason: issue } : null;
  if (!nextAction && (!step || issue)) {
    const ready = full.active_work.filter(({ data }) => typeof data?.next_action === "string" && data.next_action.trim());
    if (valid && ready.length === 1 && !full.intents.length && !mine.length) {
      const reason = stepIssue(ready[0], now, full.project);
      if (!reason) nextAction = whole({ id: ready[0].id, read_args: get(ready[0].id) }, "text", ready[0].data.next_action);
      else reconcile ??= { record: ready[0], reason };
    }
  }
  const saved = step && !issue && valid && (!nextAction || (!step.elsewhere && step.record.revision > (intent || handoff)?.revision)) ? step : null;
  if (saved) nextAction = whole({ id: saved.record.id, read_args: get(saved.record.id),
    ...(saved.elsewhere ? { saved_in: saved.elsewhere } : {}) }, "text", saved.record.data.text);
  // Several owners, or a doubt elsewhere in the store: say what is on offer and assign nothing.
  const candidates = nextAction ? [] : [
    ...full.intents.map((record) => ({ record, text: record.data.continuation?.next_action, goal: record.data.intent?.brief ?? record.name })),
    ...mine.map((record) => ({ record, text: record.data.checkpoint?.unresolved_work?.find((item) => typeof item === "string"), goal: record.data.checkpoint?.objective })),
    ...full.active_work.filter(({ data }) => data?.next_action).map((record) => ({ record, text: record.data.next_action, goal: record.name })),
  ].filter(({ text }) => typeof text === "string" && text.trim());
  const offered = candidates.slice(0, 4).map(({ record, text, goal }) => whole({ id: record.id, read_args: get(record.id),
    ...(brief(goal, 160) ? { goal } : {}) }, "text", text));
  const first = nextAction
    ? "Read the exact continuation below and check it against your current assignment before proceeding."
    : reconcile ? "A saved next action needs reconciliation. Inspect its exact record and named checkout before resaving; no work was marked complete."
    : offered.length ? "Several next steps are saved, or one could not be fully checked. Take the one your current assignment names; none is assigned here."
    : repoReads.length ? `No single verified next action. Check ${repoReads[0]} in this checkout against your current assignment.`
      : "No single verified next action or standard repo handoff found. Use your current assignment; the scoped lookup below shows recorded leads.";
  const reason = nextAction ? (saved ? "saved_next_step" : nextAction.id === intent?.id ? "checked_intent" : nextAction.id === handoff?.id ? "claimed_handoff" : "work_next_step") : reconcile ? "step_needs_reconciliation" : !valid ? "conflicting_or_incomplete_evidence"
    : full.intents.length > 1 || mine.length > 1 ? "multiple_continuations" : full.intents.length || mine.length ? "no_current_unambiguous_step" : "no_assigned_continuation";
  return { next_action: nextAction, brief: {
    purpose: "Lodestar carries project decisions, evidence and unfinished work between sessions; it does not assign work.",
    first_step: first, basis: reason, read_first: repoReads,
    ...(reconcile ? { reconcile_step: { id: reconcile.record.id, reason: reconcile.reason, read_args: get(reconcile.record.id),
      saved_revision: reconcile.record.revision, saved_head: commit(reconcile.record.data?.code_basis?.head),
      observed_head: commit(now?.head), ...(outcome && reconcile.reason === "newer_matching_outcome" ? { outcome_id: outcome } : {}) } } : {}),
    ...(offered.length ? { candidates: offered, ...(candidates.length > offered.length ? { more_candidates: candidates.length - offered.length } : {}) } : {}),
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
    id: record.id, revision: record.revision, status: record.data?.status, last_reported_at: record.data?.last_seen_at ?? record.updated_at,
    owner: record.data?.actor ?? null, read_args: read(record.id),
  }, "description", record.data?.description, mayUseValues), 1650, ["work", "status", ...scoped]);
  const decisions = section([...newest(full.decisions.blocked), ...newest(full.decisions.facts)], decision => whole({
    id: decision.event_id, key: decision.key, status: decision.status, read_args: read(decision.event_id),
    ...(mayUseValues && brief(decision.reason, 160) ? { reason: decision.reason } : {}),
  }, "value", decision.value, mayUseValues && decision.provenance_status !== "legacy_unverified"),
  2200, ["decision", "show", ...scoped]);
  const context = section(full.context, record => ({
    id: record.id, kind: record.kind, revision: record.revision,
    ...(brief(record.name, 120) && record.name !== record.id ? { name: record.name } : {}),
    ...(brief(record.data?.reason, 160) ? { reason: record.data.reason } : {}),
    ...(record.claim_status ? { claim_status: record.claim_status } : {}), read_args: read(record.id),
  }), 1600);
  const required = section(full.required, source => ({
    id: source.id, path: source.path ?? source.locator, status: source.status,
    required: source.required, authority: source.authority,
  }), 1500);
  const issues = section(full.record_errors, issue => ({
    code: issue.code, ...(issue.identifiers?.id ? { read_args: read(issue.identifiers.id) } : {}),
  }), 650);
  const omitted = [activeWork, decisions, context, required, issues].some(value => value.omitted_count > 0);
  // A long list is normal in a project with history. It must never cost the reader
  // the next step; the counts say what is not shown and read_args fetch it.
  const nextAction = full.next_action;
  const orientationBrief = omitted ? { ...full.brief, more: "Some records are counted, not shown. Look one up when your task touches it." } : full.brief;
  const needsInstructions = !full.required_complete || required.omitted_count > 0
    || full.required.some(source => source.required && !(source.path ?? source.locator));
  result.data = {
    projection: "orientation",
    project: { id: full.project.id, scope: full.project.scope, cwd: full.project.cwd },
    complete: full.complete && !full.decisions.conflicts.length && !omitted,
    brief: orientationBrief,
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
  result.next = [orientationBrief.first_step, ...(needsInstructions ? ["Read the complete required sources before the action that depends on them."] : [])];
  return result;
}
