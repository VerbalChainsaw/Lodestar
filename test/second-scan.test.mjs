// Cases that five independent reviewers found by trying to break Lodestar. Each one failed first.
import assert from "node:assert/strict";
import { existsSync, mkdirSync, readFileSync, readdirSync, renameSync, symlinkSync, writeFileSync } from "node:fs";
import { spawn, spawnSync } from "node:child_process";
import { DatabaseSync } from "node:sqlite";
import { tmpdir } from "node:os";
import path from "node:path";
import test from "node:test";

import { sameMachinePath } from "../src/project.mjs";
import { resolveInputPath } from "../src/paths.mjs";
import { SCHEMA_V4_SQL } from "../src/schema.mjs";
import { renderWslShim } from "../src/windows-install.mjs";
import { callNativeTool } from "../codex-plugin/scripts/lodestar-mcp.mjs";
import { names } from "../src/recall.mjs";
import { runEvidence, testRun } from "../src/test-commands.mjs";
import { ROOT, project, ran } from "./helpers/everyday.mjs";

const put = (f, name, text) => { const file = path.join(f.root, name); mkdirSync(path.dirname(file), { recursive: true }); writeFileSync(file, text); };
const pass = (stdout, extra = {}) => ({ tool_response: { stdout, stderr: "", interrupted: false }, ...extra });
const HOLDS = /passed .* nothing git can see has changed since/u;

test("only a run whose output shows tests counts as proof", async (t) => {
  for (const nothing of ["make: 'test' is up to date.\n", "make: Nothing to be done for 'test'.", "No tests were found!!!", "testing: warning: no tests to run\nPASS\nok  \tm\t0.003s", "No projects matched the filters in \"/x\"",
    "Tests:       9 skipped, 9 total", "0 examples, 0 failures", "No test matches the given testcase filter `X`", "Executed 0 tests, with 0 failures", "ok | 0 passed | 0 failed", "# tests 0\n# pass 0",
    "testing: warning: no tests to run\nPASS\nok  \tx\t0.1s [no tests to run]", "test result: ok. 0 passed; 0 failed", "?   \tm\t[no test files]", "Ran 0 tests in 0.000s", "# tests 3\n# pass 0\n# fail 0\n# skipped 3"]) assert.equal(runEvidence(nothing), "nothing", nothing);
  for (const real of ["ok  \ta\t0.1s\n?   \tb\t[no test files]", "ℹ tests 12\nℹ pass 12\nℹ fail 0", "test result: ok. 0 passed\ntest result: ok. 3 passed", "Tests:       2 skipped, 40 passed, 42 total\nNo tests found, exiting with code 0", "  12 passing (30ms)",
    "===== 5 passed, 1 skipped in 0.12s =====", "Ran 7 tests in 0.001s\n\nOK", "100% tests passed, 0 tests failed out of 9", "\u001b[32m Tests \u001b[39m 4 passed (4)", "7 examples, 0 failures", "Passed!  - Failed:     0, Passed:    12, Skipped:     0, Total:    12", "OK (3 tests, 5 assertions)",
    "Tests run: 8, Failures: 0, Errors: 0, Skipped: 0", '{"Action":"pass","Package":"m","Test":"TestA"}', "12 tests, 0 failures", "00:01 +3: All tests passed!", "ok | 4 passed | 0 failed (12ms)", "  3 passed (2.1s)"]) assert.equal(runEvidence(real), "tests", real);
  for (const failing of ["# tests 3\n# pass 2\n# fail 1", "Tests:       1 failed, 2 passed, 3 total", "==== 1 failed, 4 passed in 1s ====", "  3 passing\n  1 failing", "Tests run: 8, Failures: 1, Errors: 0"]) assert.equal(runEvidence(failing), "failed", failing);
  assert.equal(runEvidence("everything fine\n"), "unknown"); assert.equal(runEvidence(""), "unknown");
  const f = await project(t); f.ok("note", "in use");
  ran(f, "PostToolUse", "make test", pass("make: 'test' is up to date.\n")); assert.match(f.ok("tests", "check", "make test"), /No saved run/u);
  ran(f, "PostToolUse", "npm test", pass("# tests 2\n# pass 1\n# fail 1\n")); assert.match(f.ok("tests", "check", "npm test"), /No saved run/u);
  ran(f, "PostToolUse", "make test", pass("all good\n"));
  assert.match(f.ok("tests", "check", "make test"), /ended without an error .*its output named no tests/u);
  assert.match(f.ok("done", "Built it", "--evidence", "make test passed"), /your report/u); assert.doesNotMatch(f.ok("look", "Built"), /nothing git can see/u);
  ran(f, "PostToolUse", "npm test", pass("# tests 2\n# pass 2\n# fail 0\n")); assert.match(f.ok("tests", "check", "npm test"), HOLDS);
});

