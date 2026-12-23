#!/usr/bin/env node
// One small hook for every host: it calls the Lodestar command and passes on what
// it says. It never blocks, never stops a session and never writes by itself.
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const ENTRY = fileURLToPath(new URL("../lodestar.mjs", import.meta.url));
const NEEDS = [24, 15];
const say = (value) => process.stdout.write(typeof value === "string" ? value : JSON.stringify(value));
const wsl = (env) => process.platform === "linux" && Boolean(env.WSL_DISTRO_NAME?.trim() || env.WSL_INTEROP?.trim());

export function onPath(name, env = process.env) {
  const names = process.platform === "win32" ? [`${name}.cmd`, `${name}.exe`, name] : [name];
  for (const folder of (env.PATH ?? env.Path ?? "").split(path.delimiter).filter(Boolean)) for (const file of names) {
    try { accessSync(path.join(folder, file), constants.X_OK); return path.join(folder, file); } catch { /* Keep looking. */ }
  }
  return null;
}
// From WSL the database belongs to Windows, so only the installed command may open it.
function core(env) {
  if (env.LODESTAR_NODE && env.LODESTAR_ENTRY) return [env.LODESTAR_NODE, [env.LODESTAR_ENTRY]];
  if (wsl(env)) return [env.LODESTAR_COMMAND || "lodestar", []];
  const [major, minor] = process.versions.node.split(".").map(Number);
  if (major < NEEDS[0] || (major === NEEDS[0] && minor < NEEDS[1])) {
    throw new Error(`it needs Node ${NEEDS.join(".")} or newer, and this app runs ${process.versions.node}.`);
  }
  return [process.execPath, [ENTRY]];
}
export function call(args, input, { env = process.env, timeout = 8000 } = {}) {
  const [command, prefix] = core(env);
  const session = typeof input.session_id === "string" && input.session_id.trim() ? ["--session", input.session_id] : [];
  const cwd = typeof input.cwd === "string" && existsSync(input.cwd) ? input.cwd : process.cwd();
  const result = spawnSync(command, [...prefix, ...args, ...session, "--json"], { cwd, env, encoding: "utf8", timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  if (result.error) throw new Error(result.error.code === "ETIMEDOUT" ? "it did not answer in time." : result.error.code === "ENOENT" ? "its command was not found." : `it could not start (${result.error.code ?? "unknown"}).`);
  let envelope;
  try { envelope = JSON.parse(result.stdout || result.stderr); } catch { throw new Error("it gave no readable answer."); }
  if (envelope.ok) return envelope.data;
  if (envelope.error?.code === "unknown_command") throw new Error("the installed copy is older than this plugin. Update it.");
  throw new Error(String(envelope.error?.message ?? "it reported a problem.").replace(/\s+/gu, " ").slice(0, 200));
}
const SAVE_TESTS = 'After a test run, save how it ended: lodestar tests record "<command>" --result passed|failed';
const failed = (error) => `Lodestar did not load: ${error.message}`;

// What the exit code was, or null when the host does not say. A guess would
// become a false "already passed".
export function outcome(input) {
  const response = input.tool_response;
  if (input.tool_input?.run_in_background || response?.backgroundTaskId || response?.interrupted || input.is_interrupt) return null;
  if (input.hook_event_name === "PostToolUseFailure") return /^\s*Exit code [1-9]/u.test(String(input.error ?? "")) ? "failed" : null;
  // Codex hands a hook only what the command printed. A test can print anything, so
  // printed text is never read as an exit code.
  const code = response?.exit_code ?? response?.exitCode ?? response?.metadata?.exit_code;
  if (code !== undefined && code !== null && /^\d+$/u.test(String(code))) return Number(code) === 0 ? "passed" : "failed";
  // Claude Code only sends this event for commands that succeeded.
  return process.argv[2] === "claude" ? "passed" : null;
}

export async function handle(input, { env = process.env, host = process.argv[2] ?? "agent" } = {}) {
  const event = input.hook_event_name;
  if (event === "SessionStart") {
    let text, notice = null;
    try { const data = call(["brief", "--for-session", input.source ?? "startup"], input, { env }); text = data.text; notice = data.user_message ?? null; }
    catch (error) { notice = failed(error); text = `${notice} Work can go on without its notes. To try by hand: lodestar brief`; }
    if (host !== "claude" && /^Lodestar(?::| has nothing)/mu.test(text ?? "")) text += `\n${SAVE_TESTS}`;
    if (text && host !== "claude" && !onPath("lodestar", env)) text += `\nHere "lodestar" means: node "${ENTRY}". If a sandbox refuses a save, use the lodestar_quick tool instead.`;
    return text || notice ? { ...(notice ? { systemMessage: notice } : {}), ...(text ? { hookSpecificOutput: { hookEventName: event, additionalContext: text } } : {}) } : null;
  }
  if (event === "PreCompact") {
    try { const { text } = call(["checkpoint", "--for-session", "compact"], input, { env }); return host === "claude" && text ? text : null; }
    catch { return null; } // The next SessionStart reports a real problem; this one must not get in the way.
  }
  if (["PreToolUse", "PostToolUse", "PostToolUseFailure"].includes(event)) {
    const { testRun } = await import("../src/test-commands.mjs");
    const run = testRun(input.tool_input?.command), starting = event === "PreToolUse", result = run && !starting && outcome(input);
    if (!run || (!starting && !result) || input.tool_input?.run_in_background) return null;
    const { resolveInputPath } = await import("../src/paths.mjs");
    const cwd = run.folder ? resolveInputPath(run.folder, { cwd: input.cwd ?? process.cwd() }) : input.cwd;
    if (run.folder && !existsSync(cwd)) return null;
    // The same run is seen twice, before and after, so code that changed meanwhile is noticed.
    const id = `${input.session_id ?? ""}:${input.tool_use_id ?? ""}`;
    try { call(["tests", ...(starting ? ["begin", run.command] : ["record", run.command, "--result", result, "--noted"]), "--run", id], { ...input, cwd }, { env }); } catch { /* A missed note only means the test runs again. */ }
  }
  return null;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    let text = "";
    for await (const chunk of process.stdin) text += chunk;
    const output = await handle(JSON.parse(text.replace(/^\uFEFF/u, "")));
    if (output) say(output);
  } catch { /* Whatever went wrong, the session goes on. */ }
}
