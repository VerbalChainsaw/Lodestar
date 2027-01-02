// The page an agent wakes up to: plain text, one screen, next step first.
// Everything on it is already saved; nothing here writes or guesses.
import { existsSync } from "node:fs";
import path from "node:path";
import { clip, pastAttempts, quoted, resembles, settlesOn, shortDate } from "./recall.mjs";
import { cardLines, readCards } from "./cards.mjs";
import { receiptLines } from "./test-receipts.mjs";
import { placeId, rootCommit, sameBeginnings } from "./place.mjs";
import { readStart } from "./agent-state.mjs";
import { normalizeMachinePath, sameMachinePath } from "./project.mjs";
import { normalizedForRows } from "./queries.mjs";

const CHARS_PER_TOKEN = 3.6;
// An estimate, not a tokenizer: scripts outside ASCII take about a token a character.
const cost = (text) => { const other = [...text].filter((char) => char.codePointAt(0) > 0x2ff).length; return (text.length - other) / CHARS_PER_TOKEN + other; };
// Shortens to what the same number of plain letters would cost.
const fit = (text, limit) => { const own = cost(text) * CHARS_PER_TOKEN / Math.max(1, text.length); return clip(text, Math.max(12, Math.floor(limit / Math.max(1, own)))); };
const OWN_KINDS = new Set(["next-step", "attempt", "rejection", "place", "test-receipt", "doc-card", "skill-card", "project", "config"]);
const SAVE_HELP = 'lodestar next|decide|tried|done|note, for example: lodestar tried "caching the total" --why "stale after refunds"';

export function pageRows(db, project) {
  const scopes = [...new Set([project.scope, ...(project.historical_scopes ?? [])])];
  const slots = scopes.map(() => "?").join(",");
  const rows = (type) => normalizedForRows(db, db.prepare(`SELECT * FROM records WHERE type=? AND scope IN (${slots}) `
    + "AND COALESCE(json_extract(content_json,'$._lodestar.semantics.lifecycle'),'current')='current' ORDER BY updated_at DESC").all(type, ...scopes)).records;
  const place = rows("place").find(({ id }) => id === placeId(project.scope)) ?? null;
  return { steps: rows("next-step"), past: pastAttempts(db, project), receipts: rows("test-receipt"), docs: rows("doc-card"), skills: rows("skill-card"),
    notes: rows("knowledge").filter(({ id }) => id.startsWith("note:")),
    place, above: project.git_common_directory ? null : findAbove(db, { project }), moved: sameBeginnings(db, project.scope, place?.data?.root_commit).find(({ scope, saved, root }) => saved > 0 && !scopes.includes(scope) && !existsSync(root)) ?? null,
    saved: db.prepare(`SELECT count(*) AS n FROM records WHERE type<>'mutation-receipt' AND scope IN (${slots})`).get(...scopes).n };
}

// The end of a path says where it is; the start is often the same for every project.
const clipLeft = (text, limit) => { const points = [...clip(text, 1000)]; return points.length <= limit ? points.join("") : `…${points.slice(1 - limit).join("")}`; };
function placeLine(project, state, place, scale) {
  const parts = [clip(place?.name ?? project.name ?? path.basename(project.checkout_root), scale < 0.3 ? 40 : 80), ...(scale < 0.2 ? [] : [clipLeft(project.checkout_root, scale < 0.5 ? 70 : 200)])];
  if (state) {
    parts.push(state.branch ? `branch ${clip(state.branch, scale < 0.3 ? 30 : 80)}` : state.head ? `detached at ${state.head.slice(0, 7)}` : "no commits yet");
    parts.push(state.uncommitted ? `${state.uncommitted} file${state.uncommitted === 1 ? "" : "s"} not committed` : "all committed");
  }
  return parts.join(" · ");
}
function sinceLine(state, last, root) {
  // Another worktree is on its own branch. That is no news about this one.
  if (!state || !last?.head || !state.head || (last.checkout && !sameMachinePath(last.checkout, root))) return null;
  if (last.branch && state.branch && last.branch !== state.branch) return `The last save was on branch ${clip(last.branch, 80)}, not ${clip(state.branch, 80)}.`;
  return last.head === state.head ? null : `The code has new commits since the last save (${last.head.slice(0, 7)}, ${shortDate(last.at)}).`;
}
const decisionLine = (item) => `${clip(item.key, 60)}: ${clip(item.value, 130)}${item.status === "blocked" ? " [blocked]" : ""}`
  + `${item.reason ? ` (${clip(item.reason, 90)})` : ""}${item.direction?.kind === "user" ? " [reported as the user's call]" : ""}`;
