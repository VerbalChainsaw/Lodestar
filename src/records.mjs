import { createHash } from "node:crypto";
import { encodeReceiptStorage, decodeReceiptStorage, decodeReceiptRow, isExternalReceiptStorage, isRetiredReceipt } from "./receipt-storage.mjs";
import { realpathSync, statSync } from "node:fs";
import path from "node:path";
import { inspectLocalSourceSync } from "./bootstrap.mjs";
import { resolveInputPath, resolveSourceLocator } from "./paths.mjs";

import { lodestarError } from "./errors.mjs";
import {
  admittedTransaction,
  assertSupportedSchema,
  consumeAsyncResult,
  readMetadata,
  transactionRevision,
} from "./database.mjs";
import { assertJsonNumericDomain, canonicalStringify } from "./json.mjs";
import { prepareProjectRoots, resolveProject, resolveProjectScope, sameMachinePath, validateProjectBindings } from "./project.mjs";
import { allocateRevision, currentRevision } from "./revisions.mjs";
import { CONTRACT_VERSION } from "./schema.mjs";
import { requireStoredRecordSemantics, storedSourceCorrection, validateStoredReceipt } from "./stored-semantics.mjs";
import {
  CONTEXT_ROLES,
  FRESHNESS_STATES,
  INSPECTION_STATES,
  KNOWLEDGE_STATES,
  SEMANTIC_BASES,
  SEMANTIC_LIFECYCLES,
  SOURCE_KINDS,
  SOURCE_RELATIONS,
  validateContent,
  validateIdentifier,
  validatePutInput,
  validateScope,
  validateSourceMetadata,
  validateTimestamp,
} from "./validate.mjs";
const activeMutations = new WeakMap();
const RECORD_FIELDS = Object.freeze(["id", "kind", "name", "scope", "availability", "priority",
  "data", "aliases", "links", "sources", "semantics", "v", "revision",
  "created_at", "updated_at", "write_basis", "current_source_status", "claim_status"]);
const ASSOCIATION_FIELDS = Object.freeze(["aliases", "links", "sources"]);
const REQUIRED_RECORD_FIELDS = Object.freeze(["id", "kind", "name", "scope", "data",
  ...ASSOCIATION_FIELDS]);
const UPDATE_SET_FIELDS = Object.freeze(["name", "availability", "priority", "data", "aliases",
  "links", "sources", "semantics"]);
const PUT_RECORD_FIELDS = Object.freeze(["mode", "record"]);
const PUT_UPDATE_FIELDS = Object.freeze(["mode", "id", "set", "remove"]);
const DELETE_INPUT_FIELDS = Object.freeze(["id", "reason"]);

const nonemptyStringSchema = { type: "string", minLength: 1 };
const nullableNonemptyStringSchema = { type: ["string", "null"], minLength: 1 };
const linkSchema = {
  type: "object",
  additionalProperties: false,
  required: ["relationship", "to_id"],
  properties: {
    relationship: { ...nonemptyStringSchema, description: "Relationship name." },
    to_id: { ...nonemptyStringSchema, description: "Exact target record ID." },
  },
};
const sourceMetadataSchema = {
  type: "object",
  additionalProperties: false,
  required: ["kind", "relation"],
  description: "Evidence metadata. Runtime validation enforces kind-specific locator, fingerprint, timestamp, and evidence requirements.",
  properties: {
    inspection: { enum: INSPECTION_STATES, default: "not_inspected",
      description: "Inspection state; omitted values default to not_inspected." },
    kind: { enum: SOURCE_KINDS, description: "Kind of evidence source." },
    relation: { enum: SOURCE_RELATIONS, description: "How the source supports the record." },
    locator: { type: "object", additionalProperties: false,
      description: "Location of local_file or package_manifest evidence.",
      properties: {
        base: { enum: ["project_root", "checkout_root", "source_root", "absolute"] },
        path: { type: "string", minLength: 1 },
        source_id: { type: "string", minLength: 1 },
      } },
    observed_at: { type: "string",
      description: "RFC3339 UTC timestamp with milliseconds when the source was observed." },
    fingerprint: { type: "object", additionalProperties: false,
      description: "Complete SHA-256 byte fingerprint for local evidence.",
      required: ["algorithm", "value", "bytes"],
      properties: {
        algorithm: { const: "sha256" },
        value: { type: "string", pattern: "^[0-9a-f]{64}$" },
        bytes: { type: "integer", minimum: 0, maximum: Number.MAX_SAFE_INTEGER },
      } },
    claim: { description: "Source-specific claim retained as JSON." },
    evidence_ref: { type: ["string", "null"],
      description: "Evidence reference required at runtime for runtime and external observations." },
  },
};
const sourceSchema = {
  type: "object",
  additionalProperties: false,
  required: ["origin", "freshness", "metadata"],
  properties: {
    origin: { ...nonemptyStringSchema, description: "Unique source origin within this record." },
    freshness: { enum: FRESHNESS_STATES },
    metadata: sourceMetadataSchema,
  },
};
const semanticsObjectSchema = {
  type: "object",
  additionalProperties: false,
  required: ["lifecycle", "context_role", "basis", "applicability"],
  properties: {
    subject: { ...nonemptyStringSchema, description: "Optional semantic subject identity." },
    lifecycle: { enum: SEMANTIC_LIFECYCLES },
    context_role: { enum: CONTEXT_ROLES },
    basis: { enum: SEMANTIC_BASES },
    applicability: { type: "object", additionalProperties: false,
      required: ["project", "checkout"], properties: {
        project: { ...nullableNonemptyStringSchema, description: "Canonical project scope or null." },
        checkout: { ...nullableNonemptyStringSchema, description: "Checkout identity/path or null." },
      } },
    provenance: { description: "Application-owned JSON provenance." },
    reason: { description: "Application-owned JSON reason." },
    supersedes: { description: "Application-owned JSON supersession reference." },
    conditions: { description: "Application-owned JSON conditions." },
    retirement_reason: { description: "Application-owned JSON retirement reason." },
  },
};
const semanticsSchema = { anyOf: [semanticsObjectSchema, { type: "null" }],
  description: "Semantic metadata; null uses the ordinary current/on-demand/asserted defaults." };
const associationSchemas = {
  aliases: { type: ["array", "null"], items: nonemptyStringSchema, default: [],
    description: "Record aliases; null defaults to an empty array. Runtime validation rejects duplicates." },
  links: { type: ["array", "null"], items: linkSchema, default: [],
    description: "Outgoing links; null defaults to an empty array. Runtime validation rejects duplicates." },
  sources: { type: ["array", "null"], items: sourceSchema, default: [],
    description: "Evidence sources; null defaults to an empty array. Runtime validation requires unique origins." },
};
const recordProperties = {
  id: { ...nonemptyStringSchema, description: "Stable record ID." },
  kind: { ...nonemptyStringSchema, description: "Record kind; command-owned kinds are rejected at runtime." },
  name: { ...nonemptyStringSchema, description: "Human-readable record name." },
  scope: { ...nonemptyStringSchema, description: "Canonical record scope." },
  availability: { anyOf: [{ enum: KNOWLEDGE_STATES }, { type: "null" }], default: "unknown",
    description: "Knowledge availability; omitted or null values default to unknown." },
  priority: { type: "integer", minimum: Number.MIN_SAFE_INTEGER,
    maximum: Number.MAX_SAFE_INTEGER, default: 0 },
  data: { description: "Application-owned JSON value. Update mode accepts only object data for shallow key changes." },
  ...associationSchemas,
  semantics: semanticsSchema,
  v: { type: "integer", description: "Accepted normalized-record contract marker; ignored when writing." },
  revision: { type: "integer", description: "Accepted normalized-record revision; ignored when writing." },
  created_at: { type: "string", description: "Accepted normalized-record timestamp; ignored when writing." },
  updated_at: { type: "string", description: "Accepted normalized-record timestamp; ignored when writing." },
  write_basis: { type: "object", description: "Accepted normalized-record read basis; ignored when writing." },
  current_source_status: { type: "array", readOnly: true, description: "Fresh read observations; ignored when writing." },
  claim_status: { type: "string", readOnly: true, description: "Fresh read assessment; ignored when writing." },
};
const recordSchema = { type: "object", additionalProperties: false,
  required: REQUIRED_RECORD_FIELDS, properties: recordProperties };
const updateSetSchema = { type: "object", additionalProperties: false,
  properties: {
    name: recordProperties.name,
    availability: recordProperties.availability,
    priority: recordProperties.priority,
    data: { type: "object",
      description: "Top-level data members shallow-merged into the existing object." },
    ...associationSchemas,
    semantics: semanticsSchema,
  } };
const createInputSchema = { type: "object", additionalProperties: false,
  required: ["mode", "record"], properties: { mode: { const: "create" }, record: recordSchema } };
const updateInputSchema = { type: "object", additionalProperties: false,
  required: ["mode", "id", "set", "remove"], properties: {
    mode: { const: "update" }, id: nonemptyStringSchema, set: updateSetSchema,
    remove: { type: "array", items: { type: "string" },
      description: "Top-level keys removed from object data; keys also present in set.data are rejected." },
  } };
