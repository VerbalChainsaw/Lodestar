#!/usr/bin/env node
import { readFileSync, realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
const {recordHostFailure}=await import("./operational-log-store.mjs").catch(()=>({recordHostFailure:async()=>false}));
import { makeModernTransport } from "./modern-stdio.mjs";
import { JSON_MAXIMUM_BYTES, parseNativeJson } from "./lodestar-json.mjs";

import {
  executeHandoff, executeWork, HANDOFF_COMMANDS, HANDOFF_PACKET_SCHEMA,
  WORK_COMMANDS, workToolCommand, coreMcpBinding, boundRuntimeOptions,
} from "./lodestar-runtime.mjs";

// Read from the manifest beside this script rather than a literal. A hardcoded version
// reports whatever was true when it was typed, so an installed build silently claims to
// be a release it is not.
function pluginVersion(scriptUrl = import.meta.url) {
  try {
    const manifest = path.join(path.dirname(path.dirname(fileURLToPath(scriptUrl))),
      ".codex-plugin", "plugin.json");
    return JSON.parse(readFileSync(manifest, "utf8")).version ?? "unknown";
  } catch {
    return "unknown";
  }
}

export function resolvePluginData(
  pluginData = process.env.PLUGIN_DATA,
  scriptUrl = import.meta.url,
) {
  if (pluginData) return pluginData;
  const file = fileURLToPath(scriptUrl), scripts = path.dirname(file);
  const version = path.dirname(scripts), plugin = path.dirname(version);
  const marketplace = path.dirname(plugin), cache = path.dirname(marketplace);
  return path.join(path.dirname(cache), "data",
    `${path.basename(plugin)}-${path.basename(marketplace)}`);
}

const tools = HANDOFF_COMMANDS.map((command) => ({
  name: `lodestar_handoff_${command}`,
  description: `${command[0].toUpperCase()}${command.slice(1)} the exact host-authorized `
    + "Lodestar continuity state for this project and session.",
  inputSchema: ["arm", "checkpoint", "now"].includes(command)
    ? { type: "object", additionalProperties: false, required: ["packet"],
      properties: { packet: HANDOFF_PACKET_SCHEMA } }
    : { type: "object", additionalProperties: false, properties: {} },
}));

const statusTool = {
  name: "lodestar_runtime_status",
  description: "Check which Lodestar core tools this native adapter can expose and how to repair a failed runtime binding. Does not read or write project records.",
  inputSchema: { type: "object", additionalProperties: false, properties: {} },
  annotations: { readOnlyHint: true, destructiveHint: false, openWorldHint: false },
};

const bindingProblems = new Map(Object.entries({
  LODESTAR_BINDING_UNREADABLE: ["The plugin's runtime-binding.json cannot be read.", "Check that Codex can read runtime-binding.json in this plugin's data directory."],
  LODESTAR_BINDING_INVALID: ["The plugin's runtime-binding.json does not match a verified local core.", "Check its Node and package paths, package version and entry digest against the working local Lodestar install."],
  LODESTAR_BINDING_CONFLICT: ["LODESTAR_NODE or LODESTAR_ENTRY conflicts with the plugin's runtime binding.", "Remove stale overrides or make the pair match runtime-binding.json."],
  LODESTAR_CORE_NOT_FOUND: ["The native adapter cannot locate an installed Lodestar package entry.", "Select the working local Lodestar core in runtime-binding.json."],
  LODESTAR_CORE_MODULE_FAILED: ["The selected core's MCP module failed to load.", "Point runtime-binding.json to a complete verified Lodestar package."],
  LODESTAR_CORE_CATALOG_INCOMPLETE: ["The selected core does not expose all expected typed MCP operations.", "Select a Lodestar core that supplies describe, read, and mutate."],
  LODESTAR_CORE_BIND_FAILED: ["The native adapter could not bind to the selected core.", "Verify the local Lodestar launcher and check the native adapter's runtime binding."],
}));

function degradedBinding(code = "LODESTAR_CORE_BIND_FAILED") {
  if (!bindingProblems.has(code)) code = "LODESTAR_CORE_BIND_FAILED";
  const [problem, repair] = bindingProblems.get(code);
  return { state: "degraded", code, problem, repair };
}

// Exposed as tools rather than left to the shell so each call carries the host
// session. A shell has no session id, so a CLI fallback can only guess, and a wrong
// guess overwrites a concurrent peer's marker.
tools.push(...WORK_COMMANDS.map((command) => ({
  name: `lodestar_work_${command}`,
  description: command === "status"
    ? "List advisory work reports for this project."
    : `Mark this session's advisory work as ${command} for this project.`,
  inputSchema: command === "status"
    ? { type: "object", additionalProperties: false, properties: {} }
    : { type: "object", additionalProperties: false,
      ...(command === "start" ? { required: ["report"] } : {}),
      properties: { ...(command === "done" ? { outcome: { type: "string", enum: ["completed", "verified"] }, evidence: { type: "array", items: {} } } : {}), report: { type: "string",
        description: "One line describing the work area." } } },
})));

function reply(id, result, error, code = -32000) {
  const message = error ? { jsonrpc: "2.0", id,
    error: { code, message: error instanceof Error ? error.message : String(error),
      ...(error?.envelope?{data:error.envelope}:error?.code?{data:{code:error.code,action:error.action,identifiers:error.identifiers}}:{}) } }
    : { jsonrpc: "2.0", id, result };
  return new Promise((resolve, reject) => {
    process.stdout.write(`${JSON.stringify(message)}\n`, (failure) => {
      if (failure) { failure.mcpOutput = true; reject(failure); }
      else resolve();
    });
  });
}

function requestId(value) {
  return value === null || typeof value === "string"
    || typeof value === "number" && Number.isFinite(value);
}

// Native framing stays independent of core selection so ping and tools/list
// remain available before a core runtime can be selected.
export async function* messageFrames(stream) {
  let parts = [], length = 0, overflow = false;
  const append = (tail) => {
    if (overflow || !tail.length) return null;
    length += tail.length;
    if (length > JSON_MAXIMUM_BYTES) {
      overflow = true;
      parts = [];
      return new Error("MCP message exceeds 16 MiB; no tool was dispatched. Resend a smaller complete request.");
    }
    // Do not retain a large input chunk through a small admitted slice.
    parts.push(Buffer.from(tail));
    return null;
  };
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let start = 0, newline;
    while ((newline = bytes.indexOf(0x0a, start)) !== -1) {
      const error = append(bytes.subarray(start, newline));
      if (error) yield { error };
      if (!overflow) {
        let frame = Buffer.concat(parts, length);
        if (frame.at(-1) === 0x0d) frame = frame.subarray(0, -1);
        if (frame.length) yield { bytes: frame };
      }
      parts = [];
      length = 0;
      overflow = false;
      start = newline + 1;
    }
    const error = append(bytes.subarray(start));
    if (error) yield { error };
  }
  if (!overflow && length) yield { bytes: Buffer.concat(parts, length) };
}