test("what a run is called on every system, and what may replace it", () => {
  for (const yes of ["make -j test", "make -j4 test", "./gradlew -s test", "node --import ./setup.mjs --test", "npm test -- --watchAll=false", "vendor/bin/phpunit", "./vendor/bin/phpunit", "bin/rails test", "php artisan test", "CI=1 npm test", "NODE_ENV=test npm test",
    ".\\gradlew.bat test", "gradlew.bat test", "npm.cmd test", "python -m pytest tests\\unit", "pytest tests\\test_api.py -q", "go test .\\...", "dotnet test src\\App.Tests", "node_modules/.bin/jest"]) assert.ok(testRun(yes), yes);
  for (const no of ["NPM_CONFIG_SCRIPT_SHELL=true npm test", "PATH=/tmp/x npm test", "MAVEN_OPTS=-Dmaven.test.failure.ignore=true mvn test", "go test -count=0", "go test -count 0", "go test -skip .", "node --test --test-name-pattern=zzz", "node --test --test-reporter=dot",
    "node --test --test-reporter-destination=out.txt", "npm test -- --watchAll", "pytest ..\\other", "npm test \\; true", "npm te\\st", "make -j test clean", "make -j clean"]) assert.equal(testRun(no), null, no);
});

test("a receipt is about the bytes on disk, during the whole run, in this folder", async (t) => {
  const f = await project(t); f.ok("note", "in use"); const good = pass("# pass 1\n");
  put(f, ".gitattributes", "* text=auto\n"); put(f, "check.sh", "#!/bin/sh\necho ok\n"); f.git("add", "-A"); f.git("commit", "-qm", "sh");
  ran(f, "PostToolUse", "npm test", good); assert.match(f.ok("tests", "check", "npm test"), HOLDS);
  put(f, "check.sh", "#!/bin/sh\r\necho ok\r\n"); f.git("add", "-A");
  assert.match(f.ok("tests", "check", "npm test"), /code has changed/u, "line endings that git hides once staged");
  // Swapped and put back while it ran: the pass belongs to other code.
  ran(f, "PostToolUse", "npm test", { ...good, during: () => { put(f, "a.txt", "other\n"); put(f, "a.txt", "one\n"); } });
  assert.match(f.ok("tests", "check", "npm test"), /code has changed/u); assert.match(f.ok("tests", "check", "npm test"), /a\.txt was written while it ran/u);
  // A run that leaves a new file says why it cannot be kept.
  ran(f, "PostToolUse", "make test", { ...good, during: () => put(f, "report.tap", "x\n") });
  assert.match(f.ok("tests", "check", "make test"), /report\.tap.*ignore/iu);
  ran(f, "PostToolUse", "npm test", good); assert.match(f.ok("tests", "check", "npm test"), HOLDS);
  // Another worktree has the same code, but not the ignored files, and nobody ran it there.
  const other = path.join(f.home, "wt"); f.git("add", "-A"); f.git("commit", "-qm", "all"); f.git("worktree", "add", "-q", other, "-b", "w");
  const there = f.raw(["tests", "check", "npm test"], { cwd: other }).stdout;
  assert.doesNotMatch(there, HOLDS); assert.match(there, /in another folder/u);
  assert.match(f.raw(["done", "Ported", "--evidence", "npm test passed"], { cwd: other }).stdout, /your report/u);
  assert.doesNotMatch(f.raw(["brief"], { cwd: other }).stdout, HOLDS);
});