const replaceInputSchema = { type: "object", additionalProperties: false,
  required: ["mode", "record"], properties: { mode: { const: "replace" },
    record: { ...recordSchema, required: REQUIRED_RECORD_FIELDS } } };

export const PUT_INPUT_SCHEMA = Object.freeze({ type: "object", additionalProperties: false,
  properties: { mode: { enum: ["create", "update", "replace"] }, record: recordSchema,
    id: nonemptyStringSchema, set: updateSetSchema, remove: updateInputSchema.properties.remove },
  oneOf: [createInputSchema, updateInputSchema, replaceInputSchema] });
export const DELETE_INPUT_SCHEMA = Object.freeze({ type: "object", additionalProperties: false,
  required: ["id", "reason"], properties: {
    id: { ...nonemptyStringSchema, description: "Exact record ID to retire." },
    reason: { ...nonemptyStringSchema, description: "Reason stored in semantic retirement metadata." },
  } });
const identitySchema = { type: "string", pattern: "^[0-9a-f]{64}$" };
const targetFields = { kind: { enum: ["record", "decision"] }, id: { type: "string", minLength: 1 },
  scope: { type: "string", minLength: 1 }, key: { type: "string", minLength: 1 } };
const targetRequirements = [{ properties: { kind: { const: "record" } }, required: ["kind", "id"] },
  { properties: { kind: { const: "decision" } }, required: ["kind", "scope", "key"] }];
const targetSchema = { type: "object", properties: targetFields, oneOf: targetRequirements, additionalProperties: false };
const expectedRevisionSchema = { anyOf: [{ type: "null" }, { type: "integer", minimum: 1, maximum: Number.MAX_SAFE_INTEGER }] };
export const WRITE_BASIS_SCHEMA = Object.freeze({ type: "object", additionalProperties: false,
  required: ["database_instance_id", "database_epoch", "project_scope", "checkout", "targets"],
  properties: { database_instance_id: identitySchema, database_epoch: identitySchema,
    project_scope: { type: ["string", "null"] }, checkout: { type: ["string", "null"] },
    targets: { type: "array", items: { type: "object", properties: { ...targetFields, expected_revision: expectedRevisionSchema },
      required: ["expected_revision"], oneOf: targetRequirements, additionalProperties: false } } } });
export const MUTATION_REQUEST_SCHEMA = Object.freeze({ type: "object", additionalProperties: false,
  required: ["v", "request_id", "write_basis", "input"], properties: {
    v: { const: CONTRACT_VERSION }, request_id: { type: "string", minLength: 1 },
    write_basis: WRITE_BASIS_SCHEMA, input: { type: "object" } } });
export const CANONICAL_MUTATION_REQUEST_SCHEMA = Object.freeze({ type: "object", additionalProperties: false,
  required: ["v", "request_id", "database_instance_id", "database_epoch", "project_scope", "actor", "preconditions", "input"],
  properties: { v: { const: CONTRACT_VERSION }, request_id: { type: "string", minLength: 1 },
    database_instance_id: identitySchema, database_epoch: identitySchema,
    project_scope: { type: ["string", "null"] }, checkout: { type: ["string", "null"] },
    actor: { type: ["object", "null"], required: ["id"], additionalProperties: false, properties: {
      id: { type: "string", minLength: 1 }, agent: { type: ["string", "null"] },
      harness: { type: ["string", "null"] }, session: { type: ["string", "null"] } } },
    preconditions: { type: "array", items: { type: "object", required: ["target", "expected_revision"],
      additionalProperties: false, properties: { target: targetSchema, expected_revision: expectedRevisionSchema } } },
    input: { type: "object" } } });
function storedJson(text, validate, identifiers) {
  try {
    assertJsonNumericDomain(text);
    const value = JSON.parse(text);
    validate(value);
    return value;
  } catch (error) {
    if (error?.code === "unsupported_numeric_value") {
      throw storedSourceCorrection(
        "The stored record contains a number outside the current numeric domain.",
        { ...identifiers, ...error.identifiers },
        error,
      );
    }
    throw lodestarError(
      "database_integrity",
      "The database contains invalid stored JSON.",
      {
        identifiers,
        action: "Run lodestar doctor and restore a valid external backup.",
        cause: error,
      },
    );
  }
}
export function parseStoredContent(text, identifiers = {}) {
  return storedJson(decodeReceiptStorage(text, identifiers), validateContent, {
    field: "content_json",
    ...identifiers,
  });
}
export function parseStoredMetadata(text, identifiers = {}) {
  return storedJson(text, (value) => validateSourceMetadata(value,
    "source.metadata", { allowLegacy: true }), {
    field: "metadata_json",
    ...identifiers,
  });
}
function parsedRecord(row) {
  row = decodeReceiptRow(row);
  const stored = parseStoredContent(row.content_json, { id: row.id });
  const metadata = stored._lodestar ?? {};
  requireStoredRecordSemantics(stored, { id: row.id });
  const { _lodestar: _ignored, ...content } = stored;
  return {
    id: row.id,
    type: row.type,
    name: row.name,
    scope: row.scope,
    priority: Number(metadata.priority ?? 0),
    revision: Number(metadata.revision ?? 0),
    semantics: metadata.semantics,
    content,
    created_at: row.created_at,
    updated_at: row.updated_at,
  };
}
export function resolveRecordId(db, identifier) {
  validateIdentifier(identifier, "identifier");
  const exact = db.prepare(
    "SELECT id FROM records WHERE id = ?",
  ).get(identifier);
  if (exact) return exact.id;
  const alias = db.prepare(
    "SELECT record_id FROM aliases WHERE alias = ?",
  ).get(identifier);
  if (alias) return alias.record_id;
  throw lodestarError(
    "record_not_found",
    "No record or alias matched the requested identifier.",
    {
      identifiers: { requested: identifier },
      action: "Use lodestar find or inspect the repository directly.",
    },
  );
}
export function getRecordById(db, id) {
  const row = db.prepare(
    "SELECT id, type, name, scope, content_json, created_at, updated_at "
      + "FROM records WHERE id = ?",
  ).get(id);
  if (!row) {
    throw lodestarError(
      "record_not_found",
      "The requested record does not exist.",
      {
        identifiers: { id },
        action: "Use lodestar find or inspect the repository directly.",
      },
    );
  }
  return recordsByRows(db, [row])[0];
}

// One query per dependent table instead of one query per record: list paths
// (startup context, find, links, decisions, pending, work) assemble many rows
// at once, and the old id-by-id lookups made them N+1.
export const RECORD_BATCH = 900;

// Fetch many ids as normalized records in a constant number of queries,
// preserving the caller's id order. Used by find/links/start command paths
// that return full records instead of summaries.
export function normalizedRecordsByIds(db, ids) {
  if (ids.length === 0) return [];
  const byId = new Map();
  for (let offset = 0; offset < ids.length; offset += RECORD_BATCH) {
    const batch = ids.slice(offset, offset + RECORD_BATCH);
    const join = batch.map(() => "?").join(",");
    for (const row of db.prepare(
      "SELECT id, type, name, scope, content_json, created_at, updated_at "
        + `FROM records WHERE id IN (${join})`,
    ).all(...batch)) byId.set(row.id, row);
  }
  return recordsByRows(db, ids.map((id) => byId.get(id)).filter(Boolean))
    .map((record) => normalizeRecord(record));
}

export function recordsByRows(db, rows) {
  const records = new Array(rows.length);
  if (rows.length === 0) return records;
  const ids = rows.map(({ id }) => id);
  const aliases = new Map();
  const links = new Map();
  const sources = new Map();
  // One prepared statement per batch size (the tail batch may be smaller than
  // RECORD_BATCH) instead of one per batch: at 20K records that is ~2 prepares
  // per table instead of ~23.
  const aliasesStatement = new Map();
  const linksStatement = new Map();
  const sourcesStatement = new Map();
  const statementFor = (cache, sql) => (size) => {
    let stmt = cache.get(size);
    if (!stmt) {
      const join = Array(size).fill("?").join(",");
      stmt = db.prepare(sql.replaceAll("?", join));
      cache.set(size, stmt);
    }
    return stmt;
  };
  const aliasStatement = statementFor(aliasesStatement,
    "SELECT record_id, alias FROM aliases WHERE record_id IN (?) ORDER BY alias");
  const linkStatement = statementFor(linksStatement,
    "SELECT from_id, relationship, to_id, created_at FROM links "
      + "WHERE from_id IN (?) ORDER BY relationship, to_id");
  const sourceStatement = statementFor(sourcesStatement,
    "SELECT record_id, origin, freshness, metadata_json FROM sources "
      + "WHERE record_id IN (?) ORDER BY origin");
  for (let offset = 0; offset < ids.length; offset += RECORD_BATCH) {
    const batch = ids.slice(offset, offset + RECORD_BATCH);
    for (const { record_id, alias } of aliasStatement(batch.length).all(...batch)) {
      (aliases.get(record_id) ?? aliases.set(record_id, []).get(record_id)).push(alias);
    }
    for (const row of linkStatement(batch.length).all(...batch)) {
      (links.get(row.from_id) ?? links.set(row.from_id, []).get(row.from_id)).push(row);
    }
    for (const row of sourceStatement(batch.length).all(...batch)) {
      (sources.get(row.record_id) ?? sources.set(row.record_id, []).get(row.record_id)).push(row);
    }
  }
  for (let index = 0; index < rows.length; index += 1) {
    const row = rows[index];
    records[index] = assembleRecord(db, row,
      aliases.get(row.id) ?? [],
      links.get(row.id) ?? [],
      (sources.get(row.id) ?? []).map(({ origin, freshness, metadata_json: metadataJson }) => ({
        origin,
        freshness,
        metadata: parseStoredMetadata(metadataJson, { id: row.id, origin }),
      })),
    );
  }
  return records;
}

