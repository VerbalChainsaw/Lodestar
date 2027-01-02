// The one-line commands. Each is a plain sentence in and a plain sentence out,
// written through the same guarded mutations, receipts and history as the full
// contract. `--json` returns the usual envelope for programs.
import { createHash, randomUUID } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, readdirSync, realpathSync, rmSync, statSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import path from "node:path";
import { setTimeout as pause } from "node:timers/promises";
import { withDatabase, operationResult } from "./agent-state.mjs";
import { decisionMutation, decisionProjection, normalizeDecisionKey } from "./decision.mjs";
import { admittedTransaction, initializeDatabase, openReadDatabase, openWriteDatabase, readMetadata } from "./database.mjs";
import { lodestarError } from "./errors.mjs";
import { EVERYDAY } from "./everyday-commands.mjs";
import { codeBasis, matchingOutcome, stepIssue } from "./step-freshness.mjs";
import { savedNextStep } from "./orientation.mjs";
import { emptyPage, findAbove, findTwins, readPage, renderPage, searchPage } from "./page.mjs";
import { checkoutState, placeId, rootCommit } from "./place.mjs";
import { askGit, normalizeMachinePath, resolveIdentity, resolveProject, resolveProjectScope, sameMachinePath, scope as scopeOf } from "./project.mjs";
import { resolveInputPath } from "./paths.mjs";
import { clip, describePast, keywords, quoted, recall, resembles, sameText, sameWork, settlesOn, shortDate } from "./recall.mjs";
import { getRecord, getRecordById, normalizeRecord, putRecord, writeBasis } from "./records.mjs";
import { currentRevision } from "./revisions.mjs";
import { SETTINGS, projectHome, readSettings, settingsPath, writeSetting } from "./settings.mjs";
import { sameRun, testCommand } from "./test-commands.mjs";
import { checkReceipts, codeState, describeReceipt, receiptKey, relativeFolder } from "./test-receipts.mjs";
import { readSection } from "./cards.mjs";
import { OWED_SQL, workMutation } from "./work.mjs";

function parse(command, args) {
  const { values, booleans, usage } = EVERYDAY[command], options = {}, words = [];
  const bad = (message) => lodestarError("invalid_input", message, { identifiers: { command }, action: `Use: ${usage}` });
  for (let index = 0, ended = false; index < args.length; index += 1) {
    const token = args[index];
    if (!ended && token === "--") { ended = true; continue; }
    if (ended || !token.startsWith("--")) { words.push(token); continue; }
    if (Object.hasOwn(options, token)) throw bad(`${token} was given twice.`);
    if (booleans.includes(token)) { options[token] = true; continue; }
    const equals = token.indexOf("="), named = equals > 0 ? token.slice(0, equals) : null;
    if (values.includes(named)) {
      if (Object.hasOwn(options, named)) throw bad(`${named} was given twice.`);
      options[named] = optionText(command, named, token.slice(equals + 1)); continue;
    }
    if (!values.includes(token)) throw lodestarError("unknown_option", `${command} has no option ${token}.`, { identifiers: { command, option: token }, action: `Use: ${usage}` });
    // `--why --cwd x` forgot the reason. Taking the next option as the text would save it in the wrong place.
    const following = args[index + 1]?.split("=")[0];
    if (following === undefined || values.includes(following) || booleans.includes(following)) throw lodestarError("missing_argument", `${token} needs a value.`, { identifiers: { command, option: token }, action: `Use: ${usage}` });
    options[token] = optionText(command, token, args[index += 1]);
  }
  return { options, words, text: words.join(" ").trim() };
}
// Text in one normal form. Folder and file names keep the exact form the disk uses.
const optionText = (command, name, value) => ["--cwd", "--path"].includes(name) ? value : need(value, `${name} needs some words.`, command);
const oneLine = (value) => value.replace(/\s+/gu, " ").trim();
function need(value, message, command) {
  if (typeof value === "string" && value.trim() && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value)) return value.trim().normalize("NFC");
  if (typeof value === "string" && value.trim()) throw lodestarError("invalid_input", "That text holds invisible control characters, such as terminal colors.", { action: "Send it again as plain text." });
  throw lodestarError("missing_argument", message, { identifiers: { command }, action: `Use: ${EVERYDAY[command].usage}` });
}
// Validate input that needs no saved records before reserving a new store.
// These are the same text requirements the actions use for an existing store;
// do not change the write transaction, retry, or state-dependent validation.
const requiredBody = {
  next: "Say what the next step is.",
  tried: "Say what was tried.",
  "rule-out": "Say what is ruled out.",
  blocked: "Say what stands in the way.",
  unblocked: "Give the id shown beside the blocker.",
  note: "Say what to remember.",
  forget: "Give the id shown in brackets, or the topic of a choice.",
  "same-project": "Name the folder the project was saved under.",
};
const body = (command, text) => need(text, requiredBody[command], command);
const triedWhy = (options) => need(options["--why"], options["--worked"]
  ? "Say what it achieved." : "Say what happened, so the reason survives.", "tried");
const ruledWhy = (options) => need(options["--why"], "Say why.", "rule-out");
const unblockedHow = (options) => need(options["--how"], "Say what cleared it.", "unblocked");
const decideWhy = (options) => need(options["--why"], "Say why, so the next session does not reopen it.", "decide");
function decisionWords(words) {
  let [key, ...rest] = words;
  if (!rest.length && /[:=]/u.test(key ?? "")) [key, rest] = [key.slice(0, key.search(/[:=]/u)), [key.slice(key.search(/[:=]/u) + 1)]];
  if (typeof key === "string" && /[^\s:=]/u.test(key)) key = key.replace(/[\s:=]+$/u, "");
  if (/^[:=]+$/u.test(rest[0] ?? "") && rest.length > 1) rest = rest.slice(1);
  return { key: normalizeDecisionKey(need(key, "Name the topic, then the choice.", "decide")), rest };
}
function cardWords(words) {
  const [type, given] = words;
  const name = type === "skill" && given ? oneLine(need(given, "Name the skill.", "card")) : given;
  if (!["doc", "skill"].includes(type) || !name) throw lodestarError("missing_argument", "Say doc and its path, or skill and its name.", { action: `Use: ${EVERYDAY.card.usage}` });
  return { type, name };
}
const cardAnswer = (type, options) => need(options[type === "doc" ? "--answers" : "--use-for"], type === "doc"
  ? "Say which questions it answers." : "Say what it is for.", "card");
function validateFirstSave(command, { text, words, options }) {
  if (Object.hasOwn(requiredBody, command) && !(command === "same-project" && options["--undo"])) body(command, text);
  if (command === "tried") triedWhy(options);
  if (command === "rule-out") ruledWhy(options);
  if (command === "unblocked") unblockedHow(options);
  if (command === "decide") {
    const { key, rest } = decisionWords(words);
    need(rest.join(" "), `Say what was chosen for "${key}".`, "decide");
    decideWhy(options);
  }
  if (command === "card") cardAnswer(cardWords(words).type, options);
  // An omitted done body may mean a saved next step; keep that inference in the transaction.
  if (command === "done" && text) need(text, "Say what was finished. No next step is saved that it could mean.", "done");
}
const short = (value, length = 8) => createHash("sha256").update(value).digest("hex").slice(0, length);
const slug = (value) => value.toLowerCase().split(/[^\p{L}\p{N}]+/u).filter((word) => word.length > 2).slice(0, 5).join("-").slice(0, 40) || "item";
const same = (a, b) => String(a ?? "").trim().toLowerCase() === String(b ?? "").trim().toLowerCase();
const folderOf = (options) => resolveInputPath(options["--cwd"] ?? process.cwd());
// Several sessions save at once. The core answers "busy" at once and changes nothing,
// so waiting a moment is always safe, and losing a one-line save never is.
async function patient(operation, wait = 5000) {
  for (const end = Date.now() + wait;;) {
    try { return await operation(); }
    catch (error) {
      if (!["database_busy", "database_conflict"].includes(error?.code) || error.identifiers?.committed === true || Date.now() > end) throw error;
      await pause(15 + Math.random() * 85);
    }
  }
}

