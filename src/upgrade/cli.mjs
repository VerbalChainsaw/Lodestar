#!/usr/bin/env node
import { realpathSync } from "node:fs";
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

async function schemaOf(file) {
  const db = await openDiagnosticDatabase(file);
  try { return Number(readMetadata(db, file).schema_version); } finally { db.close(); }
}

/** Check, copy, convert. The installer's own steps, with the file names chosen for the caller. */
export async function upgradeDatabase(file, { check = false } = {}) {
  const schema = await schemaOf(file);
  if (schema > SCHEMA_VERSION) throw lodestarError("unsupported_schema", "This database was made by a newer Lodestar.", { action: "Update Lodestar. The database was not changed." });
  if (schema > SCHEMA_V4_VERSION) return { schema, changed: false, message: "This database is current. Nothing to do." };
  if (schema !== SCHEMA_V4_VERSION) throw lodestarError("unsupported_schema", "This database is older than any version that can be upgraded.", { action: "Open it with the Lodestar release that made it. It was not changed." });
  if (check) { // Nothing past this point runs for a check, whatever the version.
    await migrationPreflight(file);
    return { schema, changed: false, message: "This database can be upgraded. Run the same command without --check." };
  }
  const result = await prepareInstallDatabase({ database: file, migrate: true,
    migrationRequestPath: `${file}.upgrade-request.json`, backupPath: `${file}.before-upgrade.db` });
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
    stderr.write(`Not upgraded: ${failure.message}${failure.action ? ` ${failure.action}` : ""}\n`);
    return 1;
  }
}

function startedDirectly() {
  try { return realpathSync(process.argv[1]) === realpathSync(fileURLToPath(import.meta.url)); } catch { return false; }
}
if (startedDirectly()) process.exitCode = await runUpgrade(process.argv.slice(2));