function assembleRecord(db, row, aliases, links, sources) {
  const record = {
    ...parsedRecord(row),
    aliases,
    links,
    sources,
  };
  try {
    validateTimestamp(record.created_at, "records.created_at");
    validateTimestamp(record.updated_at, "records.updated_at");
    for (const link of links) {
      validateTimestamp(link.created_at, "links.created_at");
    }
    for (const source of sources) {
      if (!FRESHNESS_STATES.includes(source.freshness)) throw new Error();
    }
    validatePutInput({
      id: record.id,
      type: record.type,
      name: record.name,
      scope: record.scope,
      content: record.content,
      aliases,
      links: links.map(({ relationship, to_id: toId }) => ({
        relationship,
        to_id: toId,
      })),
      sources,
    });
  } catch (error) {
    if (error?.code === "database_integrity") throw error;
    throw lodestarError(
      "database_integrity",
      "The database contains an invalid record row.",
      {
        identifiers: { id: record.id },
        action: "Run lodestar doctor and restore a valid external backup.",
        cause: error,
      },
    );
  }
  return record;
}
export function getRecord(db, identifier) {
  return getRecordById(db, resolveRecordId(db, identifier));
}
function assertAliasAvailability(db, id, aliases) {
  const aliasOwner = db.prepare(
    "SELECT record_id FROM aliases WHERE alias = ?",
  );
  const recordOwner = db.prepare(
    "SELECT id FROM records WHERE id = ?",
  );
  if (aliasOwner.get(id)) {
    throw lodestarError(
      "identifier_conflict",
      "The record ID conflicts with an existing alias.",
      {
        identifiers: { id },
        action: "Choose an ID that is not already an alias.",
      },
    );
  }
  for (const alias of aliases) {
    if (alias === id) {
      throw lodestarError(
        "alias_conflict",
        "An alias cannot be identical to its owning record ID.",
        {
          identifiers: { id, alias },
          action: "Remove the redundant alias and retry.",
        },
      );
    }
    const record = recordOwner.get(alias);
    if (record) {
      throw lodestarError(
        "alias_conflict",
        "An alias conflicts with a record ID.",
        {
          identifiers: { id, alias, record_id: record.id },
          action: "Choose an alias that is not a record ID.",
        },
      );
    }
    const owner = aliasOwner.get(alias);
    if (owner && owner.record_id !== id) {
      let action = "Choose a globally unique alias.";
      try {
        const ownerRow = db.prepare(
          "SELECT type, COALESCE(json_extract(content_json,'$._lodestar.semantics.lifecycle'),'current') AS lifecycle "
            + "FROM records WHERE id=?",
        ).get(owner.record_id);
        if (ownerRow && ownerRow.type === "rejection" && ownerRow.lifecycle === "current") {
          action = `Alias belongs to current rejection record ${owner.record_id}; read it before choosing a different alias.`;
        }
      } catch { /* Keep the standard guidance when the owner row cannot be inspected. */ }
      throw lodestarError(
        "alias_conflict",
        "An alias already belongs to another record.",
        {
          identifiers: {
            id,
            alias,
            record_id: owner.record_id,
          },
          action,
        },
      );
    }
  }
}
function replaceRecord(
  db,
  input,
  {
    createdAt,
    updatedAt,
  },
) {
  assertAliasAvailability(db, input.id, input.aliases);
  const current = db.prepare(
    "SELECT created_at FROM records WHERE id = ?",
  ).get(input.id);

  db.prepare(
    "INSERT INTO records(id, type, name, scope, content_json, created_at, updated_at) "
      + "VALUES (?, ?, ?, ?, ?, ?, ?) "
      + "ON CONFLICT(id) DO UPDATE SET "
      + "type = excluded.type, name = excluded.name, scope = excluded.scope, "
      + "content_json = excluded.content_json, updated_at = excluded.updated_at",
  ).run(
    input.id,
    input.type,
    input.name,
    input.scope,
    input.type === "mutation-receipt" && readMetadata(db).schema_version === "6"
      ? encodeReceiptStorage(input.content_json, input.id) : input.content_json,
    current?.created_at ?? createdAt,
    updatedAt,
  );

  const target = db.prepare("SELECT id FROM records WHERE id = ?");
  for (const link of input.links) {
    if (!target.get(link.to_id)) {
      throw lodestarError(
        "link_target_not_found",
        "A link target does not exist.",
        {
          identifiers: {
            id: input.id,
            relationship: link.relationship,
            to_id: link.to_id,
          },
          action: "Create the target record before adding this link.",
        },
      );
    }
  }

  const priorLinks = db.prepare("SELECT relationship,to_id FROM links WHERE from_id=?").all(input.id);
  const linkKey = (link) => canonicalStringify([link.relationship, link.to_id]);
  const desiredLinks = new Set(input.links.map(linkKey)), existingLinks = new Set(priorLinks.map(linkKey));
  for (const link of priorLinks) if (!desiredLinks.has(linkKey(link))) {
    db.prepare("DELETE FROM links WHERE from_id=? AND relationship=? AND to_id=?").run(input.id, link.relationship, link.to_id);
  }
  const priorAliases = db.prepare("SELECT alias FROM aliases WHERE record_id=?").all(input.id).map(({ alias }) => alias);
  for (const alias of priorAliases) if (!input.aliases.includes(alias)) db.prepare("DELETE FROM aliases WHERE alias=?").run(alias);
  const priorSources = new Map(db.prepare("SELECT origin,freshness,metadata_json FROM sources WHERE record_id=?").all(input.id)
    .map((source) => [source.origin, source]));
  for (const origin of priorSources.keys()) if (!input.sources.some((source) => source.origin === origin)) {
    db.prepare("DELETE FROM sources WHERE record_id=? AND origin=?").run(input.id, origin);
  }

  const insertAlias = db.prepare(
    "INSERT INTO aliases(alias, record_id) VALUES (?, ?)",
  );
  for (const alias of input.aliases) if (!priorAliases.includes(alias)) insertAlias.run(alias, input.id);

  const insertLink = db.prepare(
    "INSERT INTO links(from_id, relationship, to_id, created_at) "
      + "VALUES (?, ?, ?, ?)",
  );
  for (const link of input.links) {
    if (!existingLinks.has(linkKey(link))) insertLink.run(input.id, link.relationship, link.to_id, updatedAt);
  }

  const insertSource = db.prepare(
    "INSERT INTO sources(record_id, origin, freshness, metadata_json) "
      + "VALUES (?, ?, ?, ?) ON CONFLICT(record_id,origin) DO UPDATE SET freshness=excluded.freshness, metadata_json=excluded.metadata_json",
  );
  for (const source of input.sources) {
    const prior = priorSources.get(source.origin);
    if (prior && prior.freshness === source.freshness
      && canonicalStringify(parseStoredMetadata(prior.metadata_json, { id: input.id, origin: source.origin })) === canonicalStringify(source.metadata)) continue;
    insertSource.run(
      input.id,
      source.origin,
      source.freshness,
      source.metadata_json,
    );
  }
}
function plain(value) {
  return value !== null && typeof value === "object" && !Array.isArray(value)
    && Object.getPrototypeOf(value) === Object.prototype;
}

function invalidMutation(message, identifiers = {},
  action = "Upgrade the caller and submit the complete Lodestar contract-5 mutation.") {
  throw lodestarError("invalid_mutation_contract", message, {
    identifiers,
    action,
  });
}

function exactKeys(value, allowed, field) {
  const unknown = Object.keys(value).filter((key) => !allowed.includes(key));
  if (unknown.length) invalidMutation(`${field} contains unsupported fields.`, {
    field,
    unsupported: unknown.sort(),
  });
}

function normalizedTarget(target, field) {
  if (!plain(target)) invalidMutation(`${field} must be an object.`, { field });
  if (target.kind === "record") {
    exactKeys(target, ["kind", "id"], field);
    validateIdentifier(target.id, `${field}.id`);
    return { kind: "record", id: target.id };
  }
  if (target.kind === "decision") {
    exactKeys(target, ["kind", "scope", "key"], field);
    validateScope(target.scope, `${field}.scope`);
    validateIdentifier(target.key, `${field}.key`);
    if (target.key.trim() !== target.key) {
      invalidMutation("Decision keys cannot have leading or trailing whitespace.", { field });
    }
    return { kind: "decision", scope: target.scope, key: target.key };
  }
  invalidMutation(`${field}.kind is unsupported.`, { field, kind: target.kind ?? null });
}

function targetKey(target) {
  return canonicalStringify(target);
}

