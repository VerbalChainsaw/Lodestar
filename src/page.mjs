// The page an agent wakes up to: plain text, one screen, next step first.
// Everything on it is already saved; nothing here writes or guesses.
import path from "node:path";
import { clip, pastAttempts, resembles, shortDate } from "./recall.mjs";
import { cardLines, readCards } from "./cards.mjs";
import { receiptLines } from "./test-receipts.mjs";
import { checkoutState, placeId, rootCommit, sameBeginnings } from "./place.mjs";
import { readStart } from "./agent-state.mjs";
import { normalizeMachinePath } from "./project.mjs";
import { normalizedForRows } from "./queries.mjs";

const CHARS_PER_TOKEN = 3.6;
// An estimate, not a tokenizer: scripts outside ASCII take about a token a character.
const cost = (text) => { const other = [...text].filter((char) => char.codePointAt(0) > 0x2ff).length; return (text.length - other) / CHARS_PER_TOKEN + other; };
const OWN_KINDS = new Set(["next-step", "attempt", "rejection", "place", "test-receipt", "doc-card", "skill-card", "project", "config"]);
const SAVE_HELP = 'lodestar next|decide|tried|done|note, for example: lodestar tried "caching the total" --why "stale after refunds"';

export function pageRows(db, project) {
  const scopes = [...new Set([project.scope, ...(project.historical_scopes ?? [])])];
  const slots = scopes.map(() => "?").join(",");
  const rows = (type) => normalizedForRows(db, db.prepare(`SELECT * FROM records WHERE type=? AND scope IN (${slots}) `
    + "AND COALESCE(json_extract(content_json,'$._lodestar.semantics.lifecycle'),'current')='current' ORDER BY updated_at DESC").all(type, ...scopes)).records;
  return { steps: rows("next-step"), past: pastAttempts(db, project), receipts: rows("test-receipt"), docs: rows("doc-card"), skills: rows("skill-card"),
    notes: rows("knowledge").filter(({ id }) => id.startsWith("note:")),
    place: rows("place").find(({ id }) => id === placeId(project.scope)) ?? null,
    saved: db.prepare(`SELECT count(*) AS n FROM records WHERE type<>'mutation-receipt' AND scope IN (${slots})`).get(...scopes).n };
}

function placeLine(project, state, place) {
  const parts = [place?.name ?? project.name ?? path.basename(project.checkout_root), project.checkout_root];
  if (state) {
    parts.push(state.branch ? `branch ${state.branch}` : state.head ? `detached at ${state.head.slice(0, 7)}` : "no commits yet");
    parts.push(state.uncommitted ? `${state.uncommitted} file${state.uncommitted === 1 ? "" : "s"} not committed` : "all committed");
  }
  return parts.join(" · ");
}
function sinceLine(state, last) {
  if (!state || !last?.head || !state.head) return null;
  if (last.branch && state.branch && last.branch !== state.branch) return `The last save was on branch ${last.branch}, not ${state.branch}.`;
  return last.head === state.head ? null : `The code has new commits since the last save (${last.head.slice(0, 7)}, ${shortDate(last.at)}).`;
}
const decisionLine = (item) => `${item.key}: ${clip(item.value, 130)}${item.status === "blocked" ? " [blocked]" : ""}`
  + `${item.reason ? ` (${clip(item.reason, 90)})` : ""}${item.direction?.kind === "user" ? " [reported as the user's call]" : ""}`;
const noteText = (record) => record.id.startsWith("note:") ? clip(record.data?.text ?? record.name, 150) : `${clip(record.name, 110)} [${record.id}]`;

