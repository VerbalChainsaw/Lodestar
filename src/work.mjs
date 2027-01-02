import { createHash } from "node:crypto";
import { describePast, recall } from "./recall.mjs";
import { lodestarError } from "./errors.mjs";
import { canonicalStringify } from "./json.mjs";
import { normalizedRowsResult, recordInput } from "./project.mjs";
import { getRecordById, mutate, normalizeRecord, writeBasis, writeRecordSnapshot } from "./records.mjs";
import { validateDomainInput } from "./cli-commands.mjs";
import { codeBasis } from "./step-freshness.mjs";
import { safeText } from "./decision.mjs";

// One meaning of "still owed" for every list, count and page. An attempt can end as
// failed or interrupted while the job itself stays owed. Records written before
// `obligation` existed keep the meaning they had: open or not.
export const OWED_SQL = "(json_extract(content_json,'$.value.status')='open' OR json_extract(content_json,'$.value.obligation')='open') "
  + "AND COALESCE(json_extract(content_json,'$._lodestar.semantics.lifecycle'),'current') NOT IN ('historical','superseded')";
export const isOwed = (data) => data?.status === "open" || data?.obligation === "open";

const recordTarget = (id) => ({ kind: "record", id });
const optionalWork = (db, id) => db.prepare("SELECT id FROM records WHERE id=?").get(id)
  ? getRecordById(db, id) : null;
export function workStatus(db, project, history = false, limit = null, offset = 0, { details = true } = {}) {
  const scopes = [...new Set([project.scope, ...(project.historical_scopes ?? [])])];
  const result = normalizedRowsResult(db, "SELECT id FROM records WHERE scope IN ("
    + scopes.map(() => "?").join(",") + ") AND "
    + (history ? "type IN ('work','work-event') " : `type='work' AND ${OWED_SQL} `)
    + "ORDER BY json_extract(content_json,'$._lodestar.revision') DESC,id", ...scopes);
  const selected = limit === null ? result.records : result.records.slice(offset, offset + limit);
  return { advisory: true, notice: "Work reports describe observed progress; they confer no project lock or ownership.",
    records: selected, record_errors: result.record_errors, complete: result.record_errors.length === 0,
    more: offset + selected.length < result.records.length,
    ...(details ? { write_basis: writeBasis(db, { projectScope: project.scope, checkout: project.checkout_root,
      targets: [...selected.filter(({ kind }) => kind === "work").map(({ id }) => recordTarget(id)),
        ...(project.binding_preconditions ?? []).map(({ target }) => target)] }) } : {}) };
}
export function workMutation(db, project, identity, action, request, options = {}) {
  const input = validateDomainInput(`work.${action}`, request?.input);
  if (!identity.actor) throw lodestarError("identity_required", "A work write needs the actual actor identity.", {
    action: "Run the write under the Lodestar plugin, or pass the session and actor identity the host exposes (see lodestar work start --help), then retry.",
  });
  const admittedScopes = new Set([project.scope, ...(project.historical_scopes ?? [])]);
  const ids = action === "expire" ? input.targets : [input.id];
  if (!ids.length || ids.some((id) => typeof id !== "string" || !id.trim()) || new Set(ids).size !== ids.length) {
    throw lodestarError("invalid_input", "Work targets must be distinct exact IDs.");
  }
  const basis = input.next_action ? codeBasis(project) : undefined;
  return mutate(db, `work.${action}`, request, ({ revision, timestamp }) => {
    const changed = [], results = [], next = [];
    for (const [index, id] of ids.entries()) {
      const existing = optionalWork(db, id);
      if (existing && (existing.type !== "work" || !admittedScopes.has(existing.scope))) {
        throw lodestarError("work_conflict", "The target is not a work record in this project.", { identifiers: { id } });
      }
      if (!existing && action !== "start") throw lodestarError("work_not_found", "The work record does not exist.", { identifiers: { id } });
      const prior = existing?.content.value ?? {};
      const originScope = existing?.scope ?? project.scope;
      const description = safeText(action === "expire" ? input.reason : input.description, "Work description");
      if (action === "start") {
        const data = { ...prior, status: "open", obligation: "open", actor: identity.actor, agent: identity.agent,
          harness: identity.harness, session: identity.session, description,
          artifacts: input.artifacts ?? prior.artifacts ?? [], decision_ids: input.decision_ids ?? prior.decision_ids ?? [],
          ...(input.next_action !== undefined ? { next_action: input.next_action, code_basis: basis ?? null } : {}),
          checkout: project.checkout_root, started_at: prior.started_at ?? timestamp };
        if (canonicalStringify(data) === canonicalStringify(prior)) { results.push({ changed: false, record: normalizeRecord(existing) }); continue; }
        next.push(...recall(db, project, description, { exclude: id }).map(describePast));
        writeRecordSnapshot(db, { ...recordInput(id, "work", description, originScope, 0, data),
          ...(existing ? { aliases: existing.aliases, links: normalizeRecord(existing).links, sources: existing.sources, semantics: existing.semantics } : {}) },
        { createdAt: existing?.created_at ?? timestamp, updatedAt: timestamp, revision });
        changed.push(id); results.push({ changed: true, record: normalizeRecord(getRecordById(db, id)) });
        continue;
      }
      const outcome = action === "expire" ? "interrupted" : input.outcome;
      const evidence = input.evidence ?? [];
      if (outcome === "verified" && evidence.length === 0) throw lodestarError("invalid_input", "Verified outcomes require claim-relevant evidence.");
      if (input.observed_at !== undefined && !Number.isFinite(Date.parse(input.observed_at))) throw lodestarError("invalid_input", "observed_at must identify a valid time.");
      // A report that does not mention the known blocker has not resolved it. Only an
      // explicit null or a new value changes it.
      const known = prior.last_outcome, silent = action !== "expire" && (input.unresolved_consequence === undefined || (typeof input.unresolved_consequence === "string" && !input.unresolved_consequence.trim())) && known?.unresolved_consequence;
      const unresolved = silent ? known.unresolved_consequence : input.unresolved_consequence?.trim() ? input.unresolved_consequence : null;
      const finished = ["completed", "verified"].includes(outcome);
      const event = { work_id: id, action_id: action === "expire" ? request.request_id : input.action_id,
        outcome, description, evidence, artifacts: input.artifacts ?? [], decision_ids: input.decision_ids ?? [],
        checkpoint_ids: input.checkpoint_ids ?? [], unresolved_consequence: unresolved,
        ...(silent ? { unresolved_carried_from: known.unresolved_carried_from ?? prior.last_event_id ?? null } : {}),
        checkout: project.checkout_root, actor: identity.actor, observed_at: input.observed_at ?? null };
      if (canonicalStringify(prior.last_outcome ?? null) === canonicalStringify(event)) {
        results.push({ changed: false, record: normalizeRecord(existing) }); continue;
      }
      const obligation = action === "expire" ? "released" : unresolved ? "open" : input.obligation ?? (finished ? "met" : "open");
      const eventId = `work-event:${revision}:${index}`;
      writeRecordSnapshot(db, recordInput(eventId, "work-event", description, originScope, 0,
        // Keep the title and disposition as they were at completion. A later
        // reopen may legitimately reuse this work ID for different work.
        { ...event, ...(finished ? { work_title: existing.name, obligation } : {}), observed_at: input.observed_at ?? null, recorded_at: timestamp,
          session: identity.session, event_sequence: index }),
      { createdAt: timestamp, updatedAt: timestamp, revision });
      const data = { ...prior, status: ["completed", "verified", "interrupted", "failed"].includes(outcome) ? "closed" : "open",
        obligation,
        next_action: finished ? null : input.next_action !== undefined ? input.next_action : prior.next_action ?? null,
        ...(input.next_action !== undefined && !finished ? { code_basis: basis ?? null, checkout: project.checkout_root } : {}),
        description, last_outcome: event, last_event_id: eventId, last_seen_at: timestamp };
      writeRecordSnapshot(db, { ...recordInput(id, "work", existing.name, originScope, existing.priority, data),
        aliases: existing.aliases, links: normalizeRecord(existing).links, sources: existing.sources, semantics: existing.semantics },
      { createdAt: existing.created_at, updatedAt: timestamp, revision });
      changed.push(id, eventId); results.push({ changed: true, record: normalizeRecord(getRecordById(db, id)), event_id: eventId });
    }
    return { data: action === "expire" ? { results } : results[0], changed_ids: changed, ...(next.length ? { next } : {}) };
  }, { ...options, requiredTargets: [...ids.map(recordTarget), ...(project.binding_preconditions ?? []).map(({ target }) => target)] });
}

