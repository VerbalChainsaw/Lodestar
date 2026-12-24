#!/usr/bin/env node
// One small hook for every host: it calls the Lodestar command and passes on what
// it says. It never blocks, never stops a session and never writes by itself.
import { spawnSync } from "node:child_process";
import { accessSync, constants, existsSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
const { recordHostFailure } = await import("../native-codex/scripts/operational-log-store.mjs").catch(()=>({recordHostFailure:async()=>false}));

// A damaged install must not stop the session, so this file loads without its helpers too.
const { runEvidence, testRun } = await import("../src/test-commands.mjs").catch(() => ({ runEvidence: () => "nothing", testRun: () => null }));
const { parseCliResult } = await import("../src/interface-client.mjs").catch(() => ({}));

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
  const session = typeof input.session_id === "string" && input.session_id.trim() ? [`--session=${input.session_id}`] : [];
  const cwd = typeof input.cwd === "string" && input.cwd ? input.cwd : process.cwd();
  // Another folder's notes would be shown as this project's.
  if (!existsSync(cwd)) throw new Error(`the folder this app named does not exist: ${cwd.slice(0, 160)}.`);
  if (!parseCliResult) throw new Error("its response verifier is missing. Repair the installed plugin.");
  const started = performance.now();
  const result = spawnSync(command, [...prefix, ...args, ...session, "--json"], { cwd, env, timeout, windowsHide: true, maxBuffer: 4 * 1024 * 1024 });
  if (result.error) throw new Error(result.error.code === "ETIMEDOUT" ? "it did not answer in time." : result.error.code === "ENOENT" ? "its command was not found." : `it could not start (${result.error.code ?? "unknown"}).`);
  const parsed = parseCliResult({ stdout: result.stdout, stderr: result.stderr, exitCode: result.status,
    elapsedMs: performance.now() - started, operation: args[0], signal: result.signal,
    args, effect: args[0] === "brief" ? "read" : "record_write" });
  if (parsed.kind === "TransportError") {
    // A plain launcher diagnostic is useful only when there was no envelope.
    // Inconsistent, repeated or malformed envelopes are never accepted as context.
    const line = parsed.code === "missing_envelope" ? /^Lodestar: (.+)$/mu.exec(result.stderr.toString("utf8"))?.[1] : null;
    throw new Error(line ? line.slice(0, 200) : parsed.code === "missing_envelope" ? "it gave no readable answer." : "its answer could not be confirmed.");
  }
  const envelope = parsed.envelope;
  if (envelope.ok) {
    if (typeof envelope.data.text !== "string" || (envelope.data.user_message != null && typeof envelope.data.user_message !== "string"))
      throw new Error("its response did not contain a valid context result.");
    return envelope.data;
  }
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
  if (code !== undefined && code !== null) {
    const number = String(code).trim() === "" ? NaN : Number(code); // Windows reports a crash as a negative number.
    if (!Number.isInteger(number)) return null;
    if (number !== 0) return "failed";
  } else if (process.argv[2] !== "claude") return null; // Claude Code only sends this event for commands that succeeded.
  // An event without the output says nothing about the run.
  const text = typeof response === "string" ? response : typeof response?.stdout === "string" ? `${response.stdout}\n${response.stderr ?? ""}` : null;
  return text === null ? null : { tests: "passed", unknown: "ended" }[runEvidence(text)] ?? null;
}

export async function handle(input, { env = process.env, host = process.argv[2] ?? "agent" } = {}) {
  const event = input.hook_event_name, started=performance.now();
  if (event === "SessionStart") {
    let text, notice = null;
    try { const data = call(["brief", `--for-session=${input.source ?? "startup"}`], input, { env }); text = data.text; notice = data.user_message ?? null; }
    catch (error) { await recordHostFailure("hook.startup",env,started);notice = failed(error); text = `${notice} Work can go on without its notes. To try by hand: lodestar brief`; }
    if (host !== "claude" && /^Lodestar(?::| has nothing)/mu.test(text ?? "")) text += `\n${SAVE_TESTS}`;
    if (text && host !== "claude" && !onPath("lodestar", env)) text += `\nHere "lodestar" means: node "${ENTRY}". If a sandbox refuses a save, use the lodestar_quick tool instead.`;
    return text || notice ? { ...(notice ? { systemMessage: notice } : {}), ...(text ? { hookSpecificOutput: { hookEventName: event, additionalContext: text } } : {}) } : null;
  }
  if (event === "PreCompact") {
    try { const { text } = call(["checkpoint", "--for-session", "compact"], input, { env }); return host === "claude" && text ? text : null; }
    catch { await recordHostFailure("hook.compact",env,started);return null; } // The next SessionStart reports a real problem; this one must not get in the way.
  }
  if (["PreToolUse", "PostToolUse", "PostToolUseFailure"].includes(event)) {
    const run = testRun(input.tool_input?.command), starting = event === "PreToolUse", result = run && !starting && outcome(input);
    if (!run || (!starting && !result) || input.tool_input?.run_in_background || typeof input.tool_use_id !== "string" || !input.tool_use_id) return null;
    const { resolveInputPath } = await import("../src/paths.mjs");
    const cwd = run.folder ? resolveInputPath(run.folder, { cwd: input.cwd ?? process.cwd() }) : input.cwd;
    if (run.folder && !existsSync(cwd)) return null;
    // The same run is seen twice, before and after, so code that changed meanwhile is noticed.
    const id = `${input.session_id ?? ""}:${input.tool_use_id}`;
    try { call(["tests", ...(starting ? ["begin", run.command] : ["record", run.command, "--result", result === "ended" ? "passed" : result, "--noted", ...(result === "ended" ? ["--uncounted"] : [])]), "--run", id], { ...input, cwd }, { env }); } catch { await recordHostFailure("hook.test_receipt",env,started); /* A missed note only means the test runs again. */ }
  }
  return null;
}

if (process.argv[1] && realpathSync(process.argv[1]) === fileURLToPath(import.meta.url)) {
  try {
    let text = "";
    for await (const chunk of process.stdin) text += chunk;
    const output = await handle(JSON.parse(text.replace(/^\uFEFF/u, "")));
    if (output) say(output);
  } catch { await recordHostFailure("hook.input",process.env,performance.now(),{inputRejected:true}); /* Whatever went wrong, the session goes on. */ }
}