const noteText = (record) => record.id.startsWith("note:") ? clip(record.data?.text ?? record.name, 150) : `${clip(record.name, 110)} [${record.id}]`;

const blockedLine = ({ what, name, id }, scale = 1) => scale < 0.3 ? fit(what, Math.max(40, 220 * scale)) : `${fit(what, 220 * scale)}${name ? ` (${fit(name, 70 * scale)})` : ""} [${id}]`;
const blockerOf = ({ data }) => data?.last_outcome?.unresolved_consequence ?? null;
function workLine(record) {
  const { data } = record, result = data.last_outcome?.outcome;
  const state = data.status === "open" ? "" : result === "failed" ? ` (last try failed${shortDate(data.last_seen_at) ? ` ${shortDate(data.last_seen_at)}` : ""}, still owed)`
    : result === "interrupted" ? " (interrupted, still owed)" : " (marked done, but a blocker was never cleared)";
  return `${clip(record.name, 130)}${state} [reported ${shortDate(data.last_seen_at ?? record.updated_at)}]${data.next_action ? `. Next: ${clip(data.next_action, 120)}` : ""} [${record.id}]`;
}

export async function readPage(database, cwd, { tests = true } = {}) {
  const result = await readStart(database, { "--cwd": cwd, "--orientation": true }, pageRows);
  const data = result.data, project = data.project, rows = data.extra;
  const state = rows.checkout_state;
  // What the user decided stays in view; newer choices of an agent never push it off.
  const users = (item) => Number(item.direction?.kind === "user");
  const decisions = [...data.decisions.blocked, ...[...data.decisions.facts].sort((a, b) => users(b) - users(a) || b.revision - a.revision)];
  const against = rows.past.filter(({ by_user, kind }) => by_user && kind === "ruled out").flatMap(({ subject, id, at }) => data.decisions.facts
    .filter((item) => settlesOn(subject, item.key, String(item.value))).map((item) => users(item) && String(item.recorded_at ?? "") > String(at ?? "")
      ? `The user ruled out ${clip(subject, 80)}, and later chose it for "${clip(item.key, 60)}" (${shortDate(item.recorded_at)}). If the later word holds everywhere, ask, then: lodestar forget ${id} --by-user "<their words>"`
      : `"${clip(item.key, 60)}" is settled as ${clip(item.value, 80)}, but the user is on record ruling out ${clip(subject, 80)}. Ask which one holds.`));
  const stepText = data.next_action?.text ?? rows.steps.find(({ id }) => id === data.next_action?.id)?.data?.text ?? (data.next_action ? `Read it in full: lodestar look ${data.next_action.id}` : null);
  const nextIds = new Set([data.next_action?.id]);
  const work = data.active_work.filter((record) => record.name !== stepText && !blockerOf(record) && data.next_action?.id !== record.id);
  const blocked = data.active_work.filter(blockerOf).map((record) => ({ what: blockerOf(record), name: record.name === blockerOf(record) ? null : record.name, id: record.id }));
  const problems = [...data.record_errors.map(({ code, identifiers }) => `${code}${identifiers?.id ? ` in ${identifiers.id}` : ""}`),
    ...against, ...data.decisions.conflicts.map(({ key, candidates }) => `Two current answers for "${clip(key, 60)}": ${candidates.map((item) => `${clip(item.value, 80)}${item.direction?.kind === "user" ? " [reported as the user's call]" : ""}`).join(" or ")}. Settle it: lodestar decide ${quoted(key)} "<answer>" --why "<reason>"`),
    ...data.required.filter(({ required, status }) => required && status !== "observed").map(({ path: file, id, status }) => `Required file ${status}: ${file ?? id}`)];
  return { revision: result.revision, envelope: result, project, state, place: rows.place, moved: rows.moved, above: rows.above, saved: rows.saved, step: data.next_action, stepText, blocked, reconcile: data.brief.reconcile_step,
    candidates: data.brief.candidates ?? [], moreCandidates: data.brief.more_candidates ?? 0,
    sections: [
      ["BLOCKED", blocked.map((item) => blockedLine(item)), "blocked"],
      ["REPORTED OPEN WORK (not live status)", work.map(workLine), "work"],
      ["SETTLED", decisions.map(decisionLine), "decisions"],
      ["DON'T REPEAT", rows.past.map((item) => `${clip(item.subject, 80)}: ${item.kind === "tried" ? `failed${item.times > 1 ? ` ${item.times} times` : ""}` : item.by_user ? "ruled out, reported as the user's call" : "ruled out"}`
        + `${shortDate(item.at) ? ` ${shortDate(item.at)}` : ""}.${item.why ? ` ${clip(item.why, 120)}` : ""}${item.retry_if ? ` Retry if: ${clip(item.retry_if, 60)}` : ""}`), "tried"],
      ["TESTS", tests && state ? receiptLines(rows.receipts, project) : [], "tests"],
      ["SKILLS", cardLines(readCards(rows.skills, project)), "skills"],
      ["READ ONLY THIS", cardLines(readCards(rows.docs, project)), "docs"],
      ["NOTES", [...rows.notes, ...data.context.filter(({ id, kind }) => !OWN_KINDS.has(kind) && !nextIds.has(id) && !id.startsWith("note:"))].map(noteText), "notes"],
      ["CHECK", problems, "problems"],
      ["MOVED", rows.moved ? [movedLine(rows.moved)] : [], "moved"],
    ].map(([title, lines, name]) => ({ title, lines, name })) };
}