/** Retire explicitly reviewed advisory reports, not the underlying project work. */
export function retireWorkReports(db, reviewed, actor, before) {
  if (!Array.isArray(reviewed) || !reviewed.length || reviewed.length > 200
    || new Set(reviewed.map((x) => x.id)).size !== reviewed.length) {
    throw new Error("Supply 1–200 distinct reviewed work IDs.");
  }
  const targets = reviewed.map((x) => recordTarget(x.id));
  const basis = writeBasis(db, { targets });
  const request = { v: 5,
    request_id: "work-retire:" + createHash("sha256").update(canonicalStringify([reviewed, before, basis])).digest("hex"),
    write_basis: basis, input: { before, reviewed } };
  return mutate(db, "work.retire-reviewed", request, ({ revision, timestamp }) => {
    const ids = [];
    for (const entry of reviewed) {
      const row = optionalWork(db, entry.id);
      if (!row || row.type !== "work" || row.updated_at !== entry.updated
          || row.updated_at >= before || row.content.value.status !== "open") {
        throw new Error("Work report changed after review: " + entry.id);
      }
      const current = normalizeRecord(row);
      if (["historical", "superseded"].includes(current.semantics?.lifecycle)) continue;
      const reason = safeText(entry.reason, "Review disposition");
      writeRecordSnapshot(db, {
        ...recordInput(current.id, "work", current.name, current.scope, current.priority,
          { ...current.data, status: "closed", retired_at: timestamp, retirement_reason: reason }),
        aliases: current.aliases, links: current.links, sources: current.sources,
        semantics: { ...current.semantics, lifecycle: "historical", retirement_reason: reason },
      }, { createdAt: current.created_at, updatedAt: timestamp, revision });
      ids.push(entry.id);
    }
    return { data: { retired: ids, note: "Historical reports; underlying work not marked complete." }, changed_ids: ids };
  }, { actor, requiredTargets: targets });
}
