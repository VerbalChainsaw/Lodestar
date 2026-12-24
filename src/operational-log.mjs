import { randomUUID } from "node:crypto";
import { constants } from "node:fs";
import { open } from "node:fs/promises";
import path from "node:path";
import { performance } from "node:perf_hooks";
import { lodestarError } from "./errors.mjs";
import { COMMANDS, MUTATION_INPUTS, READ_OPERATIONS } from "./cli-commands.mjs";
import { EVERYDAY } from "./everyday-commands.mjs";
import { CURRENT, PREVIOUS, MAX_RECORD_BYTES, OPERATION_LOG_SEGMENT_BYTES, operationHash,
  logDirectory, enabled, isPrivate, folder, regular, writeOperationalRow, HOST_OPERATION_NAMES, HOST_BOUNDARIES } from "../native-codex/scripts/operational-log-store.mjs";
export { OPERATION_LOG_SEGMENT_BYTES };
const ID=/^[0-9a-f]{32}$/u, UUID=/^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;
const MAX_READ_RECORDS=2000;
const operations = new Set(["cli", "help", "version", "upgrade", "recovery.replay", "setup.plan", "setup.apply",
  "lodestar_quick", "lodestar_read", "lodestar_mutate", "lodestar_describe", "mcp_transport",
  ...HOST_OPERATION_NAMES, ...Object.keys(COMMANDS), ...Object.keys(EVERYDAY), ...Object.keys(READ_OPERATIONS), ...Object.keys(MUTATION_INPUTS)]);
const errorCodes = new Set([
  "already_settled", "database_busy", "database_epoch_conflict", "database_instance_conflict", "database_integrity",
  "database_io_failed", "database_not_found", "database_open_failed", "database_read_only", "database_recovery_required",
  "database_storage_full", "decision_conflict", "decision_not_found", "direction_required", "evidence_contradicted",
  "handoff_conflict", "handoff_not_found", "identity_required", "input_unreadable", "install_busy", "install_changed",
  "install_discovery_conflict", "install_interrupted", "install_layout_conflict", "install_local_changes",
  "install_migration_pending", "install_payload_mismatch", "install_recovery_conflict", "install_request_conflict",
  "installation_integrity", "interactive_terminal_required", "interface_config_changed", "interface_config_invalid",
  "invalid_database", "invalid_input", "invalid_intent_contract", "invalid_json", "invalid_mutation_contract",
  "invalid_option", "invalid_path", "invalid_transaction", "maintenance_insufficient_space", "migration_backup_conflict",
  "migration_backup_failed", "migration_source_conflict", "migration_value_unsupported", "missing_argument",
  "missing_precondition", "needs_reinspection", "next_step_changed", "output_conflict", "pending_conflict",
  "pending_not_found", "project_binding_conflict", "project_conflict", "project_discovery_failed", "project_not_found",
  "read_revision_conflict", "record_collision", "record_conflict", "record_exists", "record_not_found",
  "record_requires_source_correction", "recovery_accounting_conflict", "request_conflict", "reserved_record_type",
  "resource_limit", "response_delivery_failed", "revision_conflict", "settings_busy", "settings_write_failed",
  "skills_read_only", "subject_conflict", "unknown_command", "unknown_operation", "unknown_option",
  "unsupported_schema_version", "unsupported_schema", "upgrade_incomplete", "work_conflict", "work_not_found",
  "recovery_journal_invalid", "recovery_journal_cleanup_failed", "recovery_response_save_failed", "internal_error",
  "operational_log_unreadable", "adapter_input", "adapter_timeout", "adapter_transport", "adapter_cancelled",
  "process_timeout", "process_cancelled", "process_start_failed", "process_output_invalid", "operation_failed",
  "mcp_transport_failed", "diagnostic_not_ready", "host_input_rejected", "host_delivery_failed", "host_fallback",
]);
const outcomes = ["ok", "failure", "input_rejected", "conflict_or_missing", "unhealthy", "storage_or_delivery_failure"];
const fallbacks = new Set(["none", "receipt_replay", "install_recovered", "recovery_journal_cleanup_failed",
  "recovery_response_save_failed", "response_file_delivery_failed", "mcp_exact_retry", "host_continued"]);
function allowed(value, set, fallback) { return typeof value === "string" && set.has(value) ? value : fallback; }
export function createOperationTrace(env, boundary = "cli") {
  const proposed = typeof env?.LODESTAR_OPERATION_TRACE === "string" && UUID.test(env.LODESTAR_OPERATION_TRACE)
    ? env.LODESTAR_OPERATION_TRACE : randomUUID();
  return { started: performance.now(), correlation: operationHash(`lodestar-operation-v1:${proposed}`),
    token: proposed, boundary: boundary === "mcp" ? "mcp" : "cli", operation: "cli",
    code: null, exit: 1, fallback: "none", skip: false };
}

function row(trace) {
  const exit = Number.isInteger(trace.exit) && trace.exit >= 0 && trace.exit <= 5 ? trace.exit : 1;
  return { v: 1, at: new Date().toISOString(), correlation: trace.correlation,
    boundary: trace.boundary === "mcp" ? "mcp" : "cli",
    operation: allowed(trace.operation, operations, "unknown"),
    outcome: outcomes[exit], exit_code: exit,
    code: exit === 0 ? null : allowed(trace.code, errorCodes, exit === 4 ? "diagnostic_not_ready" : "operation_failed"),
    fallback: allowed(trace.fallback, fallbacks, "none"),
    elapsed_ms: Math.max(0, Math.min(86_400_000, Math.round(performance.now() - trace.started))),
  };
}

