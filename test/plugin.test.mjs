import assert from "node:assert/strict";
import { mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import test from "node:test";
import { fileURLToPath } from "node:url";

import { COMMANDS, MUTATION_INPUTS } from "../src/cli-commands.mjs";
import { readAgentBootstrap } from "../src/bootstrap.mjs";
import { MUTATION_REQUEST_SCHEMA, PUT_INPUT_SCHEMA, DELETE_INPUT_SCHEMA } from "../src/records.mjs";
import { CONTRACT_VERSION } from "../src/schema.mjs";
import { LODESTAR_VERSION } from "../src/version.mjs";
import { callNativeTool, NATIVE_TOOLS } from "../codex-plugin/scripts/lodestar-mcp.mjs";
import { spawnOwnedProcess } from "./helpers/owned-process.mjs";

const ROOT = fileURLToPath(new URL("..", import.meta.url));
const SERVER = path.join(ROOT, "codex-plugin", "scripts", "lodestar-mcp.mjs");
const AGENT_BOOTSTRAP = readAgentBootstrap();

test("native tools derive the installed command and mutation contract", async () => {
  assert.deepEqual(NATIVE_TOOLS.map(({ name }) => name), [
    "lodestar_quick", "lodestar_describe", "lodestar_read", "lodestar_mutate",
  ]);
  for (const tool of NATIVE_TOOLS) assert.equal(tool.inputSchema.type, "object",
    `${tool.name} must declare an object input schema for MCP clients`);
  const described = await callNativeTool("lodestar_describe", { full: true });
  assert.equal(described.contract, CONTRACT_VERSION);
  assert.equal(described.package_version, LODESTAR_VERSION);
  assert.deepEqual(described.operating_guide, AGENT_BOOTSTRAP);
  assert.deepEqual(described.commands, COMMANDS);
  assert.deepEqual(described.mutation_request, MUTATION_REQUEST_SCHEMA);
  assert.deepEqual(described.mutation_inputs.put, PUT_INPUT_SCHEMA);
  assert.deepEqual(described.mutation_inputs.delete, DELETE_INPUT_SCHEMA);
  assert.equal(Object.hasOwn(described.read_operations, "decision.status"), false);
  const mutate = NATIVE_TOOLS[3].inputSchema.properties;
  assert.deepEqual(mutate.operation.enum, ["put", "delete", ...Object.keys(MUTATION_INPUTS)]);
  assert.equal(mutate.request.properties.v.const, CONTRACT_VERSION);
  assert.deepEqual(mutate.request.required, MUTATION_REQUEST_SCHEMA.required);
  // Every session pays for these definitions, so they stay small.
  assert.ok(JSON.stringify(NATIVE_TOOLS).length < 4_000, "tool definitions grew");
  const listed = await callNativeTool("lodestar_describe");
  assert.ok(JSON.stringify(listed).length < 4_000, "the operation list grew");
  for (const operation of mutate.operation.enum) {
    assert.ok(listed.operations.some((line) => line.startsWith(`${operation} `)), `missing ${operation}`);
    assert.equal((await callNativeTool("lodestar_describe", { operation })).operation.id, operation);
  }
});

test("the plugin declares MCP, skills and one shared session hook that both hosts can find", async () => {
  const plugin = JSON.parse(await readFile(path.join(ROOT,
    ".codex-plugin", "plugin.json"), "utf8"));
  assert.equal(plugin.version, LODESTAR_VERSION);
  assert.deepEqual(plugin.interface.capabilities, ["skills", "MCP tools"]);
  const claude = JSON.parse(await readFile(path.join(ROOT, ".claude-plugin", "plugin.json"), "utf8"));
  assert.equal(claude.version, LODESTAR_VERSION);
  for (const [file, variable] of [[plugin.hooks, "PLUGIN_ROOT"], [claude.hooks, "CLAUDE_PLUGIN_ROOT"]]) {
    const { hooks } = JSON.parse(await readFile(path.join(ROOT, file), "utf8"));
    assert.ok(hooks.SessionStart && hooks.PreCompact);
    for (const { command } of Object.values(hooks).flat().flatMap((entry) => entry.hooks)) {
      const script = /"\$\{(\w+)\}\/([^"]+)"/u.exec(command);
      assert.equal(script[1], variable);
      await readFile(path.join(ROOT, script[2]));
    }
  }
});

test("the MCP stdio transport lists and executes the installed contract-5 runtime", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lodestar-native-mcp-"));
  const owned = spawnOwnedProcess(t, process.execPath, [SERVER], {
    cwd: directory,
    env: { ...process.env, LODESTAR_NODE: process.execPath,
      LODESTAR_ENTRY: path.join(ROOT, "lodestar.mjs"),
      LODESTAR_DB: path.join(directory, "absent.db") },
    stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
  });
  // The process fallback hook precedes removal, including failed assertions.
  t.after(() => rm(directory, { recursive: true, force: true }));
  const { child } = owned;
  for (const message of [
    { jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } },
    { jsonrpc: "2.0", id: 2, method: "tools/list", params: {} },
    { jsonrpc: "2.0", id: 3, method: "tools/call",
      params: { name: "lodestar_describe", arguments: {} } },
    { jsonrpc: "2.0", id: 4, method: "tools/call",
      params: { name: "lodestar_read", arguments: { operation: "start", arguments: ["--cwd", directory] } } },
    { jsonrpc: "2.0", id: 5, method: "tools/call",
      params: { name: "lodestar_read", arguments: { operation: "skills.verify",
        arguments: ["--target", "codex", "--home", path.join(directory, "missing-home")] } } },
  ]) child.stdin.write(`${JSON.stringify(message)}\n`);
  child.stdin.end();
  const result = await owned.completed;
  assert.equal(result.error, undefined, JSON.stringify(result));
  assert.equal(result.status, 0, JSON.stringify(result));
  const { stdout, stderr } = result;
  assert.equal(stderr, "");
  const replies = stdout.trim().split("\n").map((line) => JSON.parse(line));
  assert.equal(replies[0].result.serverInfo.version, LODESTAR_VERSION);
  assert.deepEqual(replies[1].result.tools.map(({ name }) => name),
    ["lodestar_quick", "lodestar_describe", "lodestar_read", "lodestar_mutate"]);
  assert.equal(replies[2].result.structuredContent.contract, 5);
  assert.equal(replies[3].result?.isError, true, "core execution errors must reach the model as tool results");
  assert.equal(replies[3].result.structuredContent.error.code, "database_not_found");
  assert.deepEqual(JSON.parse(replies[3].result.content[0].text), replies[3].result.structuredContent);
  assert.equal(replies[4].result.structuredContent.ok, true,
    "an ok contract envelope remains a native success when CLI status means attention");
  assert.equal(replies[4].result.structuredContent.data.verified, false);
});

