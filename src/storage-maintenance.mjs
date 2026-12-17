import { createHash } from "node:crypto";
import { createReadStream, createWriteStream } from "node:fs";
import { mkdir, open, realpath, rename, stat, statfs, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { backup, DatabaseSync } from "node:sqlite";
import { Writable } from "node:stream";
import { pipeline } from "node:stream/promises";
import { createGzip, createGunzip } from "node:zlib";

import { admittedTransaction, openReadDatabase, openWriteDatabase, readMetadata } from "./database.mjs";
import { nativeDatabasePath } from "./database-schema.mjs";
import { lodestarError } from "./errors.mjs";
import { archivedReceiptHeader, decodeReceiptStorage } from "./receipt-storage.mjs";
import { parseStoredContent } from "./records.mjs";
import { currentRevision } from "./revisions.mjs";
import { SCHEMA_VERSION } from "./schema.mjs";
import { validateStoredReceipt } from "./stored-semantics.mjs";

const MiB = 1024 ** 2;
const largeReceipt = 65536;
const segmentLimit = 64 * MiB;
const retention = 256;
const rowLimit = 1024;
const receiptOrder = "CAST(json_extract(content_json,'$._lodestar.revision') AS INTEGER) DESC,id";
const receiptCodec = "coalesce(json_extract(content_json,'$._lodestar_storage.codec'),'plain')";
const inlineReceipt = receiptCodec + " IN ('plain','gzip')";
const uncompressedSize = "coalesce(json_extract(content_json,'$._lodestar_storage.raw_bytes'),octet_length(content_json))";

export function storageReport(db) {
  const pageSize = db.prepare("PRAGMA page_size").get().page_size;
  const pageCount = db.prepare("PRAGMA page_count").get().page_count;
  const freePages = db.prepare("PRAGMA freelist_count").get().freelist_count;
  const receipts = db.prepare("WITH sizes AS (SELECT octet_length(content_json) AS bytes,"
    + receiptCodec + " AS codec," + uncompressedSize + " AS decoded_bytes,"
    + "row_number() OVER(PARTITION BY " + inlineReceipt + " ORDER BY " + receiptOrder + ") AS age"
    + " FROM records WHERE type='mutation-receipt') SELECT count(*) AS count,coalesce(sum(bytes),0) AS stored_bytes,"
    + "count(CASE WHEN codec IN ('archive','archive-pointer') THEN 1 END) AS archived,"
    + "count(CASE WHEN codec IN ('plain','gzip') THEN 1 END) AS inline,"
    + "count(CASE WHEN codec IN ('plain','gzip') AND age > ? AND bytes BETWEEN ? AND ? AND decoded_bytes <= ? THEN 1 END) AS eligible "
    + "FROM sizes").get(retention, largeReceipt, segmentLimit, segmentLimit);
  return { page_size: pageSize, active_bytes: pageCount * pageSize, reclaimable_bytes: freePages * pageSize,
    receipts, recommended_command: ["repack", "<new-maintenance-directory>"],
    recommended_keep_receipts: retention, minimum_archive_receipt_bytes: largeReceipt,
    settled_retention: { plan: ['node','tools/settled-receipts.mjs','inline','--source','<selected-db>','--config','<interfaces.json>'],
      keep_recent_inline:256, minimum_age_days:30, writes_live_database:false,
      purpose:'Measure a verified small-fence alternative before creating another lossless historical archive.' } };
}

async function fingerprint(file, { gunzip = false, maxBytes = Infinity } = {}) {
  const hash = createHash("sha256");
  let bytes = 0;
  const sink = new Writable({ write(chunk, _encoding, done) {
    bytes += chunk.length;
    if (bytes > maxBytes) { done(new Error("Archive exceeds verified byte limit.")); return; }
    hash.update(chunk);
    done();
  } });
  if (gunzip) await pipeline(createReadStream(file), createGunzip(), sink);
  else await pipeline(createReadStream(file), sink);
  return { bytes, sha256: hash.digest("hex") };
}

async function syncFile(file) {
  const handle = await open(file, "r+");
  try { await handle.sync(); }
  finally { await handle.close(); }
}

async function durableJson(file, data) {
  await writeFile(file, JSON.stringify(data, null, 2) + "\n", { flag: "wx", mode: 0o600 });
  await syncFile(file);
}

function writeSegment(file, metadata, rows) {
  const db = new DatabaseSync(nativeDatabasePath(file), { allowExtension: false });
  try {
    db.exec("CREATE TABLE metadata(key TEXT PRIMARY KEY, value TEXT NOT NULL);"
      + "CREATE TABLE records(id TEXT PRIMARY KEY,type TEXT NOT NULL,name TEXT NOT NULL,"
      + "scope TEXT NOT NULL,content_json TEXT NOT NULL,created_at TEXT NOT NULL,updated_at TEXT NOT NULL); BEGIN");
    const setMetadata = db.prepare("INSERT INTO metadata VALUES (?,?)");
    for (const [key, value] of Object.entries(metadata)) setMetadata.run(key, value);
    const insert = db.prepare("INSERT INTO records VALUES (?,?,?,?,?,?,?)");
    for (const row of rows) insert.run(row.id, row.type, row.name, row.scope, row.content_json, row.created_at, row.updated_at);
    db.exec("COMMIT");
  } finally { db.close(); }
}

async function archiveSegment(root, number, db, metadata, rows) {
  const directory = path.join(root, "history-" + String(number).padStart(4, "0"));
  await mkdir(directory, { mode: 0o700 });
  const temp = path.join(directory, "segment.db");
  const archive = path.join(directory, "receipts.db.gz");
  const manifest = path.join(directory, "manifest.json");
  writeSegment(temp, metadata, rows);
  const snapshot = await fingerprint(temp);
  await pipeline(createReadStream(temp), createGzip({ level: 6 }), createWriteStream(archive, { flags: "wx", mode: 0o600 }));
  await syncFile(archive);
  const compressed = await fingerprint(archive);
  const roundtrip = await fingerprint(archive, { gunzip: true, maxBytes: snapshot.bytes });
  if (roundtrip.sha256 !== snapshot.sha256 || roundtrip.bytes !== snapshot.bytes) throw new Error("Archive round trip did not match.");
  await durableJson(manifest, { format: "isolated-lean-candidate-v1", archive, archive_sha256: compressed.sha256,
    archive_bytes: compressed.bytes, snapshot_sha256: snapshot.sha256, snapshot_bytes: snapshot.bytes, snapshot_metadata: metadata });
  admittedTransaction(db, () => {
    const replace = db.prepare("UPDATE records SET content_json=? WHERE id=? AND type='mutation-receipt'");
    for (const row of rows) {
      const header = archivedReceiptHeader(row.content_json, row.id, manifest, compressed.sha256);
      if (replace.run(header, row.id).changes !== 1) throw new Error("Archive target changed.");
    }
  });
  await unlink(temp);
  return { manifest, restore_target: path.join(directory, "archive-cache", "restored.db"),
    snapshot_bytes: snapshot.bytes, archive_bytes: compressed.bytes, receipts: rows.length };
}

export async function repackStore(source, destination, keep = retention, minimum = largeReceipt) {
  if (!Number.isSafeInteger(keep) || keep < 0) throw lodestarError("invalid_input", "--keep-receipts needs a nonnegative safe integer.");
  if (!Number.isSafeInteger(minimum) || minimum < 4096 || minimum > segmentLimit) {
    throw lodestarError("invalid_input", "--min-receipt-bytes must be between 4096 and 67108864.");
  }
  let input, working, root, phase = "open_source", revision, metadata;
  try {
    input = await openReadDatabase(source);
    if (Number(readMetadata(input).schema_version) !== SCHEMA_VERSION) {
      throw lodestarError("unsupported_schema_version", "Receipt maintenance requires a current schema-6 database.");
    }
    const parent = await realpath(path.dirname(destination));
    root = path.join(parent, path.basename(destination));
    const { bsize, bavail } = await statfs(parent, { bigint: true });
    const pageSize = input.prepare("PRAGMA page_size").get().page_size;
    const pageCount = input.prepare("PRAGMA page_count").get().page_count;
    if (bsize * bavail < 3n * BigInt(pageSize) * BigInt(pageCount) + BigInt(2 * segmentLimit)) {
      throw lodestarError("maintenance_insufficient_space", "Choose a maintenance destination with space for the independent SQLite images and archives.");
    }
    phase = "reserve_destination";
    await mkdir(root, { mode: 0o700 });
    const temporary = path.join(root, "working.db");
    phase = "snapshot";
    await backup(input, nativeDatabasePath(temporary));
    input.close();
    input = null;
    working = await openWriteDatabase(temporary);
    metadata = readMetadata(working);
    revision = currentRevision(working);
    const snapshotBytes = (await stat(temporary)).size;
    const candidates = working.prepare("WITH hot AS (SELECT id FROM records WHERE type='mutation-receipt' AND " + inlineReceipt + " ORDER BY "
      + receiptOrder + " LIMIT ?) SELECT id FROM records WHERE type='mutation-receipt' AND id NOT IN (SELECT id FROM hot)"
      + " AND octet_length(content_json) BETWEEN ? AND ?"
      + " AND " + inlineReceipt + " AND " + uncompressedSize + " <= ?"
      + " ORDER BY " + receiptOrder.replace("DESC", "ASC") + " LIMIT ?").all(keep, minimum, segmentLimit, segmentLimit, rowLimit + 1);
    const select = working.prepare("SELECT id,type,name,scope,content_json,created_at,updated_at FROM records WHERE id=?");
    const archives = [];
    let rows = [], size = 0, saved = 0;
    phase = "archive_receipts";
    for (const { id } of candidates.slice(0, rowLimit)) {
      const row = { ...select.get(id) };
      row.content_json = decodeReceiptStorage(row.content_json, { id });
      const content = parseStoredContent(row.content_json, { id });
      validateStoredReceipt(content, { id, databaseInstanceId: metadata.database_instance_id });
      const rawSize = Buffer.byteLength(row.content_json);
      if (size + rawSize > segmentLimit) {
        archives.push(await archiveSegment(root, archives.length + 1, working, metadata, rows));
        rows = [];
        size = 0;
      }
      rows.push(row);
      size += rawSize;
      saved++;
    }
    if (rows.length) archives.push(await archiveSegment(root, archives.length + 1, working, metadata, rows));

    phase = "compact_and_verify";
    const candidate = path.join(root, "candidate.db");
    working.prepare("VACUUM INTO ?").run(nativeDatabasePath(candidate));
    working.close();
    working = null;
    await syncFile(candidate);
    const verified = await openReadDatabase(candidate);
    try {
      const integrity = verified.prepare("PRAGMA integrity_check").all();
      const candidateMetadata = readMetadata(verified);
      const sameMetadata = Object.entries(metadata).every(([key, value]) => candidateMetadata[key] === value)
        && Object.keys(candidateMetadata).length === Object.keys(metadata).length;
      if (integrity.length !== 1 || integrity[0].integrity_check !== "ok" || currentRevision(verified) !== revision || !sameMetadata) {
        throw new Error("Compacted image did not preserve SQLite integrity or source identity.");
      }
    } finally { verified.close(); }
    const activeBytes = (await stat(candidate)).size;
    const report = path.join(root, "ready.json");
    const archiveBytes = archives.reduce((sum, archive) => sum + archive.archive_bytes, 0);
    await unlink(temporary);
    await durableJson(report + ".partial", { candidate, source, source_identity: metadata, revision,
      snapshot_bytes: snapshotBytes, active_bytes: activeBytes, archive_bytes: archiveBytes,
      archived_receipts: saved, archives, more_eligible: candidates.length > rowLimit });
    await rename(report + ".partial", report);
    return { candidate, report, revision, database_instance_id: metadata.database_instance_id,
      database_epoch: metadata.database_epoch, snapshot_bytes: snapshotBytes, active_bytes: activeBytes,
      archive_bytes: archiveBytes, archived_receipts: saved, segments: archives.length, more_eligible: candidates.length > rowLimit };
  } catch (error) {
    if (error?.name === "LodestarError" && ["open_source", "reserve_destination"].includes(phase)) throw error;
    const exists = phase === "reserve_destination" && error.code === "EEXIST";
    throw lodestarError(exists ? "maintenance_destination_exists" : "maintenance_failed",
      exists ? "The maintenance directory already exists." : "Lodestar could not complete the maintenance candidate.",
      { identifiers: { phase, destination: root ?? destination, cause_code: error.code ?? null, detail: error.message },
        action: exists ? "Choose a new directory." : "Preserve the selected source and inspect artifacts in the maintenance directory.", cause: error });
  } finally {
    working?.close();
    input?.close();
  }
}
