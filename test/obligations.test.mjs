import assert from "node:assert/strict";
import test from "node:test";
import { openWriteDatabase } from "../src/database.mjs";
import { recordInput } from "../src/project.mjs";
import { getRecordById, mutate, normalizeRecord, writeBasis, writeRecordSnapshot } from "../src/records.mjs";
import { fixture } from "./helpers/contract.mjs";

const scope = "project:owed", actor = { id: "agent:owed", agent: "agent", session: "owed", harness: "test" };
const ok = (response) => { assert.equal(response.code, 0, JSON.stringify(response.value)); return response.value; };
async function setup(t) {
  const f = await fixture(t);
  await f.create(scope, "project", { roots: [f.root] }, scope);
  const change = async (command, action, input, target) => ok(await f.cli([command, action, "--cwd", f.root],
    await f.request(input, [target, { kind: "record", id: scope }], scope, actor))).data;
  return { ...f, work: (action, input) => change("work", action, input, { kind: "record", id: input.id }),
    decide: (key) => change("decision", "set", { key, value: "yes", reason: "because", status: "accepted" }, { kind: "decision", scope, key }),
    read: async (...args) => ok(await f.cli(args)) };
}
const report = (id, outcome, extra = {}) => ({ id, outcome, description: `${outcome} report`, action_id: `${outcome}:${Object.keys(extra).join()}`, ...extra });

test("a report that does not mention the blocker leaves it standing; only an explicit null clears it", async (t) => {
  const f = await setup(t);
  await f.work("start", { id: "work:a", description: "Fix the entrance" });
  await f.work("report", report("work:a", "failed", { unresolved_consequence: "The door mesh is missing" }));
  const quiet = await f.work("report", report("work:a", "attempted"));
  assert.equal(quiet.record.data.last_outcome.unresolved_consequence, "The door mesh is missing");
  assert.ok(quiet.record.data.last_outcome.unresolved_carried_from);
  await f.work("start", { id: "work:a", description: "Fix the entrance" });
  assert.equal((await f.work("done", report("work:a", "completed"))).record.data.obligation, "open");
  const cleared = await f.work("report", report("work:a", "completed", { unresolved_consequence: null }));
  assert.equal(cleared.record.data.last_outcome.unresolved_consequence, null);
  assert.equal(cleared.record.data.obligation, "met");
});

test("a failed attempt ends, the job stays owed, and every view agrees on the count", async (t) => {
  const f = await setup(t);
  for (const id of ["work:a", "work:b", "work:c"]) await f.work("start", { id, description: id });
  assert.equal((await f.work("report", report("work:a", "failed"))).record.data.status, "closed");
  await f.work("done", report("work:b", "completed"));
  const listed = (await f.read("work", "status", "--cwd", f.root)).data.records.map(({ id }) => id).sort();
  assert.deepEqual(listed, ["work:a", "work:c"]);
  assert.equal((await f.read("project", "list")).data.projects[0].open_work, 2);
});

test("ordinary work carries its next step, and several steps are offered without assigning one", async (t) => {
  const f = await setup(t);
  await f.work("start", { id: "work:a", description: "Room", next_action: "Paint the north wall" });
  const start = () => f.read("start", "--cwd", f.root, "--orientation");
  assert.equal((await start()).data.next_action.text, "Paint the north wall");
  await f.work("start", { id: "work:b", description: "Hall", next_action: "Hang the lamp" });
  const both = (await start()).data;
  assert.equal(both.next_action, null);
  assert.deepEqual(both.brief.candidates.map(({ text }) => text).sort(), ["Hang the lamp", "Paint the north wall"]);
});

test("one named decision brings only its own history, and an exact pinned read ignores unrelated saves", async (t) => {
  const f = await setup(t);
  for (let index = 0; index < 9; index += 1) await f.decide(`key ${index}`);
  assert.deepEqual(Object.keys((await f.read("decision", "show", "key 3", "--cwd", f.root)).data.heads), ["key 3"]);
  await f.create("knowledge:exact", "knowledge", { note: 1 });
  const { revision } = await f.read("get", "knowledge:exact");
  await f.create("knowledge:unrelated", "knowledge", { note: 2 });
  assert.equal((await f.read("get", "knowledge:exact", "--at-revision", String(revision))).data.id, "knowledge:exact");
  assert.equal((await f.cli(["find", "--all", "--at-revision", String(revision)])).value.error.code, "read_revision_conflict");
  ok(await f.cli(["put"], await f.request({ mode: "update", id: "knowledge:exact", set: { data: { note: 3 } }, remove: [] }, [{ kind: "record", id: "knowledge:exact" }])));
  assert.equal((await f.cli(["get", "knowledge:exact", "--at-revision", String(revision)])).value.error.code, "read_revision_conflict");
});

test("no report can call work settled while its blocker stands", async (t) => {
  const f = await setup(t);
  await f.work("start", { id: "work:a", description: "Fix the entrance" });
  await f.work("report", report("work:a", "attempted", { unresolved_consequence: "The door mesh is missing" }));
  for (const outcome of ["failed", "completed"]) {
    const { data } = (await f.work("report", report("work:a", outcome, { obligation: "released" }))).record;
    assert.equal(data.obligation, "open", outcome); assert.equal(data.last_outcome.unresolved_consequence, "The door mesh is missing");
  }
});

test("imported work that nobody settled counts the same in every view", async (t) => {
  const f = await setup(t), id = "work:imported", targets = [{ kind: "record", id }];
  await f.work("start", { id: "work:a", description: "Ordinary" });
  const db = await openWriteDatabase(f.database);
  try {
    const { semantics } = normalizeRecord(getRecordById(db, "work:a"));
    mutate(db, "test.import", { v: 5, request_id: "import", write_basis: writeBasis(db, { targets }), input: {} }, ({ revision, timestamp }) => {
      writeRecordSnapshot(db, { ...recordInput(id, "work", "Imported", scope, 0, { status: "open", description: "Imported" }),
        aliases: [], links: [], sources: [], semantics: { ...semantics, lifecycle: "unresolved" } }, { createdAt: timestamp, updatedAt: timestamp, revision });
      return { data: {}, changed_ids: [id] };
    }, { actor, requiredTargets: targets });
  } finally { db.close(); }
  assert.equal((await f.read("work", "status", "--cwd", f.root)).data.records.length, 2);
  assert.equal((await f.read("project", "list")).data.projects[0].open_work, 2);
});
