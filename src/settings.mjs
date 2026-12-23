// One small settings file beside the database. Reading it never needs the database,
// so "off" stays off even when the store is missing or broken.
import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { mkdir, open, readFile, rename, rm, stat } from "node:fs/promises";
import { setTimeout as pause } from "node:timers/promises";
import path from "node:path";
import { lodestarError } from "./errors.mjs";
import { normalizeMachinePath } from "./project.mjs";

export const SETTINGS = Object.freeze({
  start: { values: ["on", "remind", "off"], fallback: "on",
    help: "on = load the page by itself; remind = one short line instead; off = say nothing" },
  page: { values: null, fallback: 500, help: "largest startup page, in tokens (150 to 2000)" },
  tests: { values: ["on", "off"], fallback: "on", help: "note test runs by itself" },
  guard: { values: ["mine", "all", "warn"], fallback: "mine",
    help: "mine = stop only on what the user ruled out; all = stop on anything ruled out; warn = never stop" },
});
export const settingsPath = (database) => path.join(path.dirname(database), "settings.json");

function clean(values) {
  const result = {};
  for (const [name, rule] of Object.entries(SETTINGS)) {
    const value = values?.[name];
    if (rule.values ? rule.values.includes(value) : Number.isInteger(value) && value >= 150 && value <= 2000) result[name] = value;
  }
  return result;
}
function readChoices(database) {
  let text;
  try { text = readFileSync(settingsPath(database), "utf8"); }
  catch (error) { return { file: {}, problem: error.code === "ENOENT" ? null : "The settings file could not be read, so defaults apply." }; }
  // A power cut can leave an empty file. It holds no choice that could be lost.
  if (!text.replace(/[\uFEFF\0\s]/gu, "")) return { file: {}, problem: null };
  try {
    const file = JSON.parse(text.replace(/^\uFEFF/u, ""));
    if (!file || typeof file !== "object" || Array.isArray(file)) throw new Error();
    return { file, problem: null };
  } catch { return { file: {}, problem: `The settings file is not valid JSON, so defaults apply: ${settingsPath(database)}` }; }
}
const key = (value) => {
  const normal = normalizeMachinePath(/^(?:[A-Za-z]:[\\/]|\\\\|\/\/)/u.test(value) ? value : path.resolve(value));
  return /^(?:[A-Z]:|\/\/[^/])/u.test(normal) ? normal.toLowerCase() : normal;
};
// A project's setting covers all its worktrees. Found from the files alone, so it works
// with no database and without starting git.
export function projectHome(cwd) {
  let folder;
  try { folder = realpathSync(cwd); } catch { return null; }
  for (;;) {
    const mark = path.join(folder, ".git");
    try {
      if (statSync(mark).isDirectory()) return folder;
      const link = /^gitdir:\s*(.+?)\s*$/mu.exec(readFileSync(mark, "utf8"))?.[1];
      const main = link && /^(.*)[\\/]\.git[\\/]worktrees[\\/][^\\/]+$/u.exec(path.resolve(folder, link))?.[1];
      return main || folder;
    } catch { /* Not here; look one folder up. */ }
    const parent = path.dirname(folder);
    if (parent === folder) return null;
    folder = parent;
  }
}
export function readSettings(database, cwd = null, env = process.env) {
  const { file, problem } = readChoices(database);
  let project = {}, from = null;
  const main = cwd && file.projects ? projectHome(cwd) : null;
  if (cwd) for (const [root, values] of Object.entries(file.projects ?? {})) {
    const folder = key(root), here = key(cwd);
    if ((here === folder || (main && key(main) === folder) || here.startsWith(folder.endsWith("/") ? folder : `${folder}/`)) && (from === null || folder.length > from.length)) {
      project = clean(values); from = folder;
    }
  }
  const values = { ...Object.fromEntries(Object.entries(SETTINGS).map(([name, { fallback }]) => [name, fallback])), ...clean(file), ...project };
  if (SETTINGS.start.values.includes(env.LODESTAR_START)) values.start = env.LODESTAR_START;
  return { ...values, project_only: Object.keys(project), problem };
}
// Windows can name one folder in two letter cases. It keeps one entry.
function projectEntry(file, root) {
  const projects = file.projects ??= {}, same = Object.keys(projects).filter((name) => key(name) === key(root));
  const name = same[0] ?? normalizeMachinePath(root);
  projects[name] = Object.assign({}, ...same.reverse().map((other) => projects[other]));
  for (const other of same) if (other !== name) delete projects[other];
  return projects[name];
}
// One writer at a time, or two sessions changing two settings would keep only one.
// The lock carries its owner's mark. A lock that a stopped process left behind is moved
// aside, and an owner checks that the lock is still its own before it replaces the file.
const unwritable = (file, error) => lodestarError("settings_write_failed", `The settings file could not be written: ${error.code === "EROFS" ? "this storage is read-only" : "the disk is full"}. Nothing was changed.`,
  { identifiers: { settings: file, cause_code: error.code }, action: "Make room or choose writable storage, then try again.", cause: error });
