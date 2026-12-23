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
// One save is compared with every past item. What it says is worked out once, not once per item:
// the save holds the database while it compares, and other sessions wait for it.
function once(work) {
  const kept = new Map();
  return (value) => {
    const text = String(value ?? "");
    const found = kept.has(text) ? kept.get(text) : work(text);
    kept.delete(text); kept.set(text, found); // The text in use stays; the oldest one goes.
    if (kept.size > 200) kept.delete(kept.keys().next().value);
    return found;
  };
}
export const keywords = once((text) => {
  return new Set(split(text).filter((word) => (word.length > 2 || /\p{N}/u.test(word)) && !FILLER.has(word) && !NEGATIVE.has(word)).map(stem));
});
// "Memcached instead of Redis" agrees with a ruled-out Redis; "Redis instead" does not.
// Each part of a sentence is read on its own, and what it turns down is left out.
const TURNS_DOWN = new Set([...NEGATIVE, "than", "over", "unlike", "versus", "vs", "off", "against", "block", "blocks", "blocking", "ban", "bans", "banning", "forbid", "forbids", "prevent", "prevents",
  "avoids", "avoiding", "drops", "dropping", "removes", "removing", "stops", "stopping", "skips", "skipping", "uninstall", "uninstalls", "delete", "deletes", "deprecate", "retire", "disable", "disables", "disabled", "replacement", "alternative"]);
