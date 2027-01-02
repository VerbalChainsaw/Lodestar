import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./helpers/contract.mjs";
import path from "node:path";
import { project, ROOT } from "./helpers/everyday.mjs";
import { startupContext } from "../native-codex/scripts/lodestar-runtime.mjs";

test("a later save cannot recertify a step from before a commit; both startup surfaces keep it as a lead", async (t) => {
  const f = await project(t);
  const start = () => JSON.parse(f.ok("start", "--orientation")).data;
  f.ok("next", "Check the earlier release");
  const id = start().next_action.id;
  f.git("commit", "--allow-empty", "-qm", "another release");
  f.ok("note", "An unrelated decision was recorded");
  const stale = start();
  assert.equal(stale.next_action, null);
  assert.equal(stale.brief.reconcile_step.id, id);
  assert.equal(stale.brief.reconcile_step.reason, "checkout_changed");
  assert.match(f.ok("brief"), /RECONCILE/u);
  assert.doesNotMatch(f.ok("brief"), /^NEXT: Check the earlier release/mu);
  const host = await startupContext({ session_id: "freshness-native", cwd: f.root, source: "startup" }, {
    env: { ...process.env, LODESTAR_NODE: process.execPath, LODESTAR_ENTRY: path.join(ROOT, "lodestar.mjs"),
      LODESTAR_DB: f.database, LODESTAR_START: "on", LODESTAR_OPERATION_LOG_DISABLE: "1" },
  });
  assert.equal(host.notice, null);
  assert.match(host.text, /RECONCILE/u);
  assert.doesNotMatch(host.text, /^NEXT: Check the earlier release/mu);
  assert.match(f.no("done"), /reconcil/iu);
  assert.equal(JSON.parse(f.ok("get", id)).data.data.text, "Check the earlier release");
  f.ok("next", "Check the earlier release");
  assert.equal(start().next_action.text, "Check the earlier release");
});

test("a newer exact completion report, not unrelated work or a failed try, prompts reconciliation", async (t) => {
  const f = await fixture(t), scope = "project:freshness", actor = { id: "a", agent: "a", harness: "test", session: "one" };
  await f.create(scope, "project", { roots: [f.root] }, scope);
  const run = async (args, body) => {
    const reply = await f.cli([...args, "--cwd", f.root], body);
    assert.equal(reply.code, 0, JSON.stringify(reply.value)); return reply.value.data;
  };
  const action = (op, id, input) => f.request({ id, ...input }, [{ kind: "record", id }, { kind: "record", id: scope }], scope, actor)
    .then(req => run(["work", op], req));
  await run(["next", "Deliver release", "--json"]);
  const start = () => run(["start", "--orientation"]);
  const current = await start(), step = current.next_action.id;
  await action("start", "work:unrelated", { description: "Deliver release notes" });
  await action("done", "work:unrelated", { action_id: "one", outcome: "completed", description: "Notes published" });
  assert.equal((await start()).next_action.id, step);
  await action("start", "work:historic", { description: "Deliver release" });
  await action("done", "work:historic", { action_id: "old", outcome: "completed", description: "An old finish",
    observed_at: "2025-01-01T00:00:00Z", checkpoint_ids: [step] });
  assert.equal((await start()).next_action?.id, step, "late-arriving historical observations cannot invalidate a new step");
  await action("start", "work:release", { description: "Packaging" });
  await action("report", "work:release", { action_id: "two", outcome: "failed", description: "Not complete", checkpoint_ids: [step] });
  assert.equal((await start()).next_action.id, step);
  await action("done", "work:release", { action_id: "three", outcome: "completed", description: "Shipped", checkpoint_ids: [step] });
  const after = await start();
  assert.equal(after.next_action, null);
  assert.equal(after.brief.reconcile_step.reason, "newer_matching_outcome");
  assert.match(after.brief.reconcile_step.outcome_id, /^work-event:/u);
  assert.equal((await f.cli(["get", step])).value.data.data.text, "Deliver release");
  const receipt = after.brief.reconcile_step.outcome_id;
  await action("start", "work:release", { description: "Different release cycle" });
  const reopened = await start();
  assert.equal(reopened.next_action, null, "reusing a work ID must not erase its completion event");
  assert.equal(reopened.brief.reconcile_step.outcome_id, receipt);
  await run(["next", "Deliver release", "--json"]);
  assert.equal((await start()).next_action.id, step, "a deliberate newer reaffirmation wins");
});

test("legacy next steps stay inspectable but cannot become the current instruction", async (t) => {
  const f = await fixture(t), scope = "project:legacy";
  await f.create(scope, "project", { roots: [f.root] }, scope);
  const id = "next-step:legacy";
  await f.create(id, "next-step", { text: "Legacy release", checkout: f.root }, scope, { lifecycle: "current", context_role: "orientation" });
  const result = (await f.cli(["start", "--orientation", "--cwd", f.root])).value.data;
  assert.equal(result.next_action, null);
  assert.equal(result.brief.reconcile_step.reason, "no_saved_revision");
  assert.equal((await f.cli(["get", id])).value.data.data.text, "Legacy release");
});
