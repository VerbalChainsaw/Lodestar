#!/usr/bin/env node
import { Buffer } from "node:buffer";
import path from "node:path";
import { fileURLToPath } from "node:url";

import { readAgentBootstrap } from "../../src/bootstrap.mjs";
import { randomUUID } from "node:crypto";
import { createOperationTrace, recordOperation, classifyMcpFailure } from "../../src/operational-log.mjs";
import { recordHostFailure } from "../../native-codex/scripts/operational-log-store.mjs";
import { performance } from "node:perf_hooks";
import { existsSync, realpathSync } from "node:fs";
import { EVERYDAY } from "../../src/everyday-commands.mjs";
import { resolveIdentity } from "../../src/project.mjs";
import { COMMANDS, capabilityOperations, MUTATION_INPUTS, READ_OPERATIONS } from "../../src/cli-commands.mjs";
import { lodestarError } from "../../src/errors.mjs";
import { decodeUtf8, JSON_INPUT_MAXIMUM_BYTES, parseJsonText } from "../../src/json.mjs";
import { MUTATION_REQUEST_SCHEMA, PUT_INPUT_SCHEMA, DELETE_INPUT_SCHEMA } from "../../src/records.mjs";
import { CONTRACT_VERSION } from "../../src/schema.mjs";
import {
  mutationCommand, packageVersion, runInstalledLodestar,
} from "./lodestar-runtime.mjs";

const READ_COMMANDS = READ_OPERATIONS;
const MUTATION_OPERATIONS = Object.freeze({
  put: PUT_INPUT_SCHEMA,
  delete: DELETE_INPUT_SCHEMA,
  ...MUTATION_INPUTS,
});

for (const command of Object.values(READ_COMMANDS)) {
  if (!Object.hasOwn(COMMANDS, command[0])) throw new Error(`Unknown shared command: ${command[0]}`);
}

const PROJECT_READS = new Set(capabilityOperations({ put: PUT_INPUT_SCHEMA, delete: DELETE_INPUT_SCHEMA, mutationRequest: MUTATION_REQUEST_SCHEMA })
  .filter(({ id, context }) => context?.project && Object.hasOwn(READ_COMMANDS, id) && COMMANDS[READ_COMMANDS[id][0]].values.includes("--cwd")).map(({ id }) => id));
const PROTOCOLS = ["2024-11-05", "2025-03-26", "2025-06-18"];
const QUICK = Object.keys(EVERYDAY).filter((name) => !["checkpoint", "settings"].includes(name));
const QUICK_READS = ["brief", "look"];

export const NATIVE_TOOLS = Object.freeze([
  {
    name: "lodestar_quick",
    description: "Read or save a project's notes in one line. "
      + "brief; look <words|id>; next <step>; decide <topic> <choice> --why <reason> [--instead-of <current>] [--by-user <their words>]; "
      + "tried <what> --why <what happened>; rule-out <thing> --why <reason>; blocked <what>; unblocked <id> --how <what cleared it>; "
      + "done <what> [--evidence <proof>] [--next <step>]; note <fact>; tests check [<command>]; card doc <path> --answers <questions>.",
    inputSchema: { type: "object", additionalProperties: false, required: ["command", "cwd"], properties: {
      command: { type: "string", enum: QUICK }, arguments: { type: "array", items: { type: "string" } },
      cwd: { type: "string", description: "Absolute project folder." },
      request_id: { type: "string", minLength: 1, description: "Your own name for this save. Send the same one again if you did not get an answer." } } },
  },
  {
    name: "lodestar_describe",
    description: "List every operation, or give one operation's complete inputs. Needed only for lodestar_mutate and unusual reads.",
    inputSchema: { type: "object", additionalProperties: false, properties: {
      operation: { type: "string" }, full: { type: "boolean", description: "Everything at once, for programs. Very large." } } },
  },
  {
    name: "lodestar_read",
    description: "Run one read-only Lodestar command. Give cwd, the project folder, for anything about a project.",
    inputSchema: {
      type: "object", additionalProperties: false, required: ["operation"],
      properties: {
        operation: { type: "string", enum: Object.keys(READ_COMMANDS) },
        arguments: { type: "array", items: { type: "string" } },
        cwd: { type: "string", description: "Absolute project folder. This server may run in another one." },
      },
    },
  },
  {
    name: "lodestar_mutate",
    description: "Apply one guarded contract-5 update using a read result's write_basis. Retry a lost response with the exact same request.",
    // One envelope for every operation. lodestar_describe gives the input of the one
    // you need; the core checks it either way.
    inputSchema: { type: "object", additionalProperties: false, required: ["operation", "request"], properties: {
      operation: { type: "string", enum: Object.keys(MUTATION_OPERATIONS) },
      request: { type: "object", required: ["v", "request_id", "write_basis", "input"], properties: {
        v: { const: CONTRACT_VERSION }, request_id: { type: "string" }, write_basis: { type: "object" }, input: { type: "object" } } } } },
  },
]);

