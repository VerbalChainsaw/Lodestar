// Compare the revision of this exact saved instruction, never a later project-wide save.
// This is a read-side qualification. It does not cancel work or assert completion.
import { checkoutState } from "./place.mjs";
import { sameMachinePath } from "./project.mjs";
export function codeBasis(project, state) {
  if (!project.git_common_directory) return { kind: "folder" };
  if (state === undefined) state = checkoutState(project.checkout_root);
  return state ? { kind: "git", head: state.head, branch: state.branch } : { kind: "unknown" };
}
export function stepIssue(record, now, project, matchingOutcome = null) {
  if (matchingOutcome) return "newer_matching_outcome";
  const old = record.data?.code_basis;
  if (!old) return "no_saved_revision";
  if (now?.kind === "folder" && old.kind === "folder") return null;
  if (now?.kind !== "git" || old.kind !== "git" || !Object.hasOwn(old, "head")) return "revision_unavailable";
  return old.head === now.head && (!sameMachinePath(record.data.checkout ?? "", project.checkout_root)
    || old.branch === now.branch) ? null : "checkout_changed";
}

// Only a newer, finished report in this project and checkout with an exact step
// reference or identical title is a reason to ask. An unrelated finish is not.
export function matchingOutcome(db, project, record) {
  if (!record?.data?.text) return null;
  const scopes = [...new Set([project.scope, ...(project.historical_scopes ?? [])])];
  const stepAt = Date.parse(record.updated_at ?? record.data.at);
  const sql = "SELECT id,updated_at,json_extract(content_json,'$.value.observed_at') AS observed_at,"
    + "json_extract(content_json,'$.value.checkout') AS checkout FROM records "
    + "WHERE type='work-event' AND scope IN (" + scopes.map(() => "?").join(",") + ") "
    + "AND json_extract(content_json,'$._lodestar.revision')>? "
    + "AND json_extract(content_json,'$.value.outcome') IN ('completed','verified') "
    + "AND json_extract(content_json,'$.value.unresolved_consequence') IS NULL "
    + "AND COALESCE(json_extract(content_json,'$.value.obligation'),'met')='met' "
    + "AND (json_extract(content_json,'$.value.work_title')=? "
    + "OR EXISTS (SELECT 1 FROM json_each(content_json,'$.value.checkpoint_ids') WHERE value=?)) "
    + "ORDER BY json_extract(content_json,'$._lodestar.revision') DESC,id";
  for (const hit of db.prepare(sql).iterate(...scopes, record.revision, record.data.text, record.id)) {
    // A receipt may be submitted days after the action. Its write order does
    // not make an old observation newer than an explicitly reaffirmed step.
    if (hit.observed_at != null) {
      const seen = Date.parse(hit.observed_at);
      if (!Number.isFinite(seen) || !Number.isFinite(stepAt) || seen < stepAt || seen > Date.parse(hit.updated_at)) continue;
    }
    if (typeof hit.checkout === "string" && record.data.checkout && sameMachinePath(hit.checkout, record.data.checkout)) return hit.id;
  }
  return null;
}
