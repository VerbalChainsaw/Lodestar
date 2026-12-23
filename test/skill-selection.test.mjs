import assert from "node:assert/strict";
import { mkdir, readFile, readdir, writeFile } from "node:fs/promises";
import path from "node:path";
import { Readable } from "node:stream";
import test from "node:test";
import { capabilityOperations, PATH_OPTIONS } from "../src/cli-commands.mjs";
import { runCli } from "../src/cli.mjs";
import { setup, installationStatus } from "../src/setup.mjs";
import { manageSkills } from "../src/skills.mjs";
import { temporaryDirectory } from "./helpers/contract.mjs";

async function invoke(args) {
  let stdout = "", stderr = "";
  const code = await runCli(args, { stdin: Readable.from([]),
    stdout: { write: (value) => { stdout += value; } },
    stderr: { write: (value) => { stderr += value; } } });
  return { code, value: JSON.parse(stdout || stderr) };
}

test("selected setup preserves an intentionally customized unselected skill", async (t) => {
  const home = await temporaryDirectory(t, "lodestar-selective-");
  const adderall = path.join(home, ".codex", "skills", "adderall");
  await mkdir(adderall, { recursive: true });
  await writeFile(path.join(adderall, "SKILL.md"), "Director-protected custom focus routing\n");
  const options = { home, target: "codex", skillNames: "center-audit,ladder-audit" };
  const plan = await setup(options);
  assert.equal(plan.ready, true);
  assert.deepEqual(plan.plans.map(({ target }) => path.basename(target)).sort(), ["center-audit", "ladder-audit"]);
  const result = await setup({ ...options, apply: true });
  assert.equal(result.verified, true);
  assert.equal(await readFile(path.join(adderall, "SKILL.md"), "utf8"), "Director-protected custom focus routing\n");
  assert.deepEqual((await readdir(path.dirname(adderall))).sort(), ["adderall", "center-audit", "ladder-audit"]);
  assert.equal(result.verification.scope.complete_managed_set, false);
  assert.deepEqual(result.verification.scope.selected_skills, ["center-audit", "ladder-audit"]);
  assert.ok(result.verification.scope.excluded_managed_skills.includes("adderall"));
  assert.equal((await manageSkills("verify", { home, target: "codex" })).verified, false);
});

test("reviewed replacement applies only to selected skills and retains the selected preimage", async (t) => {
  const home = await temporaryDirectory(t, "lodestar-selected-replace-");
  const root = path.join(home, ".agents", "skills");
  for (const name of ["adderall", "ladder-audit"]) {
    await mkdir(path.join(root, name), { recursive: true });
    await writeFile(path.join(root, name, "SKILL.md"), `custom ${name}\n`);
  }
  const result = await setup({ home, target: "codex", skillNames: "ladder-audit", apply: true, replaceLocal: true });
  assert.equal(result.results.length, 1);
  assert.equal(result.verified, true);
  assert.equal(await readFile(path.join(root, "adderall", "SKILL.md"), "utf8"), "custom adderall\n");
  assert.equal(await readFile(path.join(result.results[0].backup, "SKILL.md"), "utf8"), "custom ladder-audit\n");
});

test("invalid skill selections fail before creating installation state", async (t) => {
  const home = await temporaryDirectory(t, "lodestar-invalid-selection-");
  for (const skillNames of ["", " ", "ladder-audit,", "ladder-audit,ladder-audit", "../adderall", "unknown", ["adderall"], null]) {
    await assert.rejects(setup({ home, target: "codex", skillNames, apply: true }), { code: "invalid_input" });
    assert.deepEqual(await readdir(home), []);
  }
});

test("CLI selected verification uses the explicit Hermes home and leaves other homes untouched", async (t) => {
  const home = await temporaryDirectory(t, "lodestar-hermes-selection-");
  const hermesHome = path.join(home, "actual-profile");
  const args = ["--target", "hermes", "--home", home, "--hermes-home", hermesHome, "--skills", "ladder-audit"];
  const applied = await invoke(["setup", ...args, "--apply"]);
  assert.equal(applied.code, 0, JSON.stringify(applied.value));
  const verified = await invoke(["skills", "verify", ...args]);
  assert.equal(verified.code, 0, JSON.stringify(verified.value));
  assert.equal(verified.value.data.hermes.home, hermesHome);
  assert.equal(verified.value.data.results.length, 1);
  assert.equal(verified.value.data.results[0].path, path.join(hermesHome, "skills", "ladder-audit"));
  assert.equal(verified.value.data.scope.complete_managed_set, false);
  const homeEntries = await readdir(home);
  assert.ok(homeEntries.includes("actual-profile"));
  assert.ok(!homeEntries.includes(".hermes") && !homeEntries.includes("AppData"));
  const all = await invoke(["skills", "verify", "--target", "hermes", "--home", home, "--hermes-home", hermesHome]);
  assert.equal(all.code, 4);
});

test("installation repair retains the exact skill selection and native declarations expose Hermes home", async (t) => {
  const home = await temporaryDirectory(t, "lodestar-selected-repair-");
  const hermesHome = path.join(home, "actual-profile");
  const status = await installationStatus({ home, hermesHome, target: "hermes", skillNames: "ladder-audit" });
  assert.equal(status.checked_skills, 1);
  const args = status.repair.arguments;
  assert.equal(args[args.indexOf("--skills") + 1], "ladder-audit");
  assert.equal(args[args.indexOf("--hermes-home") + 1], hermesHome);
  assert.ok(!PATH_OPTIONS.includes("--skills"));
  const declaration = capabilityOperations({}).find(({ id }) => id === "skills.verify");
  assert.ok(declaration.parameters.some(({ name, flag }) => name === "hermes_home" && flag === "--hermes-home"));
  assert.ok(declaration.parameters.some(({ name, flag }) => name === "skills" && flag === "--skills"));
});

test("an add-on set ships complete but installs only when it is named", async (t) => {
  const home = await temporaryDirectory(t, "lodestar-addon-");
  const names = (plan) => plan.plans.map(({ target }) => path.basename(target)).sort();
  assert.deepEqual(names(await setup({ home, target: "codex" })), ["center-audit", "codeplan", "ladder-audit", "lodestar"]);
  assert.deepEqual(names(await setup({ home, target: "codex", skillNames: "director" })), ["adderall", "director-protocol"]);
  const all = await setup({ home, target: "codex", skillNames: "core,director", apply: true });
  assert.equal(all.verified, true);
  assert.equal(all.verification.scope.complete_managed_set, true);
  assert.match(await readFile(path.join(home, ".agents", "skills", "director-protocol", "SKILL.md"), "utf8"), /# Director Protocol/u);
});
