// A test receipt says: this command gave this result on this code, as far as git can see.
// Any change to tracked or new files cancels it. Ignored files, installed packages, the
// Node version and services are not compared, so what it prints says so.
import { createHash } from "node:crypto";
import { lstatSync, readlinkSync } from "node:fs";
import path from "node:path";
import { git } from "./place.mjs";
import { clip, shortDate } from "./recall.mjs";

export function codeFingerprint(root, depth = 0) {
  const staged = git(root, ["ls-files", "-s", "-z"]);
  const modified = git(root, ["diff-files", "--name-only", "--ignore-submodules=none", "-z"]);
  const added = git(root, ["ls-files", "--others", "--exclude-standard", "-z"]);
  if (staged === null || modified === null || added === null) return null;
  const files = new Map(), modes = new Map();
  for (const line of staged.split("\0").filter(Boolean)) {
    const tab = line.indexOf("\t"), [mode, blob] = line.slice(0, tab).split(" "), name = line.slice(tab + 1);
    files.set(name, `${mode} ${blob}`); modes.set(name, mode);
  }
  const changed = [...new Set([...modified.split("\0"), ...added.split("\0")])].filter(Boolean);
  const trustsModes = changed.length > 0 && git(root, ["config", "--type=bool", "core.fileMode"])?.trim() !== "false";
  const plain = [];
  for (const name of changed) {
    const full = path.join(root, name);
    let entry;
    try { entry = lstatSync(full); }
    catch (error) { if (error.code !== "ENOENT") return null; files.delete(name); continue; }
    if (entry.isDirectory()) {
      // A submodule, or a repository inside this one: what git reports from here says
      // nothing about the code in it, so it brings its own fingerprint.
      const inner = depth < 4 ? codeFingerprint(full, depth + 1) : null;
      if (inner === null) return null;
      files.set(name, `module ${git(full, ["rev-parse", "HEAD"])?.trim() ?? "none"} ${inner}`);
    } else if (entry.isSymbolicLink()) files.set(name, `120000 ${createHash("sha256").update(readlinkSync(full)).digest("hex")}`);
    else if (!entry.isFile() || /[\r\n]/u.test(name)) return null;
    else plain.push([name, trustsModes ? entry.mode & 0o111 ? "100755" : "100644" : modes.get(name) ?? "100644"]);
  }
  if (plain.length) {
    // Same filters git applies on commit, so committing the tested code keeps its receipt.
    // One unreadable file means the code is not known, and an unknown result is no receipt.
    const hashes = git(root, ["hash-object", "--stdin-paths"], { input: `${plain.map(([name]) => name).join("\n")}\n` })?.trim().split(/\s+/u);
    if (hashes?.length !== plain.length) return null;
    plain.forEach(([name, mode], index) => files.set(name, `${mode} ${hashes[index]}`));
  }
  const hash = createHash("sha256");
  for (const [name, content] of [...files].sort(([a], [b]) => a < b ? -1 : 1)) hash.update(`${content} ${name}\0`);
  return hash.digest("hex");
}
export const receiptKey = (command, folder, checkout) => createHash("sha256").update(`${checkout}\0${folder}\0${command}`).digest("hex").slice(0, 16);
export const relativeFolder = (root, cwd) => path.relative(root, cwd).split(path.sep).join("/") || ".";

export function checkReceipts(records, now) {
  return records.map(({ id, data }) => ({ id, ...data, known: now !== null, current: now !== null && data.fingerprint === now }));
}
export const describeReceipt = (item) => {
  const what = `${clip(item.command, 90)}${item.folder && item.folder !== "." ? ` (in ${item.folder})` : ""}`;
  const when = shortDate(item.at);
  const said = item.observed ? "" : " by an agent's own word";
  if (item.current && !item.observed) return `${what}: ${item.result} ${when}${said}. The code is the same as when that was saved, but Lodestar did not see it run.`;
  if (item.current) return `${what}: ${item.result} ${when}, and nothing git can see has changed since. ${item.result === "passed" ? "Rerun only if packages, ignored files such as .env, or services changed." : "It will most likely fail the same way until something does."}`;
  if (!item.known) return `${what}: ${item.result} ${when}${said}. The code could not be compared now, so this does not say whether it still holds.`;
  return `${what}: ${item.result} ${when}, but the code has changed since.`;
};
export const receiptLines = (records, project) => {
  const items = checkReceipts(records.slice(0, 20), records.length ? codeFingerprint(project.checkout_root) : null);
  const current = items.filter((item) => item.current);
  return (current.length ? current : items.slice(0, 1)).map(describeReceipt);
};
