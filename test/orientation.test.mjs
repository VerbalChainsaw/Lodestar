import assert from "node:assert/strict";
import { readFile, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { fixture } from "./helpers/contract.mjs";

test("one orientation read returns work and a current decision without copying instructions", async (t) => {
  const f = await fixture(t);
  await f.create("project:test", "project", { roots: [f.root] }, "project:test");
  await writeFile(path.join(f.root, "AGENTS.md"), "Private instruction body, read by the host.");
  await f.create("knowledge:orientation", "knowledge", { body: "Extra ".repeat(10000) }, "project:test",
    { context_role: "orientation", lifecycle: "current" });
  const getArgs = ["--cwd", f.root, "--agent", "sol", "--session", "fixture"];
  const work = await f.request({ id: "work:active", description: "Run the desktop fixture" },
    [{ kind: "record", id: "work:active" }], "project:test");
  assert.equal((await f.cli(["work", "start", ...getArgs], work)).code, 0);
  const decision = await f.request({ key: "ship", value: "Use a verified bundle", reason: "Exercise recovery", status: "accepted" },
    [{ kind: "decision", scope: "project:test", key: "ship" }], "project:test");
  assert.equal((await f.cli(["decision", "set", ...getArgs], decision)).code, 0);

  const bytes = await readFile(f.database);
  const result = await f.cli(["start", "--orientation", "--harness", "codex", ...getArgs]);
  assert.equal(result.code, 0, JSON.stringify(result.value));
  const { data, revision } = result.value;
  assert.equal(data.projection, "orientation");
  assert.equal(data.active_work.items[0].id, "work:active");
  assert.equal(data.decisions.items[0].value, "Use a verified bundle");
  assert.deepEqual(data.active_work.items[0].read_args, ["get", "--at-revision", String(revision), "--", "work:active"]);
  assert.equal((await f.cli(data.decisions.items[0].read_args)).code, 0);
  assert.equal(data.instructions_complete, false);
  assert.equal(data.required.items[0].status, "observed");
  assert.equal(data.requires_full_start, false);
  assert.ok(!JSON.stringify(data).includes("Private instruction body"));
  assert.ok(!JSON.stringify(data).includes("Extra Extra"));
  assert.ok(!JSON.stringify(data).includes("write_basis"));
  assert.deepEqual(await readFile(f.database), bytes);
});

test("orientation reports missing required sources and omits an oversized decision value whole", async (t) => {
  const f = await fixture(t);
  await f.create("project:test", "project", { roots: [f.root] }, "project:test");
  await f.create("config:lodestar:sources", "config", {
    instruction_sources: [{ id: "must-read", kind: "instruction", locator: path.join(f.root, "missing.md"), required: true }],
    catalog_sources: [], skill_source_roots: [] });
  const request = await f.request({ key: "big", value: "EXACT-LARGE-DECISION".repeat(450), reason: "Check the recorded choice", status: "accepted" },
    [{ kind: "decision", scope: "project:test", key: "big" }], "project:test");
  const opts = ["--cwd", f.root, "--agent", "sol", "--session", "fixture"];
  assert.equal((await f.cli(["decision", "set", ...opts], request)).code, 0);
  const result = await f.cli(["start", "--orientation", ...opts]);
  assert.equal(result.code, 0, JSON.stringify(result.value));
  const { data } = result.value;
  assert.equal(data.complete, false);
  assert.equal(data.required_complete, false);
  assert.equal(data.required.items.find(source => source.id === "must-read").status, "missing");
  assert.equal(data.decisions.items[0].value, undefined);
  assert.equal(data.decisions.items[0].read_required, true);
  assert.ok(!JSON.stringify(data).includes("EXACT-LARGE-DECISION"));
  assert.ok(Buffer.byteLength(JSON.stringify(data)) <= 10000);
  assert.equal((await f.cli(["start", "--orientation", "--compact", ...opts])).value.error.code, "invalid_input");
});


test("stored next action is returned whole only while the selected intent is unambiguous", async (t) => {
  const f = await fixture(t);
  await f.create("project:test", "project", { roots: [f.root] }, "project:test");
  const payload = {
    intent: { version: 1, brief: "Verify package", user_reference: "User request",
      requirements: [{ id: "R-1", text: "Run smoke check", acceptance: "Keep its result" }],
      boundaries: ["Use temporary storage"], non_goals: ["Publish artifacts"] },
    continuation: { active_requirement_ids: ["R-1"], next_action: "Run the smoke check on a fresh checkout." },
  };
  await f.create("knowledge:intent", "knowledge", payload, "project:test");
  const args = ["start", "--orientation", "--cwd", f.root];
  const before = await f.cli(args);
  assert.equal(before.value.data.next_action.text, payload.continuation.next_action);
  await f.create("knowledge:other-intent", "knowledge", payload, "project:test");
  const after = await f.cli(args);
  assert.equal(after.value.data.intent_count, 2);
  assert.equal(after.value.data.next_action, null);
  assert.deepEqual(after.value.data.brief.candidates.map(({ id }) => id).sort(), ["knowledge:intent", "knowledge:other-intent"]);
  // The pinned record itself has not changed, so its exact read still holds.
  assert.equal((await f.cli(before.value.data.next_action.read_args)).value.data.id, "knowledge:intent");
});
