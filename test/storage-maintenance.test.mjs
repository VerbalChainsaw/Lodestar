import assert from "node:assert/strict";
import { randomBytes } from "node:crypto";
import { spawnSync } from "node:child_process";
import { readFile, rename } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fixture } from "./helpers/contract.mjs";

test("receipt maintenance shrinks a separate image and recovers exact archive bytes and replay", async (t) => {
  const f = await fixture(t);
  const id = "knowledge:large";
  const makeRequest = () => f.request({ mode: "create", record: { id, kind: "knowledge",
    name: "Large retained record", scope: "global", availability: "known", aliases: [], links: [], sources: [],
    data: { body: randomBytes(180000).toString("hex") } } }, [{ kind: "record", id }]);
  const body = await makeRequest();
  const accepted = await f.cli(["put"], body);
  assert.equal(accepted.code, 0, JSON.stringify(accepted.value.error));
  const receiptId = accepted.value.receipt_id;
  const rawBefore = await f.cli(["get", "--raw", "--", receiptId]);
  const initial = await readFile(f.database);
  const storage = await f.cli(["doctor", "--storage"]);
  assert.equal(storage.code, 0, JSON.stringify(storage.value.error));
  assert.ok(storage.value.data.recommended_command.includes("repack"));
  const output = path.join(f.root, "maintenance-result");
  const folded = await f.cli(["repack", output, "--keep-receipts", "0"]);
  assert.equal(folded.code, 0, JSON.stringify(folded.value.error));
  const { data } = folded.value;
  assert.equal(data.archived_receipts, 1);
  assert.ok(data.active_bytes < data.snapshot_bytes);
  assert.deepEqual(await readFile(f.database), initial);

  const cli = (args, input) => {
    const r = spawnSync(process.execPath, ["lodestar.mjs", "--db", data.candidate, ...args], {
      input: input ? JSON.stringify(input) : undefined, encoding: "utf8", maxBuffer: 8_000_000 });
    return JSON.parse(r.stdout || r.stderr);
  };
  assert.equal(cli(["put"], body).error.code, "archive_restore_required");
  const receipt = JSON.parse(await readFile(data.report, "utf8"));
  const segment = receipt.archives[0];
  const doctor = () => {
    const r = spawnSync(process.execPath, ["lodestar.mjs", "--db", data.candidate, "doctor"], { encoding: "utf8" });
    return { code: r.status, data: JSON.parse(r.stdout || r.stderr).data };
  };
  const present = doctor();
  assert.equal(present.code, 0);
  assert.equal(present.data.healthy, null, "present but offline is not full verification");
  const manifest = JSON.parse(await readFile(segment.manifest, "utf8"));
  for (const file of [manifest.archive, segment.manifest]) {
    const held = file + ".temporarily-offline";
    await rename(file, held);
    try {
      const missing = doctor();
      assert.equal(missing.code, 4, JSON.stringify(missing.data));
      assert.equal(missing.data.healthy, false);
      assert.ok(missing.data.reporting.issue_counts.archive_history_missing);
    } finally { await rename(held, file); }
  }
  const restore = spawnSync("python", ["-B", "tools/restore-archive.py", "--manifest", segment.manifest,
    "--target", segment.restore_target, "--max-bytes", String(segment.snapshot_bytes),
    "--reserve-bytes", "0", "--explicit-restore"], { encoding: "utf8" });
  assert.equal(restore.status, 0, restore.stderr);
  assert.deepEqual(cli(["get", "--raw", "--", receiptId]).data.raw_record, rawBefore.value.data.raw_record);
  const replay = cli(["put"], body);
  assert.deepEqual(replay.data, accepted.value.data);
  assert.equal(replay.receipt_id, receiptId);
  assert.equal(replay.revision, accepted.value.revision);
  assert.equal((await f.cli(["repack", output, "--keep-receipts", "0"])).value.error.code, "maintenance_destination_exists");
});