const coded = (message, rpc) => Object.assign(new Error(message), { rpc });
function reply(id, result, error) {
  const message = error
    ? { jsonrpc: "2.0", id, error: { code: error?.rpc ?? -32000,
      message: error instanceof Error ? error.message : String(error),
      ...(error?.envelope ? { data: error.envelope } : error?.code ? { data: {
        code: error.code, action: error.action, identifiers: error.identifiers } } : {}) } }
    : { jsonrpc: "2.0", id, result };
  return new Promise((resolve, reject) => {
    process.stdout.write(`${JSON.stringify(message)}\n`, (failure) => {
      if (failure) { failure.mcpOutput = true; reject(failure); }
      else resolve();
    });
  });
}

function replyToolResult(id, value, isError = false) {
  return reply(id, { content: [{ type: "text", text: JSON.stringify(value) }],
    structuredContent: value, isError });
}

function plainObject(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

const inputError = (message) => lodestarError("invalid_input",message,{
  action:"Correct the tool's input fields and resend. No write was dispatched.",
});
const unknownOperation = (kind) => lodestarError("unknown_operation", `Unknown ${kind} operation.`, {
  action:"Use lodestar_describe to select a supported operation. No write was dispatched.",
});
function exactFields(value, allowed, resource) {
  if (!plainObject(value)) throw inputError(`${resource} must be a JSON object.`);
  const extra = Object.keys(value).filter(key=>!allowed.includes(key));
  if (extra.length) {
    const names = extra.slice(0,3).map(key=>/^[A-Za-z_][A-Za-z0-9_-]{0,31}$/u.test(key)?key:"[invalid field]");
    throw inputError(`${resource} contains undeclared fields: ${names.join(", ")}${extra.length>3?", ...":""}.`);
  }
}
const validRequestId = (value)=>typeof value==="string" && value.trim().length>0 && !/[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/u.test(value);
// Inspect only syntax before the option terminator; text after -- is note data.
function quickRequestOptions(args) {
  const cut=args.indexOf("--"), options=cut<0?args:args.slice(0,cut);
  const ids=[];
  for(let i=0;i<options.length;i++){
    const word=options[i];
    if(word==="--request-id") {ids.push({index:i,value:options[i+1]});i++;}
    else if(word.startsWith("--request-id=")) ids.push({index:i,value:word.slice("--request-id=".length),inline:true});
  }
  return ids;
}

const absolute = (value) => path.isAbsolute(value) || path.win32.isAbsolute(value) && /^[A-Za-z]:|^\\\\/u.test(value);
function validateToolInput(name, input) {
  if (name === "lodestar_describe") {
    exactFields(input, ["operation", "full"], "lodestar_describe input");
    if (Object.hasOwn(input,"full") && typeof input.full!=="boolean") throw inputError("lodestar_describe full must be a boolean.");
    if (Object.hasOwn(input,"operation") && typeof input.operation!=="string") throw inputError("lodestar_describe operation must be a string.");
    if (Object.hasOwn(input,"operation") && input.full!==true && !capabilityOperations({put:PUT_INPUT_SCHEMA,delete:DELETE_INPUT_SCHEMA,mutationRequest:MUTATION_REQUEST_SCHEMA}).some(x=>x.id===input.operation)) throw unknownOperation("describe");
    return;
  }
  if (name === "lodestar_quick") {
    exactFields(input, ["command", "arguments", "cwd", "request_id"], "lodestar_quick input");
    if (!QUICK.includes(input.command)) throw unknownOperation("quick");
    if (typeof input.cwd !== "string" || !absolute(input.cwd) || !existsSync(input.cwd)) throw inputError("lodestar_quick needs the project folder as cwd, as an absolute path.");
    if (input.arguments !== undefined && (!Array.isArray(input.arguments) || input.arguments.some((value) => typeof value !== "string"))) {
      throw inputError("lodestar_quick arguments must be an array of strings.");
    }
    const ids=quickRequestOptions(input.arguments??[]);
    if (Object.hasOwn(input,"request_id") && !validRequestId(input.request_id)) throw inputError("lodestar_quick request_id must be a nonempty string.");
    if (ids.length>1 || ids.some(id=>!validRequestId(id.value) || (!id.inline && id.value.startsWith("--")))) throw inputError("lodestar_quick accepts one nonempty --request-id option.");
    if (Object.hasOwn(input,"request_id") && ids.length && input.request_id.trim().normalize("NFC") !== ids[0].value.trim().normalize("NFC")) throw inputError("request_id conflicts with --request-id. Supply one identifier or identical values.");
    return;
  }
  if (name === "lodestar_read") {
    exactFields(input, ["operation", "arguments", "cwd"], "lodestar_read input");
    if (input.cwd !== undefined && (typeof input.cwd !== "string" || !absolute(input.cwd) || !existsSync(input.cwd))) throw inputError("lodestar_read needs cwd as the absolute path of an existing folder.");
    if (typeof input.operation !== "string") throw inputError("lodestar_read requires an operation.");
    if (!Object.hasOwn(READ_COMMANDS,input.operation)) throw unknownOperation("read");
    if (input.arguments !== undefined
      && (!Array.isArray(input.arguments) || input.arguments.some((value) => typeof value !== "string"))) {
      throw inputError("lodestar_read arguments must be an array of strings.");
    }
    return;
  }
  if (name === "lodestar_mutate") {
    exactFields(input, ["operation", "request"], "lodestar_mutate input");
    if (typeof input.operation !== "string" || !Object.hasOwn(input, "request")) {
      throw inputError("lodestar_mutate requires operation and request.");
    }
    if (!Object.hasOwn(MUTATION_OPERATIONS,input.operation)) throw unknownOperation("mutation");
    return;
  }
  throw unknownOperation("tool");
}

function validateMessage(message) {
  exactFields(message, ["jsonrpc", "id", "method", "params"], "MCP message");
  if (message.jsonrpc !== "2.0" || typeof message.method !== "string") {
    throw new Error("MCP messages require jsonrpc 2.0 and a method.");
  }
  if (Object.hasOwn(message, "id") && typeof message.id !== "string" && typeof message.id !== "number") {
    throw new Error("MCP request IDs must be strings or numbers.");
  }
  if (message.params !== undefined && !plainObject(message.params)) {
    throw new Error("MCP params must be a JSON object.");
  }
  if (message.method === "tools/call") {
    // _meta is standard MCP request metadata (including progressToken), not a
    // Lodestar mutation control. Accept it without treating it as actor authority.
    exactFields(message.params, ["name", "arguments", "_meta"], "tools/call params");
    if (message.params._meta !== undefined && !plainObject(message.params._meta)) {
      throw new Error("MCP request metadata must be a JSON object.");
    }
    if (typeof message.params.name !== "string") throw new Error("tools/call requires a tool name.");
    if (message.params.arguments !== undefined && !plainObject(message.params.arguments)) {
      throw new Error("tools/call arguments must be a JSON object.");
    }
  }
}

async function* messageFrames(stream) {
  let parts = [], length = 0, overflow = false;
  const append = (tail) => {
    if (overflow || !tail.length) return null;
    length += tail.length;
    if (length > JSON_INPUT_MAXIMUM_BYTES) {
      overflow = true; parts = [];
      return lodestarError("resource_limit", "MCP message exceeds the supported UTF-8 byte limit; no tool was dispatched.", {
        identifiers: { resource: "mcp_message", bytes: length, maximum: JSON_INPUT_MAXIMUM_BYTES },
        action: "Reduce the message to 16 MiB or less, including metadata. The rejected frame is discarded through its newline; resend a complete smaller request.",
      });
    }
    // Copy only admitted bytes, so a small tail cannot retain a large input chunk.
    parts.push(Buffer.from(tail));
    return null;
  };
  for await (const chunk of stream) {
    const bytes = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
    let start = 0, newline;
    while ((newline = bytes.indexOf(0x0a, start)) !== -1) {
      const tail = bytes.subarray(start, newline);
      const error = append(tail);
      if (error) yield { error };
      if (!overflow) {
        let frame = Buffer.concat(parts, length);
        if (frame.at(-1) === 0x0d) frame = frame.subarray(0, -1);
        if (frame.length) yield { bytes: frame };
      }
      parts = []; length = 0; overflow = false;
      start = newline + 1;
    }
    const tail = bytes.subarray(start);
    const error = append(tail);
    if (error) yield { error };
  }
  if (!overflow && length) yield { bytes: Buffer.concat(parts, length) };
}

// A save that lost its answer may still have landed. Say so, and give the name that makes repeating it safe.
function saveFailure(error, args, command) {
  if (QUICK_READS.includes(command) || !error.toolResult) return error;
  const { error: cause } = error.toolResult, name = quickRequestOptions(args.slice(1))[0]?.value;
  const outcome = error.toolResult.write_outcome;
  return Object.assign(error, { toolResult: { ...error.toolResult, write_outcome: outcome, request_id: name,
    ...(outcome === "unknown" ? { error: { ...cause, action: `It may or may not be saved. Send the same call again with request_id "${name}"; it is kept only once.` } } : {}) } });
}
async function quick({ command, arguments: rest = [], cwd, request_id: name }, { env, signal, trace }) {
  // The save keeps one name across a retry, so a lost answer cannot save it twice.
  const supplied=quickRequestOptions(rest)[0];
  const selected=name??randomUUID();
  const named = QUICK_READS.includes(command) || supplied ? [] : selected.startsWith("--") ? [`--request-id=${selected}`] : ["--request-id",selected];
  const identity = QUICK_READS.includes(command) || resolveIdentity({}, env).session || rest.includes("--session") ? [] : ["--agent", "mcp"];
  // This call says where the note goes. Its text cannot point it at another folder, store or file.
  const own = ["--db", "--output", "--cwd", "--human", "--json", "--version", "--help", "-h", "-v"];
  const smuggled = rest.slice(0, rest.includes("--") ? rest.indexOf("--") : rest.length).map((word) => word.split("=")[0]).find((word) => own.includes(word));
  if (smuggled) throw lodestarError("invalid_input", `lodestar_quick does not take ${smuggled}. Nothing was saved.`, { action: 'Use cwd for the folder. To save that word as text, put "--" before it.' });
  const cut = rest.includes("--") ? rest.indexOf("--") : rest.length;
  const args = [command, ...rest.slice(0, cut), "--cwd", cwd, ...named, ...identity, "--json", ...rest.slice(cut)];
  // Quick saves carry their own stable request ID, not the full typed write basis.
  // Use the non-read transport classification without requiring a typed mutation receipt.
  const run = () => runInstalledLodestar(args, { env, signal, trace, operation: command,
    effect: QUICK_READS.includes(command) ? "read" : "external_write" });
  let envelope;
  try { envelope = await run(); }
  catch (error) { if (error.envelope || signal?.aborted || !named.length) throw saveFailure(error, args, command); if(trace) trace.fallback="mcp_exact_retry"; try { envelope = await run(); } catch (again) { throw saveFailure(again, args, command); } }
  return { text: envelope.data.text, revision: envelope.revision };
}
function describe(operation) {
  const operations = capabilityOperations({ put: PUT_INPUT_SCHEMA, delete: DELETE_INPUT_SCHEMA, mutationRequest: MUTATION_REQUEST_SCHEMA });
  const head = { contract: CONTRACT_VERSION, package_version: packageVersion(), capability_version: 1 };
  if (operation === undefined) return { ...head,
    everyday: Object.values(EVERYDAY).map(({ usage }) => usage), operations: operations.map(({ id, effect }) => `${id} (${effect})`),
    next: "Use lodestar_quick for everyday notes. For anything else, call this again with one operation." };
  const found = operations.find(({ id }) => id === operation);
  if (!found) throw new Error(`Unknown operation: ${operation}`);
  return { ...head, operation: found };
}
export async function callNativeTool(name, input = {}, { env = process.env, signal } = {}) {
  const trace = createOperationTrace({ ...env, LODESTAR_OPERATION_TRACE: randomUUID() }, "mcp");
  trace.operation = name === "lodestar_read" || name === "lodestar_mutate" ? input?.operation ?? name
    : name === "lodestar_quick" ? input?.command ?? name : name;
  trace.skip = name === "lodestar_read" && input?.operation === "recovery.log";
  try {
    try { validateToolInput(name,input); } catch(error) { trace.exit=2;trace.code=error?.code??"adapter_input";throw error; }
    const result = await executeNativeTool(name,input,{env:{...env,LODESTAR_OPERATION_TRACE:trace.token},signal,trace});
    trace.exit=trace.coreExit ?? 0;
    return result;
  } catch(error) {
    try { if (trace.exit !== 2) Object.assign(trace, classifyMcpFailure(error, trace.coreExit)); } catch { /* preserve the original tool error */ }
    throw error;
  } finally {
    await recordOperation(trace,env);
  }
}

async function executeNativeTool(name, input, { env, signal, trace }) {
  if (name === "lodestar_quick") return await quick(input, { env, signal, trace });
  if (name === "lodestar_describe" && input.full !== true) return describe(input.operation);
  if (name === "lodestar_describe") return {
    contract: CONTRACT_VERSION,
    package_version: packageVersion(),
    capability_version: 1,
    operations: capabilityOperations({ put: PUT_INPUT_SCHEMA, delete: DELETE_INPUT_SCHEMA,
      mutationRequest: MUTATION_REQUEST_SCHEMA }),
    commands: COMMANDS,
    mutation_inputs: MUTATION_OPERATIONS,
    mutation_request: MUTATION_REQUEST_SCHEMA,
    read_operations: READ_OPERATIONS,
    operating_guide: readAgentBootstrap(),
  };
  if (name === "lodestar_read") {
    const command = READ_COMMANDS[input.operation];
    if (!command) throw new Error(`Unknown read operation: ${input.operation}`);
    const given = input.arguments ?? [], options = given.slice(0, given.includes("--") ? given.indexOf("--") : given.length).map((word) => word.split("=")[0]);
    // A host may let a reading tool run without asking, so it writes no file.
    const writes = options.find((word) => ["--output", "--args-file"].includes(word));
    if (writes) throw lodestarError("invalid_input", `lodestar_read does not take ${writes}. No file was written.`, { action: "Read the answer here, or run that command in a terminal." });
    const about = PROJECT_READS.has(input.operation);
    if (about && !input.cwd && !options.includes("--cwd")) throw lodestarError("missing_argument", "This read is about one project, and this server may run in another folder.", { action: "Send it again with cwd, the absolute project folder." });
    const where = about && input.cwd && !options.includes("--cwd") ? ["--cwd", input.cwd] : [];
    return await runInstalledLodestar([...command, ...where, ...given], { env, signal, trace, operation: input.operation, effect: "read" });
  }
  if (name === "lodestar_mutate") {
    if (!Object.hasOwn(MUTATION_OPERATIONS, input.operation)) {
      throw new Error(`Unknown mutation operation: ${input.operation}`);
    }
    return await runInstalledLodestar(mutationCommand(input.operation, input.request), {
      env, signal, trace, input: `${JSON.stringify(input.request)}\n`,
      operation: input.operation, effect: ["put", "delete"].includes(input.operation) ? "record_write" : "domain_write",
      requestId: input.request?.request_id,
    });
  }
  throw new Error(`Unknown native tool: ${name}`);
}

// Through a link, such as a linked plugin folder, Node names this file by its real path.
function startedDirectly() {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}
if (startedDirectly()) {
  // The write callback rejects the awaited response; retain an error listener
  // until the process ends so its subsequent stream event cannot crash the host.
  let outputFailure = false, broken = null, queue = Promise.resolve();
  process.stdout.on("error", () => { outputFailure = true; });
  // Calls run one after another in the order they came. Everything else, a ping or a
  // cancel above all, is answered while one of them waits.
  const running = new Map();
  const call = (message) => {
    const stop = new AbortController();
    running.set(message.id, stop);
    queue = queue.then(async () => {
      if (stop.signal.aborted) return;
      let answer;
      try { const result = await callNativeTool(message.params?.name, message.params?.arguments ?? {}, { signal: stop.signal }); answer = () => replyToolResult(message.id, result); }
      catch (error) {
        // A valid tool invocation that fails in the core is an execution error.
        // Keep its correction basis and next actions in model-visible tool content.
        const said = error?.toolResult ?? error?.envelope;
        answer = () => said ? replyToolResult(message.id, said, true) : reply(message.id, null, error);
      }
      if (!stop.signal.aborted) await answer();
    }).catch((error) => { broken ??= error; process.stdin.destroy(); }).finally(() => { if (running.get(message.id) === stop) running.delete(message.id); });
  };
  try {
    try {
      for await (const frame of messageFrames(process.stdin)) {
        if (frame.error) { await recordHostFailure("mcp_transport",process.env,performance.now(),{inputRejected:true});await reply(null, null, frame.error); continue; }
        let message;
        try {
          message = parseJsonText(decodeUtf8(frame.bytes, { resource: "mcp_message" }), {
            resource: "mcp_message", maximum: JSON_INPUT_MAXIMUM_BYTES,
          });
        } catch (error) {
          await recordHostFailure("mcp_transport",process.env,performance.now(),{inputRejected:true});
          await reply(null, null, Object.assign(error, { rpc: -32700 }));
          continue;
        }
        const id = typeof message?.id === "string" || typeof message?.id === "number" ? message.id : null;
        // A notification gets no answer, whatever is wrong with it.
        const silent = plainObject(message) && typeof message.method === "string" && !Object.hasOwn(message, "id");
        try { validateMessage(message); }
        catch (error) { await recordHostFailure("mcp_transport",process.env,performance.now(),{inputRejected:true});if (!silent) await reply(id, null, Object.assign(error, { rpc: message?.method === "tools/call" ? -32602 : -32600 })); continue; }
        if (message.method === "notifications/cancelled") running.get(message.params?.requestId)?.abort();
        if (silent) continue;
        if (message.method === "initialize") await reply(id, {
          protocolVersion: PROTOCOLS.includes(message.params?.protocolVersion) ? message.params.protocolVersion : PROTOCOLS.at(-1),
          capabilities: { tools: {} },
          serverInfo: { name: "lodestar", version: packageVersion() },
        });
        else if (message.method === "ping") await reply(id, {});
        else if (message.method === "tools/list") await reply(id, { tools: NATIVE_TOOLS });
        else if (message.method === "tools/call") call(message);
        else await reply(id, null, coded(`Method not found: ${message.method}`, -32601));
      }
    } finally { await queue; }
    if (broken) throw broken;
  } catch (failure) {
    const error = broken ?? failure;
    const code = typeof error?.code === "string" && /^[A-Z0-9_]{1,40}$/u.test(error.code) ? error.code : "transport_error";
    const operation = outputFailure || error?.mcpOutput ? "response delivery" : "transport";
    await recordHostFailure("mcp_transport",process.env,performance.now(),{delivery:true});
    process.exitCode = 1;
    process.stderr.write(`Lodestar MCP ${operation} failed (${code}). Restore the client transport. A completed write may have committed; preserve the original request, reconcile its receipt and current records, then use exact replay.\n`);
    process.stdin.destroy();
  }
}