const STALE = 4000;
async function alone(file, change) {
  const lock = `${file}.lock`, mark = randomUUID();
  const holder = () => readFile(lock, "utf8").catch(() => null);
  for (const end = Date.now() + 15_000;;) {
    try {
      const held = await open(lock, "wx");
      try { await held.writeFile(mark); }
      catch (error) { await held.close(); await rm(lock, { force: true }); throw error; } // A full disk leaves no lock behind.
      await held.close();
    } catch (error) {
      if (["ENOSPC", "EDQUOT", "EROFS"].includes(error.code)) throw unwritable(file, error);
      if (!["EEXIST", "EPERM", "EACCES", "EBUSY"].includes(error.code)) throw error;
      if (Date.now() > end) throw lodestarError("settings_busy", "Another session is changing settings. Nothing was changed.", { identifiers: { lock }, action: "Try again in a moment." });
      const seen = await holder(), age = await stat(lock).then(({ mtimeMs }) => Math.abs(Date.now() - mtimeMs), () => 0);
      if (age > STALE && seen === await holder()) {
        const aside = `${lock}.${randomUUID()}`;
        await rename(lock, aside).catch(() => {});
        await rm(aside, { force: true });
      }
      await pause(10 + Math.random() * 40);
      continue;
    }
    try {
      const { done, value } = await change(async () => await holder() === mark);
      if (done) return value;
    } finally { if (await holder() === mark) await rm(lock, { force: true }); }
  }
}
// Windows refuses to replace a file that something else has open for a moment.
async function replace(from, to) {
  for (let tries = 0; ; tries += 1) {
    try { return await rename(from, to); }
    catch (error) { if (!["EPERM", "EACCES", "EBUSY"].includes(error.code) || tries === 20) throw error; await pause(50); }
  }
}
export async function writeSetting(database, name, raw, root = null) {
  const rule = Object.hasOwn(SETTINGS, name) ? SETTINGS[name] : null;
  if (!rule) throw lodestarError("invalid_input", `There is no setting called ${name}.`, { action: `Choose one of: ${Object.keys(SETTINGS).join(", ")}.` });
  const value = rule.values ? raw : /^\d+$/u.test(raw) ? Number(raw) : NaN;
  if (raw !== "default" && !Object.hasOwn(clean({ [name]: value }), name)) {
    throw lodestarError("invalid_input", `${raw} is not a value for ${name}.`, { action: `${rule.help}.` });
  }
  await mkdir(path.dirname(settingsPath(database)), { recursive: true });
  return alone(settingsPath(database), async (mine) => {
    const { file, problem } = readChoices(database);
    if (problem) throw lodestarError("invalid_input", problem, { action: "Correct or move that file, then try again. Nothing was changed." });
    const next = structuredClone(file);
    const target = root ? projectEntry(next, root) : next;
    if (raw === "default") delete target[name]; else target[name] = value;
    const destination = settingsPath(database), temporary = `${destination}.${randomUUID()}.tmp`;
    try {
      const output = await open(temporary, "wx");
      try { await output.writeFile(`${JSON.stringify(next, null, 2)}\n`); await output.sync(); } finally { await output.close(); }
      if (!await mine()) return { done: false };
      await replace(temporary, destination);
      return { done: true, value };
    } catch (error) { throw ["ENOSPC", "EDQUOT", "EROFS"].includes(error?.code) ? unwritable(destination, error) : error;
    } finally { await rm(temporary, { force: true }); }
  });
}