test("Codex hands both Lodestar tools the same database choice as the hooks", async () => {
  // Codex starts tool servers without the user's variables unless they are named here.
  // Without this, saves made through the tool went to a second, default database.
  const read = async (file) => JSON.parse(await readFile(new URL(`../${file}`, import.meta.url), "utf8"));
  for (const server of [(await read(".mcp.json")).lodestar, (await read("native-codex/.mcp.json")).mcpServers.lodestar]) {
    for (const name of ["LODESTAR_DB", "LODESTAR_NODE", "LODESTAR_ENTRY"]) assert.ok(server.env_vars.includes(name), name);
  }
});

test("a save sent again under the same name is kept once", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lodestar-native-mcp-"));
  const owned = spawnOwnedProcess(t, process.execPath, [SERVER], {
    cwd: directory, stdio: ["pipe", "pipe", "pipe"], windowsHide: true,
    env: { ...process.env, LODESTAR_NODE: process.execPath, LODESTAR_ENTRY: path.join(ROOT, "lodestar.mjs"), LODESTAR_DB: path.join(directory, "x.db") },
  });
  t.after(() => rm(directory, { recursive: true, force: true }));
  const save = (id, command, text) => owned.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id, method: "tools/call",
    params: { name: "lodestar_quick", arguments: { command, arguments: [text], cwd: directory, request_id: "save-1" } } })}\n`);
  owned.child.stdin.write(`${JSON.stringify({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2025-03-26" } })}\n`);
  save(2, "note", "Shipped refunds"); save(3, "note", "Shipped refunds"); save(4, "note", "Something else"); owned.child.stdin.end();
  const text = (await owned.completed).stdout.trim().split("\n").map((line) => JSON.parse(line).result.content?.[0].text);
  assert.match(text[1], /Noted/u); assert.match(text[2], /Already saved/u); assert.match(text[3], /request_conflict/u);
});

test("a save whose answer is lost is kept once, and the agent is told how to repeat it", async (t) => {
  const directory = await mkdtemp(path.join(os.tmpdir(), "lodestar-native-mcp-"));
  t.after(() => rm(directory, { recursive: true, force: true }));
  const entry = path.join(directory, "mute.mjs"), real = path.join(ROOT, "lodestar.mjs");
  await writeFile(entry, `import { spawnSync } from "node:child_process"; import { readFileSync } from "node:fs";
spawnSync(process.execPath, [${JSON.stringify(real)}, ...process.argv.slice(2)], { input: readFileSync(0) });`);
  const env = { ...process.env, LODESTAR_NODE: process.execPath, LODESTAR_DB: path.join(directory, "x.db") };
  const save = { command: "note", arguments: ["Shipped refunds"], cwd: directory };
  const { toolResult } = await callNativeTool("lodestar_quick", save, { env: { ...env, LODESTAR_ENTRY: entry } }).then(assert.fail, (error) => error);
  assert.equal(toolResult.write_outcome, "unknown"); assert.ok(toolResult.error.action.includes(toolResult.request_id));
  const again = await callNativeTool("lodestar_quick", { ...save, request_id: toolResult.request_id }, { env: { ...env, LODESTAR_ENTRY: real } });
  assert.match(again.text, /Already saved/u);
  const refused = await callNativeTool("lodestar_quick", { ...save, arguments: [""] }, { env: { ...env, LODESTAR_ENTRY: real } }).then(assert.fail, (error) => error);
  assert.equal(refused.toolResult.write_outcome, "rejected");
  // A complete error envelope can still report a commit whose reply was lost.
  for (const [code, committed] of [["response_delivery_failed", true], ["database_commit_outcome_unknown", "unknown"]]) {
    const envelope = { v: 5, operation: "note", ok: false, more: false, next: [], revision: 1,
      database_instance_id: "store", database_epoch: "epoch", request: null,
      error: { code, message: "Outcome uncertain", action: "Reconcile", identifiers: { committed } } };
    await writeFile(entry, `process.stdin.resume(); process.stdin.on("end", () => {
      process.stderr.write(${JSON.stringify(JSON.stringify(envelope))}); process.exitCode = 5;
    });`);
    const result = await callNativeTool("lodestar_quick", { ...save, request_id: "uncertain-save" },
      { env: { ...env, LODESTAR_ENTRY: entry } }).then(assert.fail, (error) => error);
    assert.equal(result.toolResult.write_outcome, "unknown");
    assert.equal(result.toolResult.request_id, "uncertain-save");
    assert.match(result.toolResult.error.action, /uncertain-save/u);
  }
});
