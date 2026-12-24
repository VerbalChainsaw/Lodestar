// A throwaway project with its own store, driven the way an agent and its host drive it.
import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdirSync } from "node:fs";
import { mkdtemp, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";

export const ROOT = fileURLToPath(new URL("../../", import.meta.url));
export const SESSION = ["CODEX_THREAD_ID", "CODEX_SESSION_ID", "CLAUDE_SESSION_ID", "CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID", "LODESTAR_START", "LODESTAR_DB", "LODESTAR_AGENT", "LODESTAR_HARNESS"];

export async function project(t, { git = true } = {}) {
  const home = await realpath(await mkdtemp(path.join(os.tmpdir(), "lodestar-everyday-")));
  t.after(() => rm(home, { recursive: true, force: true }));
  const root = path.join(home, "shop"), database = path.join(home, "store", "lodestar.db");
  mkdirSync(root);
  const base = Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION.includes(name)));
  const sh = (...args) => { const result = spawnSync("git", args, { cwd: f.root, encoding: "utf8" }); assert.equal(result.status, 0, result.stderr); };
  const f = { home, root, database, git: sh,
    raw: (args, { env = {}, cwd = f.root } = {}) => spawnSync(process.execPath, [path.join(ROOT, "lodestar.mjs"), "--db", database, ...args],
      { cwd, encoding: "utf8", env: { ...base, CLAUDE_CODE_SESSION_ID: "s-1", ...env } }),
    ok: (...args) => { const result = f.raw(args); assert.equal(result.status, 0, result.stderr); return result.stdout; },
    no: (...args) => { const result = f.raw(args); assert.notEqual(result.status, 0, result.stdout); return result.stderr; },
    hook: (host, input, env = {}) => { const result = spawnSync(process.execPath, [path.join(ROOT, "hosts", "session-hook.mjs"), host],
      { cwd: f.root, encoding: "utf8", input: typeof input === "string" ? input : JSON.stringify({ session_id: "s-1", cwd: f.root, ...input }), env: { ...base, LODESTAR_DB: database, ...env } });
      assert.equal(result.status, 0, result.stderr); return result.stdout; } };
  if (git) { sh("init", "-q", "-b", "main"); sh("config", "user.email", "t@example.invalid"); sh("config", "user.name", "t");
    await writeFile(path.join(root, "a.txt"), "one\n"); sh("add", "-A"); sh("commit", "-qm", "one"); }
  return f;
}

// One command as Claude Code runs it: the hook before, what happens meanwhile, the hook after.
let calls = 0;
export function ran(f, event, command, { during, ...extra } = {}) {
  const call = { tool_name: "Bash", tool_use_id: `run-${calls += 1}`, tool_input: { command } };
  f.hook("claude", { hook_event_name: "PreToolUse", ...call }); during?.();
  f.hook("claude", { hook_event_name: event, ...call, ...(event === "PostToolUse" ? { tool_response: { stdout: "# tests 1\n# pass 1\n# fail 0\n", stderr: "", interrupted: false } } : {}), ...extra });
}