export function normalizeMutationRequest(value, { actor = null } = {}) {
  if (!plain(value) || value.v !== CONTRACT_VERSION) {
    invalidMutation("The mutation must use Lodestar contract version 5.", {
      expected: CONTRACT_VERSION,
      actual: value?.v ?? null,
    });
  }
  let request = value;
  if (Object.hasOwn(value, "write_basis")) {
    exactKeys(value, ["v", "request_id", "write_basis", "input"], "request");
    const basis = value.write_basis;
    if (!plain(basis)) invalidMutation("write_basis must be an object.");
    exactKeys(basis, Object.keys(WRITE_BASIS_SCHEMA.properties), "write_basis");
    if (!Array.isArray(basis.targets)) {
      invalidMutation("write_basis.targets must be an array.", { field: "write_basis.targets" });
    }
    for (const field of ["project_scope", "checkout"]) {
      if (!Object.hasOwn(basis, field) || (basis[field] !== null && typeof basis[field] !== "string")) {
        invalidMutation(`write_basis.${field} must be null or a string.`, { field: `write_basis.${field}` });
      }
    }
    request = {
      v: CONTRACT_VERSION,
      request_id: value.request_id,
      database_instance_id: basis.database_instance_id,
      database_epoch: basis.database_epoch,
      project_scope: basis.project_scope ?? null,
      checkout: basis.checkout ?? null,
      actor,
      preconditions: basis.targets.map((entry, index) => {
        if (!plain(entry) || !Object.hasOwn(entry, "expected_revision")) {
          invalidMutation("Each write-basis target needs expected_revision.", { index });
        }
        const { expected_revision: expectedRevision, ...target } = entry;
        return { target: normalizedTarget(target, `write_basis.targets[${index}]`),
          expected_revision: expectedRevision };
      }),
      input: value.input,
    };
  }
  exactKeys(request, ["v", "request_id", "database_instance_id", "database_epoch",
    "project_scope", "checkout", "actor", "preconditions", "input"], "request");
  validateIdentifier(request.request_id, "request_id");
  if (!/^[0-9a-f]{64}$/u.test(request.database_instance_id ?? "")) {
    invalidMutation("database_instance_id must be a complete 64-character hexadecimal ID.");
  }
  if (!/^[0-9a-f]{64}$/u.test(request.database_epoch ?? "")) {
    invalidMutation("database_epoch must be a complete 64-character hexadecimal ID.");
  }
  if (request.project_scope !== null) validateScope(request.project_scope, "project_scope");
  if ((request.checkout ?? null) !== null) validateIdentifier(request.checkout, "checkout");
  if (request.actor !== null && !plain(request.actor)) {
    invalidMutation("actor must be null or an object.");
  }
  if (request.actor) {
    exactKeys(request.actor, ["id", "agent", "harness", "session"], "actor");
    validateIdentifier(request.actor.id, "actor.id");
    for (const field of ["agent", "harness", "session"]) if (request.actor[field] != null) validateIdentifier(request.actor[field], `actor.${field}`);
  }
  if (!Array.isArray(request.preconditions)) {
    invalidMutation("preconditions must be an array.");
  }
  const preconditions = request.preconditions.map((entry, index) => {
    if (!plain(entry)) invalidMutation("A precondition must be an object.", { index });
    exactKeys(entry, ["target", "expected_revision"], `preconditions[${index}]`);
    const expected = entry.expected_revision;
    if (expected !== null && (!Number.isSafeInteger(expected) || expected < 1)) {
      invalidMutation("expected_revision must be null or a positive safe integer.", { index });
    }
    return { target: normalizedTarget(entry.target, `preconditions[${index}].target`),
      expected_revision: expected };
  });
  const duplicates = new Set();
  for (const entry of preconditions) {
    const key = targetKey(entry.target);
    if (duplicates.has(key)) invalidMutation("A precondition target is duplicated.", { target: entry.target });
    duplicates.add(key);
  }
  if (!plain(request.input)) invalidMutation("input must be an object.");
  canonicalStringify(request.input);
  return { ...request, checkout: request.checkout ?? null,
    actor: request.actor ?? actor, preconditions };
}

function rawAssociations(db, id) {
  return {
    aliases: db.prepare("SELECT alias, record_id FROM aliases WHERE record_id=? ORDER BY alias")
      .all(id),
    links: db.prepare("SELECT from_id, relationship, to_id, created_at FROM links "
      + "WHERE from_id=? OR to_id=? ORDER BY from_id, relationship, to_id").all(id, id),
    sources: db.prepare("SELECT record_id, origin, freshness, metadata_json FROM sources "
      + "WHERE record_id=? ORDER BY origin").all(id),
  };
}

function rawRecordById(db, id) {
  return db.prepare("SELECT id,type,name,scope,content_json,created_at,updated_at "
    + "FROM records WHERE id=?").get(id) ?? null;
}

function beforeImage(db, id) {
  const row = rawRecordById(db, id);
  return row ? { raw_record: row, raw_associations: rawAssociations(db, id) } : null;
}

function targetRevision(db, target, decisionHeads) {
  if (target.kind === "record") {
    if (target.id.startsWith("mutation-receipt:")) {
      const receipt = rawRecordById(db, target.id);
      if (!receipt) return null;
      if (isRetiredReceipt(receipt.content_json, { id: target.id })) return Number(JSON.parse(receipt.content_json)._lodestar.revision);
      return Number(parseStoredContent(receipt.content_json, { id: target.id })._lodestar.revision);
    }
    const row = db.prepare("SELECT id, json_extract(content_json, '$._lodestar.revision') "
      + "AS revision FROM records WHERE id=?").get(target.id);
    if (!row) return null;
    const revision = Number(row.revision);
    if (!Number.isSafeInteger(revision) || revision < 1) {
      throw lodestarError("database_integrity",
        "The stored record is missing its core revision metadata.", {
          identifiers: { id: target.id, revision: row.revision ?? null },
          action: "Run lodestar doctor and inspect the record raw.",
        });
    }
    return revision;
  }
  if (!decisionHeads.has(target.scope)) {
    const rows = db.prepare("SELECT content_json FROM records WHERE type='decision-event' "
      + "AND scope=? ORDER BY CAST(json_extract(content_json, '$._lodestar.revision') AS INTEGER), id")
      .all(target.scope);
    const heads = new Map();
    for (const row of rows) {
      const content = parseStoredContent(row.content_json);
      const key = contentData(content)?.key;
      const candidate = Number(content._lodestar?.revision ?? 0);
      if (Number.isSafeInteger(candidate) && candidate > (heads.get(key) ?? 0)) {
        heads.set(key, candidate);
      }
    }
    decisionHeads.set(target.scope, heads);
  }
  return decisionHeads.get(target.scope).get(target.key) ?? null;
}

export function writeBasis(db, options) {
  return writeBasisWithBinding(db, options, resolveProjectScope);
}

// Use only within one synchronous, admitted read transaction; do not retain
// the reader beyond it. No target revision or metadata is reused, and outside
// a transaction no binding is memoized.
export function projectionWriteBasisReader(db) {
  const bindings = new Map();
  return (options) => writeBasisWithBinding(db, options, (connection, projectScope, checkout) => {
    if (!connection.isTransaction) return resolveProjectScope(connection, projectScope, checkout);
    const key = JSON.stringify([projectScope, checkout]);
    if (!bindings.has(key)) bindings.set(key, resolveProjectScope(connection, projectScope, checkout));
    return bindings.get(key);
  });
}

function writeBasisWithBinding(db, {
  projectScope = null,
  checkout = null,
  targets = [],
} = {}, resolveBinding) {
  const metadata = readMetadata(db);
  const binding = resolveBinding(db, projectScope, checkout);
  const distinct = [...new Map([...targets, ...(binding?.binding_preconditions ?? []).map(({ target }) => target)].map((target, index) => {
    const normalized = normalizedTarget(target, `targets[${index}]`);
    return [targetKey(normalized), normalized];
  })).values()];
  const decisionHeads = new Map();
  return {
    database_instance_id: metadata.database_instance_id,
    database_epoch: metadata.database_epoch,
    project_scope: binding?.scope ?? projectScope,
    checkout,
    targets: distinct.map((target) => ({
      ...target,
      expected_revision: targetRevision(db, target, decisionHeads),
    })),
  };
}

function receiptId(request) {
  return `mutation-receipt:${createHash("sha256")
    .update(canonicalStringify([
      request.database_instance_id,
      request.database_epoch,
      request.request_id,
    ])).digest("hex")}`;
}

function receiptContent(row) {
  const content = parseStoredContent(row.content_json, { id: row.id });
  if (row.type !== "mutation-receipt") {
    throw lodestarError("database_integrity", "A mutation receipt ID is owned by another record type.", {
      identifiers: { id: row.id, type: row.type },
    });
  }
  return content;
}

function receiptValue(row, content, databaseInstanceId, expected = null) {
  return validateStoredReceipt(content, { id: row.id, databaseInstanceId, expected });
}

