// Where a project is and what state the checkout is in. Git answers both.
import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";

// Git's own hooks set these. They would point every question at another repository.
export function gitEnv(env = process.env) {
  const { GIT_DIR, GIT_WORK_TREE, GIT_INDEX_FILE, GIT_COMMON_DIR, GIT_PREFIX, GIT_OBJECT_DIRECTORY, GIT_NAMESPACE, ...rest } = env;
  return { ...rest, GIT_OPTIONAL_LOCKS: "0" };
}
export function git(cwd, args, { input, timeout = 5000, encoding = "utf8" } = {}) {
  const result = spawnSync("git", ["-C", cwd, ...args], { encoding, windowsHide: true, input, timeout,
    maxBuffer: 64 * 1024 * 1024, env: gitEnv() });
  return result.error || result.status !== 0 ? null : result.stdout;
}

export function checkoutState(cwd) {
  const text = git(cwd, ["status", "--porcelain=v2", "--branch", "-z", "--untracked-files=normal"]);
  if (text === null) return null;
  const state = { branch: null, head: null, uncommitted: 0, files: [] };
  const parts = text.split("\0");
  for (let index = 0; index < parts.length; index += 1) {
    const line = parts[index];
    if (line.startsWith("# branch.oid ")) state.head = line.slice(13) === "(initial)" ? null : line.slice(13);
    else if (line.startsWith("# branch.head ")) state.branch = line.slice(14) === "(detached)" ? null : line.slice(14);
    else if (/^[12u?] /u.test(line)) {
      state.uncommitted += 1;
      const file = line[0] === "?" ? line.slice(2) : line.split(" ").slice(line[0] === "1" ? 8 : line[0] === "2" ? 9 : 10).join(" ");
      if (state.files.length < 8) state.files.push(file);
      if (line[0] === "2") index += 1;
    }
  }
  return state;
}

// The first commit survives a rename, a move and a clone. Two real forks share it
// too, which is why a match only ever leads to a question.
export function rootCommit(cwd) {
  const lines = git(cwd, ["rev-list", "--max-parents=0", "HEAD"])?.trim().split(/\s+/u).filter(Boolean).sort();
  return lines?.length ? lines[0] : null;
}
export const placeId = (scope) => `place:${createHash("sha256").update(scope).digest("hex").slice(0, 16)}`;

export function sameBeginnings(db, scope, commit) {
  if (!commit) return [];
  return db.prepare("SELECT id,name,scope,content_json FROM records WHERE type='place' AND scope<>? "
    + "AND json_extract(content_json,'$.value.root_commit')=? "
    + "AND COALESCE(json_extract(content_json,'$._lodestar.semantics.lifecycle'),'current')='current' ORDER BY updated_at DESC").all(scope, commit)
    .map((row) => ({ name: row.name, scope: row.scope, root: JSON.parse(row.content_json).value.root,
      saved: db.prepare("SELECT count(*) AS n FROM records WHERE scope=? AND type NOT IN ('mutation-receipt','place')").get(row.scope).n })).sort((a, b) => b.saved - a.saved);
}