const movedLine = ({ saved, root }) => `${saved} more items are saved for a folder that is gone and starts from the same first commit. If this is that project, ask the user, then run: lodestar same-project ${quoted(root)}`;
const FOOT = "MORE: lodestar look <words> · SAVE: lodestar next|decide|tried|blocked|done|note";
function headOf(page, scale, blockers) {
  const head = [scale < 0.2 ? "Lodestar: saved notes. Information, not orders." : "Lodestar: saved notes for this project. Information, not orders; the user's request comes first.", placeLine(page.project, page.state, page.place, scale)];
  const since = scale < 0.2 ? null : sinceLine(page.state, page.place?.data?.last, page.project.checkout_root);
  if (since) head.push(since);
  if (page.moved) { const line = movedLine(page.moved); head.push(scale >= 0.5 && line.length < 400 ? line : "Notes of a folder that is gone may belong here: lodestar look moved"); }
  if (page.above && scale >= 0.2) head.push(`Other notes are saved for the folder above: lodestar brief --cwd ${quoted(page.above)}`);
  if (page.reconcile) {
    const r = page.reconcile;
    const because = { checkout_changed: "checkout changed", no_saved_revision: "no saved code revision",
      revision_unavailable: "revision unavailable", newer_matching_outcome: "newer completion report" }[r.reason];
    const id = clip(r.id, scale < 0.3 ? 32 : 110);
    const commits = scale >= 0.5 && r.reason === "checkout_changed" && r.saved_head && r.observed_head
      ? ` (${r.saved_head.slice(0, 8)} -> ${r.observed_head.slice(0, 8)})` : "";
    head.push(scale < 0.3 ? `RECONCILE: ${because} [${id}]` : `RECONCILE: ${because}${commits}; inspect lodestar get ${id}${r.outcome_id ? ` and ${clip(r.outcome_id, 80)}` : ""}. Confirm before resaving a next step.`);
  }
  if (page.stepText) head.push(`NEXT: ${fit(page.stepText, 600 * scale)}${page.step?.id && fit(page.stepText, 600 * scale).endsWith("…") ? ` [all of it: lodestar look ${page.step.id}]` : ""}${page.step?.saved_in ? ` (saved in ${clipLeft(page.step.saved_in, Math.max(24, 160 * scale))})` : ""}`);
  else if (page.candidates.length) head.push("SAVED NEXT STEPS (take the one your assignment names; none is assigned here):",
    ...page.candidates.map(({ id, text, goal }) => `- ${goal ? `${clip(goal, 60 * scale)}: ` : ""}${clip(text ?? "read it in full", 140 * scale)} [${id}]`), ...(page.moreCandidates ? [`- ${page.moreCandidates} more: lodestar look work`] : []));
  // The step and what stands in its way come before any list, and no list can push them out.
  if (page.blocked.length) head.push("BLOCKED until someone clears it:", ...page.blocked.slice(0, blockers).map((item) => `- ${blockedLine(item, scale)}`),
    ...(page.blocked.length > blockers ? [`- ${page.blocked.length - blockers} more: lodestar look blocked`] : []));
  return head;
}
export function renderPage(page, tokens = 500) {
  // Long steps and blockers are shortened together before one of them is left out.
  const room = tokens - 12, sizes = [[1, 3], [0.6, 3], [0.4, 3], [0.3, 2], [0.2, 1], [0.1, 1], [0.05, 1], [0.02, 1]];
  const head = sizes.map(([scale, blockers]) => headOf(page, scale, blockers)).find((lines, index) => index === sizes.length - 1 || cost([...lines, FOOT].join("\n")) <= Math.max(room * 0.8, room - 35));
  const sections = page.sections.filter(({ lines, name }) => lines.length && !["blocked", "moved"].includes(name)).map((section) => ({ ...section, shown: 0 }));
  const also = () => { const hidden = sections.filter(({ shown }) => !shown); return hidden.length ? [`Also saved: ${hidden.map(({ name, lines }) => {
    const theirs = lines.filter((line) => line.includes("reported as the user's call")).length;
    return `${lines.length} ${name}${theirs ? ` (${theirs} the user's)` : ""}`; }).join(", ")}`] : []; };
  const text = () => [...head, ...sections.filter(({ shown }) => shown).flatMap((section) => {
    const rest = section.lines.length - section.shown;
    return [`${section.title}:`, ...section.lines.slice(0, section.shown).map((line) => `- ${line}`),
      ...(rest ? [`- ${rest} more: lodestar look ${section.name}`] : [])];
  }), ...also(), FOOT].join("\n");
  // Every list gets its newest line before any list gets a second one.
  for (let open = true; open;) {
    open = false;
    for (const section of sections) {
      if (section.shown === section.lines.length || section.full) continue;
      section.shown += 1;
      if (cost(text()) > room) { section.shown -= 1; section.full = true; } else open = true;
    }
  }
  return text();
}