// Read-only recovery proof: exact normalized payload in the current store,
// not just a receipt-shaped filename or a matching request ID.
export function inspectMutationReceipt(db, operation, request) {
  const metadata = readMetadata(db);
  const id = receiptId(request);
  if (request.database_instance_id !== metadata.database_instance_id ||
      request.database_epoch !== metadata.database_epoch) return { id, state: "different_store" };
  const row = rawRecordById(db, id);
  if (!row) return { id, state: "not_found" };
  const expected = { request_id: request.request_id, database_epoch: request.database_epoch,
    operation, payload_sha256: createHash("sha256").update(canonicalStringify([operation, request])).digest("hex") };
  try {
    const value = receiptValue(row, receiptContent(row), metadata.database_instance_id, expected);
    return { id, state: value.payload_sha256 === expected.payload_sha256 ? "confirmed" : "mismatch" };
  } catch (error) {
    if(error.code==='receipt_retired' && error.identifiers?.payload_sha256)
      return {id,state:error.identifiers.payload_sha256===expected.payload_sha256?'retired_confirmed':'mismatch'};
    return error.code === "archive_restore_required"
      ? { id, state: "archive_offline", manifest: error.identifiers?.manifest ?? null, action: error.action }
      : { id, state: "unverified" };
  }
}

const sameReceiptRow = (left, right) => right !== null &&
  ["id", "type", "name", "scope", "content_json", "created_at", "updated_at"]
    .every(field => left[field] === right[field]);
const receiptPreparations = new WeakMap();

function nestedArchiveReplay(id) {
  throw lodestarError("invalid_transaction", "An archived request cannot be replayed inside an existing transaction.", {
    identifiers: { receipt_id: id },
    action: "Finish the outer transaction and reconcile the exact request without holding a writer reservation.",
  });
}

function changedReceipt(id) {
  // This invocation wrote nothing; the observed historical request is unresolved.
  // Keep the journal rather than treating its outcome as a known rejection.
  throw lodestarError("revision_conflict", "The observed request receipt changed before replay admission.", {
    identifiers: { receipt_id: id, committed: "unknown" },
    action: "Inspect the exact saved request and current receipt. Do not submit this request as new work.",
  });
}

export function mutate(db, operation, value, callback, {
  database = null,
  now = () => new Date(),
  requiredTargets = [],
  actor = null,
  project = null,
  resolveBinding = false,
  receiptPreparation = null,
} = {}) {
  validateIdentifier(operation, "operation");
  if (typeof callback !== "function" || callback.constructor?.name === "AsyncFunction") {
    invalidMutation("Mutation callbacks must be synchronous.");
  }
  const request = normalizeMutationRequest(value, { actor });
  const requestKey = canonicalStringify([operation, request]);
  const payloadHash = createHash("sha256").update(requestKey).digest("hex");
  const id = receiptId(request);
  const expected = { request_id: request.request_id,
    database_epoch: request.database_epoch, operation, payload_sha256: payloadHash };
  const nested = db.isTransaction;
  let prepared = receiptPreparations.get(receiptPreparation) ?? null;
  receiptPreparations.delete(receiptPreparation);
  if (prepared && (prepared.db !== db || prepared.row.id !== id)) prepared = null;
  // Options (for example a fallback actor) may change the normalized payload
  // without changing its receipt ID. The observed row still fences execution,
  // but the prepared decode is usable only for its exact normalized request.
  if (prepared && prepared.requestKey !== requestKey) {
    prepared = { row: prepared.row, instance: prepared.instance, external: prepared.external };
  }
  let deferred = null;
  const admit = () => admittedTransaction(db, () => {
    assertSupportedSchema(db, database);
    const metadata = readMetadata(db, database);
    const revisionBefore = currentRevision(db);
    if (metadata.database_instance_id !== request.database_instance_id) {
      throw lodestarError("database_instance_conflict", "The request belongs to another database instance.", {
        identifiers: { expected: request.database_instance_id,
          actual: metadata.database_instance_id, request_id: request.request_id },
        action: "Refresh the record and submit a new logical request against this database.",
      });
    }
    if (metadata.database_epoch !== request.database_epoch) {
      throw lodestarError("database_epoch_conflict", "The request belongs to another database recovery epoch.", {
        identifiers: { expected: request.database_epoch,
          actual: metadata.database_epoch, request_id: request.request_id },
        action: "Refresh the record after recovery and submit a new logical request.",
      });
    }
    const row = rawRecordById(db, id);
    if (prepared && (!sameReceiptRow(prepared.row, row)
      || prepared.instance !== metadata.database_instance_id)) changedReceipt(id);
    let receipt = null;
    if (row && (prepared ? prepared.external : isExternalReceiptStorage(row.content_json))) {
      if (nested) nestedArchiveReplay(id);
      if (!prepared || (!prepared.content && !prepared.value && !prepared.error)) {
        deferred = { row, instance: metadata.database_instance_id, external: true };
        return;
      }
      if (prepared.error) throw prepared.error;
      receipt = prepared.value ?? receiptValue(row, prepared.content, prepared.instance, expected);
    } else if (row) {
      receipt = receiptValue(row, receiptContent(row), metadata.database_instance_id, expected);
    }
    if (receipt) {
      if (receipt.payload_sha256 !== payloadHash) {
        throw lodestarError("request_conflict", "The request ID was already accepted with different input.", {
          identifiers: { request_id: request.request_id, receipt_id: id },
          action: "Replay the exact original request or use a new request ID for changed meaning.",
        });
      }
      return {
        ...receipt.result,
        request: { id: request.request_id, replayed: true,
          committed_revision: receipt.committed_revision },
        receipt_id: id,
        revision: receipt.committed_revision,
      };
    }
    const effectiveProject = resolveBinding ? resolveProjectScope(db, request.project_scope, request.checkout) : project;
    if (effectiveProject && (request.project_scope !== effectiveProject.scope
      || (request.checkout !== null && !sameMachinePath(request.checkout, effectiveProject.checkout_root)))) {
      throw lodestarError("project_binding_conflict", "The request no longer matches the resolved project or checkout.", {
        identifiers: { requested: request.project_scope, current: effectiveProject.scope,
          requested_checkout: request.checkout, current_checkout: effectiveProject.checkout_root },
        action: "Read current context and prepare the affected update again.",
      });
    }
    const supplied = new Map(request.preconditions.map((entry) => [
      targetKey(entry.target), entry,
    ]));
    const needed = [...requiredTargets, ...(effectiveProject?.binding_preconditions ?? []).map(({ target }) => target)];
    const missing = needed.map((target, index) =>
      normalizedTarget(target, `requiredTargets[${index}]`))
      .filter((target) => !supplied.has(targetKey(target)));
    if (missing.length) {
      throw lodestarError("missing_precondition", "The mutation is missing required target preconditions.", {
        identifiers: {
          request_id: request.request_id,
          required_basis: writeBasis(db, { projectScope: request.project_scope, targets: missing }),
        },
        action: "Refresh the named targets and retry with a new logical request.",
      });
    }
    const decisionHeads = new Map();
    for (const entry of request.preconditions) {
      const actual = targetRevision(db, entry.target, decisionHeads);
      if (actual !== entry.expected_revision) {
        throw lodestarError("revision_conflict", "A mutation target changed after it was read.", {
          identifiers: { request_id: request.request_id, target: entry.target,
            expected_revision: entry.expected_revision, actual_revision: actual,
            write_basis: writeBasis(db, { projectScope: request.project_scope,
              targets: [entry.target] }) },
          action: "Review the changed target and submit a new logical request.",
        });
      }
    }
    const captures = new Map(request.preconditions
      .filter(({ target }) => target.kind === "record")
      .map(({ target }) => [target.id, beforeImage(db, target.id)]));
    const revision = allocateRevision(db);
    const timestamp = now().toISOString();
    validateTimestamp(timestamp, "timestamp");
    if (activeMutations.has(db)) {
      throw lodestarError("invalid_transaction",
        "A domain callback cannot start another logical mutation.");
    }
    activeMutations.set(db, request);
    let callbackResult;
    try {
      callbackResult = callback({ request, revision, timestamp });
    } finally {
      activeMutations.delete(db);
    }
    if (consumeAsyncResult(callbackResult)) {
      invalidMutation("Mutation callbacks must be synchronous.");
    }
    const data = plain(callbackResult) && Object.hasOwn(callbackResult, "data")
      ? callbackResult.data : callbackResult;
    const changedIds = plain(callbackResult) && Array.isArray(callbackResult.changed_ids)
      ? callbackResult.changed_ids : [];
    const advisoryNext = plain(callbackResult) && Array.isArray(callbackResult.next)
      ? callbackResult.next.filter((line) => typeof line === "string") : [];
    const beforeImages = changedIds.map((changedId) => captures.get(changedId))
      .filter(Boolean);
    const accepted = { data, ...(advisoryNext.length ? { next: advisoryNext } : {}) };
    canonicalStringify(accepted);
    const receiptData = {
      request_id: request.request_id,
      database_epoch: request.database_epoch,
      operation,
      payload_sha256: payloadHash,
      committed_revision: revision,
      result: accepted,
      changed_ids: changedIds,
      before_images: beforeImages,
      database_revision_before: revisionBefore,
    };
    writeRecordSnapshot(db, {
      id,
      type: "mutation-receipt",
      name: `Mutation receipt ${request.request_id}`,
      scope: request.project_scope ?? "global",
      content: { state: "known", value: receiptData },
      aliases: [], links: [], sources: [],
    }, { createdAt: timestamp, updatedAt: timestamp, revision });
    return {
      ...accepted,
      request: { id: request.request_id, replayed: false,
        committed_revision: revision },
      receipt_id: id,
      revision,
    };
  }, database);
  const result = admit();
  if (!deferred) return result;
  // The first admission completed normally and made no changes. Capture the
  // decoder result outside it; publish even a failure only after the fence.
  prepared = deferred;
  try {
    prepared.value = receiptValue(prepared.row, receiptContent(prepared.row), prepared.instance, expected);
  } catch (error) {
    prepared.error = error;
  }
  return admit();
}