const REFUSES = "(?:(?:also|still|now|already|currently|all|both|explicitly) )*(?:ruled out|banned|rejected|out|gone|forbidden|off limits|off the table|not allowed|disallowed|dropped|removed|disabled|deprecated|not an option|no longer used)";
const ABOUT_IT = new Set(["support", "config", "configuration", "code", "client", "dependency", "dependencies", "adapter", "plugin", "driver", "library", "package", "need", "using", "going", "moving"]);
export const proposals = once((text) => {
  // "Replace Redis with Memcached" and "move from Redis to Memcached" propose Memcached.
  const forward = String(text ?? "").replaceAll("'", "").replaceAll("\u2019", "")
    // "Keep the Redis ban" turns Redis down. "Lift the Redis ban" does not.
    .replace(/(?<![\p{L}\p{N}.+#-])[\p{L}\p{N}.+#-]+\s+ban\b/giu, (found) => /\b(?:lift|end|undo|revers|ignor|overrid|drop|remov|break|bypass|skip)\p{L}*\b/iu.test(text) ? found : " ").replace(/\baway from\b(?:(?!\bto\b)[^.;,()\n])*/giu, " ")
    .replace(/\b(?:replac(?:e|es|ing)|swap(?:s|ping)?)\b[^.;\n]*?\b(?:with|by|for)\b/giu, " ").replace(/\bfrom\b[^.;\n]*?\bto\b/giu, " ")
    .replace(/\b(?:without (?:a )?doubt|no doubt|not wrong to|nothing wrong with|no problem with|no reason not to|why not)\b/giu, " ")
    .replace(/(?<!\S)\S+-(?:compatible|like|free|less)\b/giu, " ");
  return forward.split(/[;()\n]+|[,.:]+(?=\s|$)|\b(?:but|then|and|because|since|although|while)\b|(?=\binstead\b)/iu).flatMap((part) => {
    const clause = part.replace(new RegExp(`^.*?\\b(?:is|was|were|are|has been|have been|got|stays?|remains?)\\s+(?:now\\s+|already\\s+)?${REFUSES}\\b`, "iu"), " ");
    const said = [];
    let no = null, passed = 0, before = null;
    for (const word of clause.trim().split(/\s+/u).filter(Boolean)) {
      const plain = word.toLowerCase().replace(/^[^\p{L}\p{N}]+|[^\p{L}\p{N}+#]+$/gu, "");
      if (no && passed && (plain === "for" || plain === "use" || (plain === "to" && no === "off"))) { no = null; said.push("\n"); continue; }
      if (TURNS_DOWN.has(plain)) {
        // "Don't skip it" and "never avoid it" ask for the thing.
        no = no && !passed && ["dont", "not", "never", "no"].includes(before) && !["no", "not", "never", "without", "than", "over"].includes(plain) ? null : plain;
        passed = 0; before = plain;
        continue;
      }
      before = plain;
      if (!no) said.push(word);
      else if (plain && !FILLER.has(plain) && !ABOUT_IT.has(plain)) passed += 1;
    }
    return said.join(" ").split("\n").map((piece) => piece.trim()).filter(Boolean);
  });
});
export const proposed = (text) => proposals(text).join(" ");

// Names the thing itself: all of its words, side by side, in any order. Words that are
// only shared somewhere in the sentence can be chance.
const COMMON = new Set([...FILLER, ...NEGATIVE, "go", "r", "c", "d", "v"]);
const fold = (text) => String(text ?? "").normalize("NFKD").replace(/\p{M}+/gu, "").normalize("NFC").toLowerCase().replaceAll("'", "").replaceAll("\u2019", "");
const parts = (text) => fold(text).match(/[\p{L}\p{N}]+(?:[+#]+(?![\p{L}\p{N}]))?/gu) ?? [];
const versionless = (word) => /^\p{L}{3,}\d+$/u.test(word) ? word.replace(/\d+$/u, "") : word;
const clauses = once((text) => proposals(text).map((clause) => { const said = parts(clause); return { said, offered: said.filter((word) => !COMMON.has(word)).map(stem) }; }));
export function names(subject, text) {
  const all = parts(subject), wanted = all.filter((word) => !COMMON.has(word)).map(stem);
  if (!all.length) return false;
  const whole = all.join(""), stemmed = stem(whole);
  const root = stemmed.slice(0, -1); // Whatever ending a word has, one that matches starts like this.
  return clauses(text).some(({ said, offered }) => {
    if (!wanted.length) {
      // A name that is also an everyday word counts where a name would stand: alone, or last after "in" or "use".
      const at = said.length - all.length;
      return all.every((word, index) => said[index] === word) ? said.slice(all.length).every((word) => /^\d+$/u.test(word))
        : at > 0 && all.every((word, index) => said[at + index] === word) && ["in", "use", "using", "with", "to", "on", "pick", "choose", "adopt"].includes(said[at - 1]);
    }
    // One name in other pieces: "Mongo DB", "mongo-db", or with a version behind it.
    if (said.some((_, start) => { for (let size = 1, joined = ""; size <= 12 && start + size <= said.length && joined.length < whole.length; size += 1) {
      joined += said[start + size - 1];
      if (!joined.startsWith(root) && !root.startsWith(joined)) return false;
      if (joined === whole || stem(joined) === stemmed || versionless(joined) === whole) return true;
    } return false; })) return true;
    return offered.some((_, start) => {
      if (!wanted.includes(offered[start])) return false; // The closest match starts with one of the words.
      const near = offered.slice(start, start + wanted.length + (wanted.length > 2 ? 1 : 0));
      return wanted.length > 1 && wanted.every((word) => near.includes(word));
    });
  });
}
const YES = /^\s*(?:yes|true|on|enabled?|allow(?:ed)?|ok(?:ay)?|sure|use(?: it)?|adopt(?:ed)?|keep(?: it)?|required|1)\s*[.!]?\s*$/iu;
// Whether settling `key` as `value` settles on the subject. The topic alone names it only when the answer is a plain yes.
export const settlesOn = (subject, key, value) => names(subject, value) || (YES.test(value) ? !parts(key).some((word) => TURNS_DOWN.has(word)) && names(subject, String(key).replace(/[_:/]+/gu, " ").replace(/(?<=\p{L})-(?=\p{L})/gu, " "))
  : names(subject, `${key} ${value}`) && !names(subject, key) && proposals(value).length > 0);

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
// Stored text inside a command that Lodestar suggests. Between single quotes no shell runs anything.
export const quoted = (value) => { const text = String(value ?? ""); return /^[\p{L}\p{N} _.,:;/@+()#-]*$/u.test(text) ? `"${text}"` : `'${text.replaceAll("'", "'\\''")}'`; };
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
  // What the user ruled out comes first, so newer entries never push it off the page.
  return found.sort((a, b) => Number(b.by_user) - Number(a.by_user) || String(b.at).localeCompare(String(a.at)));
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
    .map((item) => ({ ...item, match: names(item.subject, text) ? "full" : resembles(item.subject, offered) })).filter((item) => item.match)
    .sort((a, b) => Number(b.by_user) - Number(a.by_user) || (a.match === b.match ? 0 : a.match === "full" ? -1 : 1)).slice(0, limit);
}
