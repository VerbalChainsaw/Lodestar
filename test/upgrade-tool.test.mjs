import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdtemp, readFile, readdir, realpath, rm, symlink } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { SCHEMA_V4_SQL } from "../src/schema.mjs";

const tool = fileURLToPath(new URL("../src/upgrade/cli.mjs", import.meta.url));
const core = fileURLToPath(new URL("../lodestar.mjs", import.meta.url));
const run = (script, ...args) => spawnSync(process.execPath, [script, ...args], { encoding: "utf8", windowsHide: true });

async function oldStore(t, version = "4") {
  // macOS exposes its temporary directory through an OS-level symlink; the
  // installer deliberately requires a canonical path for actual migration.
  const directory = await realpath(await mkdtemp(path.join(os.tmpdir(), "lodestar-old-")));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const file = path.join(directory, "old.db");
  const raw = new DatabaseSync(file);
  raw.exec(SCHEMA_V4_SQL);
  const metadata = raw.prepare("INSERT INTO metadata(key,value) VALUES(?,?)");
  for (const [key, value] of [["schema_version", version], ["created_at", "2026-09-06T09:00:00.000Z"],
    ["database_instance_id", "a".repeat(64)], ["database_revision", "9"], ["database_epoch", "b".repeat(64)]]) metadata.run(key, value);
  raw.prepare("INSERT INTO records VALUES(?,?,?,?,?,?,?)").run("fact:kept", "fact", "Kept", "project:test",
    '{"state":"known","value":{"kept":true},"_lodestar":{"priority":0,"revision":9}}',
    "2026-09-06T09:00:00.000Z", "2026-09-06T09:00:00.000Z");
  raw.close();
  return { directory, file };
}

test("one command upgrades an old database and keeps the old copy", async (t) => {
  const { directory, file } = await oldStore(t);
  const before = await readFile(file);
  const refused = run(core, "find", "Kept", "--db", file);
  assert.notEqual(refused.status, 0);
  assert.match(refused.stderr + refused.stdout, /lodestar upgrade/u);

  const checked = run(tool, file, "--check");
  assert.equal(checked.status, 0, checked.stderr);
  assert.match(checked.stdout, /can be upgraded/u);
  assert.deepEqual(await readFile(file), before);
  assert.deepEqual(await readdir(directory), ["old.db"]);

  const upgraded = run(core, "upgrade", file);
  assert.equal(upgraded.status, 0, upgraded.stderr);
  const got = run(core, "get", "fact:kept", "--db", file);
  assert.equal(got.status, 0, got.stderr);
  assert.match(got.stdout, /"kept":\s*true/u);
  const copy = new DatabaseSync(`${file}.before-upgrade.db`, { readOnly: true });
  assert.equal(copy.prepare("SELECT value FROM metadata WHERE key='schema_version'").get().value, "4");
  copy.close();

  const again = run(tool, file);
  assert.equal(again.status, 0, again.stderr);
  assert.match(again.stdout, /Nothing to do/u);
});

test("a database too old to upgrade is refused unchanged", async (t) => {
  const { directory, file } = await oldStore(t, "3");
  const before = await readFile(file);
  const result = run(tool, file);
  assert.equal(result.status, 1);
  assert.match(result.stderr, /Not upgraded/u);
  assert.deepEqual(await readFile(file), before);
  assert.deepEqual(await readdir(directory), ["old.db"]);
});

test("the upgrade tool starts through a package-manager link", { skip: process.platform === "win32" }, async (t) => {
  const { directory } = await oldStore(t);
  const link = path.join(directory, "lodestar-upgrade");
  await symlink(tool, link);
  assert.match(run(link, "--help").stdout, /lodestar upgrade/u);
  assert.match(run(core, "upgrade", "--help").stdout, /lodestar upgrade/u);
});

test("everyday commands do not load the upgrade code", async () => {
  const child = spawnSync(process.execPath, ["--input-type=module", "-e", `
    import { registerHooks } from "node:module";
    const seen = []; registerHooks({ load(url, context, next) { if (url.includes("/upgrade/")) seen.push(url); return next(url, context); } });
    await import(${JSON.stringify(new URL("../src/cli.mjs", import.meta.url).href)});
    await import(${JSON.stringify(new URL("../src/agent-state.mjs", import.meta.url).href)});
    process.stdout.write(JSON.stringify(seen));`], { encoding: "utf8", windowsHide: true });
  assert.equal(child.status, 0, child.stderr);
  assert.equal(child.stdout, "[]");
});

test("a check changes nothing for any version, and a newer database is not called current", async (t) => {
  for (const version of ["3", "4", "7", "x"]) {
    const { directory, file } = await oldStore(t, version), before = await readFile(file);
    const result = run(tool, file, "--check");
    assert.equal(result.status, version === "4" ? 0 : 1, result.stdout);
    if (version === "7") assert.match(result.stderr, /newer Lodestar/u);
    assert.deepEqual(await readFile(file), before); assert.deepEqual(await readdir(directory), ["old.db"]);
  }
});
