#!/usr/bin/env node
import { realpathSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { performance } from "node:perf_hooks";
const { recordHostFailure }=await import("./operational-log-store.mjs").catch(()=>({recordHostFailure:async()=>false}));
import {
  authorizePrompt, attestTool, captureNotes, startupContext,
  checkpointForCompaction, recoverCompactForHook, recoverWorkOnResume, boundRuntimeOptions,
} from "./lodestar-runtime.mjs";
import { resolvePluginData } from "./lodestar-mcp.mjs";
import { assertJsonValue, readHookJson } from "./lodestar-json.mjs";

const script = fileURLToPath(import.meta.url);
// Leave time for the final journal write and stdout before the host timeout.
const HOOK_BUDGET_MS = { PreCompact: 15_000, SessionStart: 15_000, UserPromptSubmit: 7_000, Stop: 7_000 };
const captureResult = (errors) => ({ continue: true, ...(errors.length ? {
  captureErrors: errors, systemMessage: `Lodestar optional capture failed: ${errors.join("; ")}` } : {}) });
async function optionalCapture(run, label, errors) {
  try { await run(); } catch (error) { errors.push(`${label}: ${error.message}`); }
}
export async function handleHook(input, dataDir, options = {}) {
  const started=performance.now(), env=options.env;
  try {
    if (input === null || typeof input !== "object" || Array.isArray(input)) throw new Error("Invalid hook input");
    assertJsonValue(input);
  }
  catch { await recordHostFailure("native_hook.input",env,started,{inputRejected:true});return { continue: false, stopReason: "lodestar_invalid_input",
    systemMessage: "Lodestar hook input contains unsupported JSON values." }; }
  const budget = Object.hasOwn(HOOK_BUDGET_MS, input.hook_event_name)
    ? HOOK_BUDGET_MS[input.hook_event_name] : undefined;
  if (budget) {
    const deadline = AbortSignal.timeout(budget);
    options = { ...options, signal: options.signal ? AbortSignal.any([options.signal, deadline]) : deadline };
  }
  if (input.hook_event_name === "PreCompact") {
    try {
      const result = await checkpointForCompaction(input, dataDir, options);
      return { continue: true, ...(result.bound ? { systemMessage:
        `Lodestar compaction checkpoint ${result.changed ? "saved" : "unchanged"}: ${result.handoff_id} revision ${result.revision}.` } : {}) };
    // A missed checkpoint costs a note. Stopping the summary would cost the session.
    } catch (error) { await recordHostFailure("native_hook.compact",env,started);return { continue: true,
      systemMessage: `Lodestar compaction checkpoint failed, and the session goes on without it: ${error.message}` }; }
  }
  let recoveryProblem = null;
  if (input.hook_event_name === "SessionStart" && input.source === "compact") {
    try {
      const additionalContext = await recoverCompactForHook(input, dataDir, options);
      if (additionalContext !== null) return { continue: true,
        hookSpecificOutput: { hookEventName: "SessionStart", additionalContext } };
    } catch (error) { await recordHostFailure("native_hook.compact",env,started);recoveryProblem = `Lodestar compact recovery failed, so only the saved page is shown: ${error.message}`; }
  }
  if (input.hook_event_name === "SessionStart" && ["startup", "resume"].includes(input.source)) {
    const recovered = await recoverWorkOnResume(input, options);
    if (recovered?.problem) await recordHostFailure("native_hook.startup",env,started);
    if (recovered) return { continue: true, ...(recovered.problem ? { systemMessage: recovered.problem } : {
      hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: recovered.context },
    }) };
  }
  if (input.hook_event_name === "UserPromptSubmit") {
    const authorization = await authorizePrompt(input, dataDir);
    const errors = [];
    let recovered;
    await optionalCapture(async () => {
      recovered = await recoverCompactForHook(input, dataDir, options, { pendingOnly: true });
    }, "compact recovery", errors);
    if (errors.length) await recordHostFailure("native_hook.prompt",env,started);
    const additionalContext = [authorization?.additionalContext, recovered].filter(Boolean).join("\n\n");
    return { ...captureResult(errors), ...(additionalContext ? { hookSpecificOutput: {
      hookEventName: "UserPromptSubmit", additionalContext } } : {}) };
  }
  if (input.hook_event_name === "PreToolUse") {
    const result = await attestTool(input, dataDir);
    if (!result.matched) return { continue: true };
    return { hookSpecificOutput: { hookEventName: "PreToolUse",
      permissionDecision: result.allowed ? "allow" : "deny",
      ...(result.allowed ? { updatedInput: result.updatedInput }
        : { permissionDecisionReason: result.reason }) } };
  }
  if (input.hook_event_name === "SessionStart") {
    const { text, notice } = await startupContext(input, options);
    const systemMessage = [recoveryProblem, notice].filter(Boolean).join(" ");
    return { continue: true, ...(systemMessage ? { systemMessage } : {}),
      ...(text ? { hookSpecificOutput: { hookEventName: "SessionStart", additionalContext: text } } : {}) };
  }
  if (input.hook_event_name === "Stop") {
    const message = input.last_assistant_message ?? "";
    const errors = [];
    await optionalCapture(() => captureNotes(input, message, { ...options, dataDir }), "pending notes", errors);
    if(errors.length) await recordHostFailure("native_hook.capture",env,started);
    return captureResult(errors);
  }
  return { continue: true };
}
// Through a link, such as a linked plugin folder, Node names this file by its real path.
function startedDirectly() {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}
if (startedDirectly()) {
  const start=performance.now();
  let input, inputReady = false;
  try { input = await readHookJson(process.stdin); inputReady = true; }
  catch (error) {
    await recordHostFailure("native_hook.input",process.env,start,{inputRejected:true});
    process.stdout.write(JSON.stringify({ continue: false, stopReason: "lodestar_invalid_input",
      systemMessage: `Lodestar hook input rejected: ${error.message}` }));
  }
  if (inputReady) {
    let afterEmission, output;
    try {
      const dataDir = resolvePluginData();
      output = await handleHook(input, dataDir, {
        ...boundRuntimeOptions(dataDir), onRecoveryEmission: (complete) => { afterEmission = complete; },
      });
    } catch (error) { await recordHostFailure("native_hook.startup",process.env,start); // Whatever went wrong here, the session goes on and says so.
      output = { continue: true, systemMessage: `Lodestar could not run its ${typeof input?.hook_event_name === "string" ? input.hook_event_name.slice(0, 40) : "hook"} step: ${String(error?.message ?? "unknown problem").split("\n")[0].slice(0, 200)}` };
    }
    try {
      await new Promise((resolve, reject) => {
        process.stdout.once("error", reject);
        process.stdout.write(JSON.stringify(output), (error) => {
          if (error) reject(error);
          else {
            process.stdout.off("error", reject);
            resolve();
          }
        });
      });
      await afterEmission?.();
    } catch {
      await recordHostFailure("native_hook.delivery",process.env,start,{delivery:true});
      process.stderr.write("Lodestar hook could not finish emitting its result or clearing its recovery marker.\n");
      process.exitCode = 1;
    }
  }
}
