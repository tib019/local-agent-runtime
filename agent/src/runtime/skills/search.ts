import type { SkillSummary } from "@/runtime/tools/contracts";

const STOPWORDS = new Set((
  "der die das den dem des ein eine einen einem einer und oder aber mit ohne fuer von vom zum zur auf aus bei bin ist sind war wird " +
  "werden kann soll will mir mich dir dich uns ich wir sie mein meine meinen dein deine bitte mach mache machen baue bauen erstelle " +
  "erstellen schreibe schreib hilf gib zeige nutze wenn dann wie was wer als auch noch nur nicht hier diese dieser dieses alle " +
  "the and for with from that this use when user wants asks into your you are any not skill skills new using"
).split(" "));

/** Kleinschreibung, Umlaute aufgelöst, damit "für" und "fuer" gleich zählen. */
export function tokenize(text: string): string[] {
  return text
    .toLowerCase()
    .replace(/ä/g, "ae").replace(/ö/g, "oe").replace(/ü/g, "ue").replace(/ß/g, "ss")
    .split(/[^a-z0-9+#]+/)
    .filter((t) => t.length >= 3 && !STOPWORDS.has(t));
}

function matches(term: string, word: string): boolean {
  if (term === word) return true;
  // Beugung und Zusammensetzungen: bewerbung/bewerbungen, test/tests
  return Math.min(term.length, word.length) >= 5 && (term.startsWith(word) || word.startsWith(term));
}

/** Stichwortsuche über Name und Beschreibung; seltene Wörter und Treffer im Namen zählen mehr. */
export function searchSkills(skills: SkillSummary[], query: string, limit = 8, minScore = 0): SkillSummary[] {
  const terms = [...new Set(tokenize(query))];
  if (terms.length === 0) return [];
  const docs = skills.map((skill) => ({ skill, name: [...new Set(tokenize(skill.name))], words: [...new Set(tokenize(skill.description))] }));
  const weights = terms.map((term) => {
    const hits = docs.filter((d) => [...d.name, ...d.words].some((w) => matches(term, w))).length;
    return hits ? Math.log(1 + docs.length / hits) : 0;
  });
  return docs
    .map((d) => ({
      skill: d.skill,
      score: terms.reduce((sum, term, i) => {
        if (d.name.some((w) => matches(term, w))) return sum + 2 * weights[i];
        return d.words.some((w) => matches(term, w)) ? sum + weights[i] : sum;
      }, 0)
    }))
    .filter((r) => r.score > minScore)
    .sort((a, b) => b.score - a.score || a.skill.name.localeCompare(b.skill.name))
    .slice(0, limit)
    .map((r) => r.skill);
}

export function clip(text: string, max: number): string {
  const flat = text.replace(/\s+/g, " ").trim();
  return flat.length > max ? `${flat.slice(0, max - 1)}…` : flat;
}

/** So viel Platz dürfen aufgelistete Skills im System-Prompt belegen (rund 1300 Tokens). */
export const SKILL_LIST_CHARS = 4000;

/**
 * Teilt Skills in fest gelistete und nur suchbare. Wenige Skills werden alle gelistet;
 * bei vielen nur die angehefteten, sonst wäre das Kontextfenster vor der ersten Frage voll.
 */
export function splitSkills(skills: SkillSummary[], pinned: string[] = []): { listed: SkillSummary[]; searchable: SkillSummary[] } {
  const total = skills.reduce((n, s) => n + s.name.length + s.description.length + 5, 0);
  if (total <= SKILL_LIST_CHARS) return { listed: skills, searchable: [] };
  const isPinned = (s: SkillSummary) => pinned.some((p) => s.name === p || s.name.endsWith(`:${p}`) || s.name.startsWith(`${p}:`));
  const listed: SkillSummary[] = [];
  let used = 0;
  for (const s of skills.filter(isPinned)) {
    used += s.name.length + Math.min(s.description.length, 220) + 5;
    if (used > SKILL_LIST_CHARS) break;
    listed.push(s);
  }
  return { listed, searchable: skills.filter((s) => !listed.includes(s)) };
}
