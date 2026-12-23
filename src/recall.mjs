// "Have we been here before?" Word matching over what a project already tried,
// ruled out or dropped. It has no synonyms and no model, so a miss proves nothing.
const FILLER = new Set(("a an and are as at be but by do for from has have in into is it its of on or our so than that the their them "
  + "then this to too up use used using via was we were will with you your add added make put set new just more very can could should "
  + "would when where which while").split(" "));
const NEGATIVE = new Set(["no", "not", "never", "without", "avoid", "drop", "dropped", "remove", "removed", "stop", "instead", "reject", "rejected", "skip", "dont"]);

function stem(word) {
  if (word.length <= 4) return word;
  return word.replace(/(?:ies)$/u, "y").replace(/(?:ing|ed|es|s)$/u, "").replace(/e$/u, "").replace(/(.)\1$/u, "$1");
}
function split(text) {
  return String(text ?? "").normalize("NFC").toLowerCase().replaceAll("'", "").replaceAll("’", "")
    .split(/[^\p{L}\p{N}]+/u).filter(Boolean);
}
export function keywords(text) {
  return new Set(split(text).filter((word) => (word.length > 2 || /\p{N}/u.test(word)) && !FILLER.has(word) && !NEGATIVE.has(word)).map(stem));
}
// "Memcached instead of Redis" agrees with a ruled-out Redis; "Redis instead" does not.
// Whatever follows a negative word in the same clause is not being proposed.
export function proposed(text) {
  // "Replace Redis with Memcached" and "move from Redis to Memcached" propose Memcached.
  const forward = String(text ?? "").replace(/\b(?:replac(?:e|es|ing)|swap(?:s|ping)?)\b[^.;\n]*?\b(?:with|by|for)\b/giu, " ").replace(/\bfrom\b[^.;\n]*?\bto\b/giu, " ");
  return forward.replaceAll("'", "").replaceAll("’", "").split(/[,.;:()\n]+(?=\s|$)|\b(?:but|then|and)\b|(?=\binstead\b)/iu)
    .map((clause) => { const words = clause.trim().split(/\s+/u), stop = words.findIndex((word) => NEGATIVE.has(word.toLowerCase()));
      return (stop < 0 ? words : words.slice(0, stop)).join(" "); }).filter(Boolean).join(" ");
}

const inOrder = (text) => split(text).filter((word) => (word.length > 2 || /\p{N}/u.test(word)) && !FILLER.has(word) && !NEGATIVE.has(word)).map(stem);
// Names the thing itself: its words side by side, in order. Shared words alone can be chance.
export function names(subject, text) {
  const wanted = inOrder(subject), offered = inOrder(proposed(text));
  return wanted.length > 0 && offered.some((_, start) => wanted.every((word, index) => offered[start + index] === word));
}

export function resembles(subject, text) {
  const wanted = keywords(subject), offered = keywords(text);
  if (!wanted.size || !offered.size) return null;
  const shared = [...wanted].filter((word) => offered.has(word)).length;
  if (shared === wanted.size) return "full";
  return shared >= 2 && shared / wanted.size >= 0.6 ? "partial" : null;
}

// The same sentence, whatever its case, spacing or closing dot. Only this may act by
// itself: "with a lock" and "without a lock", or step 1 and step 2, are different things.
export const sameText = (a, b) => plain(a) === plain(b);
const plain = (value) => String(value ?? "").normalize("NFC").toLowerCase().replace(/\s+/gu, " ").trim().replace(/[.!]+$/u, "");
// Close enough to ask about, never enough to act on.
export function sameWork(a, b) {
  const one = keywords(a), two = keywords(b), shared = [...one].filter((word) => two.has(word)).length;
  return shared > 0 && shared / Math.max(one.size, two.size) >= 0.75;
}

export function clip(value, limit) {
  const text = String(value ?? "").replace(/\s+/gu, " ").replace(/[\p{Cc}\u202a-\u202e\u2066-\u2069]/gu, "").trim(); // Nothing that could redraw or reorder the line.
  const points = [...text];
  if (points.length <= limit) return text;
  const cut = points.slice(0, limit - 1).join("");
  const space = cut.lastIndexOf(" ");
  return `${(space > limit * 0.6 ? cut.slice(0, space) : cut).trimEnd()}…`;
}
export const shortDate = (value) => {
  const date = new Date(value ?? NaN);
  return Number.isNaN(date.getTime()) ? "" : date.toLocaleDateString("en-US", { month: "short", day: "numeric",
    ...(date.getFullYear() === new Date().getFullYear() ? {} : { year: "numeric" }) });
};

const json = (row) => { try { return JSON.parse(row.content_json); } catch { return null; } };
const LIVE = "COALESCE(json_extract(content_json,'$._lodestar.semantics.lifecycle'),'current')='current'";

export function pastAttempts(db, project) {
  const scopes = [...new Set([project.scope, ...(project.historical_scopes ?? [])])];
  const slots = scopes.map(() => "?").join(",");
  const read = (sql, ...values) => { try { return db.prepare(sql).all(...values); } catch { return []; } };
  const found = [];
  for (const row of read(`SELECT id,name,updated_at,content_json FROM records WHERE type IN ('attempt','rejection') AND ${LIVE} AND (scope IN (${slots}) `
    + `OR (scope='global' AND json_extract(content_json,'$._lodestar.semantics.applicability.project') IN (${slots})))`, ...scopes, ...scopes)) {
    const data = json(row)?.value ?? {};
    if (row.id.startsWith("attempt:") && data.result === "worked") continue;
    found.push({ id: row.id, kind: data.result ? "tried" : "ruled out", subject: data.subject ?? data.what ?? row.name,
      why: data.reason ?? data.why ?? "", retry_if: data.retry_if ?? null, times: data.times ?? 1,
      by_user: data.direction?.kind === "user", at: data.at ?? row.updated_at });
  }
  for (const row of read(`SELECT id,name,updated_at,content_json FROM records WHERE type='work' AND scope IN (${slots}) `
    + `AND ${LIVE} AND json_extract(content_json,'$.value.last_outcome.outcome')='failed'`, ...scopes)) {
    const data = json(row)?.value ?? {};
    found.push({ id: row.id, kind: "tried", subject: row.name, why: data.last_outcome?.description ?? "", retry_if: null, times: 1,
      by_user: false, at: data.last_seen_at ?? row.updated_at });
  }
  return found.sort((a, b) => String(b.at).localeCompare(String(a.at)));
}

export function describePast(item) {
  const when = shortDate(item.at);
  return `${item.kind === "tried" ? "Already tried" : item.by_user ? "Ruled out, reported as the user's call" : "Ruled out"}${when ? ` (${when})` : ""}: `
    + `${clip(item.subject, 90)}.${item.why ? ` Why: ${clip(item.why, 160)}` : ""}`
    + `${item.retry_if ? ` Try again only if: ${clip(item.retry_if, 90)}` : ""} [${item.id}]`;
}

export function recall(db, project, text, { limit = 3, exclude = null } = {}) {
  const offered = proposed(text);
  return pastAttempts(db, project).filter((item) => item.id !== exclude)
    .map((item) => ({ ...item, match: resembles(item.subject, offered) })).filter((item) => item.match)
    .sort((a, b) => Number(b.by_user) - Number(a.by_user) || (a.match === b.match ? 0 : a.match === "full" ? -1 : 1)).slice(0, limit);
}
