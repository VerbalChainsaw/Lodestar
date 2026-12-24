import assert from "node:assert/strict";
import { createHash, randomUUID } from "node:crypto";
import { cp, mkdir, readFile, rename, writeFile } from "node:fs/promises";
import path from "node:path";
import { pathToFileURL } from "node:url";
import { Readable } from "node:stream";
import { DatabaseSync } from "node:sqlite";
import test from "node:test";
import { fixture } from "./helpers/contract.mjs";
import { commitBeforeResponse } from "./claude-journal-fixture.mjs";
import { directInterfaceSelection } from "../src/interface-config.mjs";
import { listRecovery, prepareCliJournal, recoveryReplay } from "../src/recovery-journal.mjs";
import { archivedReceiptPointer } from "../src/receipt-storage.mjs";
import { SCHEMA_VERSION } from "../src/schema.mjs";

const sha = bytes => createHash("sha256").update(bytes).digest("hex");
const mutations = [ "request.json", "context.json" ];
const contents = (folder, names = mutations) => Promise.all(names.map(name => readFile(path.join(folder, name))));
function request(f, id) {
  return f.request({ mode: "create", record: { id, kind: "note", name: id, scope: "global",
    availability: "known", data: {}, aliases: [], links: [], sources: [] } }, [{ kind: "record", id }]);
}

test("configured packaged Loader admits and replays a direct journal from its exact same CLI", async t => {
  const f = await fixture(t), app = path.join(f.root, "app"), core = path.join(app, "core");
  await mkdir(core, { recursive: true });
  for (const directory of ["src", "docs", "managed-assets", "codex-plugin", "native-codex"]) {
    await cp(path.resolve(directory), path.join(core, directory), { recursive: true });
  }
  for (const name of ["lodestar.mjs", "package.json"])
    await cp(path.resolve(name), path.join(core, name));
  const cli = path.join(core, "lodestar.mjs"), config = path.join(app, "interfaces.json");
  const cliBytes = await readFile(cli);
  await writeFile(path.join(app, "bundle-manifest.json"), JSON.stringify({ v: 1,
    files: [{ path: "core/lodestar.mjs", bytes: cliBytes.length, sha256: sha(cliBytes) }] }));
  await writeFile(config, JSON.stringify({ v: 1, generation: randomUUID(),
    runtime: { node: process.execPath, cli, database: f.database } }));
  const src = name => import(pathToFileURL(path.join(core, "src", name)).href);
  const { directInterfaceSelection, loadInterfaceConfig } = await src("interface-config.mjs");
  const { prepareCliJournal } = await src("recovery-journal.mjs");
  const { runCli } = await src("cli.mjs");
  const direct = await directInterfaceSelection(f.database);
  const configured = await loadInterfaceConfig(config, { requireLoader: false });
  assert.notEqual(direct.runtimeFingerprint, configured.runtimeFingerprint);
  const body = await request(f, "note:linked-loader");
  const journal = await prepareCliJournal(direct, "put", { options: {} }, ["put"],
    { stdin: Readable.from([JSON.stringify(body)]) });
  const before = await contents(journal.folder);
  async function cliCommand(args) {
    let stdout = "", stderr = "";
    const code = await runCli(["--db", f.database, "recovery", ...args, "--interface-config", config],
      { stdout: { write(chunk) { stdout += chunk; } }, stderr: { write(chunk) { stderr += chunk; } } });
    assert.equal(code, 0, stderr);
    return JSON.parse(stdout);
  }
  const first = await cliCommand(["list"]);
  assert.equal(first.data.journals.length, 1);
  assert.equal(first.data.journals[0].replay_eligible, true);
  const result = await cliCommand(["replay", first.data.journals[0].key]);
  assert.equal(result.request.id, body.request_id);
  assert.equal(result.request.replayed, false);
  assert.deepEqual(await contents(journal.folder), before);
  const second = await cliCommand(["list"]);
  assert.equal(second.data.journals.length, 0);
  assert.equal(second.data.settled_journals[0].receipt_id, result.receipt_id);
  assert.equal((await f.cli(["get", "note:linked-loader"])).value.ok, true);
});