function caller(options, env) {
  const found = resolveIdentity({ session: options["--session"], agent: options["--agent"], harness: options["--harness"] }, env);
  // Someone typing in a terminal has no agent session. Say that instead of inventing one.
  return found.actor ? found : { session: null, agent: found.agent === "agent" ? "terminal" : found.agent, harness: found.harness, actor: found.agent === "agent" ? "terminal" : found.agent };
}
// The caller's own request name in this project, kept with a digest of what was asked.
// The same name and words were saved already; the same name with other words is refused.
function savedBefore(db, name, tag, digest) {
  // Long receipts are stored compressed, so the row's plain name is read, never its content.
  const start = `Mutation receipt everyday:${tag}:`;
  const row = db.prepare("SELECT name FROM records WHERE type='mutation-receipt' AND name>=? AND name<? LIMIT 1").get(start, `${start}~`);
  if (!row) return false;
  if (row.name.startsWith(`${start}${digest}:`)) return true;
  throw lodestarError("request_conflict", `The request name ${name} was already used for a different save.`, { action: "Use a new name for a new save." });
}
function writer(db, project, identity, database, requestName = null, seen = {}) {
  const actor = { id: identity.actor, agent: identity.agent, harness: identity.harness, session: identity.session };
  const bindings = (project.binding_preconditions ?? []).map(({ target }) => target);
  const context = { database, project };
  const requestId = () => requestName ? `everyday:${requestName}:${randomUUID().slice(0, 8)}` : `everyday:${randomUUID()}`;
  const request = (targets, input) => ({ v: 5, request_id: requestId(),
    write_basis: writeBasis(db, { projectScope: project.scope, checkout: project.checkout_root, targets: [...targets, ...bindings] }), input });
  const exists = (id) => db.prepare("SELECT 1 FROM records WHERE id=?").get(id) !== undefined;
  const get = (id) => exists(id) ? normalizeRecord(getRecordById(db, id)) : null;
  const direction = (words) => words ? { kind: "user", attribution: "asserted", instruction: words, reference: `session ${identity.session ?? "terminal"}` } : undefined;
  return { db, project, identity, get, direction, seen,
    putProject(id, name, data, old, joined = []) {
      const links = joined ?? [];
      const record = { id, kind: "project", name, scope: old?.scope ?? "global", availability: "known", priority: old?.priority ?? 0, data,
        aliases: old?.aliases ?? [], links: [...(old?.links ?? []).filter(({ relationship }) => relationship !== "canonical-project" || (joined && !links.length)), ...links],
        sources: old?.sources ?? [], ...(old?.semantics ? { semantics: old.semantics } : {}) };
      const input = { mode: old ? "replace" : "create", record };
      const basis = (targets) => ({ v: 5, request_id: requestId(), write_basis: writeBasis(db, { projectScope: null, checkout: null, targets }), input });
      return putRecord(db, basis([id, ...links.map(({ to_id }) => to_id)].map((target) => ({ kind: "record", id: target }))), { ...context, actor });
    },
    put(id, kind, name, data, { role = "on_demand", lifecycle = "current" } = {}) {
      const record = { id, kind, name: clip(name, 200).normalize("NFC") || id, scope: project.scope, availability: "known", priority: 0, data, aliases: [], links: [], sources: [],
        semantics: { lifecycle, context_role: role, basis: "asserted", applicability: { project: project.scope, checkout: null } } };
      const old = get(id);
      if (old) Object.assign(record, { aliases: old.aliases, links: old.links, sources: old.sources, scope: old.scope });
      return putRecord(db, request([{ kind: "record", id }], { mode: old ? "replace" : "create", record }), { ...context, actor });
    },
    drop(key, reason, words) {
      return decisionMutation(db, project, identity, "drop", request([{ kind: "decision", scope: project.scope, key }],
        { key, status: "dead", reason, ...(words ? { direction: direction(words) } : {}) }), { ...context, actor });
    },
    decide(key, value, reason, words) {
      // Joined folders each kept their own answers. A new choice names the ones it settles.
      const heads = (project.historical_scopes ?? []).filter((scope) => scope !== project.scope).flatMap((scope) => {
        const head = decisionProjection(db, { ...project, scope, historical_scopes: [scope] }, key, { details: false }).heads[key];
        return head ? [head.event_id] : [];
      });
      const input = { key, value, reason, status: "accepted", ...(heads.length ? { resolved_heads: heads } : {}), ...(words ? { direction: direction(words) } : {}) };
      return decisionMutation(db, project, identity, "set", request([{ kind: "decision", scope: project.scope, key },
        ...heads.map((id) => ({ kind: "record", id }))], input), { ...context, actor });
    },
    work(action, { id, ...rest }) {
      if (rest.description) rest.description = oneLine(rest.description); // A report's text is one line, whatever was typed.
      return workMutation(db, project, identity, action, request([{ kind: "record", id }], action === "expire" ? rest : { id, ...rest }), { ...context, actor });
    } };
}
// What is saved to do next here. One that was taken off the page is not.
const currentStep = (save) => { const record = save.get(stepId(save.project)); return record && record.semantics?.lifecycle !== "historical" ? record.data : null; };
// Every step the project's folders still hold, and the one the page shows here: this
// folder's own, else the newest one saved in another folder.
const openSteps = (save) => {
  const slots = [...new Set([save.project.scope, ...(save.project.historical_scopes ?? [])])];
  return save.db.prepare(`SELECT id FROM records WHERE type='next-step' AND scope IN (${slots.map(() => "?").join(",")}) ORDER BY updated_at DESC`).all(...slots)
    .map(({ id }) => save.get(id)).filter((record) => record.semantics?.lifecycle !== "historical" && typeof record.data?.text === "string");
};
const shownHere = (save) => savedNextStep(openSteps(save), save.project.checkout_root);
const stepId = (project) => `next-step:${short(`${project.scope}\0${normalizeMachinePath(project.checkout_root)}`, 16)}`;

// Every save also notes where the code stood, so the next session can tell
// whether anything moved underneath the notes.
function savePlace(save) {
  const { project } = save, id = placeId(project.scope), old = save.get(id)?.data ?? {};
  const state = save.seen.state ?? null;
  const root = normalizeMachinePath(project.checkout_root);
  const last = state ? { ...state, checkout: root, at: new Date().toISOString() } : { checkout: root, at: new Date().toISOString() };
  const steady = old.last && ["branch", "head", "uncommitted", "checkout"].every((name) => (old.last[name] ?? null) === (last[name] ?? null));
  if (steady) return { state, saved: false };
  const home = project.git_common_directory && path.basename(project.git_common_directory) === ".git" ? normalizeMachinePath(path.dirname(project.git_common_directory)) : root;
  const name = old.name ?? (path.basename(home) || home);
  save.put(id, "place", name, { ...old, name,
    root: home, roots: [...new Set([home, ...(old.roots ?? [old.root])])].filter(Boolean).slice(0, 12),
    root_commit: old.root_commit ?? save.seen.root ?? null, last });
  return { state, saved: true };
}
function saveNext(save, text, id = stepId(save.project)) {
  const data = save.get(id)?.data, old = data?.text ?? null, at = new Date().toISOString();
  save.put(id, "next-step", text ? `Next: ${text}` : "No next step", { text, session: save.identity.session ?? null, checkout: text || !data?.checkout ? normalizeMachinePath(save.project.checkout_root) : data.checkout, at,
    ...(text ? { code_basis: codeBasis(save.project, save.seen.state) } : {}),
    earlier: [...(old && !sameText(old, text) ? [{ text: old, until: at }] : []), ...(data?.earlier ?? [])].slice(0, 5) }, { role: "orientation" });
  return old && !sameText(old, text) ? old : null;
}