// Through a link, such as a linked plugin folder, Node names this file by its real path.
function startedDirectly() {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}
if (startedDirectly()) {
  const dataDir = resolvePluginData();
  const runtimeOptions = boundRuntimeOptions(dataDir);
  const coreTools = new Set(["lodestar_quick", "lodestar_describe", "lodestar_read", "lodestar_mutate"]);
  let core;
  const bind = async () => core ??= await coreMcpBinding(runtimeOptions.env, runtimeOptions.resolveRuntime);

  const discover = async () => {
    const started=performance.now();
    try {
      const available = (await bind()).tools.filter(({ name }) => coreTools.has(name));
      const missing = [...coreTools].filter((name) => !available.some((tool) => tool.name === name));
      const status = missing.length ? degradedBinding("LODESTAR_CORE_CATALOG_INCOMPLETE") : { state: "bound" };
      if(missing.length) await recordHostFailure("native_mcp.bind",runtimeOptions.env,started);
      return { available, status, missing };
    } catch (error) {
      await recordHostFailure("native_mcp.bind",runtimeOptions.env,started);
      return { available: [], status: degradedBinding(error?.code), missing: [...coreTools] };
    }
  };

  const catalog = async () => {
    const { available, status } = await discover();
    const diagnostic = status.state === "degraded" ? { ...statusTool,
      description: `Lodestar runtime degraded: ${status.problem} ${statusTool.description}` } : statusTool;
    return [diagnostic, ...tools, ...available];
  };

  const execute = async (params, options = {}) => {
    const name = params.name, args = params.arguments ?? {};
    let result;
    if (name === statusTool.name) {
      const { status, missing } = await discover();
      result = { ...status, scope: "native core binding and tool discovery only", missing_tools: missing };
    } else if (coreTools.has(name)) {
      const { status, missing } = await discover();
      if (missing.includes(name)) throw new Error(`${status.code}: ${status.problem} ${status.repair}`);
      result = await core.call(name, args, options);
    } else if (tools.some((tool) => tool.name === name)) {
      const run = workToolCommand(name) ? executeWork : executeHandoff;
      const started=performance.now();
      try{result = await run(`lodestar__${name}`, args, dataDir, { ...runtimeOptions, ...options });}
      catch(error){await recordHostFailure("native_mcp.call",runtimeOptions.env,started);throw error;}
    } else throw new Error(`Tool not found: ${name}`);
    return { content: [{ type: "text", text: JSON.stringify(result) }],
      structuredContent: result, isError: false };
  };

  let outputFailure = false, modernError;
  // A failed write also emits a stream error after rejecting its callback.
  process.stdout.on("error", () => { outputFailure = true; });
  const modern = makeModernTransport(() => ({ name: "lodestar", version: pluginVersion() }),
    reply, catalog, execute, (error) => {
      outputFailure ||= Boolean(error?.mcpOutput);
      modernError ??= error;
      process.stdin.destroy();
    });
  try {
    for await (const frame of messageFrames(process.stdin)) {
      if (frame.error) { await recordHostFailure("native_mcp.transport",runtimeOptions.env,performance.now(),{inputRejected:true});await reply(null, null, frame.error); continue; }
      let message;
      let line;
      try { line = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(frame.bytes); }
      catch { await recordHostFailure("native_mcp.transport",runtimeOptions.env,performance.now(),{inputRejected:true});await reply(null, null, new Error("Invalid UTF-8"), -32700); continue; }
      try { message = parseNativeJson(line); }
      catch { await recordHostFailure("native_mcp.transport",runtimeOptions.env,performance.now(),{inputRejected:true});await reply(null, null, new Error("Parse error"), -32700); continue; }
      if (message === null || typeof message !== "object" || Array.isArray(message)
          || message.jsonrpc !== "2.0" || typeof message.method !== "string"
          || message.id !== undefined && !requestId(message.id)
          || message.params !== undefined && (message.params === null || typeof message.params !== "object")) {
        await reply(requestId(message?.id) ? message.id : null, null,
          new Error("Invalid Request"), -32600);
        continue;
      }
      if (modern.handle(message)) continue;
      if (message.id === undefined) continue;
      try {
        if (message.method === "initialize") await reply(message.id, {
          protocolVersion: ["2024-11-05", "2025-03-26", "2025-06-18"].includes(message.params?.protocolVersion) ? message.params.protocolVersion : "2025-06-18",
          capabilities: { tools: {} },
          serverInfo: { name: "lodestar", version: pluginVersion() },
        });
        else if (message.method === "ping") await reply(message.id, {});
        else if (message.method === "tools/list") await reply(message.id, { tools: await catalog() });
        else if (message.method === "tools/call") await reply(message.id, await execute(message.params ?? {}));
        else await reply(message.id, null, new Error(`Method not found: ${message.method}`), -32601);
      } catch (error) {
        if (outputFailure || error?.mcpOutput) throw error;
        if (message.method === "tools/call" && coreTools.has(message.params?.name) && (error?.toolResult || error?.envelope)) {
          const result = error.toolResult ?? error.envelope;
          await reply(message.id, { content: [{ type: "text", text: JSON.stringify(result) }],
            structuredContent: result, isError: true });
        } else await reply(message.id, null, error);
      }
    }
    await modern.close();
    if (modernError) throw modernError;
  } catch (error) {
    await modern.close();
    const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,40}$/u.test(error.code)
      ? error.code : "transport_error";
    const operation = outputFailure || error?.mcpOutput ? "response delivery" : "transport";
    await recordHostFailure("native_mcp.transport",runtimeOptions.env,performance.now(),{delivery:true});
    process.exitCode = 1;
    process.stderr.write(`Lodestar MCP ${operation} failed (${code}). Restore the client transport. A completed write may have committed; reconcile its journal and exact original request before retrying.\n`);
    process.stdin.destroy();
  }
}