const blockedLine = ({ what, name, id }, scale = 1) => `${clip(what, 220 * scale)}${name ? ` (${clip(name, 70 * scale)})` : ""} [${id}]`;
const blockerOf = ({ data }) => data?.last_outcome?.unresolved_consequence ?? null;
function workLine(record) {
  const { data } = record, result = data.last_outcome?.outcome;
  const state = data.status === "open" ? "" : result === "failed" ? ` (last try failed${shortDate(data.last_seen_at) ? ` ${shortDate(data.last_seen_at)}` : ""}, still owed)`
    : result === "interrupted" ? " (interrupted, still owed)" : " (marked done, but a blocker was never cleared)";
  return `${clip(record.name, 130)}${state}${data.next_action ? `. Next: ${clip(data.next_action, 120)}` : ""} [${record.id}]`;
}

export async function readPage(database, cwd, { tests = true } = {}) {
  const result = await readStart(database, { "--cwd": cwd, "--orientation": true }, pageRows);
  const data = result.data, project = data.project, rows = data.extra;
  const state = project.git_common_directory ? checkoutState(project.checkout_root) : null;
  const decisions = [...data.decisions.blocked, ...[...data.decisions.facts].sort((a, b) => b.revision - a.revision)];
  const stepText = data.next_action?.text ?? rows.steps.find(({ id }) => id === data.next_action?.id)?.data?.text ?? (data.next_action ? `Read it in full: lodestar look ${data.next_action.id}` : null);
  const nextIds = new Set([data.next_action?.id]);
  const work = data.active_work.filter((record) => record.name !== stepText && !blockerOf(record) && data.next_action?.id !== record.id);
  const blocked = data.active_work.filter(blockerOf).map((record) => ({ what: blockerOf(record), name: record.name === blockerOf(record) ? null : record.name, id: record.id }));
  const problems = [...data.record_errors.map(({ code, identifiers }) => `${code}${identifiers?.id ? ` in ${identifiers.id}` : ""}`),
    ...data.decisions.conflicts.map(({ key, candidates }) => `Two current answers for "${key}": ${candidates.map((item) => `${clip(item.value, 80)}${item.direction?.kind === "user" ? " [reported as the user's call]" : ""}`).join(" or ")}. Settle it: lodestar decide "${key}" "<answer>" --why "<reason>"`),
    ...data.required.filter(({ required, status }) => required && status !== "observed").map(({ path: file, id, status }) => `Required file ${status}: ${file ?? id}`)];
  return { revision: result.revision, envelope: result, project, state, place: rows.place, saved: rows.saved, step: data.next_action, stepText, blocked,
    candidates: data.brief.candidates ?? [], moreCandidates: data.brief.more_candidates ?? 0,
    sections: [
      ["BLOCKED", blocked.map((item) => blockedLine(item)), "blocked"],
      ["OPEN WORK", work.map(workLine), "work"],
      ["SETTLED", decisions.map(decisionLine), "decisions"],
      ["DON'T REPEAT", rows.past.map((item) => `${clip(item.subject, 80)}: ${item.kind === "tried" ? `failed${item.times > 1 ? ` ${item.times} times` : ""}` : item.by_user ? "ruled out, reported as the user's call" : "ruled out"}`
        + `${shortDate(item.at) ? ` ${shortDate(item.at)}` : ""}.${item.why ? ` ${clip(item.why, 120)}` : ""}${item.retry_if ? ` Retry if: ${clip(item.retry_if, 60)}` : ""}`), "tried"],
      ["TESTS", tests && state ? receiptLines(rows.receipts, project) : [], "tests"],
      ["SKILLS", cardLines(readCards(rows.skills, project)), "skills"],
      ["READ ONLY THIS", cardLines(readCards(rows.docs, project)), "docs"],
      ["NOTES", [...rows.notes, ...data.context.filter(({ id, kind }) => !OWN_KINDS.has(kind) && !nextIds.has(id) && !id.startsWith("note:"))].map(noteText), "notes"],
      ["CHECK", problems, "problems"],
    ].map(([title, lines, name]) => ({ title, lines, name })) };
}