const owed = (save) => {
  const slots = [...new Set([save.project.scope, ...(save.project.historical_scopes ?? [])])];
  return save.db.prepare(`SELECT id FROM records WHERE type='work' AND scope IN (${slots.map(() => "?").join(",")}) AND ${OWED_SQL} ORDER BY updated_at DESC`)
    .all(...slots).map(({ id }) => save.get(id));
};
const pastWork = (save) => {
  const slots = [...new Set([save.project.scope, ...(save.project.historical_scopes ?? [])])];
  return save.db.prepare(`SELECT id FROM records WHERE type='work' AND scope IN (${slots.map(() => "?").join(",")}) AND json_extract(content_json,'$.value.status')='closed' AND COALESCE(json_extract(content_json,'$.value.obligation'),'met')<>'open' `
    + "AND json_extract(content_json,'$.value.last_outcome.outcome') IN ('completed','verified') ORDER BY updated_at DESC LIMIT 200").all(...slots).map(({ id }) => save.get(id));
};
const observedRuns = (save) => checkReceipts(save.db.prepare("SELECT id FROM records WHERE type='test-receipt' AND scope=? ORDER BY updated_at DESC LIMIT 20")
  .all(save.project.scope).map(({ id }) => save.get(id)), save.seen.code?.fingerprint ?? null, save.project.checkout_root).filter(({ current, observed }) => current && observed);
// "did NOT run npm test" names the command too. Only the command itself, or the command
// and a plain "passed", points at a run that was seen.
const claimsPass = (evidence, command) => { const text = evidence.trim().replace(/\s+/gu, " ");
  return text.startsWith(command) && /^[\s:,-]*(?:passed|passes|pass|ok|green)?\.?$/iu.test(text.slice(command.length)); };
