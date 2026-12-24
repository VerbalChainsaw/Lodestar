import assert from "node:assert/strict";
import { spawnSync } from "node:child_process";
import { mkdir, mkdtemp, readFile, realpath, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

import { isolatedEnvironment, smokePluginPackage } from "./smoke-plugin-package.mjs";

const entry = path.resolve(process.argv[2] ?? ".package-smoke/node_modules/lodestar-agent-context/lodestar.mjs");
const launcher = process.argv[3] ? path.resolve(process.argv[3]) : null;
if (process.env.LODESTAR_SMOKE_EXPECTED_ARCH) {
  assert.equal(process.arch, process.env.LODESTAR_SMOKE_EXPECTED_ARCH, "packed launcher smoke must run on the intended CPU architecture");
}
const temporaryRoot = await realpath(os.tmpdir());
const directory = await mkdtemp(path.join(temporaryRoot, "lodestar-packed-smoke-"));
const database = path.join(directory, "registry.db");
const env = isolatedEnvironment(directory, database);
const powershellLauncher = process.platform === "win32" && launcher?.endsWith(".ps1");
const command = powershellLauncher ? "pwsh" : launcher ?? process.execPath;
const launcherArgs = powershellLauncher ? ["-NoProfile", "-NonInteractive", "-File", launcher] : launcher ? [] : [entry];
let checks = 0;
function run(args, expectedStatus = 0, expectedOk = expectedStatus === 0) {
  const result = spawnSync(command, [...launcherArgs, ...args, "--db", database], {
    cwd: directory, env, encoding: "utf8", windowsHide: true, timeout: 60_000,
  });
  if (result.error) throw result.error;
  if (expectedStatus === null) assert.notEqual(result.status, 0, args.join(" "));
  else assert.equal(result.status, expectedStatus, `${args.join(" ")}: ${result.stderr || result.stdout}`);
  assert.equal(expectedOk ? result.stderr : result.stdout, "", "output streams must remain separate");
  const envelope = JSON.parse((result.stdout || result.stderr).trim());
  assert.equal(envelope.ok, expectedOk);
  checks += 1;
  return envelope;
}
async function mutate(command, request) {
  const file = path.join(directory, `${request.request_id}.json`);
  await writeFile(file, JSON.stringify(request), "utf8");
  return run([command, "--file", file]);
}
try {
  run(["--help", "--full"]);
  const home = path.join(directory, "home");
  const codexHome = path.join(home, ".codex");
  const metadataPath = path.join(home, ".agents", "skills", "lodestar", "agents", "openai.yaml");
  const settings = `[[skills.config]]\npath = ${JSON.stringify(path.join(home, ".agents", "skills", "lodestar", "SKILL.md"))}\nenabled = false\n`;
  const instructions = "User-owned instructions must survive installation.\r\n";
  await mkdir(codexHome, { recursive: true });
  await writeFile(path.join(codexHome, "config.toml"), settings);
  await writeFile(path.join(codexHome, "AGENTS.md"), instructions);
  const setupArgs = ["--target", "codex", "--home", home];
  assert.equal(run(["setup", ...setupArgs]).data.ready, true);
  assert.equal(run(["setup", ...setupArgs, "--apply"]).data.verified, true);
  assert.equal(run(["skills", "verify", ...setupArgs]).data.verified, true);
  const metadata = await readFile(metadataPath, "utf8");
  assert.match(metadata, /^policy:\r?\n[ \t]+allow_implicit_invocation:[ \t]+true[ \t]*$/mu);
  const pluginMetadata = await readFile(path.join(path.dirname(entry), "codex-plugin", "skills", "lodestar", "agents", "openai.yaml"), "utf8");
  assert.equal(pluginMetadata, metadata);
  assert.equal(await readFile(path.join(codexHome, "config.toml"), "utf8"), settings);
  assert.equal(await readFile(path.join(codexHome, "AGENTS.md"), "utf8"), instructions);
  run(["init"]);
  const startup = run(["start", "--cwd", directory, ...setupArgs]);
  assert.equal(startup.data.installation.verified, true);
  const localPolicy = metadata.replace("allow_implicit_invocation: true", "allow_implicit_invocation: false");
  await writeFile(metadataPath, localPolicy);
  assert.equal(run(["skills", "verify", ...setupArgs], 4, true).data.verified, false);
  assert.equal(run(["setup", ...setupArgs], 4, true).data.ready, false);
  const blocked = run(["setup", ...setupArgs, "--apply"], null);
  assert.equal(blocked.error.code, "install_local_changes");
  assert.equal(await readFile(metadataPath, "utf8"), localPolicy);
  const missing = run(["get", "smoke"], 3);
  assert.equal(missing.error.code, "record_not_found");
  const create = { v: 5, request_id: "packed-smoke-create",
    write_basis: missing.error.identifiers.write_basis,
    input: { mode: "create", record: { id: "smoke", kind: "note", name: "Smoke", scope: "global",
      availability: "known", data: { text: "packed — 日本語\r\nsecond line" },
      aliases: ["packed smoke"], links: [], sources: [] } } };
  const accepted = await mutate("put", create);
  const replayed = await mutate("put", create);
  assert.equal(replayed.revision, accepted.revision);
  const current = run(["get", "packed smoke"]);
  assert.deepEqual(current.data.data, create.input.record.data);
  assert.equal(run(["find", "packed"]).data.records.length, 1);
  assert.deepEqual(run(["links", "smoke"]).data.links, []);
  assert.equal(run(["doctor"]).data.healthy, true);
  run(["export"]);
  await mutate("delete", { v: 5, request_id: "packed-smoke-retire",
    write_basis: current.data.write_basis, input: { id: "smoke", reason: "Packed artifact verified" } });
  assert.equal(run(["get", "smoke"]).data.semantics.lifecycle, "historical");
  assert.equal(run(["find", "packed"]).data.records.length, 0);
  const plugin = await smokePluginPackage(path.dirname(entry));
  console.log(JSON.stringify({ ok: true, contract: 5, checks, entry, launcher,
    platform: process.platform, architecture: process.arch, node: process.version,
    explicit_initialization: true, observed_bases: true, exact_replay: true,
    unicode_and_line_endings: true, retirement: true,
    packaged_codex_policy: true, native_settings_preserved: true, local_policy_edits_preserved: true,
    plugin_package: plugin }));
} finally {
  assert.equal(path.dirname(path.resolve(directory)), temporaryRoot);
  assert.ok(path.basename(directory).startsWith("lodestar-packed-smoke-"));
  await rm(directory, { recursive: true, force: true });
}
