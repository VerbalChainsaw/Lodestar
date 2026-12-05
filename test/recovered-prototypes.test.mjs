import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./helpers/contract.mjs";

test("project list reports bounded current status and literal continuation", async t => {
  const f = await fixture(t);
  await f.create("project:one", "project", { roots: [f.root] }, "project:one");
  await f.create("project:two", "project", { roots: [f.root + "-two"] }, "project:two");
  const first = await f.cli(["project", "list", "--limit", "1"]);
  assert.equal(first.code, 0, JSON.stringify(first.value));
  assert.deepEqual(first.value.data.projects.map(r => r.id), ["project:one"]);
  assert.equal(first.value.data.projects[0].open_work, 0);
  assert.equal(first.value.more, true);
  const second = await f.cli(first.value.next[0].args);
  assert.deepEqual(second.value.data.projects.map(r => r.id), ["project:two"]);
});

test("an explicitly captured question stays open until a linked answer is reviewed", async t => {
  const f = await fixture(t);
  await f.create("project:test", "project", { roots: [f.root] }, "project:test");
  const scope = "project:test", id = "pending:question";
  const opts = ["--cwd", f.root, "--agent", "test", "--session", "capture"];
  const add = await f.request({ id, text: "How was it verified?",
    request_source: { provider: "codex", conversation_id: "session-a", message_id: "turn-a", kind: "question" } },
  [{ kind: "record", id }], scope);
  const captured = await f.cli(["pending", "add", ...opts], add);
  assert.equal(captured.code, 0, JSON.stringify(captured.value));
  const capturedAgain = await f.cli(["pending", "add", ...opts], add);
  assert.equal(capturedAgain.value.receipt_id, captured.value.receipt_id);
  const duplicateId = "pending:duplicate";
  const duplicate = await f.request({ ...add.input, id: duplicateId }, [{ kind: "record", id: duplicateId }], scope);
  assert.equal((await f.cli(["pending", "add", ...opts], duplicate)).value.error.code, "pending_conflict");

  const answer = "knowledge:answer";
  const put = await f.request({ mode: "create", record: { id: answer, kind: "knowledge", name: "Command output",
    scope, availability: "known", aliases: [], sources: [], links: [{ relationship: "answers", to_id: id }],
    data: { text: "The isolated workflow passed.", complete: true } } }, [{ kind: "record", id: answer }], scope);
  const putResult = await f.cli(["put"], put);
  assert.equal(putResult.code, 0, JSON.stringify(putResult.value));
  const inventory = await f.cli(["project", "list"]);
  assert.equal(inventory.value.data.projects[0].unresolved_requests, 1);
  const resolve = await f.request({ id, evidence_id: answer, reason: "Reviewed the complete linked answer." },
    [{ kind: "record", id }, { kind: "record", id: answer }], scope);
  const settled = await f.cli(["pending", "resolve", ...opts], resolve);
  assert.equal(settled.code, 0, JSON.stringify(settled.value));
  assert.equal(settled.value.data.record.data.settlement, "resolve");
  assert.equal((await f.cli(["pending", "list", ...opts])).value.data.count, 0);
  assert.equal((await f.cli(["project", "list"])).value.data.projects[0].unresolved_requests, 0);
});