const topic = (key) => key.toLowerCase().replace(/[\s_-]+/gu, " ").trim();
const actions = {
  next(save, { text }) {
    const step = body("next", text);
    // A step of a folder that is gone, after a move or a removed worktree, has nobody left to finish it there.
    const lost = shownHere(save), gone = lost?.elsewhere && !existsSync(lost.elsewhere) ? saveNext(save, null, lost.record.id) : null;
    const old = saveNext(save, step) ?? (gone && !sameText(gone, step) ? gone : null);
    const finished = pastWork(save).find(({ name }) => sameText(name, step));
    return [`Next step saved.${old ? ` It replaced: ${clip(old, 120)}` : ""}`, ...(finished ? [`This was already finished ${shortDate(finished.data.last_seen_at ?? finished.updated_at)}: ${clip(finished.name, 120)} [${finished.id}]`] : []), ...warnings(save, step)];
  },
  decide(save, { options, words }) {
    let { key, rest } = decisionWords(words);
    const all = decisionProjection(save.db, save.project, null, { details: false }), known = [...all.facts, ...all.blocked, ...all.conflicts].map((item) => item.key);
    key = known.includes(key) ? key : known.find((item) => topic(item) === topic(key)) ?? key;
    const value = need(rest.join(" "), `Say what was chosen for "${key}".`, "decide");
    const why = decideWhy(options);
    const before = decisionProjection(save.db, save.project, key, { details: false });
    const old = [...before.facts, ...before.blocked][0], rivals = before.conflicts.flatMap(({ candidates }) => candidates);
    const theirs = options["--by-user"] ? null : rivals.find((item) => item.direction?.kind === "user" && !same(item.value, value));
    if (theirs) throw userOwned(`"${key}" is saved as the user's call: ${theirs.value}.`, theirs.direction.instruction ?? "not recorded");
    if (old?.direction?.kind === "user" && !options["--by-user"] && !same(old.value, value)) throw userOwned(`"${key}" is saved as the user's call: ${clip(old.value, 200)}.`, old.direction.instruction ?? "not recorded");
    // Someone else's answer is replaced only by a caller who has seen it.
    const seen = options["--instead-of"], elsewhere = old && !same(old.value, value) && (!save.identity.session || old.session !== save.identity.session);
    if (old && !same(old.value, value) && (seen === undefined ? elsewhere && !options["--by-user"] : !same(seen, old.value))) {
      throw lodestarError("already_settled", `"${key}" is already settled: ${clip(old.value, 200)}${old.reason ? ` (${clip(old.reason, 160)})` : ""}${shortDate(old.recorded_at) ? `, ${shortDate(old.recorded_at)}` : ""}.`,
        { identifiers: { key, current_event_id: old.event_id }, action: `Keep it, or change it knowingly: add --instead-of ${quoted(old.value)}` });
    }
    const result = save.decide(key, value, why, options["--by-user"]);
    if (!result.data.changed) return [`Already settled: ${key} = ${clip(value, 300)}. Nothing changed.`];
    const banned = options["--by-user"] ? recall(save.db, save.project, `${key}. ${value}`).filter((item) => item.by_user && item.match === "full") : [];
    return [`Settled: ${key} = ${clip(value, 300)}.`, ...rivals.filter((item) => !same(item.value, value)).map((item) => `It settles the other answer: ${clip(item.value, 140)}`),
      ...banned.map((item) => `"${clip(item.subject, 80)}" is still ruled out everywhere else. To lift that too: lodestar forget ${item.id} --by-user "<their words>"`), ...(old && old.value !== value ? [`It was: ${clip(old.value, 140)}${old.reason ? ` (${clip(old.reason, 140)})` : ""}`] : []), ...result.next ?? []];
  },
  tried(save, { text, options }) {
    const what = body("tried", text);
    const why = triedWhy(options);
    const id = `attempt:${short(`${save.project.scope}\0${what.toLowerCase().replace(/\s+/gu, " ").replace(/[.!]+$/u, "")}`)}:${slug(what)}`;
    const old = save.get(id)?.data, times = options["--worked"] ? old?.times ?? 0 : (old?.times ?? 0) + 1;
    save.put(id, "attempt", what, { subject: old?.subject ?? what, result: options["--worked"] ? "worked" : "failed", reason: why, times,
      retry_if: options["--retry-if"] ?? old?.retry_if ?? null, at: new Date().toISOString(),
      earlier: [...(old?.reason && old.reason !== why ? [{ reason: old.reason, result: old.result, at: old.at }] : []), ...(old?.earlier ?? [])].slice(0, 5) });
    if (options["--worked"]) return [`Saved: "${clip(what, 100)}" worked.${old?.result === "failed" ? " It is off the don't-repeat list." : ""}`,
      ...recall(save.db, save.project, what, { limit: 2 }).filter((item) => item.id.startsWith("attempt:") && sameWork(item.subject, what))
        .map((item) => `Still on the don't-repeat list: "${clip(item.subject, 100)}". If this settles it: lodestar forget ${item.id}`)];
    return [`Saved: "${clip(what, 100)}" failed${times > 1 ? `. That is ${times} times now; last time: ${clip(old.reason, 140)}` : ". Later sessions will see it"}${times > 1 ? "" : "."}`];
  },
  "rule-out"(save, { text, options }) {
    const what = body("rule-out", text), why = ruledWhy(options);
    const id = `rejection:${short(`${save.project.scope}\0${what.toLowerCase()}`)}:${slug(what)}`;
    const old = save.get(id)?.data;
    if (old?.direction && save.get(id).semantics?.lifecycle !== "historical" && !options["--by-user"]) throw userOwned(`"${what}" is saved as ruled out by the user.`, old.direction.instruction);
    save.put(id, "rejection", what, { subject: what, reason: why, at: new Date().toISOString(), ...(options["--by-user"] ? { direction: save.direction(options["--by-user"]) } : {}) });
    const settled = decisionProjection(save.db, save.project, null, { details: false });
    return [`Ruled out: ${what}.${options["--by-user"] ? " Saved as the user's call, in the words you gave." : ""}`,
      ...[...settled.facts, ...settled.blocked].filter(({ key, value }) => settlesOn(what, key, String(value))).slice(0, 3)
        .map(({ key, value }) => `"${clip(key, 60)}" is still settled as: ${clip(value, 100)}. Change it: lodestar decide ${quoted(key)} "<new choice>" --why "<reason>" --instead-of ${quoted(value)}`)];
  },
  blocked(save, { text, options }) {
    const what = body("blocked", text), step = currentStep(save)?.text ?? null;
    const open = owed(save), own = open.filter(({ data }) => data.session === save.identity.session);
    let id = options["--work"] ?? (own.length === 1 ? own[0].id : open.length === 1 && !step ? open[0].id : null);
    const repeat = options["--work"] ? null : open.find(({ data }) => sameText(data.last_outcome?.unresolved_consequence, what));
    if (repeat) return [`Already saved as a blocker. It stays on the page until: lodestar unblocked ${repeat.id} --how "<what cleared it>"`];
    // One piece of work keeps one blocker. A second one gets its own line, so neither can push the other out.
    const standing = id ? save.get(id)?.data?.last_outcome?.unresolved_consequence : null;
    if (standing && !sameText(standing, what)) {
      id = `work:${short(`${save.project.scope}\0${what}\0${Date.now()}`)}:${slug(what)}`;
      save.work("start", { id, description: what });
    } else if (!id) {
      const named = open.find(({ name, data }) => step && same(name, step) && !data.last_outcome?.unresolved_consequence);
      id = named?.id ?? `work:${short(`${save.project.scope}\0${what}\0${Date.now()}`)}:${slug(what)}`;
      if (!named) save.work("start", { id, description: step && !open.some(({ name }) => same(name, step)) ? step : what });
    }
    if (save.get(id)?.kind !== "work") throw lodestarError("work_not_found", `There is no work called ${id}.`, { action: "Use an id that lodestar brief shows." });
    save.work("report", { id, action_id: randomUUID(), outcome: "attempted", description: what, unresolved_consequence: what });
    return [`Blocked: ${clip(what, 160)}. It stays on the page until: lodestar unblocked ${id} --how "<what cleared it>"`];
  },
  unblocked(save, { text, options }) {
    const id = body("unblocked", text), how = unblockedHow(options);
    const record = save.get(id), was = record?.data?.last_outcome?.unresolved_consequence;
    if (!was) throw lodestarError("work_not_found", `${id} has no blocker.`, { action: "lodestar look blocked shows what is blocked." });
    const finished = ["completed", "verified"].includes(record.data.last_outcome.outcome) || sameText(record.name, was); // A line that only ever named the blocker is over with it.
    save.work("report", { id, action_id: randomUUID(), outcome: finished ? "completed" : "attempted", description: how, unresolved_consequence: null });
    return [`Cleared: ${clip(was, 160)}`];
  },
  done(save, { text, options }) {
    const shown = shownHere(save), saved = shown?.record.data ?? null, step = saved?.text ?? null;
    if (!text && !options["--work"] && shown && stepIssue(shown.record, codeBasis(save.project, save.seen.state), save.project, matchingOutcome(save.db, save.project, shown.record))) {
      throw lodestarError("next_step_changed", "The saved step needs reconciliation. Nothing was marked done.", { action: 'Name the actual outcome: lodestar done "<what finished>", or verify and resave the current step.' });
    }
    // Without words it means the step this session was shown. Another session may have put a new one there since.
    if (!text && !options["--work"] && step && saved.session && saved.session !== save.identity.session && save.seen.shown !== stepMark(step)) {
      throw lodestarError("next_step_changed", `The saved next step is another session's, and this session was not shown it: ${clip(step, 200)}`, { action: 'Say what you finished: lodestar done "<what>"' });
    }
    const named = options["--work"] ? save.get(need(options["--work"], "Name the work.", "done")) : null;
    if (options["--work"] && named?.kind !== "work") throw lodestarError("work_not_found", `There is no work called ${options["--work"]}.`, { action: "Use an id that lodestar brief shows. Nothing was saved." });
    const what = need(text || named?.name || step, "Say what was finished. No next step is saved that it could mean.", "done");
    const open = owed(save);
    const work = options["--work"] ? need(options["--work"], "Name the work.", "done")
      : open.find(({ name }) => sameText(name, what))?.id ?? null;
    const near = work ? null : open.find(({ name }) => sameWork(name, what));
    const evidence = options["--evidence"] ? [{ description: options["--evidence"] }] : [];
    const run = options["--evidence"] ? observedRuns(save).find(({ command, folder }) => folder === relativeFolder(save.project.checkout_root, folderOf(options)) && claimsPass(options["--evidence"], command)) : null;
    if (run?.result === "failed") throw lodestarError("evidence_contradicted", `Lodestar saw "${clip(run.command, 100)}" fail on exactly this code, so that is no proof.`, { identifiers: { receipt: run.id }, action: "Run it again, or give the proof you do have. Nothing was saved." });
    const proof = run && run.counted !== false ? run : null;
    // Proof in other words that names a run seen to fail is kept, with that said beside it.
    const contradicted = proof || !options["--evidence"] ? null : observedRuns(save).find(({ command, result }) => result === "failed" && options["--evidence"].includes(command));
    if (proof) evidence.push({ description: `${proof.command} passed, and nothing git can see had changed since`, receipt: proof.id, observed_by: "host" });
    const target = work ?? `work:${short(`${save.project.scope}\0${what}\0${Date.now()}`)}:${slug(what)}`;
    if (!work) save.work("start", { id: target, description: what });
    save.work("done", { id: target, action_id: randomUUID(), outcome: proof ? "verified" : "completed", description: what, evidence });
    // A finished step leaves every folder it was saved in, or the page would offer it again.
    const over = openSteps(save).filter(({ data }) => sameText(data.text, what)), finished = over.length > 0;
    for (const { id } of over) saveNext(save, null, id);
    const replaced = options["--next"] ? saveNext(save, options["--next"]) : null, now = shownHere(save);
    const still = save.get(target).data.last_outcome?.unresolved_consequence;
    return [`Done: ${clip(what, 140)}.${work ? ` Closed ${work}.` : ""}`,
      ...(options["--evidence"] ? [proof ? `Lodestar saw "${clip(proof.command, 80)}" pass, and nothing git can see has changed since.` : "The proof is saved as your report. Lodestar did not see it itself."] : []),
      ...(contradicted ? [`But Lodestar saw "${clip(contradicted.command, 80)}" fail on exactly this code${shortDate(contradicted.at) ? ` (${shortDate(contradicted.at)})` : ""}. Run it again before you rely on this.`] : []),
      ...(still ? [`Its blocker was never cleared: ${clip(still, 140)}. If it is settled: lodestar unblocked ${target} --how "<what cleared it>"`] : []),
      ...(near ? [`Still owed: ${clip(near.name, 120)}. If that is what you finished: lodestar done --work ${near.id}`] : []),
      options["--next"] ? `Next: ${clip(options["--next"], 140)}${replaced ? `. It replaced a step you did not name: ${clip(replaced, 140)}` : ""}` : now
        ? `${finished ? "That was the saved next step. The page now shows" : "The next step is still"}: ${clip(now.record.data.text, 140)}${now.elsewhere ? ` (saved in ${clip(now.elsewhere, 120)})` : ""}${sameWork(now.record.data.text, what) ? ". If this finished it, run: lodestar done" : ""}`
        : finished ? 'That was the saved next step, so none is saved now. Add one: lodestar next "<step>"' : 'No next step is saved. Add one: lodestar next "<step>"'];
  },
  note(save, { text }) {
    const what = body("note", text);
    save.put(`note:${short(`${save.project.scope}\0${what.toLowerCase()}`)}:${slug(what)}`, "knowledge", what, { text: what, at: new Date().toISOString() });
    return ["Noted."];
  },
  card(save, { words, options }) {
    const { type, name } = cardWords(words), root = save.project.checkout_root, here = folderOf(options);
    const file = type === "doc" ? name : options["--path"] ?? null, full = file ? resolveInputPath(file, { cwd: here }) : null;
    const text = cardAnswer(type, options);
    const heading = options["--section"] ?? null, found = full ? readSection(full, heading) : null;
    if (full && !found) throw lodestarError("invalid_path", `There is no readable file at ${full}.`, { identifiers: { path: full } });
    if (found?.missing_section) throw lodestarError("invalid_input", `${file} has no heading "${heading}".`, { identifiers: { path: full }, action: "Copy the heading exactly as it is in the file." });
    const relative = full ? path.relative(root, full) : null, inside = relative && !relative.startsWith("..") && !path.isAbsolute(relative);
    const saved = full ? (inside ? relative.split(path.sep).join("/") : normalizeMachinePath(full)) : null;
    const at = new Date().toISOString();
    save.put(`${type}-card:${short(`${save.project.scope}\0${type === "doc" ? `${saved}\0${(heading ?? "").toLowerCase()}` : name.toLowerCase()}`)}:${slug(type === "doc" ? path.basename(saved) : name)}`,
      `${type}-card`, name, type === "doc" ? { path: saved, section: heading, answers: text, sha256: found.sha256, at }
        : { skill: name, use_for: text, path: saved, section: heading, sha256: found?.sha256 ?? null, at });
    return [`Card saved for ${type === "doc" ? saved : name}${heading ? `, lines ${found.from}-${found.to}` : ""}.`];
  },
  forget(save, { text, options }) {
    const given = body("forget", text);
    let record;
    try { record = getRecord(save.db, given); }
    catch (error) {
      const { facts, blocked } = decisionProjection(save.db, save.project, null, { details: false }), wanted = topic(given.replace(/[\s:=]+$/u, ""));
      const choice = /not_found/u.test(error.code ?? "") ? [...facts, ...blocked].find((item) => topic(item.key) === wanted) : null;
      if (!choice) throw /not_found/u.test(error.code ?? "") ? lodestarError("record_not_found", `Nothing saved here is called ${clip(given, 120)}.`, { action: "Use the id shown in brackets, or the topic exactly as the page shows it. lodestar look <words> finds it." }) : error;
      if (choice.direction?.kind === "user" && !options["--by-user"]) throw userOwned(`"${choice.key}" is saved as the user's call: ${clip(choice.value, 200)}.`, choice.direction.instruction ?? "not recorded");
      save.drop(choice.key, "Taken off the page", options["--by-user"]);
      return [`Taken off the page: ${clip(choice.key, 60)}: ${clip(choice.value, 140)}. Its history stays.`];
    }
    const old = normalizeRecord(record);
    if (old.kind === "work") {
      save.work("expire", { id: old.id, targets: [old.id], reason: "Taken off the page" });
      return [`No longer owed: ${clip(old.name, 120)}. Its history stays.`];
    }
    if (["decision-event", "work-event", "mutation-receipt", "project", "place"].includes(old.kind)) throw lodestarError("invalid_input", `${old.id} is a ${old.kind}, which forget does not touch.`, {
      action: "Use lodestar decide to change a choice." });
    if (old.data?.direction?.kind === "user" && !options["--by-user"]) throw userOwned(`${old.id} was saved on the user's word.`, old.data.direction.instruction);
    save.put(old.id, old.kind, old.name, { ...old.data, ...(options["--by-user"] ? { lifted: save.direction(options["--by-user"]) } : {}) }, { lifecycle: "historical" });
    return [`Taken off the page: ${clip(old.name, 120)}`];
  },
  checkpoint(save) {
    return [savePlace(save).saved ? "Saved where the code stands." : "Nothing moved since the last save."];
  },
};
const userOwned = (message, instruction) => Object.assign(lodestarError("direction_required", `${message} Their words: ${clip(instruction, 200)}`, {
  action: 'Ask them first. If they agree, add --by-user "<their words>".' }), { told: true });