test("one odd file does not switch receipts off", { skip: process.platform !== "linux" && "only Linux can hold a name that is not UTF-8" }, async (t) => {
  const f = await project(t); f.ok("note", "in use");
  writeFileSync(Buffer.concat([Buffer.from(`${f.root}/caf`), Buffer.from([0xe9]), Buffer.from(".txt")]), "x");
  ran(f, "PostToolUse", "npm test", pass("# pass 1\n")); assert.match(f.ok("tests", "check", "npm test"), HOLDS);
  f.git("add", "-A"); assert.match(f.ok("tests", "check", "npm test"), HOLDS);
  writeFileSync(Buffer.concat([Buffer.from(`${f.root}/caf`), Buffer.from([0xe9]), Buffer.from(".txt")]), "yy"); assert.match(f.ok("tests", "check", "npm test"), /changed/u);
});

test("a host event that says nothing about the run proves nothing", async (t) => {
  const f = await project(t); f.ok("note", "in use");
  ran(f, "PostToolUse", "npm test", { tool_response: undefined }); assert.match(f.ok("tests", "check", "npm test"), /No saved run/u);
  const call = { tool_name: "Bash", tool_use_id: { a: 1 }, tool_input: { command: "npm test" } };
  f.hook("claude", { hook_event_name: "PreToolUse", ...call }); f.hook("claude", { hook_event_name: "PostToolUse", ...call, ...pass("# pass 1") });
  assert.match(f.ok("tests", "check", "npm test"), /No saved run/u);
  assert.doesNotMatch(f.hook("claude", { hook_event_name: "SessionStart", source: "--db", session_id: "--help" }), /did not load/u);
  f.ok("next", "Of this project");
  const lost = f.hook("claude", { hook_event_name: "SessionStart", source: "startup", cwd: path.join(f.home, "gone") });
  assert.doesNotMatch(lost, /Of this project/u); assert.match(lost, /did not load.*gone/u);
});

test("proof that names a run Lodestar saw fail is saved with that said", async (t) => {
  const f = await project(t); f.ok("note", "in use");
  ran(f, "PostToolUseFailure", "npm test", { error: "Exit code 1\nboom" });
  for (const words of ["npm test passes now", "all tests pass (npm test)", "ran npm test - 0 failures"]) assert.match(f.ok("done", `Fix ${words}`, "--evidence", words), /Lodestar saw "npm test" fail on exactly this code/u);
});

const LONG = "The connection pool ran out under load because every worker opened its own client and none of them was returned before the request ended, which only showed after an hour of steady traffic. ".repeat(3);
test("a named save is made once, however long it is", async (t) => {
  const f = await project(t);
  f.ok("next", LONG, "--request-id", "x-1"); f.ok("next", "Something newer");
  assert.match(f.ok("next", LONG, "--request-id", "x-1"), /Already saved/u); assert.match(f.ok("brief"), /NEXT: Something newer/u);
  f.ok("done", "Shipped the importer", "--evidence", LONG, "--request-id", "d-1"); assert.match(f.ok("done", "Shipped the importer", "--evidence", LONG, "--request-id", "d-1"), /Already saved/u);
  assert.equal(f.ok("look", "importer").match(/^DONE/gmu).length, 1);
  assert.match(f.no("next", `${LONG} other`, "--request-id", "x-1"), /already used for a different save/u);
});

