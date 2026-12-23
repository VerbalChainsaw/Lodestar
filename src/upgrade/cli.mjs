#!/usr/bin/env node
import { existsSync, realpathSync } from "node:fs";
import { fileURLToPath } from "node:url";

import { errorPayload } from "../errors.mjs";
import { openDiagnosticDatabase, readMetadata } from "../database.mjs";
import { prepareInstallDatabase } from "../install-database.mjs";
import { resolveDatabasePath } from "../paths.mjs";
import { SCHEMA_V4_VERSION, SCHEMA_VERSION } from "../schema.mjs";
import { lodestarError } from "../errors.mjs";
import { migrationPreflight } from "./schema-migration.mjs";

const HELP = `lodestar upgrade [<database>] [--check]

Upgrades one old Lodestar database in place. Close everything that uses it first.
A tested copy of the old database is saved beside it and is never removed.
If it is interrupted, run it again: it carries on from the same copy.

  --check   say what would happen and change nothing
`;

async function schemaOf(file, recover) {
  const db = await openDiagnosticDatabase(file, { recover });
  try { return Number(readMetadata(db, file).schema_version); } finally { db.close(); }
}

/** Check, copy, convert. The installer's own steps, with the file names chosen for the caller. */
export async function upgradeDatabase(file, { check = false } = {}) {
  const schema = await schemaOf(file, !check);
  if (schema > SCHEMA_VERSION) throw lodestarError("unsupported_schema", "This database was made by a newer Lodestar.", { action: "Update Lodestar. The database was not changed." });
  if (schema > SCHEMA_V4_VERSION) return { schema, changed: false, message: "This database is current. Nothing to do." };
  if (schema !== SCHEMA_V4_VERSION) throw lodestarError("unsupported_schema", "This database is older than any version that can be upgraded.", { action: "Open it with the Lodestar release that made it. It was not changed." });
  // Numbers this version cannot hold would make their records unreadable after the change.
  const { numeric_issues: numbers } = await migrationPreflight(file);
  if (numbers.length) throw lodestarError("migration_value_unsupported", `${numbers.length} saved ${numbers.length === 1 ? "number is" : "numbers are"} larger than this version can hold, first in ${numbers[0].id}. The database was not changed.`, {
    identifiers: { ids: numbers.slice(0, 20).map(({ id }) => id) }, action: "With the Lodestar release that made it, save those numbers as text, then upgrade again." });
  if (check) { // Nothing past this point runs for a check, whatever the version.
    return { schema, changed: false, message: "This database can be upgraded. Run the same command without --check." };
  }
  // A copy that no longer matches is kept, and a new one is made beside it: the old release
  // may have saved more after an interrupted upgrade.
  let result;
  for (let copy = 1; !result; copy += 1) {
    const mark = copy === 1 ? "" : `-${copy}`;
    try {
      result = await prepareInstallDatabase({ database: file, migrate: true,
        migrationRequestPath: `${file}.upgrade-request${mark}.json`, backupPath: `${file}.before-upgrade${mark}.db` });
    } catch (error) {
      if (copy === 20 || !["migration_backup_conflict", "install_request_conflict", "migration_source_changed"].includes(error?.code) || await schemaOf(file) !== SCHEMA_V4_VERSION) {
        const left = await schemaOf(file).catch(() => null), copy = `${file}.before-upgrade${mark}.db`;
        if (left !== SCHEMA_V4_VERSION && existsSync(copy)) throw lodestarError("upgrade_incomplete", `The database was changed, but it did not pass its check: ${error?.message ?? "unknown"}`, {
          action: `The old database is kept whole at ${copy}. Use that one, and run lodestar doctor on ${file} to see what is wrong.`, cause: error });
        throw error;
      }
    }
  }
  return { schema: Number(result.schema_version), changed: true, copy: result.backup,
    message: `Upgraded. The old database is kept at ${result.backup}` };
}

export async function runUpgrade(args, { stdout = process.stdout, stderr = process.stderr, env = process.env } = {}) {
  if (args.includes("--help") || args.includes("-h")) { stdout.write(HELP); return 0; }
  const names = args.filter((value) => !value.startsWith("-"));
  if (names.length > 1 || args.some((value) => value.startsWith("-") && value !== "--check")) { stderr.write(HELP); return 2; }
  try {
    const file = resolveDatabasePath({ explicit: names[0], env });
    stdout.write(`${(await upgradeDatabase(file, { check: args.includes("--check") })).message}\n`);
    return 0;
  } catch (error) {
    const failure = errorPayload(error);
    stderr.write(`${failure.code === "upgrade_incomplete" ? "Upgrade not finished" : "Not upgraded"}: ${failure.message}${failure.action ? ` ${failure.action}` : ""}\n`);
    return 1;
  }
}

function startedDirectly() {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}
if (startedDirectly()) process.exitCode = await runUpgrade(process.argv.slice(2));
