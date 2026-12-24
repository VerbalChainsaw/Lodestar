import assert from "node:assert/strict";
import { spawn, spawnSync } from "node:child_process";
import { chmodSync, existsSync, mkdirSync, utimesSync, writeFileSync } from "node:fs";
import { cp, mkdtemp, readFile, realpath, rename, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { clip } from "../src/recall.mjs";
import { readSettings, writeSetting } from "../src/settings.mjs";
import { testRun } from "../src/test-commands.mjs";
import { checkReceipts, describeReceipt } from "../src/test-receipts.mjs";
import { ROOT, SESSION, project } from "./helpers/everyday.mjs";

test("the page keeps the next step and newest choices however much is saved", async (t) => {
  const f = await project(t);
  f.ok("next", "Write the refund test");
  for (let index = 1; index <= 30; index += 1) f.ok("decide", `topic ${index}`, `choice ${index}`, "--why", `reason ${index}, with enough words to be a real one that fills some room`);
  f.ok("tried", "Caching the cart total", "--why", "went stale after refunds");
  const page = f.ok("brief");
  assert.match(page, /NEXT: Write the refund test/u);
  assert.match(page, /topic 30: choice 30 \(reason 30,/u);
  assert.match(page, /\d+ more: lodestar look decisions/u);
  assert.match(page, /Caching the cart total: failed .*went stale after refunds/u);
  assert.ok(page.length < 500 * 3.7, `${page.length} characters`);
  // The same store read the older way keeps the step too.
  const start = JSON.parse(f.raw(["start", "--cwd", f.root, "--orientation"]).stdout);
  assert.equal(start.data.next_action.text, "Write the refund test");
  assert.equal(start.data.decisions.items[0].key, "topic 30");
});

test("Claude Code's session name identifies a save, and a terminal says it is one", async (t) => {
  const f = await project(t);
  f.ok("decide", "database", "sqlite", "--why", "one file");
  const event = () => JSON.parse(f.raw(["decision", "show", "database", "--cwd", f.root]).stdout).data.facts[0];
  assert.equal(event().session, "s-1");
  const result = f.raw(["decide", "queue", "none", "--why", "not needed"], { env: { CLAUDE_CODE_SESSION_ID: "" } });
  assert.equal(result.status, 0, result.stderr);
  assert.equal(JSON.parse(f.raw(["decision", "show", "queue", "--cwd", f.root]).stdout).data.facts[0].actor, "terminal");
});

test("invalid everyday first-save syntax does not initialize a store", async (t) => {
  const f = await project(t, { git: false });
  for (const command of ["note", "next", "tried", "rule-out", "decide", "blocked", "unblocked", "forget", "card"]) {
    const result = f.raw([command, "--json"]);
    assert.equal(result.status, 2, command);
    assert.equal(result.stdout, "", command);
    assert.equal(JSON.parse(result.stderr).error.code, "missing_argument", command);
    assert.equal(existsSync(f.database), false, command);
  }
  assert.match(f.ok("next", "First valid save"), /Next step saved/u);
  assert.equal(existsSync(f.database), true);
});

test("one-line saves say what changed and keep the old answer", async (t) => {
  const f = await project(t);
  f.ok("decide", "database", "sqlite", "--why", "one file");
  assert.match(f.ok("decide", "database", "postgres", "--why", "two writers"), /It was: sqlite \(one file\)/u);
  assert.match(f.ok("look", "sqlite"), /DROPPED: database: sqlite, replaced by postgres/u);
  f.ok("next", "Write the refund test");
  assert.match(f.ok("done", "write the refund test", "--evidence", "npm test passed"), /That was the saved next step/u);
  assert.doesNotMatch(f.ok("brief"), /NEXT:/u);
  assert.match(f.no("decide", "database", "mysql"), /Say why/u);
  assert.equal(JSON.parse(f.raw(["note", "Prices are in cents", "--json"]).stdout).operation, "note");
});

test("generic host hook accepts the complete real CLI response but rejects contradictory process evidence", async (t) => {
  const f = await project(t);
  f.ok("next", "Preserve the boundary witness");
  const shim = path.join(f.home, "real-core-with-boundary-fault.mjs");
  await writeFile(shim, `import {spawnSync} from "node:child_process";
const child=spawnSync(process.execPath,[${JSON.stringify(path.join(ROOT,"lodestar.mjs"))},...process.argv.slice(2)],{env:process.env,encoding:"utf8"});
const value=JSON.parse(child.stdout);
switch(process.env.LODESTAR_TEST_BOUNDARY){
case "warning": process.stdout.write("Warning: injected synthetic diagnostic\\n"); break;
case "wrong": value.operation="doctor"; break;
case "shape": delete value.next; break;
case "duplicate": process.stderr.write(child.stdout); break;
case "exit": process.exitCode=1; break;
}
process.stdout.write(JSON.stringify(value)+"\\n");`);
  for (const host of ["claude", "codex"]) {
    const begin = (mode) => JSON.parse(f.hook(host,{hook_event_name:"SessionStart",source:"startup"},
      {LODESTAR_NODE:process.execPath,LODESTAR_ENTRY:shim,LODESTAR_TEST_BOUNDARY:mode,LODESTAR_OPERATION_LOG_DISABLE:"1"}));
    for(const mode of ["normal","warning"]){
      const result=begin(mode);
      assert.match(result.hookSpecificOutput.additionalContext,/Preserve the boundary witness/u,`${host} ${mode}`);
    }
    for(const mode of ["wrong","shape","duplicate","exit"]){
      const result=begin(mode);
      assert.equal(result.systemMessage,"Lodestar did not load: its answer could not be confirmed.",`${host} ${mode}`);
      assert.doesNotMatch(result.hookSpecificOutput.additionalContext,/Preserve the boundary witness/u,mode);
    }
    assert.equal(JSON.parse(f.hook(host,{hook_event_name:"SessionStart",source:"startup"},{LODESTAR_NODE:process.execPath,LODESTAR_ENTRY:path.join(f.home,"none.mjs"),LODESTAR_OPERATION_LOG_DISABLE:"1"})).systemMessage,
      "Lodestar did not load: it gave no readable answer.",`${host}: a damaged install is named in plain words`);
  }
});

test("both hosts load the page by themselves, and nothing that breaks stops a session", async (t) => {
  const f = await project(t);
  const begin = (host, env, source = "startup") => JSON.parse(f.hook(host, { hook_event_name: "SessionStart", source }, env) || "null");
  assert.match(begin("claude").hookSpecificOutput.additionalContext, /nothing saved yet/u);
  assert.equal(existsSync(f.database), false, "looking must not create a store");
  assert.equal(f.hook("claude", { hook_event_name: "PreCompact" }), "");
  f.ok("next", "Write the refund test");
  for (const host of ["claude", "codex"]) assert.match(begin(host, {}, "compact").hookSpecificOutput.additionalContext, /just summarized[\s\S]*NEXT: Write the refund test/u);
  assert.match(begin("codex").hookSpecificOutput.additionalContext, /After a test run, save how it ended/u);
  assert.doesNotMatch(begin("claude").hookSpecificOutput.additionalContext, /After a test run/u);
  assert.match(f.hook("claude", { hook_event_name: "PreCompact" }), /^Keep in the summary/u);
  assert.equal(f.hook("codex", { hook_event_name: "PreCompact" }), "", "Codex rejects plain text here");
  f.ok("settings", "start", "remind", "--here");
  const reminder = begin("claude").hookSpecificOutput.additionalContext;
  assert.match(reminder, /not loaded\. To load them: lodestar brief/u); assert.ok(reminder.length < 200);
  f.ok("settings", "start", "off");
  assert.match(begin("claude").hookSpecificOutput.additionalContext, /not loaded/u, "this project's own setting wins");
  f.ok("settings", "start", "default", "--here");
  assert.equal(begin("claude"), null);
  assert.match(begin("claude", { LODESTAR_START: "on" }).hookSpecificOutput.additionalContext, /NEXT:/u);
  await writeFile(f.database, "not a database");
  const broken = begin("claude", { LODESTAR_START: "on" });
  assert.match(broken.hookSpecificOutput.additionalContext, /could not load[\s\S]*Work can go on/u);
  assert.match(broken.systemMessage, /did not load/u);
  assert.equal(f.hook("claude", { hook_event_name: "PreCompact" }), "");
  assert.equal(f.hook("claude", "not json"), "");
});

test("a blocker stays in view until someone clears it, and a failed try is still owed", async (t) => {
  const f = await project(t);
  f.ok("next", "Ship refunds");
  const id = /unblocked (\S+)/u.exec(f.ok("blocked", "The Stripe test key is missing"))[1];
  for (let index = 1; index <= 12; index += 1) f.ok("decide", `topic ${index}`, "x".repeat(120), "--why", "y".repeat(120));
  assert.match(f.ok("brief"), /NEXT: Ship refunds\nBLOCKED until someone clears it:\n- The Stripe test key is missing/u);
  assert.match(f.ok("done", "Ship refunds", "--work", id), /blocker was never cleared/u);
  assert.match(f.ok("brief"), /The Stripe test key is missing/u);
  f.ok("unblocked", id, "--how", "The user added it");
  assert.doesNotMatch(f.ok("brief"), /Stripe/u);
});

test("a choice someone else settled is replaced only knowingly, and a named save happens once", async (t) => {
  const f = await project(t), other = { env: { CLAUDE_CODE_SESSION_ID: "s-2" } };
  f.ok("decide", "database", "postgres", "--why", "two writers");
  const refused = f.raw(["decide", "database", "sqlite", "--why", "simple"], other);
  assert.match(refused.stderr, /already settled: postgres \(two writers\)/u);
  assert.equal(f.raw(["decide", "database", "sqlite", "--why", "simple", "--instead-of", "postgres"], other).status, 0);
  f.ok("tried", "Caching totals", "--why", "stale", "--request-id", "try-1");
  assert.match(f.ok("tried", "Caching totals", "--why", "stale", "--request-id", "try-1"), /Nothing was saved twice/u);
  assert.match(f.no("tried", "Something else", "--why", "slow", "--request-id", "try-1"), /already used for a different save/u);
  assert.match(f.ok("tried", "Caching totals", "--why", "stale again"), /2 times now/u);
});

test("what was ruled out or already failed is said before it is repeated", async (t) => {
  const f = await project(t);
  f.ok("rule-out", "Redis", "--why", "too much to run", "--by-user", "no Redis, ever");
  assert.match(f.no("decide", "queue", "Redis streams", "--why", "fast"), /reported as the user's call/u);
  assert.equal(f.raw(["decide", "queue", "Memcached instead of Redis", "--why", "lighter"]).status, 0);
  f.ok("tried", "Caching the cart total", "--why", "went stale");
  assert.match(f.ok("decide", "cart", "cache the cart total", "--why", "speed"), /Already tried/u);
  f.ok("decide", "cart", "compute it", "--why", "always right");
  assert.match(f.ok("decide", "cart", "cache the cart total", "--why", "speed"), /This answer was dropped before/u);
  f.ok("settings", "guard", "warn");
  assert.match(f.ok("decide", "queue", "Redis streams", "--why", "fast"), /reported as the user's call/u);
});

test("help is short for agents and complete for programs", async (t) => {
  const f = await project(t), program = { env: { CLAUDE_CODE_SESSION_ID: "" } };
  for (const args of [["--help"], ["help"], []]) { const { stdout } = f.raw(args); assert.match(stdout, /^Lodestar keeps/u); assert.ok(stdout.length < 3_000); }
  assert.ok(f.ok("decision", "--help").length < 600);
  for (const [args, options] of [[["--help"], program], [["--help", "--full"], {}], [["help", "--full"], {}]]) {
    assert.ok(JSON.parse(f.raw(args, options).stdout).data.operations.length > 20);
  }
  assert.equal(JSON.parse(f.raw(["decision", "--help"], program).stdout).data.command, "decision");
});

test("the one-line tool saves for hosts without a shell, once per call", async (t) => {
  const f = await project(t);
  const { callNativeTool } = await import("../codex-plugin/scripts/lodestar-mcp.mjs");
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION.includes(name))), LODESTAR_DB: f.database };
  const quick = (command, ...args) => callNativeTool("lodestar_quick", { command, arguments: args, cwd: f.root }, { env });
  assert.match((await quick("decide", "database", "postgres", "--why", "two writers")).text, /^Settled/u);
  assert.match((await quick("brief")).text, /database: postgres/u);
  assert.equal(JSON.parse(f.raw(["decision", "show", "database", "--cwd", f.root]).stdout).data.facts[0].actor, "mcp");
  await assert.rejects(quick("settings", "start", "off"), (error) => {
    assert.equal(error.code, "unknown_operation");
    assert.equal(error.message, "Unknown quick operation.");
    assert.match(error.action, /No write was dispatched/u);
    return true;
  });
});

test("a moved or copied project is recognized, and joined only when told", async (t) => {
  const f = await project(t);
  f.ok("next", "Ship refunds"); f.ok("decide", "database", "postgres", "--why", "two writers");
  const old = f.root, moved = path.join(f.home, "store-app");
  await rename(old, moved); f.root = moved;
  const page = f.ok("brief");
  assert.match(page, /nothing saved for this project yet[\s\S]*same first commit as "shop"/u);
  assert.doesNotMatch(page, /Ship refunds/u, "a match is a question, not a merge");
  f.ok("note", "Written before joining");
  f.ok("same-project", old);
  const joined = f.ok("brief");
  assert.match(joined, /Ship refunds/u); assert.match(joined, /postgres/u); assert.match(joined, /Written before joining/u);
  f.ok("decide", "database", "mysql", "--why", "cheaper", "--by-user", "use mysql");
  assert.match(f.ok("brief"), /database: mysql/u);
  assert.match(f.no("same-project", path.join(f.home, "never")), /Nothing is saved/u);
});

test("a test result counts only for exactly the code it ran on", async (t) => {
  const f = await project(t);
  let runs = 0;
  const ran = (event, command, { during, ...extra } = {}) => {
    const call = { tool_name: "Bash", tool_use_id: `t${runs += 1}`, tool_input: { command, ...extra.input } };
    assert.equal(f.hook("claude", { hook_event_name: "PreToolUse", ...call }), "", "a hook before a command must say nothing");
    during?.(); f.hook("claude", { hook_event_name: event, ...call, tool_response: { stdout: "# pass 3" }, ...extra });
  };
  const last = () => f.ok("tests");
  ran("PostToolUse", "npm test"); assert.equal(existsSync(f.database), false, "a project that never used Lodestar stays untouched");
  f.ok("note", "Prices are in cents");
  ran("PostToolUse", "npm test"); assert.match(last(), /npm test: passed .* nothing git can see has changed since/u);
  await writeFile(path.join(f.root, "a.txt"), "two\n"); assert.match(last(), /the code has changed since/u);
  ran("PostToolUse", "npm test"); assert.match(last(), /nothing git can see has changed since/u);
  f.git("commit", "-qam", "two"); assert.match(last(), /nothing git can see has changed since/u, "committing the same files changes nothing");
  await writeFile(path.join(f.root, "new.txt"), "x"); assert.match(last(), /the code has changed since/u);
  ran("PostToolUseFailure", "npm test", { error: "Exit code 1\nboom" }); assert.match(last(), /npm test: failed .* nothing git can see has changed since/u);
  writeFileSync(path.join(f.root, "a.txt"), "steady\n");
  ran("PostToolUse", "npm test", { during: () => writeFileSync(path.join(f.root, "a.txt"), "changed while it ran\n") });
  assert.match(last(), /npm test: failed .* code has changed since/u, "code that moved during the run was not tested");
  ran("PostToolUse", "npm test 2>&1"); assert.match(last(), /npm test: passed .* nothing git can see has changed since/u, "joined outputs are the same run");
  assert.match(f.ok("tests", "check", "npm test 2>&1"), /npm test: passed/u);
  // None of these says how a test run ended.
  for (const [event, command, extra] of [["PostToolUse", "npm test | tail -3"], ["PostToolUse", "npm test || true"], ["PostToolUse", "npm run build"],
    ["PostToolUse", "pytest", { input: { run_in_background: true } }], ["PostToolUseFailure", "pytest", { error: "timed out" }], ["PostToolUse", "API_TOKEN=abc npm test"], ["PostToolUse", "npm test\necho finished"], ["PostToolUse", "npm test & echo done"], ["PostToolUse", "npm test > out.txt 2>&1"], ["PostToolUse", "npm test 2>&1 | tail -3"], ["PostToolUse", "npm test 2>&1 & echo done"], ["PostToolUse", "npm test 2>&1 2>x"], ["PostToolUse", "pytest --db postgres://u:pw@h/x"],
    ["PostToolUse", "npx jest --listTests"], ["PostToolUse", "pytest --version"], ["PostToolUse", "cargo test --no-run"], ["PostToolUse", "npm run test-server"], ["PostToolUse", "npm test -- --help"]]) ran(event, command, extra);
  assert.equal(last().trim().split("\n").length, 2, last());
  f.hook("codex", { hook_event_name: "PostToolUse", tool_input: { command: "pytest" }, tool_response: "Process exited with code 0\nOutput:\n2 failing" });
  assert.equal(last().trim().split("\n").length, 2, "Codex has to say how it ended");
  assert.match(f.ok("tests", "record", "pytest", "--result", "passed"), /Saved/u);
  assert.match(f.ok("tests", "check", "pytest"), /own word\. .*Lodestar did not see it run/u);
  f.ok("settings", "tests", "off"); await writeFile(path.join(f.root, "a.txt"), "three\n"); ran("PostToolUse", "npm test");
  assert.match(f.ok("tests", "check", "npm test"), /changed since/u);
});

test("a card points at one part of a document and says when that part changed", async (t) => {
  const f = await project(t), file = path.join(f.root, "orders.md");
  await writeFile(file, "# Orders\n\n## Refunds\nold\n\n## Other\nz\n");
  assert.match(f.ok("card", "doc", "orders.md", "--section", "Refunds", "--answers", "how refunds change totals"), /lines 3-5/u);
  f.ok("card", "skill", "release", "--use-for", "publishing a version");
  assert.match(f.ok("brief"), /SKILLS:\n- release: publishing a version[\s\S]*orders\.md lines 3-5: how refunds change totals\n/u);
  await writeFile(file, "# Orders\n\nintro\n\n## Refunds\nold\n\n## Other\nchanged\n");
  assert.match(f.ok("brief"), /orders\.md lines 5-7: how refunds change totals\n/u, "moving it is not changing it");
  await writeFile(file, "# Orders\n\n## Refunds\nnew\n\n## Other\nz\n");
  assert.match(f.ok("brief"), /\[changed since this was written\]/u);
  assert.match(f.no("card", "doc", "orders.md", "--section", "Nope", "--answers", "x"), /no heading/u);
});

test("finishing one job never clears a different next step that shares a word", async (t) => {
  const f = await project(t);
  f.ok("next", "Deploy the shop");
  assert.match(f.ok("done", "Wrote the deploy docs"), /next step is still: Deploy the shop/u);
  assert.match(f.ok("done", "Deployed the shop"), /still: Deploy the shop\. If this finished it, run: lodestar done/u);
  assert.match(f.ok("done"), /That was the saved next step/u);
  f.ok("next", "Migrate orders table step 2");
  assert.match(f.ok("done", "Migrate orders table step 1"), /next step is still: Migrate orders table step 2/u);
  assert.match(f.ok("done", "Fixed a typo", "--next", "Polish the footer"), /replaced a step you did not name: Migrate orders table step 2/u);
  assert.match(f.ok("look", "orders table"), /EARLIER NEXT STEP.*Migrate orders table step 2/u);
});

const as = (session) => ({ env: { CLAUDE_CODE_SESSION_ID: session } });
test("two blockers stay two blockers, whoever reports them", async (t) => {
  const f = await project(t);
  f.ok("next", "Ship refunds"); f.ok("blocked", "The Stripe key is missing");
  const second = f.raw(["blocked", "The production database is frozen"], as("s-2")).stdout;
  f.ok("blocked", "The Stripe key is missing");
  const page = f.ok("brief");
  assert.equal(page.match(/Stripe key is missing/gu).length, 1, page); assert.match(page, /production database is frozen/u);
  f.ok("unblocked", /unblocked (\S+)/u.exec(second)[1], "--how", "thawed");
  assert.match(f.ok("brief"), /Stripe key is missing/u); assert.doesNotMatch(f.ok("brief"), /frozen/u);
});

test("saves made at the same moment all arrive, the first ones too", async (t) => {
  const f = await project(t);
  const env = { ...Object.fromEntries(Object.entries(process.env).filter(([name]) => !SESSION.includes(name))), CLAUDE_CODE_SESSION_ID: "s-1" };
  const results = await Promise.all(Array.from({ length: 6 }, (_, index) => new Promise((resolve) => {
    const child = spawn(process.execPath, [path.join(ROOT, "lodestar.mjs"), "--db", f.database, "note", `Parallel fact ${index}`], { cwd: f.root, env });
    let errors = ""; child.stderr.on("data", (text) => { errors += text; }); child.on("close", (code) => resolve({ code, errors }));
  })));
  assert.deepEqual(results.filter(({ code }) => code !== 0), []);
  assert.equal(f.ok("look", "parallel fact").trim().split("\n").length, 6);
});

test("proof counts as seen only when it names the run and nothing else", async (t) => {
  const f = await project(t);
  f.ok("note", "Start");
  const call = { tool_name: "Bash", tool_use_id: "t1", tool_input: { command: "npm test" } };
  for (const event of ["PreToolUse", "PostToolUse"]) f.hook("claude", { hook_event_name: event, ...call, tool_response: { stdout: "# pass 3" } });
  for (const [index, claim] of ["did NOT run npm test", "npm test:integration has 4 failures", "npm test was skipped"].entries()) {
    assert.match(f.ok("done", `Part ${index}`, "--evidence", claim), /did not see it itself/u, claim);
  }
  assert.match(f.ok("done", "The real one", "--evidence", "npm test passed"), /Lodestar saw "npm test" pass/u);
});

test("a receipt notices submodules, worktrees and file modes", async (t) => {
  const f = await project(t), record = (...args) => f.raw(["tests", "record", "npm test", "--result", "passed", ...args]);
  const nested = path.join(f.root, "vendor"); mkdirSync(nested);
  const inner = (...args) => assert.equal(spawnSync("git", args, { cwd: nested, encoding: "utf8" }).status, 0, args.join(" "));
  inner("init", "-q"); inner("config", "user.email", "t@example.invalid"); inner("config", "user.name", "t");
  writeFileSync(path.join(nested, "lib.js"), "v1\n"); inner("add", "-A"); inner("commit", "-qm", "one");
  record(); assert.match(f.ok("tests"), /The code is the same/u);
  writeFileSync(path.join(nested, "lib.js"), "BROKEN\n"); assert.match(f.ok("tests"), /code has changed since/u);
  record(); inner("commit", "-qam", "two"); assert.match(f.ok("tests"), /code has changed since/u);
  await rm(nested, { recursive: true, force: true });
  const other = path.join(f.home, "other"); f.git("worktree", "add", "-q", other);
  record(); writeFileSync(path.join(other, "a.txt"), "elsewhere\n");
  f.raw(["tests", "record", "npm test", "--result", "failed"], { cwd: other });
  assert.match(f.ok("tests", "check", "npm test"), /npm test: passed .*The code is the same/u, "another worktree's result must not push this one out");
  f.ok("settings", "start", "off", "--here");
  assert.equal(f.hook("claude", { hook_event_name: "SessionStart", cwd: other }), "", "one project, one setting");
  if (process.platform !== "win32") { chmodSync(path.join(f.root, "a.txt"), 0o755); assert.match(f.ok("tests", "check", "npm test"), /code has changed since/u); }
});

test("two folders that settled one topic differently can settle it after they are joined", async (t) => {
  const f = await project(t), first = f.root, copy = path.join(f.home, "copy");
  f.ok("decide", "Database", "postgres", "--why", "two writers");
  await cp(first, copy, { recursive: true }); f.root = copy;
  f.ok("decide", "Database", "mysql", "--why", "cheap"); f.ok("same-project", first);
  assert.match(f.ok("brief"), /Two current answers for "Database": (?:postgres or mysql|mysql or postgres)/u);
  assert.match(f.ok("look", "database"), /NOT SETTLED/u);
  f.ok("decide", "Database", "sqlite", "--why", "one file");
  const page = f.ok("brief"); assert.match(page, /Database: sqlite/u); assert.doesNotMatch(page, /Two current answers/u);
  assert.match(f.ok("same-project", first), /already share/u);
  f.root = first; assert.match(f.ok("same-project", copy), /already share/u);
});

test("what the user ruled out can be lifted on their word, and letter case is not a new topic", async (t) => {
  const f = await project(t);
  f.ok("rule-out", "Redis", "--why", "too much to run", "--by-user", "no Redis");
  assert.equal(f.raw(["decide", "store", "Replace Redis with memcached", "--why", "lighter"]).status, 0);
  const lifted = f.ok("decide", "cache", "Redis", "--why", "fast", "--by-user", "ok, use redis here");
  const ban = /lodestar forget (\S+)/u.exec(lifted)[1];
  assert.match(f.no("forget", ban), /--by-user/u); f.ok("forget", ban, "--by-user", "Redis is fine now");
  assert.equal(f.raw(["decide", "queue", "Redis streams", "--why", "fast"]).status, 0);
  assert.match(f.raw(["decide", "CACHE", "memcached", "--why", "x", "--instead-of", "Redis"], as("s-2")).stderr, /is saved as the user's call/u);
});

test("opposite attempts stay apart, long notes are found whole, and a request name belongs to one project", async (t) => {
  const f = await project(t);
  f.ok("tried", "Migrations without a lock", "--why", "two ran at once and the walrus table broke");
  assert.match(f.ok("tried", "Migrations with a lock", "--why", "fine", "--worked"), /Still on the don't-repeat list: "Migrations without a lock"/u);
  assert.match(f.ok("brief"), /Migrations without a lock: failed/u);
  f.ok("note", `${"plain words ".repeat(20)}zebra`);
  assert.match(f.ok("look", "zebra"), /NOTE:/u); assert.match(f.ok("look", "walrus"), /FAILED: Migrations without a lock/u); assert.match(f.ok("look", "migrations lock"), /WORKED:/u);
  f.ok("next", "Same words", "--request-id", "q1");
  const other = path.join(f.home, "second"); mkdirSync(other);
  assert.match(f.raw(["next", "Same words", "--request-id", "q1"], { cwd: other }).stdout, /Next step saved/u);
  const below = path.join(other, "sub"); mkdirSync(below);
  assert.match(f.raw(["brief"], { cwd: below }).stdout, /saved for the folder above it/u);
});

test("two settings changed at once are both kept, and a forgotten lock does not block for good", async (t) => {
  const f = await project(t), changes = [["start", "remind"], ["tests", "off"], ["guard", "warn"], ["page", "700"]];
  await Promise.all(changes.map((change) => new Promise((resolve) => spawn(process.execPath,
    [path.join(ROOT, "lodestar.mjs"), "--db", f.database, "settings", ...change], { cwd: f.root }).on("close", resolve))));
  assert.deepEqual(JSON.parse(await readFile(path.join(path.dirname(f.database), "settings.json"), "utf8")), { start: "remind", tests: "off", guard: "warn", page: 700 });
  const lock = path.join(path.dirname(f.database), "settings.json.lock"); writeFileSync(lock, ""); utimesSync(lock, 1, 1);
  assert.match(f.ok("settings", "start", "on"), /start is now on/u); assert.equal(existsSync(lock), false);
});

test("a user's no stops the thing itself, not a chance overlap of words", async (t) => {
  const f = await project(t);
  f.ok("rule-out", "browser caching", "--why", "stale prices", "--by-user", "no browser caching");
  assert.match(f.no("decide", "speed", "Use browser caching for prices", "--why", "fast"), /reported as the user's call/u);
  assert.match(f.no("decide", "browser", "caching", "--why", "fast"), /reported as the user's call/u);
  const other = f.raw(["decide", "server", "Server caching, tested in every browser", "--why", "fresh"]);
  assert.equal(other.status, 0, other.stderr); assert.match(other.stdout, /Ruled out, reported/u, "still worth a mention");
});

test("a blocker said twice is one blocker, an older reason stays findable, and the page holds its size", async (t) => {
  const f = await project(t);
  f.ok("next", "Ship refunds"); f.ok("blocked", "The key is missing"); f.ok("blocked", "The freeze is on");
  assert.match(f.ok("blocked", "the key is missing."), /Already saved/u);
  f.ok("tried", "Caching totals", "--why", "the walrus broke"); f.ok("tried", "Caching totals", "--why", "too slow");
  assert.match(f.ok("look", "walrus"), /Caching totals/u);
  for (let index = 0; index < 5; index += 1) f.raw(["blocked", `Blocker ${index} ${"long words ".repeat(60)}`], as(`s-${index}`));
  f.ok("next", "A step ".repeat(200)); f.ok("settings", "page", "300");
  const page = f.ok("brief"); assert.ok(page.length < 300 * 3.7, `${page.length} characters`);
  assert.match(page, /NEXT: A step/u); assert.match(page, /BLOCKED/u); assert.match(page, /more: lodestar look blocked/u);
});

test("joining two folders can be undone", async (t) => {
  const f = await project(t), first = f.root, copy = path.join(f.home, "copy"), empty = path.join(f.home, "empty");
  f.ok("decide", "database", "postgres", "--why", "two writers");
  await cp(first, copy, { recursive: true }); await cp(first, empty, { recursive: true });
  f.root = copy; f.ok("note", "Only in the copy"); f.ok("same-project", first); assert.match(f.ok("brief"), /postgres/u);
  f.ok("same-project", "--undo"); assert.doesNotMatch(f.ok("brief"), /postgres/u); assert.match(f.ok("brief"), /Only in the copy/u);
  f.root = empty; f.ok("same-project", first); assert.match(f.ok("brief"), /postgres/u);
  f.ok("same-project", "--undo"); assert.doesNotMatch(f.ok("brief"), /postgres/u);
  f.root = first; assert.match(f.ok("brief"), /postgres/u);
});

test("every runner Lodestar knows also wakes the Claude Code hook", async () => {
  const { hooks } = JSON.parse(await readFile(new URL("../hosts/claude-hooks.json", import.meta.url), "utf8"));
  const commands = ["npm test", "npm t", "pnpm run test:unit", "npx vitest", "npx ava", "npx cypress run", "jest", "mocha", "pytest -q", "tox", "nox", "phpunit", "rspec", "ctest",
    "node --test", "python -m unittest", "cargo test", "go test ./...", "dotnet test", "mvn verify", "./gradlew check", "bundle exec rspec", "make check"];
  for (const event of ["PreToolUse", "PostToolUse", "PostToolUseFailure"]) for (const tool of ["Bash", "PowerShell"]) for (const command of commands) {
    assert.ok(testRun(command), command);
    const rules = hooks[event][0].hooks.map((hook) => hook.if).filter((rule) => rule.startsWith(`${tool}(`)).map((rule) => rule.slice(tool.length + 1, -1));
    assert.ok(rules.some((rule) => new RegExp(`^${rule.replaceAll("*", ".*")}$`, "u").test(command)), `${event} ${tool} ${command}`);
  }
});

test("one Windows folder in two letter cases keeps one setting", async (t) => {
  const { database } = await project(t);
  await writeSetting(database, "start", "off", "C:/Work/App"); await writeSetting(database, "start", "remind", "c:/work/app");
  assert.equal(readSettings(database, "C:/Work/App").start, "remind"); assert.equal(readSettings(database, "c:/work/app/src").start, "remind");
});

test("a shown line cannot redraw itself, and code that cannot be compared is not called changed", () => {
  assert.equal(clip("a\u202eb\u001b[31m\nNEXT: c", 90), "ab[31m NEXT: c");
  const [item] = checkReceipts([{ id: "x", data: { command: "npm test", result: "passed", at: "2026-12-23T00:00:00Z", observed: true, fingerprint: "f" } }], null);
  assert.match(describeReceipt(item), /could not be compared/u); assert.doesNotMatch(describeReceipt(item), /changed/u);
});