export function writeRecordSnapshot(db, value, {
  createdAt, updatedAt, revision,
}) {
  const immutable = ["decision-event", "work-event", "handoff-packet", "mutation-receipt", "migration-source"].includes(value.type);
  if (immutable && rawRecordById(db, value.id)) throw lodestarError("record_collision", "An immutable event ID already exists; the transaction was rolled back.", {
    identifiers: { id: value.id, kind: value.type }, action: "Inspect the conflicting record; never replace it implicitly.",
  });
  const priority = value.priority === undefined ? 0 : value.priority;
  if (!Number.isSafeInteger(priority)) invalidMutation("Record priority must be a safe integer.");
  if (!Number.isSafeInteger(revision) || revision < 1) {
    throw lodestarError("invalid_transaction",
      "A record write requires a positive transaction revision.");
  }
  if (transactionRevision(db) !== revision) {
    throw lodestarError(
      "invalid_transaction",
      "A record snapshot requires the admitted mutation revision.",
    );
  }
  const { priority: _priority, semantics: suppliedSemantics, ...validatedValue } = value;
  const semantics = validatedValue.semantics
    ?? suppliedSemantics
    ?? validatedValue.content?._lodestar?.semantics
    ?? { lifecycle: immutable ? "historical" : "current", context_role: "on_demand", basis: "asserted",
      applicability: { project: value.scope, checkout: null } };
  const content = { ...validatedValue.content };
  delete content._lodestar;
  const input = validatePutInput({
    ...validatedValue,
    content: {
      ...content,
      _lodestar: { priority, revision, ...(semantics ? { semantics } : {}) },
    },
  });
  replaceRecord(db, input, { createdAt, updatedAt });
  return input.id;
}

function internalRecord(value) {
  if (!plain(value)) invalidMutation("record must be an object.");
  exactKeys(value, RECORD_FIELDS, "record");
  for (const field of REQUIRED_RECORD_FIELDS) {
    if (!Object.hasOwn(value, field)) invalidMutation(`record.${field} is required.`);
  }
  return {
    id: value.id,
    type: value.kind,
    name: value.name,
    scope: value.scope,
    priority: value.priority === undefined ? 0 : value.priority,
    content: { state: value.availability ?? "unknown", value: value.data },
    aliases: value.aliases ?? [],
    links: value.links ?? [],
    sources: value.sources ?? [],
    semantics: value.semantics ?? {
      lifecycle: "current",
      context_role: "on_demand",
      basis: "asserted",
      applicability: { project: value.scope, checkout: null },
    },
  };
}

function assertOrdinaryType(type) {
  if (["work", "work-event", "decision-event", "migration-source",
    "mutation-receipt", "pending", "startup-snapshot", "handoff",
    "handoff-packet"].includes(type) || type?.startsWith("handoff-")) {
    throw lodestarError(
      "reserved_record_type",
      "This record type is owned by a Lodestar command family.",
      { identifiers: { type } },
    );
  }
}

function assertSubjectAvailable(db, record) {
  const semantics = record.semantics;
  if (!semantics?.subject || semantics.lifecycle !== "current") return;
  const rows = db.prepare("SELECT id,json_extract(content_json,'$._lodestar.semantics') semantics_json FROM records WHERE id<>? "
    + "AND json_extract(content_json,'$._lodestar.semantics.subject')=? "
    + "AND json_extract(content_json,'$._lodestar.semantics.lifecycle')='current'").all(record.id, semantics.subject);
  const conflicting = [];
  for (const row of rows) {
    assertJsonNumericDomain(row.semantics_json);
    const other = JSON.parse(row.semantics_json);
    if (canonicalStringify(other.applicability ?? null) === canonicalStringify(semantics.applicability ?? null)) conflicting.push(row.id);
  }
  if (conflicting.length) {
    throw lodestarError("subject_conflict", "Another current record owns this subject and applicability.", {
      identifiers: { id: record.id, subject: semantics.subject,
        conflicting_ids: conflicting,
        write_basis: writeBasis(db, { projectScope: record.scope,
          targets: conflicting.map((id) => ({ kind: "record", id })) }) },
      action: "Review the existing current record and submit an explicit successor/update.",
    });
  }
}

function updateRecordValue(current, input) {
  exactKeys(input, PUT_UPDATE_FIELDS, "input");
  if (!plain(input.set) || !Array.isArray(input.remove)) {
    invalidMutation("update requires object set and array remove fields.",
      { mode: "update" },
      "Include \"remove\": [] when the update removes no keys; see lodestar put --help.");
  }
  exactKeys(input.set, UPDATE_SET_FIELDS, "input.set");
  if (input.remove.some((key) => typeof key !== "string")) {
    invalidMutation("input.remove must contain only string data keys.");
  }
  const overlap = input.remove.filter((key) => Object.hasOwn(input.set.data ?? {}, key));
  if (overlap.length) invalidMutation("data set/remove fields overlap.", { overlap });
  if (!plain(current.data) && (Object.hasOwn(input.set, "data") || input.remove.length)) {
    invalidMutation("Targeted data updates require object data; use explicit replace for a scalar or array.");
  }
  let data = plain(current.data) ? { ...current.data } : current.data;
  if (Object.hasOwn(input.set, "data")) {
    if (!plain(input.set.data)) invalidMutation("input.set.data must be an object.");
    data = { ...data, ...input.set.data };
  }
  for (const key of input.remove) delete data[key];
  return internalRecord({
    ...current,
    ...input.set,
    id: current.id,
    kind: current.kind,
    scope: current.scope,
    data,
  });
}

export function preparePutEvidence(db, input, value, operation = null) {
  const request = normalizeMutationRequest(value);
  // Replay is settled under admission before applying any input. Its original
  // result remains available even if the source has since moved or disappeared.
  const row = rawRecordById(db, receiptId(request));
  if (row) {
    const external = isExternalReceiptStorage(row.content_json);
    if (external && db.isTransaction) nestedArchiveReplay(row.id);
    const content = receiptContent(row);
    const instance = readMetadata(db).database_instance_id;
    receiptValue(row, content, instance);
    const prepared = {};
    if (operation !== null) receiptPreparations.set(prepared, { db,
      requestKey: canonicalStringify([operation, request]), row, instance, external,
      ...(external ? { content } : {}) });
    return prepared;
  }
  const projectRoots = prepareProjectRoots(db, input);
  const current = input.mode === "update" ? normalizeRecord(getRecordById(db, input.id)) : null;
  const record = current ? updateRecordValue(current, input) : internalRecord(input.record);
  const evidence = [];
  const sourceBindings = [];
  const project = resolveProjectScope(db, request.project_scope, request.checkout) ?? {};
  if (project.id) {
    const data = normalizeRecord(getRecordById(db, project.id)).data;
    project.root = data.roots?.[0] ?? data.root;
  }
  let sourceRoots = {};
  let sourceConfiguration;
  for (const source of record.sources ?? []) {
    const metadata = source.metadata;
    if (metadata.relation !== "content_owner" || !["local_file", "package_manifest"].includes(metadata.kind)) continue;
    validateSourceMetadata(metadata);
    if (metadata.locator.base === "source_root" && sourceConfiguration === undefined) {
      const configRow = rawRecordById(db, "config:lodestar:sources");
      sourceConfiguration = configRow ? normalizeRecord(getRecordById(db, configRow.id)) : null;
      sourceBindings.push({ target: { kind: "record", id: "config:lodestar:sources" },
        expected_revision: sourceConfiguration?.revision ?? null });
      sourceRoots = Object.fromEntries((sourceConfiguration?.data.skill_source_roots ?? [])
        .map((source) => [source.id, source.locator]));
    }
    const located = resolveSourceLocator(metadata.locator, { project, sourceRoots });
    const actual = inspectLocalSourceSync(located.path);
    let contained = true;
    if (located.root && actual.status === "observed") {
      const relative = path.relative(realpathSync.native(located.root), actual.path);
      contained = relative !== ".." && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative);
    }
    if (!contained || actual.status !== "observed" || actual.sha256 !== metadata.fingerprint.value
      || actual.bytes !== metadata.fingerprint.bytes) {
      throw lodestarError("needs_reinspection", "The current content owner no longer matches the inspected source.", {
        identifiers: { id: record.id, origin: source.origin, path: located.path, status: actual.status },
        action: "Read the source again and prepare the update from its current bytes.",
      });
    }
    evidence.push(canonicalStringify(source));
  }
  return { projectRoots, sourceEvidence: evidence, sourceBindings };
}

