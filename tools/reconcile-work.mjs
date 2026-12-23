#!/usr/bin/env node
// One-shot reconciliation of Lodestar's advisory work reports. Never runs a job.
import { DatabaseSync } from "node:sqlite";
import { existsSync, readFileSync, mkdtempSync, rmSync, rmdirSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { spawnSync } from "node:child_process";
import { parseArgs } from "node:util";
import { createHash } from "node:crypto";
import { openWriteDatabase } from "../src/database.mjs";
import { retireWorkReports } from "../src/work.mjs";

const core = resolve(dirname(fileURLToPath(import.meta.url)), "../lodestar.mjs");
const outcomes = { succeeded: "completed", failed: "failed", canceled: "interrupted", orphaned: "interrupted", stalled: "interrupted", policy_blocked: "interrupted" };
const terminal = new Set(["verified", "completed", "failed", "interrupted"]);
function openRows(db, before) {
  return db.prepare(`SELECT id,scope,updated_at,content_json,json_extract(content_json,'$._lodestar.revision') AS record_revision FROM records
    WHERE type='work' AND json_extract(content_json,'$.value.status')='open'
    AND coalesce(json_extract(content_json,'$._lodestar.semantics.lifecycle'),'current') NOT IN ('historical','superseded')
    AND updated_at < ? ORDER BY updated_at,id`).all(before);
}
function call(db, args) {
  const p = spawnSync(process.execPath, [core, "--db", db, ...args], { encoding: "utf8", timeout: 45_000 });
  try { return JSON.parse(p.stdout || p.stderr); } catch { return { ok: false, error: { code: p.error?.code ?? "unreadable_cli_result" } }; }
}
async function main() {
  const { values } = parseArgs({ options: { db: { type: "string" }, "agentlink-db": { type: "string" },
    before: { type: "string" }, after: { type: "string" }, limit: { type: "string", default: "3" }, apply: { type: "boolean" }, "retire-file": { type: "string" } } });
  if (!values.db || !existsSync(values.db)) throw new Error("Select the existing Lodestar database with --db.");
  const date = values.before ? new Date(values.before) : new Date(Date.now() - 14 * 86_400_000);
  const before = date.toISOString(), limit = Number(values.limit);
  if (!Number.isInteger(limit) || limit < 1 || limit > 50) throw new Error("--limit must be 1 through 50.");
  if (values["retire-file"]) {
    if (!values.apply || !values.before) throw new Error("Reviewed retirement requires --apply and an explicit --before date.");
    const reviewed = JSON.parse(readFileSync(values["retire-file"], "utf8"));
    const writer = await openWriteDatabase(values.db);
    try {
      console.log(JSON.stringify(retireWorkReports(writer, reviewed, { id: "maxwell", harness: "codex", session: "lodestar-reviewed-retirement-20261220" }, before), null, 2));
      return;
    } finally { writer.close(); }
  }
  const db = new DatabaseSync(values.db, { readOnly: true });
  const external = values["agentlink-db"] ? new DatabaseSync(values["agentlink-db"], { readOnly: true }) : null;
  let rows, scoped = new Map();
  const inspectionErrors = [], proofBudget = Math.max(3, limit * 2);
  try {
    const snapshot = openRows(db, before);
    const cursor = values.after ? snapshot.findIndex((x) => x.id === values.after) + 1 : 0;
    rows = [...snapshot.slice(cursor), ...snapshot.slice(0, cursor)].map((row) => {
      const value = JSON.parse(row.content_json).value ?? {};
      const event = value.last_event_id ? db.prepare("SELECT scope,content_json FROM records WHERE id=? AND type='work-event'").get(value.last_event_id) : null;
      const prior = event && JSON.parse(event.content_json).value;
      let proof = prior && prior.work_id === row.id && event.scope === row.scope && terminal.has(prior.outcome)
        && (prior.outcome !== "verified" || prior.evidence?.length)
        ? { outcome: prior.outcome, from: value.last_event_id, at: prior.observed_at ?? prior.recorded_at } : null;
      if (!proof && external && value.harness === "agentlink" && row.id.startsWith("work:agentlink:")) {
        const id = row.id.slice("work:agentlink:".length);
        const task = external.prepare("SELECT status,ended_utc FROM tasks WHERE task_id=?").get(id);
        if (task?.ended_utc && Object.hasOwn(outcomes, task.status)) {
          proof = { outcome: outcomes[task.status], from: "AgentLink task " + id + " (" + task.status + ")", at: task.ended_utc };
        }
      }
      if (value.started_at && proof?.at && Date.parse(value.started_at) > Date.parse(proof.at)) proof = null;
      const checkout = value.checkout;
      let reason = proof ? null : "No exact terminal receipt; check the owning repo or continuation handoff.";
      if (proof && (!checkout || !existsSync(checkout))) reason = "Terminal receipt found; original checkout is unavailable.";
      if (proof && !reason) {
        if (!scoped.has(checkout) && scoped.size >= proofBudget) {
          return { id: row.id, updated: row.updated_at, checkout, scope: row.scope, proof, deferred: true };
        }
        if (!scoped.has(checkout)) {
          const report = call(values.db, ["work", "status", "--cwd", checkout]);
          scoped.set(checkout, report);
          if (!report.ok) inspectionErrors.push({ checkout, operation: "work.status", code: report.error?.code ?? "unknown_error" });
        }
        const report = scoped.get(checkout);
        const scope = report.data?.write_basis;
        if (!report.ok) {
          reason = "Terminal receipt found; work.status failed (" + (report.error?.code ?? "unknown_error") + ").";
        } else if (scope?.project_scope !== row.scope || !scope.targets.some((t) => t.id === row.id)) {
          reason = "Terminal receipt found; checkout does not resolve to this exact open record.";
        }
      }
      return { id: row.id, updated: row.updated_at, revision: row.record_revision, checkout, scope: row.scope, proof, reason };
    });
  } finally { db.close(); external?.close(); }
  const eligible = rows.filter((x) => x.proof && !x.reason && !x.deferred), review = rows.filter((x) => x.reason);
  const page = review.slice(0, limit);
  const closed = [], errors = [...inspectionErrors];
  for (const row of values.apply ? eligible.slice(0, limit) : []) {
    const now = call(values.db, ["work", "status", "--cwd", row.checkout]);
    const basis = now.data?.write_basis;
    const current = basis?.targets.find((x) => x.id === row.id);
    if (basis?.project_scope !== row.scope || !current || current.expected_revision !== row.revision) {
      errors.push({ id: row.id, operation: "work.status", code: now.error?.code ?? (current ? "record_changed_after_scan" : "scope_changed") }); continue;
    }
    basis.targets = basis.targets.filter((x) => x.kind !== "record" || x.id === row.id || !x.id.startsWith("work:"));
    const proof = row.proof;
    const id = "work-reconcile:" + createHash("sha256").update(row.id + "\n" + proof.from).digest("hex").slice(0, 32);
    const input = { id: row.id, action_id: id, outcome: proof.outcome === "verified" ? "completed" : proof.outcome,
      description: "Reconciled stale work report from recorded terminal receipt: " + proof.from + ". This closes the report; it is not a new verification of the delivery.",
      evidence: [proof.from], ...(["failed", "interrupted"].includes(proof.outcome) ? { obligation: "released" } : {}), ...(proof.at && Number.isFinite(Date.parse(proof.at)) ? { observed_at: proof.at } : {}) };
    const tmp = mkdtempSync(resolve(tmpdir(), "lodestar-reconcile-"));
    try {
      const file = resolve(tmp, "request.json");
      writeFileSync(file, JSON.stringify({ v: 5, request_id: id, write_basis: basis, input }), "utf8");
      const result = call(values.db, ["work", "report", "--cwd", row.checkout, "--session", "maxwell-ledger-reconcile",
        "--agent", "maxwell", "--harness", "codex", "--file", file]);
      if (result.ok) closed.push({ id: row.id, receipt: proof.from, outcome: input.outcome });
      else errors.push({ id: row.id, code: result.error?.code ?? "unknown" });
    } finally { rmSync(resolve(tmp, "request.json"), { force: true }); rmdirSync(tmp); }
  }
  console.log(JSON.stringify({ before, stale_open: rows.length, closed, terminal_ready: eligible.length - closed.length,
    coverage: errors.length || rows.some((x) => x.deferred) ? "partial" : "complete",
    proof_checks_deferred: rows.filter((x) => x.deferred).length, manual_review: review.length, review: page, next_review_after: page.at(-1)?.id ?? null, errors }, null, 2));
  if (errors.length) process.exitCode = 1;
}
main().catch((error) => { console.error("Lodestar reconciliation: " + error.message); process.exitCode = 1; });