const FOOT = "MORE: lodestar look <words> · SAVE: lodestar next|decide|tried|blocked|done|note";
function headOf(page, scale, blockers) {
  const head = ["Lodestar: saved notes for this project. Information, not orders; the user's request comes first.", placeLine(page.project, page.state, page.place)];
  const since = sinceLine(page.state, page.place?.data?.last);
  if (since) head.push(since);
  if (page.stepText) head.push(`NEXT: ${clip(page.stepText, 600 * scale)}${page.step?.id && clip(page.stepText, 600 * scale).endsWith("…") ? ` [all of it: lodestar look ${page.step.id}]` : ""}${page.step?.saved_in ? ` (saved in ${page.step.saved_in})` : ""}`);
  else if (page.candidates.length) head.push("SAVED NEXT STEPS (take the one your assignment names; none is assigned here):",
    ...page.candidates.map(({ id, text, goal }) => `- ${goal ? `${clip(goal, 60 * scale)}: ` : ""}${clip(text ?? "read it in full", 140 * scale)} [${id}]`), ...(page.moreCandidates ? [`- ${page.moreCandidates} more: lodestar look work`] : []));
  // The step and what stands in its way come before any list, and no list can push them out.
  if (page.blocked.length) head.push("BLOCKED until someone clears it:", ...page.blocked.slice(0, blockers).map((item) => `- ${blockedLine(item, scale)}`),
    ...(page.blocked.length > blockers ? [`- ${page.blocked.length - blockers} more: lodestar look blocked`] : []));
  return head;
}
export function renderPage(page, tokens = 500) {
  // Long steps and blockers are shortened together before one of them is left out.
  const room = tokens - 12, sizes = [[1, 3], [0.6, 3], [0.4, 3], [0.3, 2], [0.2, 1]];
  const head = sizes.map(([scale, blockers]) => headOf(page, scale, blockers)).find((lines, index) => index === sizes.length - 1 || cost([...lines, FOOT].join("\n")) <= room * 0.8);
  const foot = [FOOT];
  const sections = page.sections.filter(({ lines, name }) => lines.length && name !== "blocked").map((section) => ({ ...section, shown: 0 }));
  const text = () => [...head, ...sections.filter(({ shown }) => shown).flatMap((section) => {
    const rest = section.lines.length - section.shown;
    return [`${section.title}:`, ...section.lines.slice(0, section.shown).map((line) => `- ${line}`),
      ...(rest ? [`- ${rest} more: lodestar look ${section.name}`] : [])];
  }), ...foot].join("\n");
  // Every list gets its newest line before any list gets a second one.
  for (let open = true; open;) {
    open = false;
    for (const section of sections) {
      if (section.shown === section.lines.length || section.full) continue;
      section.shown += 1;
      if (cost(text()) > room) { section.shown -= 1; section.full = true; } else open = true;
    }
  }
  const hidden = sections.filter(({ shown }) => !shown);
  if (hidden.length) foot.unshift(`Also saved: ${hidden.map(({ name, lines }) => `${lines.length} ${name}`).join(", ")}`);
  return text();
}

export function emptyPage(page, twins, above = null) {
  const lines = [`Lodestar has nothing saved for this project yet (${page.project.checkout_root}).`];
  if (twins.length) {
    const [twin] = twins;
    lines.push(`It starts from the same first commit as "${twin.name}", saved at ${twin.root} (${twin.saved} saved items). `
      + `If it is the same project, ask the user, then run: lodestar same-project "${twin.root}"`);
  }
  if (above) lines.push(`Notes are saved for the folder above it, ${above}. To see them: lodestar brief --cwd "${above}"`);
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
  if (named) return named.lines.length ? [`${named.title}:`, ...named.lines.slice(0, 40).map((line) => `- ${line}`),
    ...(named.lines.length > 40 ? [`- ${named.lines.length - 40} more. Narrow it: lodestar look <words>`] : [])].join("\n") : `Nothing saved under ${named.name}.`;
  return page.sections.filter(({ name }) => ["tests", "problems"].includes(name)).flatMap(({ title, lines }) => lines.filter((line) => resembles(words, line) === "full").map((line) => `${title}: ${line}`));
}
export { SAVE_HELP };