export function putRecord(db, value, options = {}) {
  const input = value?.input;
  const mode = input?.mode;
  if (!["create", "update", "replace"].includes(mode)) {
    invalidMutation("put input.mode must be create, update, or replace.");
  }
  const id = mode === "update" ? input.id : input?.record?.id;
  validateIdentifier(id, "input.id");
  const prepared = preparePutEvidence(db, input, value, "put");
  return mutate(db, "put", value, ({ request, revision, timestamp }) => {
    const data = applyPutInput(db, input, { revision, timestamp, ...prepared });
    // Non-blocking rediscovery interception for direct put create/update only
    // (rejection register contract: references/knowledge.md "Settled rejections").
    // Computed at acceptance so the stored receipt replays its advisory exactly.
    const next = (data.kind ?? data.type) === "rejection"
      ? [] : rejectionAdvisories(db, data, request.project_scope ?? null, request.checkout ?? null);
    return { data, changed_ids: data.revision === revision ? [id] : [],
      ...(next.length ? { next } : {}) };
  }, { ...options, receiptPreparation: prepared, resolveBinding: true, requiredTargets: [{ kind: "record", id }] });
}

function rejectionAdvisories(db, record, projectScope, requestCheckout) {
  const subject = record?.data?.subject;
  if (typeof projectScope !== "string" || typeof subject !== "string"
    || subject.length === 0) return [];
  try {
    const fold = (value) => typeof value === "string" ? value.normalize("NFC").toLowerCase() : null;
    const foldPath = (value) => typeof value === "string" ? fold(value.replace(/\\/g, "/")) : null;
    const wanted = fold(subject);
    const memberScopes = db.prepare(
      "SELECT DISTINCT scope FROM records WHERE type='project' "
        + "AND json_extract(content_json,'$.value.canonical_project_id') IN (?, ?) "
        + "AND COALESCE(json_extract(content_json,'$._lodestar.semantics.lifecycle'),'current')='current'",
    ).all(projectScope, projectScope.replace(/^project:/, ""));
    const scopes = [...new Set([projectScope,
      ...memberScopes.map(({ scope }) => scope).filter((scope) => typeof scope === "string")])];
    const scopeList = scopes.map(() => "?").join(",");
    const rows = db.prepare(
      "SELECT id, json_extract(content_json,'$.value.subject') AS subject, "
        + "json_extract(content_json,'$.value.reason') AS reason, "
        + "json_extract(content_json,'$._lodestar.semantics.applicability.checkout') AS checkout "
        + "FROM records WHERE type='rejection' AND id<>? "
        + "AND COALESCE(json_extract(content_json,'$._lodestar.semantics.lifecycle'),'current')='current' "
        + "AND (scope IN (" + scopeList + ") OR (scope='global' "
        + "AND json_extract(content_json,'$._lodestar.semantics.applicability.project') IN (" + scopeList + "))) "
        + "ORDER BY id",
    ).all(record.id, ...scopes, ...scopes);
    const matching = rows.filter(({ subject: candidate, checkout }) => fold(candidate) === wanted
      && (typeof checkout !== "string" || (typeof requestCheckout === "string"
        && foldPath(checkout) === foldPath(requestCheckout))));
    const lines = matching.slice(0, 3).map(({ id, reason }) => {
      const text = typeof reason === "string" ? reason.trim() : "";
      const points = [...text];
      const summary = points.length > 140 ? `${points.slice(0, 137).join("")}...` : text;
      return summary.length
        ? `Settled rejection covers this subject: ${id} — ${summary} Read it before proceeding.`
        : `Settled rejection covers this subject: ${id}. Read it before proceeding.`;
    });
    if (matching.length > 3) {
      const extra = matching.length - 3;
      lines.push(`${extra} more current rejection${extra === 1 ? "" : "s"} share${extra === 1 ? "s" : ""} this subject; run lodestar find "${subject}".`);
    }
    return lines;
  } catch {
    // Advisory generation is best-effort: unreadable rejection rows must never
    // abort an otherwise accepted write.
    return [];
  }
}


function assertRecordApplicability(db, record, request) {
  const applicability = (record.kind ?? record.type) === "project"
    ? { project: resolveProjectScope(db, record.id)?.scope, checkout: null }
    : record.semantics?.applicability ?? { project: record.scope, checkout: null };
  const scope = applicability.project === "global" ? null : applicability.project ?? null;
  const requestScope = request.project_scope === "global" ? null : request.project_scope;
  const binding = scope !== requestScope ? resolveProjectScope(db, scope, request.checkout) : null;
  if (scope !== requestScope && binding?.scope !== requestScope) {
    throw lodestarError("invalid_input", "Record applicability does not match the mutation project scope.", {
      identifiers: { id: record.id, expected: request.project_scope, actual: scope },
      action: "Read the target record again and retain its complete write_basis before preparing a new logical request.",
    });
  }
  if (binding) {
    const supplied = new Set(request.preconditions.map(({ target }) => targetKey(target)));
    const missing = binding.binding_preconditions.map(({ target }) => target)
      .filter((target) => !supplied.has(targetKey(target)));
    if (missing.length) throw lodestarError("missing_precondition", "The record's project mapping needs its observed revision.", {
      identifiers: { required_basis: writeBasis(db, { projectScope: scope, checkout: request.checkout, targets: missing }) },
      action: "Read the record again and retain its complete mapping basis.",
    });
  }
  if (applicability.checkout != null && (request.checkout === null ||
    !sameMachinePath(applicability.checkout, request.checkout))) {
    throw lodestarError("invalid_input", "Record applicability does not match the observed checkout basis.", {
      identifiers: { id: record.id, expected: request.checkout, actual: applicability.checkout },
      action: "Read the target record and its checkout context, then prepare the correction from that complete basis.",
    });
  }
}

function assertCheckoutRebind(db, record, request) {
  // A scope lookup alone echoes the requested checkout. Resolve the actual
  // destination, including worktree identity and every canonical/member binding.
  assertRecordApplicability(db, record, request);
  const checkoutPath = resolveInputPath(request.checkout);
  let directory = false;
  try { directory = statSync(checkoutPath).isDirectory(); } catch { /* reported below */ }
  if (!directory) throw lodestarError("invalid_input", "A checkout rebind requires an accessible destination directory.", {
    identifiers: { id: record.id, checkout: request.checkout },
    action: "Read the destination checkout context and retain its complete write_basis before rebinding.",
  });
  const destination = resolveProject(db, checkoutPath);
  if (destination.scope !== request.project_scope
    || !sameMachinePath(destination.checkout_root, request.checkout)) {
    throw lodestarError("project_binding_conflict", "A checkout rebind must stay within the observed project and destination checkout.", {
      identifiers: { id: record.id, requested: request.project_scope, current: destination.scope,
        requested_checkout: request.checkout, current_checkout: destination.checkout_root },
      action: "Read the destination checkout context and combine its complete write_basis with the target record's observed revisions.",
    });
  }
  const supplied = new Map(request.preconditions.map((entry) => [targetKey(entry.target), entry]));
  const missing = destination.binding_preconditions.filter(({ target, expected_revision }) =>
    supplied.get(targetKey(target))?.expected_revision !== expected_revision);
  if (missing.length) throw lodestarError("missing_precondition", "A checkout rebind needs the destination's complete observed mapping basis.", {
    identifiers: { id: record.id, required_basis: writeBasis(db, {
      projectScope: destination.scope, checkout: destination.checkout_root,
      targets: missing.map(({ target }) => target),
    }) },
    action: "Read the destination checkout context and retain every binding target alongside the existing record revision.",
  });
}

