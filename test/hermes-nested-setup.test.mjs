import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { cp, mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import test from "node:test";
import { setup } from "../src/setup.mjs";
import { manageSkills, payload } from "../src/skills.mjs";
import { temporaryDirectory } from "./helpers/contract.mjs";

async function fixture(t, text) {
  const home = await temporaryDirectory(t, "lodestar-hermes-nested-");
  const hermesHome = path.join(home, "active-home");
  const root = path.join(hermesHome, "skills");
  const target = path.join(root, "software-development", "ladder-audit");
  const source = (await payload()).skills.find(({ name }) => name === "ladder-audit");
  await mkdir(path.dirname(target), { recursive: true });
  await cp(source.root, target, { recursive: true });
  if (text !== undefined) await writeFile(path.join(target, "SKILL.md"), text);
  return { home, hermesHome, root, target, source,
    options: { home, hermesHome, target: "hermes", skillNames: "ladder-audit" } };
}

const outside = (root, candidate) => {
  const relative = path.relative(root, candidate);
  return relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative);
};

test("one nested Hermes skill is the verified destination and keeps its native layout", async (t) => {
  const { options, root, target } = await fixture(t);
  const verified = await manageSkills("verify", options);
  assert.equal(verified.verified, true);
  assert.equal(verified.results[0].path, target);
  assert.equal(verified.results[0].action, "verified");
  const applied = await setup({ ...options, apply: true });
  assert.equal(applied.verified, true);
  assert.deepEqual(applied.results.map((row) => row.target), [target]);
  assert.deepEqual(await readdir(root), ["software-development"]);
  assert.ok(applied.plans.every(({ state }) => outside(root, state)));
});

test("reviewed nested Hermes replacement retains the prior tree outside all native discovery", async (t) => {
  const original = "---\nname: ladder-audit\n---\ncustom native instructions\n";
  const { options, root, target, source } = await fixture(t, original);
  const installed = await setup({ ...options, apply: true, replaceLocal: true });
  assert.equal(installed.verified, true);
  assert.deepEqual(installed.results.map((row) => row.target), [target]);
  assert.ok(outside(root, installed.results[0].backup));
  assert.equal(await readFile(path.join(installed.results[0].backup, "SKILL.md"), "utf8"), original);
  assert.deepEqual(await readFile(path.join(target, "SKILL.md")), await readFile(path.join(source.root, "SKILL.md")));
  assert.deepEqual(await readdir(root), ["software-development"]);
  assert.equal((await setup({ ...options, apply: true })).results[0].action, "current");
});

test("interrupted nested Hermes replacement recovers its exact path while absent from discovery", async (t) => {
  const original = "---\nname: ladder-audit\n---\npreserve this native version\n";
  const { options, root, target } = await fixture(t, original);
  await assert.rejects(setup({ ...options, apply: true, replaceLocal: true,
    onProgress: ({ target: current }) => { if (current === target) throw new Error("nested interruption"); },
  }), /nested interruption/u);
  const plan = await setup(options);
  assert.deepEqual(plan.plans.map(({ target: current, action }) => [current, action]), [[target, "recover"]]);
  const recovered = await setup({ ...options, apply: true, replaceLocal: true });
  assert.equal(recovered.verified, true);
  assert.equal(recovered.results[0].target, target);
  assert.equal(await readFile(path.join(recovered.results[0].backup, "SKILL.md"), "utf8"), original);
  assert.deepEqual(await readdir(root), ["software-development"]);
});

test("multiple physical Hermes copies remain blocked and preserve both trees", async (t) => {
  const { options, root, target, source } = await fixture(t);
  const second = path.join(root, "ladder-audit");
  await cp(source.root, second, { recursive: true });
  const verified = await manageSkills("verify", options);
  assert.equal(verified.results[0].action, "ambiguous");
  assert.equal((await setup(options)).ready, false);
  await assert.rejects(setup({ ...options, apply: true, replaceLocal: true }), { code: "install_discovery_conflict" });
  assert.deepEqual(await readFile(path.join(target, "SKILL.md")), await readFile(path.join(second, "SKILL.md")));
});

test("flat Hermes receipts keep the previous installer location", async (t) => {
  const home = await temporaryDirectory(t, "lodestar-hermes-flat-receipt-");
  const hermesHome = path.join(home, "active-home");
  const target = path.join(hermesHome, "skills", "ladder-audit");
  const options = { home, hermesHome, target: "hermes", skillNames: "ladder-audit" };
  const result = await setup({ ...options, apply: true });
  const hash = createHash("sha256").update(process.platform === "win32" ? target.toLowerCase() : target).digest("hex");
  const previousState = path.join(hermesHome, ".lodestar-install", hash);
  assert.equal(result.plans[0].state, previousState);
  assert.equal(JSON.parse(await readFile(path.join(previousState, "installed.json"), "utf8")).target, target);
  assert.equal((await setup({ ...options, apply: true })).results[0].action, "current");
});

test("a forged nested recovery destination cannot escape the selected native root", async (t) => {
  const { options, target } = await fixture(t, "---\nname: ladder-audit\n---\nkeep original\n");
  const plan = await setup({ ...options, replaceLocal: true });
  const state = plan.plans[0].state;
  await assert.rejects(setup({ ...options, apply: true, replaceLocal: true,
    onProgress: () => { throw new Error("hold displaced tree"); },
  }), /hold displaced tree/u);
  const journal = path.join(state, "pending.json");
  const pending = JSON.parse(await readFile(journal, "utf8"));
  const original = pending.target;
  pending.target = path.join(options.home, "outside", "ladder-audit");
  await writeFile(journal, JSON.stringify(pending));
  await assert.rejects(setup({ ...options, apply: true, replaceLocal: true }), { code: "install_recovery_conflict" });
  assert.equal(original, target);
  assert.equal(await readFile(path.join(pending.backup, "SKILL.md"), "utf8"), "---\nname: ladder-audit\n---\nkeep original\n");
  assert.deepEqual(JSON.parse(await readFile(journal, "utf8")), pending);
});