test("read-only reconciliation recognizes an exact old receipt, and retains blocked historical and staging evidence", async t => {
  const f = await fixture(t);
  const original = await commitBeforeResponse(f, "put", await request(f, "note:historical-accepted"));
  const selection = await directInterfaceSelection(f.database);
  const originalFiles = await contents(original.folder);
  const pending = await prepareCliJournal(selection, "put", { options: {} }, ["put"],
    { stdin: Readable.from([JSON.stringify(await request(f, "note:historical-unknown"))]) });
  const staged = await prepareCliJournal(selection, "put", { options: {} }, ["put"],
    { stdin: Readable.from([JSON.stringify(await request(f, "note:staged"))]) });
  // Recreate an interruption before atomic publication, preserving staged bytes.
  const stagedPath = staged.folder + ".preparing";
  await rename(staged.folder, stagedPath);
  const stagedName = "context.json." + randomUUID() + ".tmp";
  await rename(path.join(stagedPath, "context.json"), path.join(stagedPath, stagedName));
  const stagedBefore = await contents(stagedPath, ["request.json", stagedName]);
  const historical = {...selection, runtimeFingerprint: "a".repeat(64)};
  const listing = await listRecovery(historical);
  assert.deepEqual(listing.settled_journals.map(row => [row.state, row.receipt_id]),
    [["confirmed_commit", original.value.receipt_id]]);
  assert.deepEqual(listing.journals.map(row => [row.state, row.replay_eligible]).sort(),
    [["previous_runtime", false], ["unpublished_preparation", false]]);
  for (const row of listing.journals) {
    await assert.rejects(recoveryReplay(historical, row.key, () => assert.fail("Blocked row dispatched")));
  }
  assert.deepEqual(await contents(original.folder), originalFiles);
  assert.deepEqual(await contents(stagedPath, ["request.json", stagedName]), stagedBefore);
  assert.equal((await f.cli(["get", "note:historical-unknown"])).value.error.code, "record_not_found");
  assert.equal((await f.cli(["get", "note:staged"])).value.error.code, "record_not_found");
  const changed = JSON.parse(await readFile(path.join(pending.folder, "request.json")));
  changed.input.record.name = "NOT THE ORIGINAL";
  await writeFile(path.join(pending.folder, "request.json"), JSON.stringify(changed));
  assert.equal((await listRecovery(historical)).journals.find(row => row.folder === pending.folder).state,
    "needs_inspection");
});

test("old reported successful save with offline receipt is neither verified nor replayed", async t => {
  const f = await fixture(t), body = await request(f, "note:archived-receipt");
  const original = await commitBeforeResponse(f, "put", body);
  const response = {...original.value, more: false, next: []};
  const responseFile = path.join(original.folder, "response.json");
  await writeFile(responseFile, JSON.stringify(response));
  const db = new DatabaseSync(f.database);
  db.function("lodestar_write_contract", () => SCHEMA_VERSION);
  try {
    db.prepare("UPDATE records SET content_json=? WHERE id=?").run(
      archivedReceiptPointer(response.receipt_id, response.revision,
        path.join(f.root, "deliberately-offline", "manifest.json"), "f".repeat(64)), response.receipt_id);
  } finally { db.close(); }
  const before = await contents(original.folder, [...mutations, "response.json"]);
  const selection = {...await directInterfaceSelection(f.database), runtimeFingerprint: "b".repeat(64)};
  const listing = await listRecovery(selection);
  assert.equal(listing.settled_journals.length, 0);
  const [row] = listing.journals;
  assert.equal(row.state, "receipt_offline");
  assert.equal(row.receipt_id, response.receipt_id);
  assert.match(row.issue, /saved response reports a commit/i);
  assert.equal(row.replay_eligible, false);
  assert.deepEqual(await contents(original.folder, [...mutations, "response.json"]), before);
});