export function applyPutInput(db, input, {
  revision,
  timestamp,
  projectRoots,
  sourceEvidence,
  sourceBindings = [],
}) {
  const mode = input?.mode;
  if (!["create", "update", "replace"].includes(mode)) {
    invalidMutation("put input.mode must be create, update, or replace.");
  }
  const id = mode === "update" ? input.id : input?.record?.id;
  const existing = rawRecordById(db, id);
  if (mode === "create" && /^(?:decision:|work-event:|handoff-packet:|mutation-receipt:|migration-source:|startup-snapshot:)/u.test(id)) {
    throw lodestarError("reserved_record_type", "This ID namespace belongs to immutable Lodestar history.", { identifiers: { id } });
  }
  if (mode === "create" && existing) throw lodestarError("record_exists", "Create requires an absent record ID.", { identifiers: { id } });
  if (mode === "replace" && !existing) throw lodestarError("record_not_found", "Replace requires an existing record ID.", { identifiers: { id } });
  if (existing) assertOrdinaryType(existing.type);
  let record;
  if (mode === "update") {
    record = updateRecordValue(normalizeRecord(getRecordById(db, id)), input);
  } else {
    exactKeys(input, PUT_RECORD_FIELDS, "input");
    record = internalRecord(input.record);
    if (mode === "replace" && ASSOCIATION_FIELDS.some(
      (field) => !Object.hasOwn(input.record, field),
    )) {
      invalidMutation("replace requires complete aliases, links, and sources.");
    }
  }
  assertOrdinaryType(record.type);
  if (record.type === "project") {
    if (!projectRoots || !Object.hasOwn(projectRoots, "roots")) throw lodestarError("invalid_transaction", "Project root evidence must be prepared before the transaction.");
    if (projectRoots.roots !== null) record.content.value.roots = projectRoots.roots;
  }
  for (const source of record.sources ?? []) {
    if (source.metadata.relation === "content_owner" && ["local_file", "package_manifest"].includes(source.metadata.kind)
      && !sourceEvidence?.includes(canonicalStringify(source))) {
      throw lodestarError("needs_reinspection", "Current content-owner evidence must be inspected before admission.");
    }
  }
  const request = activeMutations.get(db);
  if (!request) {
    throw lodestarError("invalid_transaction",
      "Generic record changes require an active admitted mutation.");
  }
  for (const binding of sourceBindings) {
    const supplied = request.preconditions.find(({ target }) => targetKey(target) === targetKey(binding.target));
    if (!supplied || supplied.expected_revision !== binding.expected_revision) {
      throw lodestarError("missing_precondition", "The source-root configuration needs its inspected revision in the write basis.", {
        identifiers: { required_basis: writeBasis(db, { projectScope: request.project_scope, targets: [binding.target] }) },
        action: "Read the source configuration and prepare the update from that basis.",
      });
    }
  }
  if (existing && existing.type !== "project") {
    let prior;
    try { prior = normalizeRecord(getRecordById(db, id)); }
    catch (error) {
      if (mode !== "replace" || error.code !== "record_requires_source_correction") throw error;
      // An explicit source correction still requires the stored origin scope.
      prior = { id, kind: existing.type, scope: existing.scope };
    }
    const priorCheckout = prior.semantics?.applicability?.checkout;
    const nextCheckout = record.semantics?.applicability?.checkout;
    if (typeof priorCheckout === "string" && typeof nextCheckout === "string"
      && !sameMachinePath(priorCheckout, nextCheckout)) {
      // The admitted record revision pins the old binding. The request basis
      // describes the destination; neither side may change canonical project.
      assertRecordApplicability(db, prior, { ...request, checkout: priorCheckout });
      assertCheckoutRebind(db, record, request);
    } else {
      assertRecordApplicability(db, prior, request);
    }
  }
  // Registration establishes a project's identity; ordinary facts already have
  // an applicability. Project roots and canonical links are validated below.
  if (record.type !== "project") assertRecordApplicability(db, record, request);
  assertSubjectAvailable(db, record);
  if (mode === "create" && record.type !== "project" && request.project_scope !== null
    && record.scope !== request.project_scope && record.scope !== "global") {
    throw lodestarError("project_binding_conflict", "New facts must use the resolved canonical project scope.", {
      identifiers: { scope: record.scope, project_scope: request.project_scope },
      action: "Set the new record's scope to the resolved project scope or run the write from that project's checkout.",
    });
  }
  if (existing && mode !== "replace") {
    const prior = normalizeRecord(getRecordById(db, id));
    if (canonicalStringify(internalRecord(prior)) === canonicalStringify(record)) return prior;
  } else if (existing) {
    try {
      const prior = normalizeRecord(getRecordById(db, id));
      if (canonicalStringify(internalRecord(prior)) === canonicalStringify(record)) return prior;
    } catch (error) { if (error.code !== "record_requires_source_correction") throw error; }
  }
  writeRecordSnapshot(db, record, { createdAt: existing?.created_at ?? timestamp,
    updatedAt: timestamp, revision });
  if (record.type === "project") {
    const required = validateProjectBindings(db, id, projectRoots);
    const supplied = new Set(request.preconditions.map(({ target }) => targetKey(target)));
    const missing = required.filter((target) => !supplied.has(targetKey(target)));
    if (missing.length) throw lodestarError("missing_precondition", "Project reconciliation requires every binding target revision.", {
      identifiers: { required_basis: writeBasis(db, { projectScope: request.project_scope, targets: missing }) },
      action: "Read the source and canonical project targets and prepare the mapping again.",
    });
  }
  return normalizeRecord(getRecordById(db, id));
}

function countRows(db, sql, ...values) {
  return Number(db.prepare(sql).get(...values).count);
}

export function deleteRecord(db, value, options = {}) {
  const input = value?.input;
  exactKeys(input ?? {}, DELETE_INPUT_FIELDS, "input");
  validateIdentifier(input?.id, "input.id");
  validateIdentifier(input?.reason, "input.reason");
  return mutate(db, "delete", value, ({ revision, timestamp }) => {
    const current = normalizeRecord(getRecordById(db, input.id));
    assertOrdinaryType(current.kind);
    assertRecordApplicability(db, current, activeMutations.get(db));
    const semantics = {
      ...(current.semantics ?? {}),
      lifecycle: "historical",
      retirement_reason: input.reason,
    };
    if (canonicalStringify(current.semantics) === canonicalStringify(semantics)) {
      return { data: { id: input.id, retired: true, reason: input.reason, changed: false }, changed_ids: [] };
    }
    writeRecordSnapshot(db, internalRecord({ ...current, semantics }), {
      createdAt: current.created_at,
      updatedAt: timestamp,
      revision,
    });
    return { data: { id: input.id, retired: true, reason: input.reason },
      changed_ids: [input.id] };
  }, { ...options, resolveBinding: true, requiredTargets: [{ kind: "record", id: input.id }] });
}

export function normalizeRecord(record) {
  const value = contentData(record.content);
  const data = value;
  return { v: CONTRACT_VERSION, id: record.id, kind: record.type,
    name: record.name, scope: record.scope,
    availability: record.content.state, priority: record.priority,
    revision: record.revision, created_at: record.created_at,
    updated_at: record.updated_at, data, aliases: record.aliases,
    links: record.links.map(({ relationship, to_id: toId }) =>
      ({ relationship, to_id: toId })), sources: record.sources,
    semantics: record.semantics };
}

function rawReadWriteBasis(db, row) {
  // Inspection stays available for malformed rows, but an unsafe basis must not be issued.
  let projectScope, checkout;
  if (row.type === "project") {
    // Project descriptors use observed targets and validated bindings. Raw
    // inspection must stay available before an ambiguous mapping is repaired.
    projectScope = null;
    checkout = null;
  } else try {
    const applicability = JSON.parse(row.content_json)?._lodestar?.semantics?.applicability;
    if (!applicability || typeof applicability !== "object" || Array.isArray(applicability) ||
      !Object.hasOwn(applicability, "project")) return null;
    projectScope = applicability.project;
    checkout = applicability.checkout ?? null;
    if ((projectScope !== null && (typeof projectScope !== "string" || !projectScope)) ||
      (checkout !== null && (typeof checkout !== "string" || !checkout))) return null;
  } catch { return null; }
  const sourceRootUsed = rawAssociations(db, row.id).sources.some(({ metadata_json }) => {
    try { return JSON.parse(metadata_json)?.locator?.base === "source_root"; }
    catch { return false; }
  });
  return writeBasis(db, { projectScope, checkout,
    targets: [{ kind: "record", id: row.id },
      ...(sourceRootUsed ? [{ kind: "record", id: "config:lodestar:sources" }] : [])] });
}

export function getRawRecord(db, identifier) {
  const id = resolveRecordId(db, identifier);
  const stored = rawRecordById(db, id);
  const rawRecord = stored ? decodeReceiptRow(stored) : stored;
  return {
    raw_record: rawRecord,
    raw_associations: rawAssociations(db, id),
    write_basis: rawReadWriteBasis(db, rawRecord),
  };
}

export function getRecordHistory(db, identifier) {
  const id = resolveRecordId(db, identifier);
  const versions = [];
  const removed_receipts = [];
  const receipts = db.prepare("SELECT id,type,content_json FROM records "
    + "WHERE type IN ('mutation-receipt','migration-source') "
    + "ORDER BY CAST(json_extract(content_json, '$._lodestar.revision') AS INTEGER), id")
    .all();
  const databaseInstanceId = readMetadata(db).database_instance_id;
  for (const receipt of receipts) {
    if(receipt.type === "mutation-receipt" && isRetiredReceipt(receipt.content_json,{id:receipt.id})) { removed_receipts.push(receipt.id); continue; }
    const content = parseStoredContent(receipt.content_json, { id: receipt.id });
    const data = receipt.type === "mutation-receipt"
      ? validateStoredReceipt(content, { id: receipt.id, databaseInstanceId }) : contentData(content);
    for (let sequence = 0; sequence < (data.before_images ?? []).length; sequence += 1) {
      const image = data.before_images[sequence];
      if (image.raw_record?.id === id) versions.push({
        revision: data.committed_revision ?? data.destination?.revision,
        sequence,
        receipt_id: receipt.id,
        ...image,
      });
    }
  }
  versions.sort((a,b)=>a.revision-b.revision||a.receipt_id.localeCompare(b.receipt_id)||a.sequence-b.sequence);
  return {
    id,
    versions,
    ...(removed_receipts.length ? {removed_receipts,complete:false} : {}),
    current: beforeImage(db, id),
    write_basis: rawReadWriteBasis(db, rawRecordById(db, id)),
  };
}

export function contentData(content) {
  if (Object.hasOwn(content, "value")) return content.value;
  const { state: _state, ...data } = content;
  return data;
}