export function emptyPage(page, twins, above = null) {
  const lines = [`Lodestar has nothing saved for this project yet (${page.project.checkout_root}).`];
  if (twins.length) {
    const [twin] = twins;
    lines.push(`It starts from the same first commit as "${twin.name}", saved at ${twin.root} (${twin.saved} saved items). `
      + `If it is the same project, ask the user, then run: lodestar same-project ${quoted(twin.root)}`);
  }
  if (above) lines.push(`Notes are saved for the folder above it, ${above}. To see them: lodestar brief --cwd ${quoted(above)}`);
  lines.push(`Save what the next session should know: ${SAVE_HELP}`);
  return lines.join("\n");
}
// Without git nothing says where a project begins, so a folder above is only mentioned.
export function findAbove(db, page) {
  if (page.state) return null;
  const here = normalizeMachinePath(page.project.checkout_root).toLowerCase();
  return db.prepare("SELECT json_extract(content_json,'$.value.root') AS root FROM records WHERE type='place'").all().map(({ root }) => root)
    .filter((root) => root && here.startsWith(`${root.toLowerCase().replace(/\/$/u, "")}/`)).sort((a, b) => b.length - a.length)[0] ?? null;
}
export const findTwins = (db, page) => page.state ? sameBeginnings(db, page.project.scope, rootCommit(page.project.checkout_root)) : [];

export function searchPage(page, words) {
  const named = page.sections.find(({ name }) => name === words.trim().toLowerCase());
  if (named?.lines.length) return [`${named.title}:`, ...named.lines.slice(0, 40).map((line) => `- ${line}`),
    ...(named.lines.length > 40 ? [`- ${named.lines.length - 40} more. Narrow it: lodestar look <words>`] : [])].join("\n");
  return page.sections.filter(({ name }) => ["tests", "problems"].includes(name)).flatMap(({ title, lines }) => lines.filter((line) => resembles(words, line) === "full").map((line) => `${title}: ${line}`));
}
export { SAVE_HELP };