export function classifyMcpFailure(error, coreExit) {
  // Translate the adapter's known classification; never persist its
  // message, raw envelope, arguments, transport request ID or cause.
  const code = error?.toolResult?.error?.code ?? error?.envelope?.error?.code ?? error?.code;
  if (Number.isInteger(coreExit) && coreExit >= 1 && coreExit <= 5) return { code, exit: coreExit };
  if (["spawn_failed","stdin_failed","timeout","cancelled","output_limit","invalid_utf8",
    "invalid_envelope","missing_envelope","multiple_envelopes","inconsistent_exit","invalid_confirmation"].includes(code)) {
    const category = code === "spawn_failed" ? "process_start_failed" : code === "timeout" ? "process_timeout"
      : code === "cancelled" ? "process_cancelled" : code === "stdin_failed" ? "adapter_transport" : "process_output_invalid";
    return { code: category, exit: 5 };
  }
  if (["invalid_input","invalid_json","missing_argument","unknown_command","unknown_operation","unknown_option","adapter_input"].includes(code))
    return { code, exit: 2 };
  if (["record_not_found","database_not_found","request_conflict","revision_conflict","subject_conflict","work_conflict","decision_conflict","database_epoch_conflict","database_instance_conflict"].includes(code)) return { code, exit: 3 };
  if (["invalid_database","database_integrity","unsupported_schema","unsupported_schema_version"].includes(code)) return { code, exit: 4 };
  if (["response_delivery_failed","database_open_failed","database_busy","database_storage_full","database_io_failed","adapter_timeout","adapter_transport","process_timeout","process_start_failed","process_output_invalid"].includes(code)) return { code, exit: 5 };
  return { code, exit: 1 };
}

export async function recordOperation(trace, env) {
  if (!env || trace.skip || !enabled(env)) return false;
  try { return await writeOperationalRow(row(trace),env); } catch { return false; }
}
function validatedRecord(line) {
  try {
    const value = JSON.parse(line);
    const keys = ["v","at","correlation","boundary","operation","outcome","exit_code","code","fallback","elapsed_ms"];
    if (value?.v !== 1 || Object.keys(value).length !== keys.length || !keys.every((key) => Object.hasOwn(value,key))
      || typeof value.at !== "string" || !/^\d{4}-\d\d-\d\dT\d\d:\d\d:\d\d\.\d{3}Z$/u.test(value.at)
      || typeof value.correlation !== "string" || !ID.test(value.correlation) || !["cli","mcp",...HOST_BOUNDARIES].includes(value.boundary)
      || (value.operation !== "unknown" && !operations.has(value.operation))
      || !Number.isInteger(value.exit_code) || outcomes[value.exit_code] !== value.outcome
      || (value.exit_code === 0 ? value.code !== null : !errorCodes.has(value.code))
      || !fallbacks.has(value.fallback) || !Number.isInteger(value.elapsed_ms) || value.elapsed_ms < 0
      || value.elapsed_ms > 86_400_000) return null;
    return value;
  } catch { return null; }
}

export async function readOperationalLog(env, limitValue) {
  const limit = limitValue === undefined ? 100 : Number(limitValue);
  if (limitValue !== undefined && !/^[1-9][0-9]*$/u.test(limitValue)
      || !Number.isSafeInteger(limit) || limit < 1 || limit > MAX_READ_RECORDS)
    throw lodestarError("invalid_input", "Operational log limit must be an integer from 1 to 2000.");
  const records = [], seen = new Set();
  let rejected = 0, generations = 0;
  try {
    const dir=logDirectory(env);
    try { await folder(dir, false); }
    catch (error) {
      if (error?.code === "ENOENT") return { available: false, logging_enabled: enabled(env), records, generations, rejected_records:0, more:false, retention_bytes: OPERATION_LOG_SEGMENT_BYTES * 2 };
      throw error;
    }
    for (const name of [PREVIOUS,CURRENT]) {
      const file = path.join(dir,name), expected=await regular(file);
      if (!expected) continue;
      if (expected.size > OPERATION_LOG_SEGMENT_BYTES) throw new Error("over cap");
      const handle=await open(file,constants.O_RDONLY | (constants.O_NOFOLLOW ?? 0));
      try {
        const info=await handle.stat();
        if (!isPrivate(info,false) || info.ino!==expected.ino || info.dev!==expected.dev || info.size>OPERATION_LOG_SEGMENT_BYTES) throw new Error("changed log");
        const identity=`${info.dev}:${info.ino}`;
        if (seen.has(identity)) continue;
        seen.add(identity);
        const buffer=Buffer.alloc(info.size);
        let bytesRead=0;
        while(bytesRead<buffer.length) {const chunk=await handle.read(buffer,bytesRead,buffer.length-bytesRead,bytesRead);if(!chunk.bytesRead)break;bytesRead+=chunk.bytesRead;}
        generations++;
        const text=buffer.subarray(0,bytesRead).toString("utf8");
        const lines=text.split("\n");
        if (lines.at(-1)!==""){rejected++;lines.pop();}
        for (const line of lines) {
          if (!line) continue;
          const record=Buffer.byteLength(line,"utf8")>=MAX_RECORD_BYTES ? null : validatedRecord(line);
          if (record) records.push(record); else rejected++;
        }
      } finally { await handle.close(); }
    }
  } catch {
    throw lodestarError("operational_log_unreadable", "The local operational log could not be read safely.", {
      action: "Check the current user's Lodestar application-data operational-log directory and its ownership/size. Preserve its files for diagnosis; fix storage permissions and retry recovery log. The project database is not required.",
    });
  }
  records.sort((a,b) => b.at.localeCompare(a.at));
  return { available: generations>0, logging_enabled:enabled(env), records:records.slice(0,limit), generations,
    rejected_records:rejected, more:records.length>limit, retention_bytes:OPERATION_LOG_SEGMENT_BYTES*2 };
}
