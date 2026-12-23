// A card says what one document or skill is for and which part to read, and
// notices when that part has changed since someone last looked at it.
import { createHash } from "node:crypto";
import { readFileSync } from "node:fs";
import path from "node:path";
import { clip } from "./recall.mjs";

const digest = (text) => createHash("sha256").update(text).digest("hex");
export function readSection(file, heading = null) {
  let text;
  try { text = readFileSync(file, "utf8").replace(/^\uFEFF/u, "").replaceAll("\r\n", "\n"); } catch { return null; }
  const lines = text.split("\n");
  if (!heading) return { from: 1, to: lines.length, sha256: digest(text) };
  const wanted = heading.trim().replace(/^#+\s*/u, "").toLowerCase();
  let fenced = false, start = -1, level = 0;
  for (let index = 0; index < lines.length; index += 1) {
    if (/^\s*(?:```|~~~)/u.test(lines[index])) { fenced = !fenced; continue; }
    const match = fenced ? null : /^(#{1,6})\s+(.*?)\s*#*\s*$/u.exec(lines[index]);
    if (!match) continue;
    if (start < 0) { if (match[2].toLowerCase() === wanted) { start = index; level = match[1].length; } }
    else if (match[1].length <= level) return { from: start + 1, to: index, sha256: digest(lines.slice(start, index).join("\n")) };
  }
  return start < 0 ? { missing_section: true } : { from: start + 1, to: lines.length, sha256: digest(lines.slice(start).join("\n")) };
}
export function readCards(records, project) {
  return records.map(({ id, kind, data }) => {
    const file = data.path ? path.resolve(project.checkout_root, data.path) : null;
    const now = file ? readSection(file, data.section) : null;
    const state = !file ? "unchecked" : !now ? "missing" : now.missing_section ? "section missing" : now.sha256 === data.sha256 ? "current" : "changed";
    return { id, kind, ...data, state, from: now?.from ?? null, to: now?.to ?? null };
  });
}
export const cardLines = (cards) => cards.map((card) => {
  const where = card.path ? `${clip(card.path, 160)}${card.section && card.from ? ` lines ${card.from}-${card.to}` : ""}` : null;
  const warning = card.state === "missing" ? " [file is gone]" : card.state === "section missing" ? ` [section "${clip(card.section, 60)}" is gone]`
    : card.state === "changed" ? " [changed since this was written]" : "";
  return card.kind === "skill-card" ? `${clip(card.skill, 60)}: ${clip(card.use_for, 110)}${where ? ` (${where})` : ""}${warning}`
    : `${where}: ${clip(card.answers, 110)}${warning}`;
});
