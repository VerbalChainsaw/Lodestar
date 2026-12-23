// One small settings file beside the database. Reading it never needs the database,
// so "off" stays off even when the store is missing or broken.
import { randomUUID } from "node:crypto";
import { readFileSync, realpathSync, statSync } from "node:fs";
import { mkdir, open, rename, rm, stat, writeFile } from "node:fs/promises";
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
function readFile(database) {
  let text;
  try { text = readFileSync(settingsPath(database), "utf8"); }
  catch (error) { return { file: {}, problem: error.code === "ENOENT" ? null : "The settings file could not be read, so defaults apply." }; }
  try {
    const file = JSON.parse(text.replace(/^\uFEFF/u, ""));
    if (!file || typeof file !== "object" || Array.isArray(file)) throw new Error();
    return { file, problem: null };
  } catch { return { file: {}, problem: `The settings file is not valid JSON, so defaults apply: ${settingsPath(database)}` }; }
}
const key = (value) => {
  const normal = normalizeMachinePath(/^[A-Za-z]:[\\/]/u.test(value) ? value : path.resolve(value));
  return /^[A-Z]:\//u.test(normal) ? normal.toLowerCase() : normal;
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
  const { file, problem } = readFile(database);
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
async function alone(file, change) {
  const lock = `${file}.lock`;
  for (const end = Date.now() + 5000;;) {
    try { await (await open(lock, "wx")).close(); break; }
    catch (error) {
      if (!["EEXIST", "EPERM", "EACCES", "EBUSY"].includes(error.code) || Date.now() > end) throw error;
      const age = await stat(lock).then(({ mtimeMs }) => Date.now() - mtimeMs, () => 0);
      if (age > 10_000) await rm(lock, { force: true }); // Left by a process that was stopped.
      await pause(10 + Math.random() * 40);
    }
  }
  try { return await change(); } finally { await rm(lock, { force: true }); }
}
// Windows refuses to replace a file that something else has open for a moment.
async function replace(from, to) {
  for (let tries = 0; ; tries += 1) {
    try { return await rename(from, to); }
    catch (error) { if (!["EPERM", "EACCES", "EBUSY"].includes(error.code) || tries === 20) throw error; await pause(50); }
  }
}
export async function writeSetting(database, name, raw, root = null) {
  const rule = SETTINGS[name];
  if (!rule) throw lodestarError("invalid_input", `There is no setting called ${name}.`, { action: `Choose one of: ${Object.keys(SETTINGS).join(", ")}.` });
  const value = rule.values ? raw : Number(raw);
  if (raw !== "default" && !Object.hasOwn(clean({ [name]: value }), name)) {
    throw lodestarError("invalid_input", `${raw} is not a value for ${name}.`, { action: `${rule.help}.` });
  }
  await mkdir(path.dirname(settingsPath(database)), { recursive: true });
  return alone(settingsPath(database), async () => {
    const { file, problem } = readFile(database);
    if (problem) throw lodestarError("invalid_input", problem, { action: "Correct or move that file, then try again. Nothing was changed." });
    const next = structuredClone(file);
    const target = root ? projectEntry(next, root) : next;
    if (raw === "default") delete target[name]; else target[name] = value;
    const destination = settingsPath(database), temporary = `${destination}.${randomUUID()}.tmp`;
    try { await writeFile(temporary, `${JSON.stringify(next, null, 2)}\n`, { flag: "wx" }); await replace(temporary, destination); }
    finally { await rm(temporary, { force: true }); }
    return value;
  });
}
