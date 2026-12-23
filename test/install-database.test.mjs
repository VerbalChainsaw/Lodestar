import assert from "node:assert/strict";
import { mkdir, mkdtemp, open, readFile, realpath, rm, writeFile } from "node:fs/promises";
import { existsSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { DatabaseSync } from "node:sqlite";
import { SCHEMA_V4_SQL } from "../src/schema.mjs";
import { migrationPreflight } from "../src/upgrade/schema-migration.mjs";
import { prepareInstallDatabase } from "../src/install-database.mjs";
import { openConnection, admittedTransaction } from "../src/database.mjs";
import { archivedReceiptPointer } from "../src/receipt-storage.mjs";

async function fixture(t) {
  const root = await mkdtemp(path.join(await realpath(os.tmpdir()), "lodestar-install-db-"));
  t.after(() => rm(root, { recursive: true, force: true }));
  return { root, database: path.join(root, "café & selected store.db"),
    backupPath: path.join(root, "accepted backup.db"), migrationRequestPath: path.join(root, "migration.json") };
}
function oldStore(file) {
  const db = new DatabaseSync(file);
  db.exec(SCHEMA_V4_SQL);
  const metadata = db.prepare("INSERT INTO metadata(key,value) VALUES(?,?)");
  for (const [key, value] of Object.entries({ schema_version: "4", created_at: "2026-09-30T00:00:00.000Z",
    database_instance_id: "a".repeat(64), database_revision: "9", database_epoch: "b".repeat(64) })) metadata.run(key, value);
  db.prepare("INSERT INTO records VALUES(?,?,?,?,?,?,?)").run("fact:kept", "fact", "Kept", "project:test",
    '{"state":"known","value":{"kept":true}}', "2026-09-30T00:00:00.000Z", "2026-09-30T00:00:00.000Z");
  db.close();
}
test("installer initializes only explicitly and current store validation preserves bytes", async (t) => {
  const f = await fixture(t);
  await assert.rejects(prepareInstallDatabase(f), { code: "database_not_found" });
  assert.equal((await prepareInstallDatabase({ ...f, initialize: true })).created, true);
  const bytes = await readFile(f.database);
  assert.equal((await prepareInstallDatabase(f)).healthy, true);
  assert.deepEqual(await readFile(f.database), bytes);
});
test("installer diagnostic keeps its snapshot when another connection commits", async (t) => {
  const f = await fixture(t);
  const initial = await prepareInstallDatabase({ ...f, initialize: true });
  const writer = openConnection(f.database, { configureWrite: false });
  try {
    assert.equal(writer.prepare("PRAGMA journal_mode = WAL").get().journal_mode, "wal");
    const original = DatabaseSync.prototype.prepare;
    let interleaved = false;
    const probe = t.mock.method(DatabaseSync.prototype, "prepare", function (sql) {
      if (!interleaved && sql === "PRAGMA integrity_check") {
        interleaved = true;
        admittedTransaction(writer, () => writer.prepare("UPDATE metadata SET value = ? WHERE key = 'database_revision'")
          .run(String(initial.database_revision + 1)));
      }
      return original.call(this, sql);
    });
    const snapshot = await prepareInstallDatabase(f);
    probe.mock.restore();
    assert.equal(interleaved, true);
    assert.equal(snapshot.database_revision, initial.database_revision);
    assert.equal((await prepareInstallDatabase(f)).database_revision, initial.database_revision + 1);
  } finally { writer.close(); }
});
test("only a validated existing-store upgrade can leave cold history offline", async (t) => {
  const f = await fixture(t);
  await assert.rejects(prepareInstallDatabase({ ...f, allowOfflineHistory: true }), { code: "database_not_found" });
  await assert.rejects(prepareInstallDatabase({ ...f, allowOfflineHistory: true, initialize: true }), { code: "invalid_option" });
  await assert.rejects(prepareInstallDatabase({ ...f, allowOfflineHistory: true, migrate: true }), { code: "invalid_option" });
  await prepareInstallDatabase({ ...f, initialize: true });
  const id = `mutation-receipt:${"a".repeat(64)}`;
  function insert(id, type, body) {
    const db = openConnection(f.database);
    try {
      admittedTransaction(db, () => db.prepare("INSERT INTO records VALUES(?,?,?,?,?,?,?)").run(
        id, type, id, "global", body, "2026-10-29T00:00:00.000Z", "2026-10-29T00:00:00.000Z"));
    } finally { db.close(); }
  }
  insert(id, "mutation-receipt", archivedReceiptPointer(id, 1, path.join(f.root, "missing-manifest.json"), "b".repeat(64)));
  const before = await readFile(f.database);
  await assert.rejects(prepareInstallDatabase(f), { code: "archive_restore_required" });
  const result = await prepareInstallDatabase({ ...f, allowOfflineHistory: true });
  assert.equal(result.healthy, null);
  assert.equal(result.complete, false);
  assert.equal(result.created, false);
  assert.equal(result.migrated, false);
  assert.deepEqual(result.history_validation, { state: "offline", unavailable_receipts: 1 });
  assert.deepEqual(await readFile(f.database), before);
  assert.equal(existsSync(f.migrationRequestPath), false);
  assert.equal(existsSync(f.backupPath), false);
  const manifest = path.join(f.root, "missing-manifest.json");
  for (const invalidManifest of ["{", "null", '{"format":"isolated-lean-candidate-v1"}']) {
    await writeFile(manifest, invalidManifest);
    await assert.rejects(prepareInstallDatabase({ ...f, allowOfflineHistory: true }), { code: "record_content_invalid" });
    assert.deepEqual(await readFile(f.database), before);
  }
  await writeFile(manifest, JSON.stringify({ format: "isolated-lean-candidate-v1",
    archive_sha256: "b".repeat(64), snapshot_sha256: "c".repeat(64),
    snapshot_bytes: 1, snapshot_metadata: {} }));
  const cacheDirectory = path.join(f.root, "archive-cache");
  await mkdir(cacheDirectory);
  const receipt = path.join(cacheDirectory, "restored.db.receipt.json");
  await writeFile(receipt, JSON.stringify({
    state: "verified_restore", archive_sha256: "b".repeat(64), sha256: "d".repeat(64),
  }));
  await assert.rejects(prepareInstallDatabase({ ...f, allowOfflineHistory: true }), { code: "record_content_invalid" });
  await writeFile(receipt, JSON.stringify({
    state: "verified_restore", archive_sha256: "b".repeat(64), sha256: "c".repeat(64),
  }));
  assert.deepEqual((await prepareInstallDatabase({ ...f, allowOfflineHistory: true })).history_validation,
    { state: "offline", unavailable_receipts: 1 });
  assert.deepEqual(await readFile(f.database), before);
  await rm(manifest);
  insert("invalid:current", "note", '{"state":"known","value":{}}');
  const mixed = await readFile(f.database);
  await assert.rejects(prepareInstallDatabase({ ...f, allowOfflineHistory: true }),
    (error) => error.code !== "archive_restore_required" && error.code !== "invalid_option");
  assert.deepEqual(await readFile(f.database), mixed);
});
test("schema4 requires explicit migration and independent restore-tested backup", async (t) => {
  const f = await fixture(t); oldStore(f.database);
  const before = await readFile(f.database), evidence = await migrationPreflight(f.database);
  await assert.rejects(prepareInstallDatabase(f), (e) => e.code === "unsupported_schema" && /migrat/i.test(e.action));
  assert.deepEqual(await readFile(f.database), before);
  const result = await prepareInstallDatabase({ ...f, migrate: true });
  assert.equal(result.healthy, true); assert.equal(result.migrated, true);
  assert.equal((await migrationPreflight(f.backupPath)).logical_digest, evidence.logical_digest);
  const db = new DatabaseSync(f.database, { readOnly: true });
  assert.equal(db.prepare("SELECT name FROM records WHERE id='fact:kept'").get().name, "Kept"); db.close();
  const request = await readFile(f.migrationRequestPath);
  assert.equal((await prepareInstallDatabase({ ...f, migrate: true })).replayed, true);
  assert.deepEqual(await readFile(f.migrationRequestPath), request);
});
test("request fsync failure preserves schema4 source and exact backup/request for retry", async (t) => {
  const f = await fixture(t); oldStore(f.database);
  const before = await readFile(f.database);
  const probe = await open(path.join(f.root, "sync-probe"), "wx"), prototype = Object.getPrototypeOf(probe);
  await probe.close();
  const original = prototype.sync;
  let requestSyncs = 0;
  const mocked = t.mock.method(prototype, "sync", async function () {
    if (existsSync(f.migrationRequestPath)) {
      requestSyncs++;
      throw Object.assign(new Error("injected request fsync failure"), { code: "EIO" });
    }
    return original.call(this);
  });
  try {
    await assert.rejects(prepareInstallDatabase({ ...f, migrate: true }), { code: "EIO" });
    assert.deepEqual(await readFile(f.database), before);
    const request = await readFile(f.migrationRequestPath), backup = await readFile(f.backupPath);
    await assert.rejects(prepareInstallDatabase({ ...f, migrate: true }), { code: "EIO" });
    assert.deepEqual(await readFile(f.database), before);
    assert.deepEqual(await readFile(f.migrationRequestPath), request);
    assert.deepEqual(await readFile(f.backupPath), backup);
    assert.equal(requestSyncs, 2);
    mocked.mock.restore();
    assert.equal((await prepareInstallDatabase({ ...f, migrate: true })).healthy, true);
    assert.deepEqual(await readFile(f.migrationRequestPath), request);
    assert.deepEqual(await readFile(f.backupPath), backup);
  } finally { mocked.mock.restore(); }
});
for (const fault of ["AfterBackup", "AfterRequest", "AfterMigration"]) {
  test(`saved migration request reconciles interruption ${fault}`, async (t) => {
    const f = await fixture(t); oldStore(f.database);
    await assert.rejects(prepareInstallDatabase({ ...f, migrate: true, fault }), { code: "install_interrupted" });
    const request = fault === "AfterBackup" ? null : await readFile(f.migrationRequestPath);
    assert.equal((await prepareInstallDatabase({ ...f, migrate: true })).healthy, true);
    if (request) assert.deepEqual(await readFile(f.migrationRequestPath), request);
  });
}
test("future schema, corrupt input, foreign request and occupied backup preserve evidence", async (t) => {
  const f = await fixture(t); oldStore(f.database);
  const db = new DatabaseSync(f.database); db.exec("UPDATE metadata SET value='99' WHERE key='schema_version'"); db.close();
  let before = await readFile(f.database);
  await assert.rejects(prepareInstallDatabase({ ...f, migrate: true }), { code: "unsupported_schema" });
  assert.deepEqual(await readFile(f.database), before);
  await writeFile(f.database, "corrupt"); before = await readFile(f.database);
  await assert.rejects(prepareInstallDatabase({ ...f, migrate: true }));
  assert.deepEqual(await readFile(f.database), before);
  await rm(f.database); oldStore(f.database);
  await writeFile(f.backupPath, "foreign backup");
  await assert.rejects(prepareInstallDatabase({ ...f, migrate: true }), { code: "migration_backup_conflict" });
  assert.equal(await readFile(f.backupPath, "utf8"), "foreign backup");
  await writeFile(f.migrationRequestPath, '{"v":5,"request_id":"foreign","preflight":{"source":{"path":"elsewhere"}},"backup":{}}');
  await assert.rejects(prepareInstallDatabase({ ...f, migrate: true }), { code: "install_request_conflict" });
});