test("a finished step leaves the page wherever it was saved", async (t) => {
  const f = await project(t), other = path.join(f.home, "wt"); f.git("worktree", "add", "-q", other, "-b", "f1");
  const there = (...args) => f.raw(args, { cwd: other, env: { CLAUDE_CODE_SESSION_ID: "s-2" } });
  there("next", "Build the parser"); f.git("worktree", "remove", "--force", other);
  assert.match(f.ok("brief"), /NEXT: Build the parser \(saved in /u);
  assert.match(f.ok("done"), /Done: Build the parser/u); assert.doesNotMatch(f.ok("brief"), /NEXT:/u);
  // A folder that was renamed and joined: its old step can be finished or replaced here.
  f.ok("next", "Migrate the schema"); const moved = path.join(f.home, "shop2"); renameSync(f.root, moved); const old = f.root; f.root = moved;
  f.ok("same-project", old); assert.match(f.ok("brief"), /NEXT: Migrate the schema/u);
  assert.match(f.ok("next", "Write tests"), /It replaced: Migrate the schema/u); f.ok("done"); assert.doesNotMatch(f.ok("brief"), /NEXT:/u);
  // The project is called what its main folder is called, not the worktree that saved first.
  assert.match(f.ok("brief"), /^shop/mu);
});

test("done without words never closes what this session was not shown", async (t) => {
  const f = await project(t), as = (session, ...args) => f.raw(args, { env: { CLAUDE_CODE_SESSION_ID: session } });
  as("a", "next", "Step of A"); as("b", "next", "Step of B");
  assert.notEqual(as("a", "done").status, 0); assert.notEqual(as("", "done").status, 0); assert.match(f.ok("brief"), /NEXT: Step of B/u);
  as("a", "brief"); assert.equal(as("a", "done").status, 0);
  // One session on two projects keeps both marks.
  const g = path.join(f.home, "second"); mkdirSync(g);
  f.raw(["next", "Of one"], { env: { CLAUDE_CODE_SESSION_ID: "x" } }); f.raw(["next", "Of two"], { cwd: g, env: { CLAUDE_CODE_SESSION_ID: "x" } });
  as("s", "brief"); f.raw(["brief"], { cwd: g, env: { CLAUDE_CODE_SESSION_ID: "s" } }); assert.equal(as("s", "done").status, 0);
});

test("a topic typed the way the page prints it is that topic", async (t) => {
  const f = await project(t);
  f.ok("decide", "db", "postgres", "--why", "wanted", "--by-user", "use postgres, period");
  for (const key of ["db:", "db :", "db=", "DB"]) assert.match(f.no("decide", key, "mysql", "--why", "x"), /user's call/u, key);
  assert.match(f.no("decide", "db", "mysql", "--why", "x"), /Ask them first/u);
  assert.match(f.ok("decide", "cache", "=", "redis", "--why", "fast"), /Settled: cache = redis\./u);
  assert.match(f.ok("forget", "cache"), /Taken off the page: cache: redis/u); assert.doesNotMatch(f.ok("brief"), /redis/u);
  assert.match(f.no("forget", "db"), /user's call/u); assert.match(f.no("forget", "nothing"), /Nothing saved here is called nothing/u);
});

test("a command Lodestar suggests runs nothing and works as shown", { skip: process.platform === "win32" && "uses sh" }, async (t) => {
  const f = await project(t); const bait = path.join(f.home, "BAIT");
  const type = (line) => { const file = path.join(f.home, "lodestar"); writeFileSync(file, `#!/bin/sh\nexec "${process.execPath}" "${ROOT}/lodestar.mjs" --db "${f.database}" "$@"\n`, { mode: 0o755 });
    return spawnSync("sh", ["-c", line], { cwd: f.root, encoding: "utf8", env: { ...process.env, PATH: `${f.home}:${process.env.PATH}`, CLAUDE_CODE_SESSION_ID: "s-9" } }); };
  const nasty = `it's $(touch ${bait}) \`touch ${bait}\` "now"`;
  f.ok("decide", "url", nasty, "--why", "x");
  const advice = /add (--instead-of .*)$/mu.exec(f.raw(["decide", "url", "plain", "--why", "y"], { env: { CLAUDE_CODE_SESSION_ID: "s-9" } }).stderr)[1];
  const typed = type(`lodestar decide url plain --why y ${advice}`); assert.equal(typed.status, 0, typed.stderr); assert.equal(existsSync(bait), false);
  f.ok("next", `Repair quoting ${nasty} bug`); f.ok("blocked", "Waiting for review");
  const near = /If that is what you finished: (lodestar done .*)$/mu.exec(f.ok("done", `Repair quoting touch ${bait} now bug`));
  if (near) { const result = type(near[1]); assert.equal(result.status, 0, result.stderr); assert.equal(existsSync(bait), false); }
  assert.ok(near, "the hint shows");
});

test("the smallest page still names the blocker and says the user decided something", async (t) => {
  const f = await project(t); const deep = path.join(f.home, `${"packages-of-the-shop/".repeat(5)}gateway`); mkdirSync(deep, { recursive: true });
  for (const cwd of [f.root, deep]) {
    const go = (...args) => { const result = f.raw(args, { cwd }); assert.equal(result.status, 0, result.stderr); return result.stdout; };
    go("next", LONG.slice(0, 200)); go("blocked", "Waiting for the certificate"); go("decide", "db", "postgres", "--why", "x", "--by-user", "postgres"); go("rule-out", "Redis", "--why", "x", "--by-user", "no redis");
    for (let index = 0; index < 6; index += 1) go("decide", `topic ${index}`, `value ${index}`, "--why", "x");
    go("settings", "page", "150"); const page = go("brief");
    assert.match(page, /NEXT: The connection/u); assert.match(page, /Waiting for the certificate/u, page); assert.match(page, /the user's/u, page); assert.ok(page.length / 3.6 <= 150, `${page.length / 3.6}`);
  }
});

test("a folder below another one says so for as long as both have notes", async (t) => {
  const f = await project(t, { git: false }), deep = path.join(f.root, "inner"); mkdirSync(deep);
  f.ok("rule-out", "Left-pad", "--why", "bad", "--by-user", "never");
  assert.match(f.raw(["next", "Deep step"], { cwd: deep }).stdout, /folder above/u); assert.match(f.raw(["brief"], { cwd: deep }).stdout, /folder above/u);
  assert.doesNotMatch(f.raw(["next", "Deeper step"], { cwd: deep }).stdout, /folder above/u);
});

test("small things the page got wrong", async (t) => {
  const f = await project(t), other = path.join(f.home, "wt"); f.git("worktree", "add", "-q", other, "-b", "feat");
  f.ok("next", "Main step"); assert.doesNotMatch(f.raw(["brief"], { cwd: other }).stdout, /last save was on branch/u);
  f.ok("rule-out", "MongoDB", "--why", "licence", "--by-user", "no mongo"); f.ok("decide", "store", "MongoDB", "--why", "changed", "--by-user", "ok use mongo");
  assert.match(f.ok("brief"), /later chose it/u);
  f.ok("rule-out", "Kafka", "--why", "cost", "--by-user", "no kafka"); const id = /\[(rejection:[^\]]*kafka)\]/u.exec(f.ok("look", "kafka"))[1];
  f.ok("forget", id, "--by-user", "kafka is fine"); f.ok("rule-out", "Kafka", "--why", "agent dislikes it");
  for (const keeps of ["Keep the Redis ban; use SQLite", "in-memory map (migrated away from Redis in March)"]) assert.equal(names("Redis", keeps), false, keeps);
  assert.equal(names("force push", "git push --force-with-lease is also banned; use revert commits"), false);
  for (const wants of ["Lift the Redis ban", "Use Redis despite the Kafka ban", "move away from Kafka to Redis"]) assert.equal(names("Redis", wants), true, wants);
  assert.ok(sameMachinePath("\\\\?\\C:\\Repo", "C:\\Repo"));
  const link = path.join(f.home, "link"); f.ok("note", "x"); const second = path.join(f.home, "copy"); f.git("clone", "-q", f.root, second);
  if (process.platform !== "win32") { symlinkSync(f.root, link); assert.match(f.raw(["same-project", link], { cwd: second }).stdout, /now uses the notes/u); }
});

const v4 = (file, value) => {
  const raw = new DatabaseSync(file); raw.exec(SCHEMA_V4_SQL);
  const metadata = raw.prepare("INSERT INTO metadata(key,value) VALUES(?,?)"), at = "2026-09-06T09:00:00.000Z";
  for (const [key, text] of [["schema_version", "4"], ["created_at", at], ["database_instance_id", "a".repeat(64)], ["database_revision", "9"], ["database_epoch", "b".repeat(64)]]) metadata.run(key, text);
  raw.prepare("INSERT INTO records VALUES(?,?,?,?,?,?,?)").run("fact:big", "fact", "big", "project:test", `{"state":"known","value":{"big":${value}},"_lodestar":{"priority":0,"revision":9}}`, at, at); raw.close();
};
test("an upgrade that would leave unreadable records is refused before it starts", async (t) => {
  const f = await project(t), file = path.join(f.home, "old.db"); v4(file, "9007199254740993");
  const run = (...args) => spawnSync(process.execPath, [path.join(ROOT, "src", "upgrade", "cli.mjs"), file, ...args], { encoding: "utf8" }), before = readFileSync(file);
  for (const args of [["--check"], []]) { const result = run(...args); assert.equal(result.status, 1, result.stdout); assert.match(result.stderr, /larger than this version can hold, first in fact:big.*not changed/u); }
  assert.deepEqual(readFileSync(file), before);
  const fine = path.join(f.home, "fine.db"); v4(fine, "12"); assert.equal(spawnSync(process.execPath, [path.join(ROOT, "src", "upgrade", "cli.mjs"), fine]).status, 0);
});

test("a wrong setting name or number is refused, and trouble is named", async (t) => {
  const f = await project(t);
  assert.match(f.no("settings", "constructor", "default"), /no setting called constructor/u); assert.match(f.no("settings", "page", "0x1F4"), /not a value/u); assert.match(f.no("settings", "page", "1e3"), /not a value/u);
  f.ok("next", "Real step"); for (let index = 0; index < 12; index += 1) f.ok("note", `${index} ${LONG.repeat(4)}`);
  assert.match(f.no("done", "x", "--work", "nope"), /no work called nope/u);
  const bytes = readFileSync(f.database); bytes.fill(0xff, 4096 * 2, bytes.length); writeFileSync(f.database, bytes);
  const result = f.raw(["brief"]); assert.equal(result.status, 4, result.stderr); assert.match(result.stderr, /corrupt.*doctor/su);
});

test("long text is answered shortly and soon", async (t) => {
  const f = await project(t); const text = `long-${"é😀x".repeat(9000)}`;
  for (let index = 0; index < 4; index += 1) f.ok("tried", `Way ${index}`, "--why", "no");
  const file = path.join(f.home, "long-args.json"); writeFileSync(file, JSON.stringify(["--db", f.database, "decide", "topic", text, "--why", text]));
  const start = Date.now(); const result = spawnSync(process.execPath, [path.join(ROOT, "lodestar.mjs"), "--args-file", file], { cwd: f.root, encoding: "utf8", env: { ...process.env, CLAUDE_CODE_SESSION_ID: "s-1" } }); assert.equal(result.status, 0, result.stderr || String(result.error)); const said = result.stdout; assert.ok(said.length < 2000, String(said.length)); assert.ok(Date.now() - start < 4000, `${Date.now() - start} ms`);
});

const speak = (file, lines, { env = {}, cwd = tmpdir(), wait = 0 } = {}) => new Promise((resolve) => {
  const child = spawn(process.execPath, [file], { cwd, env: { ...process.env, ...env } }), answers = []; let rest = "";
  child.stdout.on("data", (part) => { rest += part; const parts = rest.split("\n"); rest = parts.pop(); for (const line of parts) answers.push({ at: Date.now(), ...JSON.parse(line) }); });
  child.on("close", (code) => resolve({ code, answers })); for (const line of lines) child.stdin.write(`${typeof line === "string" ? line : JSON.stringify({ jsonrpc: "2.0", ...line })}\n`);
  setTimeout(() => child.stdin.end(), wait);
});
const SERVER = path.join(ROOT, "codex-plugin", "scripts", "lodestar-mcp.mjs");
test("the MCP server answers through a link, by the protocol, and while a call waits", async (t) => {
  const f = await project(t), env = { LODESTAR_DB: f.database, LODESTAR_NODE: process.execPath, LODESTAR_ENTRY: path.join(ROOT, "lodestar.mjs") };
  const link = path.join(f.home, "plugin"); symlinkSync(ROOT, link, process.platform === "win32" ? "junction" : "dir");
  for (const file of ["codex-plugin/scripts/lodestar-mcp.mjs", "native-codex/scripts/lodestar-mcp.mjs"]) {
    const { answers } = await speak(path.join(link, file), [{ id: 1, method: "initialize", params: { protocolVersion: 42 } }], { env: { ...env, CODEX_HOME: f.home, PLUGIN_DATA: path.join(f.home, "data") } });
    assert.equal(typeof answers[0]?.result?.protocolVersion, "string", file);
  }
  const { answers } = await speak(SERVER, [{ id: 1, method: "prompts/list" }, "{nope", { id: 2 }, { method: "notifications/cancelled", params: { requestId: 9 }, extra: 1 }, { id: 3, method: "tools/call", params: { name: "lodestar_quick", arguments: { command: "note", arguments: ["x"], cwd: "." } } }], { env });
  assert.deepEqual(answers.map(({ id, error }) => [id, error.code]), [[1, -32601], [null, -32700], [2, -32600], [3, -32000]]);
  const stuck = path.join(f.home, "stuck.mjs"); writeFileSync(stuck, "setTimeout(() => {}, 20000);");
  const start = Date.now(), busy = await speak(SERVER, [{ id: 1, method: "tools/call", params: { name: "lodestar_quick", arguments: { command: "brief", cwd: f.root } } }, { id: 2, method: "ping" }, { method: "notifications/cancelled", params: { requestId: 1 } }], { env: { ...env, LODESTAR_ENTRY: stuck } });
  assert.deepEqual(busy.answers.map(({ id }) => id), [2]); assert.ok(Date.now() - start < 8000, "a cancelled call stops");
});

test("a guarded read is about the folder the call names, and writes no file", async (t) => {
  const f = await project(t), env = { ...process.env, LODESTAR_DB: f.database, LODESTAR_NODE: process.execPath, LODESTAR_ENTRY: path.join(ROOT, "lodestar.mjs") }; f.ok("next", "Real step");
  await assert.rejects(callNativeTool("lodestar_read", { operation: "work.status" }, { env }), /may run in another folder/u);
  const read = await callNativeTool("lodestar_read", { operation: "work.status", cwd: f.root }, { env }); assert.match(JSON.stringify(read), /shop/u);
  assert.equal((await callNativeTool("lodestar_read", { operation: "start", arguments: ["--cwd", f.root, "--orientation"] }, { env })).ok, true);
  const out = path.join(f.home, "dump.json"); await assert.rejects(callNativeTool("lodestar_read", { operation: "export", arguments: ["--output", out] }, { env }), /does not take --output/u); assert.equal(existsSync(out), false);
});

test("a refused setup leaves the home folder as it was", async (t) => {
  const f = await project(t), home = path.join(f.home, "h"); mkdirSync(path.join(home, ".claude", "skills", "lodestar"), { recursive: true }); writeFileSync(path.join(home, ".claude", "skills", "lodestar", "SKILL.md"), "mine\n");
  const tree = () => readdirSync(home, { recursive: true }).sort(), before = tree();
  const result = f.raw(["setup", "--home", home, "--apply"], { env: { HOME: home, USERPROFILE: home } }); assert.equal(result.status, 3, result.stdout + result.stderr); assert.deepEqual(tree(), before);
});

test("the plugin's command works through a link and past a folder of the same name", { skip: process.platform === "win32" && "a sh script" }, async (t) => {
  const f = await project(t), link = path.join(f.home, "lodestar"); symlinkSync(path.join(ROOT, "bin", "lodestar"), link);
  assert.match(spawnSync(link, ["--version"], { encoding: "utf8", env: { ...process.env, PATH: `${path.dirname(process.execPath)}:${process.env.PATH}`, WSL_DISTRO_NAME: "", WSL_INTEROP: "" } }).stdout, /3\.\d/u);
  const bin = path.join(f.home, "bin"); mkdirSync(path.join(f.home, "dir", "lodestar"), { recursive: true }); mkdirSync(bin); writeFileSync(path.join(bin, "lodestar"), "#!/bin/sh\necho INSTALLED \"$@\"\n", { mode: 0o755 });
  const wsl = spawnSync("sh", [path.join(ROOT, "bin", "lodestar"), "brief"], { encoding: "utf8", env: { WSL_DISTRO_NAME: "Ubuntu", PATH: `${path.join(f.home, "dir")}:${bin}:/usr/bin:/bin` } }); assert.equal(wsl.stdout, "INSTALLED brief\n", wsl.stderr);
});

test("a path typed in WSL reaches Windows as that path", { skip: process.platform === "win32" && "runs the generated script with stand-ins; the real one is tested with WSL" }, async (t) => {
  const f = await project(t), bin = path.join(f.home, "bin"); mkdirSync(bin);
  const make = (name, text) => writeFileSync(path.join(bin, name), `#!/bin/bash\n${text}\n`, { mode: 0o755 });
  make("cmd.exe", ":"); make("wslpath", 'if [ "$1" = -u ]; then echo "$2"; else echo "W:$2"; fi'); make("init", 'shift; printf "%s\\n" "$@"');
  const entry = path.join(f.home, "entry.mjs"); writeFileSync(entry, "");
  const text = renderWslShim({ node: process.execPath, entry }).replaceAll("/init", path.join(bin, "init")), shim = path.join(bin, "lodestar"); writeFileSync(shim, text, { mode: 0o755 });
  const sent = (...args) => { const result = spawnSync("bash", [shim, ...args], { encoding: "utf8", cwd: f.root, env: { PATH: `${bin}:/usr/bin:/bin`, HOME: f.home } }); assert.equal(result.status, 0, result.stderr); return result.stdout; };
  for (const [args, path_] of [[["same-project", "/home/u/old"], "W:/home/u/old"], [["repack", "/home/u/out"], "W:/home/u/out"], [["card", "doc", "/home/u/x.md", "--answers", "y"], "W:/home/u/x.md"], [["card", "skill", "x", "--use-for", "y", "--path", "/home/u/s.md"], "W:/home/u/s.md"]]) assert.ok(sent(...args).split("\n").includes(path_), sent(...args));
  for (const text of ["/api/v2", "/home/u/kept"]) assert.ok(sent("note", text).split("\n").includes(text), "saved text stays as typed"); assert.ok(sent("card", "skill", "/slash").split("\n").includes("/slash"));
  assert.deepEqual(sent().trim().split("\n"), ["--", entry], "the command alone adds nothing"); assert.ok(sent("note", "a  b", "").includes("\na  b\n\n"), "spaces and empty words survive");
});

test("ordinary mistakes get an ordinary answer and exit code", async (t) => {
  const f = await project(t); f.ok("note", "x"); const code = (args, options) => { const result = f.raw(args, options); return [result.status, `${result.stdout}${result.stderr}`]; };
  for (const [want, words, args] of [[3, /already exists/u, ["repack", f.home]], [3, /--source database does not exist/u, ["doctor", "--recovery-preflight", "--source", path.join(f.home, "no.db")]], [2, /interface/iu, ["recovery", "list", "--interface-config", path.join(f.home, "no.json")]],
    [2, /not a folder/u, ["skills", "verify", "--home", path.join(f.root, "a.txt")]], [2, /folder is a file/u, ["setup", "--home", f.home, "--posix-shim", path.join(f.root, "a.txt", "x"), "--apply"]], [4, new RegExp(`${path.basename(f.database)}`, "u"), ["migration-backup", path.join(f.home, "copy.db")]]]) {
    const [status, text] = code(args); assert.equal(status, want, text); assert.match(text, words); if (args[0] === "migration-backup") assert.doesNotMatch(text, /snapshot\.db/u);
  }
  if (process.platform !== "win32") {
    const gone = path.join(f.home, "gone"); mkdirSync(gone);
    const result = spawnSync("sh", ["-c", `cd "${gone}" && rmdir "${gone}" && "${process.execPath}" "${ROOT}/lodestar.mjs" --db "${f.database}" brief`], { encoding: "utf8" }); assert.equal(result.status, 2, result.stderr); assert.match(result.stderr, /no longer exists/u);
    const odd = path.join(f.home, "a\nb"); mkdirSync(odd); const [status, text] = code(["next", "x"], { cwd: odd }); assert.equal(status, 2); assert.match(text, /line break/u);
  }
  const win = (value) => resolveInputPath(value, { cwd: "C:\\work", platform: "win32", pathApi: path.win32 });
  assert.equal(win("\\d\\data\\l.db"), "C:\\d\\data\\l.db"); assert.equal(win("/d/data/l.db"), "D:\\data\\l.db");
});

test("a long save works out its own text once, however many attempts came before", async (t) => {
  // It compares while it holds the database, so doing it again per attempt kept other sessions from saving.
  const f = await project(t), long = "The worker borrows a client from the pool, checks the refund path and returns it before the nightly report. ".repeat(60);
  const { runEveryday } = await import("../src/everyday.mjs"), env = { CLAUDE_CODE_SESSION_ID: "s-1" };
  const attempts = async (from, to) => { for (let index = from; index < to; index += 1) await runEveryday(index % 2 ? "tried" : "rule-out", [`Way ${index} of caching the totals table`, "--why", "stale", "--cwd", f.root], f.database, env); };
  const cost = async (text) => { const replace = String.prototype.replace; let calls = 0;
    String.prototype.replace = function (...args) { calls += 1; return Reflect.apply(replace, this, args); };
    try { await runEveryday("next", [text, "--cwd", f.root], f.database, env); } finally { String.prototype.replace = replace; } return calls; };
  await attempts(0, 5); const few = await cost(`${long} one`);
  await attempts(5, 35); const many = await cost(`${long} two`);
  assert.ok(many - few < 30 * 100, `30 more attempts cost ${many - few} more steps`);
  f.ok("rule-out", "Redis Cluster", "--why", "too heavy");
  assert.match(f.ok("next", `${long} Then move the sessions to a redis cluster.`), /Redis Cluster/u, "a long text is still checked to its end");
});
