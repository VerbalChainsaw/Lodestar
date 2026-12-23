import { spawnSync } from "node:child_process";
import { existsSync, globSync } from "node:fs";
import { availableParallelism } from "node:os";
import path from "node:path";
import { finished } from "node:stream/promises";
import { run } from "node:test";
import { spec } from "node:test/reporters";
import { pathToFileURL } from "node:url";

// Includes child startup, all cases, and teardown. Healthy Windows CLI journeys
// take about two minutes per file; this is a finite diagnostic ceiling.
export async function runOwnedTests({ files, deadlineMs = 300000 } = {}) {
  files ??= globSync(["test/*.test.mjs", "tools/chat-evidence/review.test.mjs"],
    { exclude: (name) => name === "node_modules" }).sort();
  files = files.map((file) => path.resolve(file));
  if (files.length === 0) throw new Error("No owned test/*.test.mjs files selected.");
  const selected = new Set(files), active = new Map();
  const controller = new AbortController();
  let failed = false;
  // Each file also launches real CLI processes and touches isolated SQLite stores.
  // CPU-count concurrency oversubscribes those journeys on large Windows hosts.
  const concurrency = Math.max(1, Math.min(4, availableParallelism() - 1));
  const stream = run({ files, concurrency, signal: controller.signal });
  stream.on("test:fail", () => { failed = true; });
  stream.on("data", ({ type, data }) => {
    if (data.nesting !== 0 || !selected.has(data.name)) return;
    const file = data.name;
    if (type === "test:dequeue") {
      const started = Date.now();
      const timer = setTimeout(() => {
        const overdue = path.relative(process.cwd(), file);
        console.error(`[test-file] ${new Date().toISOString()} DEADLINE ${overdue} after ${deadlineMs}ms; active=${JSON.stringify([...active.keys()].map((name) => path.relative(process.cwd(), name)))}`);
        controller.abort(new Error(`Test file deadline exceeded: ${overdue} (${deadlineMs}ms).`));
      }, deadlineMs);
      active.set(file, { timer, started });
      console.log(`[test-file] ${new Date().toISOString()} START ${path.relative(process.cwd(), file)}`);
    } else if (type === "test:complete") {
      const current = active.get(file);
      if (current) clearTimeout(current.timer);
      active.delete(file);
      console.log(`[test-file] ${new Date().toISOString()} COMPLETE ${path.relative(process.cwd(), file)} passed=${data.details.passed} elapsedMs=${current ? Date.now() - current.started : "unknown"}`);
    }
  });
  const reported = stream.compose(new spec());
  reported.pipe(process.stdout, { end: false });
  try { await finished(reported); }
  finally { for (const { timer } of active.values()) clearTimeout(timer); }
  if (controller.signal.aborted) {
    // Aborted file workers may leave inherited pipes open in a fixture child.
    // Flush the report, then end this runner; do not sweep unrelated processes.
    await Promise.all([process.stdout, process.stderr].map((output) =>
      new Promise((resolve) => output.write("", resolve))));
    process.exit(1);
  }
  return failed ? 1 : 0;
}

if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  // The Windows test launcher is optional. Keep the library and existing
  // file deadlines unchanged, and never wait on a second slot when nested.
  const launcher = process.platform === "win32" && process.env.USERPROFILE &&
    path.join(process.env.USERPROFILE, ".local", "bin", "gigaflex-run.exe");
  if (launcher && path.isAbsolute(launcher) && !process.env.GIGAFLEX_MANAGED_WORK && existsSync(launcher)) {
    const args = ["test", "--", process.execPath, ...process.execArgv, ...process.argv.slice(1)];
    const child = spawnSync(launcher, args, { stdio: "inherit", windowsHide: true });
    if (child.error) console.error("Could not start the test launcher", child.error);
    process.exit(child.status ?? 125);
  }
  // Ordinary test journeys cannot pollute the user's persistent operational log.
  // The focused log fixture explicitly enables it in a disposable home.
  process.env.LODESTAR_OPERATION_LOG_DISABLE = "1";
  // Tests act as programs, so an agent's session must not change what they see.
  for (const name of ["CODEX_THREAD_ID", "CODEX_SESSION_ID", "CLAUDE_SESSION_ID", "CLAUDE_CODE_SESSION_ID", "OPENCODE_SESSION_ID", "LODESTAR_START", "LODESTAR_AGENT", "LODESTAR_HARNESS"]) delete process.env[name];
  try { process.exitCode = await runOwnedTests(); }
  catch (error) { console.error(error); process.exitCode = 1; }
}