const warnings = (save, text) => recall(save.db, save.project, text, { limit: 2 }).filter(({ match }) => match === "full").map(describePast);

async function write(command, parsed, database, env) {
  const identity = caller(parsed.options, env), folder = folderOf(parsed.options);
  let created = false;
  return patient(async () => {
    // Git is asked before the store is locked, so a slow checkout never holds up another session.
    const found = askGit(folder);
    if (!existsSync(database) || statSync(database).size === 0) {
      validateFirstSave(command, parsed);
      created = (await initializeDatabase(database)).created || created;
    }
    const { project: here, place, known } = await withDatabase(openReadDatabase, database, (db) => {
      const project = resolveProject(db, folder, found), id = placeId(project.scope);
      const row = db.prepare("SELECT json_extract(content_json,'$.value.root_commit') AS commit_id FROM records WHERE id=?").get(id);
      return { project, place: row?.commit_id ?? null, known: Boolean(row) };
    }, { read: true });
    const inGit = Boolean(here.git_common_directory), state = inGit ? checkoutState(here.checkout_root) : null;
    const seen = { state, root: !place && state?.head ? rootCommit(here.checkout_root) : null,
      code: inGit && (command === "tests" || parsed.options["--evidence"]) ? codeState(here.checkout_root) : null,
      shown: command === "done" && !parsed.text ? shownStep(database, identity.session, here.checkout_root) : null };
    if (parsed.before) {
      const why = movedMeanwhile(parsed.before, seen.code), file = whyFile(database, folder, parsed.command);
      if (why) { keepFile(file, JSON.stringify({ at: new Date().toISOString(), why })); return answer(""); }
      rmSync(file, { force: true });
    }
    const above = !known && !inGit && command !== "same-project" ? await withDatabase(openReadDatabase, database, (db) => findAbove(db, { project: here }), { read: true }) : null;
    return withDatabase(openWriteDatabase, database, (db) => admittedTransaction(db, () => {
      const project = resolveProject(db, folder, found), { "--request-id": name, "--cwd": _, ...asked } = parsed.options;
      const tag = name ? short(`${project.scope}\0${name}`, 16) : null, digest = short(JSON.stringify([command, parsed.words, asked, normalizeMachinePath(project.checkout_root)]), 12);
      const save = writer(db, project, identity, database, name ? `${tag}:${digest}` : null, seen);
      if (name && savedBefore(db, name, tag, digest)) return answer("Already saved. Nothing was saved twice.", { replayed: true }, { revision: currentRevision(db), scope: scopeOf(project, identity) });
      let lines;
      try { lines = actions[command](save, parsed); }
      catch (error) {
        if (error.code !== "direction_required" || command !== "decide" || error.told) throw error;
        const old = decisionProjection(db, project, parsed.words[0], { details: false }), kept = [...old.facts, ...old.blocked][0];
        throw userOwned(`"${parsed.words[0]}" is saved as the user's call: ${kept?.value ?? ""}.`, kept?.direction?.instruction ?? "not recorded");
      }
      if (command === "same-project") savePlace(writer(db, resolveProject(db, folder, found), identity, database, null, seen));
      else if (command !== "checkpoint") savePlace(save);
      if (above) lines.push(`This folder now has its own notes. The ones saved for the folder above it, ${clip(above, 160)}, are not used here.`);
      const metadata = readMetadata(db);
      return { ...operationResult({ message: lines.join("\n"), ...(created ? { created: database } : {}) }, { revision: currentRevision(db), scope: scopeOf(project, identity),
        database_instance_id: metadata.database_instance_id, database_epoch: metadata.database_epoch }), text: [...lines, ...(created ? [`Started a new Lodestar store at ${database}`] : [])].join("\n") };
    }));
  });
}
const answer = (text, data = {}, extra = {}) => ({ ...operationResult({ message: text, ...data }, extra), text });

