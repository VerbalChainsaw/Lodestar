// A test receipt says: this command gave this result on this code, as far as git can see.
// Any change to tracked or new files cancels it. Ignored files, installed packages, the
// Node version and services are not compared, so what it prints says so.
import { createHash } from "node:crypto";
import { lstatSync, readlinkSync } from "node:fs";
import path from "node:path";
import { git } from "./place.mjs";
import { sameMachinePath } from "./project.mjs";
import { clip, shortDate } from "./recall.mjs";

// Names are bytes to git, so they stay bytes here: one that is not UTF-8 is still a file.
const bytes = (cwd, args, options) => git(cwd, args, { ...options, encoding: "latin1" });
const readable = (name) => Buffer.from(name, "latin1").toString("utf8");
const HUGE = 64 * 1024 * 1024; // Reading more than this would make every test run wait.

/** What the code is now: a fingerprint, the files git does not know yet, and what was written last. */
export function codeState(root, depth = 0) {
  const staged = bytes(root, ["ls-files", "-s", "-z"]);
  // The same comparison `git status` prints, so a file that was only touched is not a change.
  const status = bytes(root, ["status", "--porcelain=v2", "-z", "--no-renames", "--untracked-files=all", "--ignore-submodules=none"]);
  // Files git was told not to look at: a lower-case letter or S. They are compared from disk.
  const flags = bytes(root, ["ls-files", "-v", "-z", ...(depth ? [] : ["--recurse-submodules"])]) ?? bytes(root, ["ls-files", "-v", "-z"]);
  if (staged === null || status === null || flags === null) return null;
  const files = new Map(), modes = new Map(), modules = [], added = [], changed = new Set();
  for (const line of staged.split("\0").filter(Boolean)) {
    const tab = line.indexOf("\t"), [mode, blob] = line.slice(0, tab).split(" "), name = line.slice(tab + 1);
    files.set(name, `${mode} ${blob}`); modes.set(name, mode);
    if (mode === "160000") modules.push(name);
  }
  for (const line of status.split("\0")) {
    if (line.startsWith("? ")) { added.push(line.slice(2).replace(/\/$/u, "")); changed.add(added.at(-1)); }
    else if (line.startsWith("1 ") && (line[3] !== "." || /^S..[MU]|^S.M/u.test(line.slice(5, 9)))) changed.add(line.split(" ").slice(8).join(" "));
    else if (line.startsWith("u ")) changed.add(line.split(" ").slice(10).join(" "));
  }
  for (const line of flags.split("\0").filter(Boolean)) if (/^[a-zS] /u.test(line)) {
    const name = line.slice(2);
    changed.add(files.has(name) ? name : modules.find((module) => name.startsWith(`${module}/`)) ?? name);
  }
  const trustsModes = changed.size > 0 && git(root, ["config", "--type=bool", "core.fileMode"])?.trim() !== "false";
  const base = Buffer.from(path.join(root, path.sep)), plain = [], newest = { at: 0, name: null };
  for (const name of new Set([...files.keys(), ...changed])) {
    const full = Buffer.concat([base, Buffer.from(name, "latin1")]);
    let entry;
    try { entry = lstatSync(full); }
    catch (error) {
      if (!["ENOENT", "ENOTDIR"].includes(error.code)) return null;
      if (changed.has(name)) files.delete(name); // Git leaves files out of a sparse checkout; those are not changed.
      continue;
    }
    const isFile = entry.isFile();
    if (!entry.isDirectory() && entry.mtimeMs > newest.at) Object.assign(newest, { at: entry.mtimeMs, name: readable(name) });
    if (changed.has(name)) {
      if (entry.isDirectory()) {
        // A submodule, or a repository inside this one: what git reports from here says
        // nothing about the code in it, so it brings its own fingerprint.
        const folder = path.join(root, readable(name)), inner = depth < 4 ? codeState(folder, depth + 1) : null;
        if (inner === null) return null;
        if (inner.newest.at > newest.at) Object.assign(newest, { at: inner.newest.at, name: `${readable(name)}/${inner.newest.name}` });
        files.set(name, `module ${git(folder, ["rev-parse", "HEAD"])?.trim() ?? "none"} ${inner.fingerprint}`);
      } else if (entry.isSymbolicLink()) files.set(name, `120000 ${createHash("sha256").update(readlinkSync(full)).digest("hex")}`);
      else if (!isFile || /[\r\n]|^"/u.test(name)) return null;
      else {
        const mode = trustsModes ? entry.mode & 0o111 ? "100755" : "100644" : modes.get(name) ?? "100644";
        if (entry.size > HUGE) files.set(name, `${mode} written ${entry.mtimeMs}`); else plain.push([name, mode]);
      }
    }
    // Git hides what its filters undo on commit, such as line endings, and shows nothing at all
    // once the file is staged. The size on disk still tells those bytes apart.
    if (isFile && files.has(name)) files.set(name, `${files.get(name)} ${entry.size}`);
  }
  if (plain.length) {
    // Same filters git applies on commit, so committing the tested code keeps its receipt.
    // One unreadable file means the code is not known, and an unknown result is no receipt.
    const hashes = bytes(root, ["hash-object", "--stdin-paths"], { input: Buffer.from(`${plain.map(([name]) => name).join("\n")}\n`, "latin1") })?.trim().split(/\s+/u);
    if (hashes?.length !== plain.length) return null;
    plain.forEach(([name, mode], index) => files.set(name, `${mode} ${hashes[index]} ${lstatSync(Buffer.concat([base, Buffer.from(name, "latin1")]), { throwIfNoEntry: false })?.size}`));
  }
  const hash = createHash("sha256");
  for (const [name, content] of [...files].sort(([a], [b]) => a < b ? -1 : 1)) hash.update(`${content} ${name}\0`, "latin1");
  return { fingerprint: hash.digest("hex"), added: added.map(readable), newest };
}
export const codeFingerprint = (root) => codeState(root)?.fingerprint ?? null;
export const receiptKey = (command, folder, checkout) => createHash("sha256").update(`${checkout}\0${folder}\0${command}`).digest("hex").slice(0, 16);
export const relativeFolder = (root, cwd) => path.relative(root, cwd).split(path.sep).join("/") || ".";

// The same code in another folder lacks this folder's ignored files, so a run there is not a run here.
export function checkReceipts(records, now, root = null) {
  return records.map(({ id, data }) => {
    const here = !data.checkout || !root || sameMachinePath(data.checkout, root), known = now !== null;
    return { id, ...data, here, known, current: known && here && data.fingerprint === now, twin: known && !here && data.fingerprint === now };
  });
}
export const describeReceipt = (item) => {
  const what = `${clip(item.command, 90)}${item.folder && item.folder !== "." ? ` (in ${clip(item.folder, 80)})` : ""}`;
  const when = shortDate(item.at);
  const uncounted = item.observed && item.result === "passed" && item.counted === false;
  const said = item.observed ? "" : " by an agent's own word", ended = uncounted ? "ended without an error" : item.result;
  if (item.twin) return `${what}: ${ended} ${when}${said} on this same code, but in another folder: ${clip(item.checkout, 120)}. Ignored files can differ here, so run it here too.`;
  if (item.here === false) return `${what}: ${ended} ${when}${said} in another folder, on other code: ${clip(item.checkout, 120)}.`;
  if (item.current && !item.observed) return `${what}: ${item.result} ${when}${said}. The code is the same as when that was saved, but Lodestar did not see it run.`;
  if (item.current && uncounted) return `${what}: ended without an error ${when}, and nothing git can see has changed since, but its output named no tests, so it is no proof that any ran.`;
  if (item.current) return `${what}: ${item.result} ${when}, and nothing git can see has changed since. ${item.result === "passed" ? "Rerun only if packages, ignored files such as .env, or services changed." : "It will most likely fail the same way until something does."}`;
  if (!item.known) return `${what}: ${ended} ${when}${said}. The code could not be compared now, so this does not say whether it still holds.`;
  return `${what}: ${ended} ${when}, but the code has changed since.`;
};
export const receiptLines = (records, project) => {
  const items = checkReceipts(records.slice(0, 20), records.length ? codeFingerprint(project.checkout_root) : null, project.checkout_root);
  const current = items.filter((item) => item.current);
  return (current.length ? current : items.filter(({ here }) => here).slice(0, 1)).map(describeReceipt);
};
