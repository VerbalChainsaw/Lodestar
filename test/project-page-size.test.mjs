import assert from "node:assert/strict";
import test from "node:test";
import { fixture } from "./helpers/contract.mjs";

test("project list honors requested size past fifty and pins its continuation", async t => {
  const f = await fixture(t);
  const ids = Array.from({ length: 53 }, (_, i) => "project:page-" + String(i).padStart(3, "0"));
  for (const id of ids) await f.create(id, "project", { roots: [f.root + "-" + id.slice(-3)] }, id);
  const first = await f.cli(["project", "list", "--limit", "51"]);
  assert.equal(first.code, 0);
  assert.equal(first.value.data.projects.length, 51);
  assert.equal(first.value.more, true);
  const second = await f.cli(first.value.next[0].args);
  assert.equal(second.value.revision, first.value.revision);
  assert.equal(second.value.more, false);
  assert.deepEqual([...first.value.data.projects, ...second.value.data.projects].map(r => r.id), ids);
  const all = await f.cli(["project", "list", "--limit", "100"]);
  assert.deepEqual(all.value.data.projects.map(r => r.id), ids);
  assert.equal(all.value.more, false);
  assert.equal((await f.cli(["project", "list", "--limit", "0"])).code, 2);
});