const inUse = async (database, folder) => existsSync(database) && await patient(() => withDatabase(openReadDatabase, database, (db) =>
  db.prepare("SELECT 1 FROM records WHERE id=?").get(placeId(resolveProject(db, folder).scope)) !== undefined, { read: true }));
const SUMMARIZE = "Keep in the summary: choices made and why, what was tried and failed, and the exact next step. "
  + "Anything not saved yet belongs in Lodestar afterwards: lodestar next|decide|tried|done.";
// A host calls this just before it summarizes. A project that never saved anything stays untouched.
async function checkpoint(parsed, database, env) {
  const folder = folderOf(parsed.options), event = parsed.options["--for-session"] ?? null;
  if (event && readSettings(database, folder, env).start === "off") return answer("");
  try {
    if (!await inUse(database, folder)) return answer(event ? "" : "Nothing is saved for this project yet, so there is nothing to mark.");
    const result = await write("checkpoint", parsed, database, env);
    return event ? { ...result, text: SUMMARIZE } : result;
  } catch (error) {
    if (event && error?.code === "database_busy") return answer(SUMMARIZE); // The advice matters more than the bookmark.
    throw error;
  }
}
const COMPACTED = "The conversation was just summarized. These notes were saved outside it.";
async function brief({ options }, database, env) {
  const folder = folderOf(options), event = options["--for-session"] ?? null;
  const settings = readSettings(database, folder, env);
  if (event && settings.start === "off") return answer("", { start: "off", user_message: null });
  if (event && settings.start === "remind") return answer("Lodestar is set to remind only, so this project's saved notes are not loaded. To load them: lodestar brief", { start: "remind", user_message: null });
  try {
    if (!existsSync(database) || statSync(database).size === 0) return answer(`Lodestar has nothing saved yet. Save what the next session should know: lodestar next|decide|tried|done|note "<text>"`, { start: "empty", user_message: null });
    const page = await patient(() => readPage(database, folder, { tests: settings.tests === "on" }));
    if (!page.saved) {
      const { twins, above } = await withDatabase(openReadDatabase, database, (db) => ({ twins: findTwins(db, page), above: findAbove(db, page) }), { read: true });
      return answer(emptyPage(page, twins, above), { start: "empty", user_message: null }, { revision: page.revision, scope: page.envelope.scope });
    }
    noteShown(database, caller(options, env).session, page.project.checkout_root, page.stepText);
    const text = [...(event === "compact" ? [COMPACTED] : []), ...(settings.problem ? [settings.problem] : []), renderPage(page, settings.page)].join("\n");
    return answer(text, { start: "loaded", user_message: null }, { revision: page.revision, scope: page.envelope.scope });
  } catch (error) {
    if (!event) throw error;
    const cause = clip(error?.message ?? "unknown problem", 200);
    return answer(`Lodestar could not load this project's notes: ${cause} Work can go on without them. To see the details: lodestar brief`,
      { start: "failed", code: error?.code ?? null, user_message: `Lodestar did not load here: ${cause}` });
  }
}
async function look({ options, text, words }, database) {
  const folder = folderOf(options);
  const page = await patient(() => readPage(database, folder));
  if (!text) return answer(renderPage(page, 2000), {}, { revision: page.revision, scope: page.envelope.scope });
  if (words.length === 1) {
    const record = await withDatabase(openReadDatabase, database, (db) => {
      try { return normalizeRecord(getRecord(db, text)); } catch (error) { if (/not_found/u.test(error.code)) return null; throw error; }
    }, { read: true });
    if (record) return answer(`${record.name} [${record.id}]\nsaved ${shortDate(record.updated_at)}, ${record.kind}\n${JSON.stringify(record.data, null, 1)}`, { record });
  }
  const listed = searchPage(page, text);
  if (typeof listed === "string") return answer(listed); // The name of a section that holds something.
  const lines = await patient(() => withDatabase(openReadDatabase, database, (db) => searchAll(db, page.project, text), { read: true }));
  lines.push(...listed.filter((line) => !lines.includes(line)));
  return answer(lines.length ? [...lines.slice(0, 25), ...(lines.length > 25 ? [`${lines.length - 25} more. Add a word to narrow it.`] : [])].join("\n")
    : `Nothing saved for this project matches "${text}". That only means nobody wrote it down in those words.`, { matches: lines.length });
}
const LABELS = { work: "WORK", rejection: "RULED OUT", "doc-card": "READ", "skill-card": "SKILL", "next-step": "NEXT STEP" };
// Searches everything the project saved, in full, not the shortened lines of the page.
function searchAll(db, project, text) {
  const scopes = [...new Set([project.scope, ...(project.historical_scopes ?? [])])], wanted = [...keywords(text)], phrase = text.toLowerCase();
  const hit = (value) => value.toLowerCase().includes(phrase) || resembles(text, value) === "full";
  const { facts, blocked, conflicts, dead } = decisionProjection(db, project, null, { details: false });
  const lines = [...blocked, ...facts].filter((item) => hit(`${item.key} ${item.value} ${item.reason ?? ""}`)).map((item) => `SETTLED: ${item.key}: ${clip(item.value, 200)}${item.reason ? ` (${clip(item.reason, 200)})` : ""}`);
  for (const { key, candidates } of conflicts) if (hit(`${key} ${candidates.map(({ value }) => value).join(" ")}`)) lines.push(`NOT SETTLED: ${key}: ${candidates.map(({ value }) => clip(value, 100)).join(" or ")}`);
  lines.push(...dead.filter((item) => hit(`${item.key} ${item.value} ${item.reason ?? ""} ${item.replacement_reason ?? ""}`))
    .map((item) => `DROPPED: ${item.key}: ${clip(item.value, 120)}${item.replacement ? `, replaced by ${clip(item.replacement, 100)}` : ""}${item.replacement_reason ? ` (${clip(item.replacement_reason, 120)})` : ""}`));
  // The database only narrows by the start of each word; the words themselves are compared here.
  const roots = wanted.filter((word) => /^[a-z0-9]+$/u.test(word)).map((word) => word.replace(/y$/u, ""));
  const rows = db.prepare(`SELECT id,type,name,updated_at,content_json FROM records WHERE scope IN (${scopes.map(() => "?").join(",")}) `
    + "AND type NOT IN ('mutation-receipt','decision-event','work-event','place','startup-snapshot','migration-source','handoff-packet','test-receipt','project') "
    + "AND COALESCE(json_extract(content_json,'$._lodestar.semantics.lifecycle'),'current') NOT IN ('historical','superseded') "
    + roots.map(() => "AND instr(lower(name || ' ' || content_json), ?) > 0 ").join("") + "ORDER BY updated_at DESC").all(...scopes, ...roots);
  for (const row of rows) {
    const data = JSON.parse(row.content_json).value ?? {}, words = [];
    (function collect(value) { if (typeof value === "string") words.push(value); else if (value && typeof value === "object") Object.values(value).forEach(collect); })(data);
    if (!hit([row.name, ...words].join(" "))) continue;
    if (row.type === "next-step") {
      if (data.text && hit(data.text)) lines.push(`NEXT STEP: ${clip(data.text, 300)}`);
      lines.push(...(data.earlier ?? []).filter((item) => hit(item.text)).map((item) => `EARLIER NEXT STEP, replaced ${shortDate(item.until)}: ${clip(item.text, 300)}`));
      continue;
    }
    const closed = row.type === "work" && data.status === "closed" && data.obligation !== "open" && ["completed", "verified"].includes(data.last_outcome?.outcome);
    const label = closed ? `DONE ${shortDate(data.last_outcome.observed_at ?? data.last_seen_at ?? row.updated_at)}` : row.type === "attempt" ? data.result === "worked" ? "WORKED" : "FAILED" : row.id.startsWith("note:") ? "NOTE" : LABELS[row.type] ?? row.type.toUpperCase();
    const detail = data.text ? "" : [data.reason, data.answers ?? data.use_for, data.last_outcome?.unresolved_consequence, ...(closed ? (data.last_outcome.evidence ?? []).map((item) => item?.description ?? item) : [data.next_action])].filter((value) => typeof value === "string" && value !== row.name).map((value) => clip(value, 200)).join(" · ");
    lines.push(`${label}: ${clip(data.text ?? row.name, 300)}${detail ? ` (${detail})` : ""} [${row.id}]`);
  }
  return lines;
}
async function settings({ words, options }, database, env) {
  const folder = folderOf(options), [name, value] = words;
  if (name && value === undefined) throw lodestarError("missing_argument", "Give the setting and its value.", { action: `Use: ${EVERYDAY.settings.usage}` });
  if (name) {
    await writeSetting(database, name, value, options["--here"] ? projectHome(folder) ?? folder : null);
    const now = readSettings(database, folder, {});
    return answer(`${name} is now ${now[name]}${options["--here"] ? " for this project" : now.project_only.includes(name) ? " here, because this project has its own setting" : " everywhere"}.`, { settings: now });
  }
  const now = readSettings(database, folder, env);
  return answer([...(now.problem ? [now.problem] : []), ...Object.entries(SETTINGS).map(([key, { help }]) => `${key} = ${now[key]}${now.project_only.includes(key) ? " (this project)" : ""}   ${help}`),
    `Change one: lodestar settings start remind   Add --here for this project only. Saved in ${settingsPath(database)}`].join("\n"), { settings: now });
}
async function tests({ words, options }, database, env) {
  const folder = folderOf(options);
  const [action, ...rest] = ["check", "record", "begin"].includes(words[0]) ? words : ["check", ...words];
  const command = sameRun(rest.join(" ").replace(/\s+/gu, " ")), run = options["--run"] ?? null;
  if (action === "begin" || (action === "record" && options["--noted"])) {
    // A host notes runs by itself only where the project already uses Lodestar, and only
    // when the code was the same before the run and after it.
    if (!run || !testCommand(command) || readSettings(database, folder, env).tests !== "on" || !await inUse(database, folder)) return answer("");
    const file = path.join(RUNS, short(`${database}\0${run}\0${command}`, 32));
    if (action === "begin") { const code = await codeOf(database, folder); if (code) keepFile(file, JSON.stringify(code)); return answer(""); }
    let before = null;
    try { before = JSON.parse(readFileSync(file, "utf8")); rmSync(file, { force: true }); } catch { return answer(""); }
    return write("tests", { options, words, command, result: options["--result"], before }, database, env);
  }
  if (action === "record") {
    const result = options["--result"];
    if (!command || !["passed", "failed"].includes(result)) throw lodestarError("missing_argument", "Give the test command and --result passed or failed.", { action: 'Use: lodestar tests record "<command>" --result passed' });
    return write("tests", { options, words, command, result }, database, env);
  }
  if (!existsSync(database)) return answer("No test runs are saved.");
  const { records, root } = await patient(() => withDatabase(openReadDatabase, database, (db) => {
    const project = resolveProject(db, folder), at = relativeFolder(project.checkout_root, folder);
    const rows = db.prepare("SELECT id FROM records WHERE type='test-receipt' AND scope=? ORDER BY updated_at DESC LIMIT 200").all(project.scope).map(({ id }) => normalizeRecord(getRecordById(db, id)));
    return { root: project.checkout_root, records: command ? rows.filter(({ data }) => data.command === command && data.folder === at) : rows.slice(0, 20) };
  }, { read: true }));
  // Why the last run seen here could not be kept, unless a later one was.
  let dropped = null;
  if (command) try { dropped = JSON.parse(readFileSync(whyFile(database, folder, command), "utf8")); } catch { /* None was dropped. */ }
  const lost = dropped && !records.some(({ data }) => data.at > dropped.at && (!data.checkout || sameMachinePath(data.checkout, root))) ? [`Its last run (${shortDate(dropped.at)}) could not be kept: ${dropped.why}`] : [];
  if (!records.length) return answer([command ? `No saved run of "${command}" in this folder.` : "No test runs are saved.", ...lost].join("\n"), { receipts: [] });
  const items = checkReceipts(records, codeState(root)?.fingerprint ?? null, root).sort((a, b) => Number(b.current) - Number(a.current) || Number(b.here) - Number(a.here) || Number(b.twin) - Number(a.twin));
  return answer([...(command ? items.slice(0, 1) : items).map(describeReceipt), ...lost, "Only files git can see are compared. Ignored files, installed packages and services are not."].join("\n"), { receipts: items });
}
const codeOf = async (database, folder) => {
  const project = await patient(() => withDatabase(openReadDatabase, database, (db) => resolveProject(db, folder), { read: true }));
  return project.git_common_directory ? codeState(project.checkout_root) : null;
};
// A pass belongs to the code only if nothing was written while it ran. Comparing the code
// before and after is not enough: another session can swap it and put it back.
function movedMeanwhile(before, code) {
  if (!code) return "git could not say which code this is.";
  const name = clip(code.newest.name ?? "a file", 120);
  if (before.fingerprint === code.fingerprint) return code.newest.at > before.newest.at ? `${name} was written while it ran, so the run may have used other code.` : null;
  const extra = code.added.filter((file) => !before.added.includes(file));
  return extra.length ? `new files appeared while it ran: ${extra.slice(0, 3).map((file) => clip(file, 100)).join(", ")}${extra.length > 3 ? ` and ${extra.length - 3} more` : ""}. If the run makes them, add them to .gitignore, or no run can be kept.`
    : `the code changed while it ran${code.newest.at > before.newest.at ? ` (${name})` : ""}.`;
}
const RUNS = path.join(tmpdir(), "lodestar-runs");
const whyFile = (database, folder, command) => path.join(RUNS, short(`${database}\0why\0${normalizeMachinePath(folder)}\0${command}`, 32));
// Small marks between two commands. Ones that are never picked up are swept after a day.
function keepFile(file, text) {
  mkdirSync(RUNS, { recursive: true, mode: 0o700 });
  for (const name of readdirSync(RUNS)) {
    try { if (Date.now() - statSync(path.join(RUNS, name)).mtimeMs > 86_400_000) rmSync(path.join(RUNS, name), { force: true }); } catch { /* Another session swept it. */ }
  }
  writeFileSync(file, text, { mode: 0o600 });
}
// The step a session was last shown, so `done` without words cannot close a different one.
const stepMark = (step) => short(step ?? "", 32);
const shownFile = (database, session, root) => path.join(RUNS, short(`${database}\0shown\0${session ?? ""}\0${normalizeMachinePath(root)}`, 32));
function noteShown(database, session, root, step) {
  try { keepFile(shownFile(database, session, root), stepMark(step)); } catch { /* Then `done` asks for words. */ }
}
function shownStep(database, session, root) {
  try { return readFileSync(shownFile(database, session, root), "utf8"); } catch { return null; }
}
actions.tests = (save, { command, result, options }) => {
  const root = save.project.checkout_root, fingerprint = save.seen.code?.fingerprint;
  if (!fingerprint) return ["Not saved: git could not say exactly which code this is, so nothing could notice a change."];
  const folder = relativeFolder(root, folderOf(options)), id = `test-receipt:${short(save.project.scope, 12)}:${receiptKey(command, folder, normalizeMachinePath(root))}`;
  const observed = options["--noted"] === true, counted = !options["--uncounted"], last = save.get(id)?.data, old = observed ? null : last;
  // What Lodestar saw itself is not replaced by a word about the same code.
  if (old?.observed && old.fingerprint === fingerprint && old.result === "failed" && result === "passed") {
    throw lodestarError("evidence_contradicted", `Lodestar saw "${clip(command, 100)}" fail on exactly this code. Nothing was saved.`, { identifiers: { receipt: id }, action: "Run it again. In Claude Code the new result is noted by itself; elsewhere, change the code first or save it as a note." });
  }
  if (old?.observed && old.fingerprint === fingerprint && old.result === result) return [`Lodestar already saw "${clip(command, 100)}" ${result === "passed" ? "pass" : "fail"} on this code.`];
  // A quieter run of the same code does not weaken what a counted one showed.
  if (observed && !counted && last?.observed && last.counted !== false && last.fingerprint === fingerprint && last.result === "passed") return ["Lodestar already saw it pass on this code."];
  save.put(id, "test-receipt", command,
    { command, folder, checkout: normalizeMachinePath(root), result, observed, counted, detail: options["--detail"] ? clip(options["--detail"], 300) : null, fingerprint, at: new Date().toISOString() });
  return [`Saved: "${clip(command, 100)}" ${result}${observed ? "" : ", on your word"}. It counts until the code changes.`];
};
actions["same-project"] = (save, { text, options }) => {
  if (options["--undo"]) return leaveProject(save);
  const typed = resolveInputPath(body("same-project", text));
  let old = normalizeMachinePath(typed);
  try { old = normalizeMachinePath(realpathSync.native(typed)); } catch { /* It is gone, so only its saved name is left. */ }
  const places = save.db.prepare("SELECT id,scope,name,content_json FROM records WHERE type='place'").all().map((row) => ({ ...row, data: JSON.parse(row.content_json).value }));
  const source = places.find(({ data }) => [data.root, data.last?.checkout, ...(data.roots ?? [])].some((value) => value && (sameMachinePath(value, old) || sameMachinePath(value, typed))));
  if (!source) throw lodestarError("project_not_found", `Nothing is saved for a project at ${old}.`, { action: "Use the exact old folder that lodestar brief shows." });
  if ([save.project.scope, ...(save.project.historical_scopes ?? [])].includes(source.scope)) return ["These two folders already share their notes."];
  return joinProject(save, source);
};
// Takes this folder out of a project it was joined to. Nothing is deleted: what was
// saved while they were joined stays with the project it was saved in.
function leaveProject(save) {
  const root = normalizeMachinePath(save.project.checkout_root);
  const rows = save.db.prepare("SELECT id FROM records WHERE type='project'").all().map(({ id }) => save.get(id))
    .filter(({ data }) => (data?.roots ?? []).some((value) => sameMachinePath(value, root)));
  const linked = rows.find(({ data }) => data.canonical_project_id), shared = rows.find(({ data }) => data.roots.length > 1);
  if (linked) { const { canonical_project_id: _, ...data } = linked.data; save.putProject(linked.id, linked.name, data, linked, null); }
  else if (shared) save.putProject(shared.id, shared.name, { ...shared.data, roots: shared.data.roots.filter((value) => !sameMachinePath(value, root)) }, shared);
  else return ["This folder was not joined to another project."];
  return ["This folder stands on its own again. What was saved while they were joined stays with the other project."];
}
// The old project keeps its scope and gains this folder. If this folder already
// has notes of its own, both sets stay and are read together.
function joinProject(save, source) {
  const { project, db } = save, root = normalizeMachinePath(project.checkout_root);
  const own = db.prepare("SELECT count(*) AS n FROM records WHERE scope=? AND type NOT IN ('mutation-receipt','place')").get(project.scope).n;
  const id = resolveProjectScope(db, source.scope)?.id ?? source.scope, old = save.get(id);
  const oldRoots = old?.data.roots ?? (old?.data.root ? [old.data.root] : [source.data.root]);
  save.putProject(id, old?.name ?? source.name, { ...(old?.data ?? {}), roots: own ? oldRoots : [...new Set([...oldRoots, root])] }, old);
  if (own) {
    const mine = save.get(project.scope);
    save.putProject(project.scope, mine?.name ?? project.name, { ...(mine?.data ?? {}), roots: [...new Set([...(mine?.data.roots ?? []), root])], canonical_project_id: id }, mine,
      [{ to_id: id, relationship: "canonical-project" }]);
  }
  return [`This folder now uses the notes saved for ${source.name} (${source.data.root}).${own ? ` Its own ${own} saved items are kept and shown with them.` : ""} To undo it: lodestar same-project --undo`];
}

export async function runEveryday(command, args, database, env = process.env) {
  const parsed = parse(command, args);
  let folder;
  try { folder = folderOf(parsed.options); }
  catch (error) { throw error?.code === "ENOENT" ? lodestarError("invalid_path", "The folder this was started in no longer exists. Nothing was saved.", { action: "Go to the project folder, or name it with --cwd.", cause: error }) : error; }
  if (/[\u0000-\u001f\u007f]/u.test(folder) && !["brief", "look", "settings"].includes(command)) throw lodestarError("invalid_path", "This folder's name holds a line break or another control character, which Lodestar cannot save. Nothing was saved.", { action: "Rename the folder." });
  try { if (!statSync(folder).isDirectory()) throw Object.assign(new Error("Not a directory"), { code: "ENOTDIR" }); }
  catch (error) {
    throw lodestarError("invalid_path", "The project cwd must name an existing, accessible directory. Nothing was saved.", {
      identifiers: { cwd: folder, cause_code: error.code ?? null }, action: "Check --cwd, then try again.", cause: error });
  }
  if (command === "brief") return brief(parsed, database, env);
  if (command === "look") return look(parsed, database);
  if (command === "settings") return settings(parsed, database, env);
  if (command === "tests") return tests(parsed, database, env);
  if (command === "checkpoint") return checkpoint(parsed, database, env);
  return write(command, parsed, database, env);
}
