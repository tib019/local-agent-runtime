import { readdir, readFile, stat } from "node:fs/promises";
import { basename, dirname, join } from "node:path";
import { parseFrontmatter } from "@/shared/frontmatter";
import type { SkillLookup, SkillSummary } from "@/runtime/tools/contracts";

export * from "./search";

/** prefix: Plugin-Name, Skills heißen dann plugin:skill wie in Claude Code */
export interface SkillSource { dir: string; source: string; prefix?: string }

async function isDir(path: string): Promise<boolean> {
  try { return (await stat(path)).isDirectory(); } catch { return false; }
}

/** Sucht <dir>/<name>/SKILL.md. Spätere Quellen überschreiben frühere bei gleichem Namen (Projekt > Nutzer). */
export async function discoverSkills(sources: SkillSource[]): Promise<SkillSummary[]> {
  const byName = new Map<string, SkillSummary>();
  for (const { dir, source, prefix } of sources) {
    if (!(await isDir(dir))) continue;
    const single = await stat(join(dir, "SKILL.md")).then(() => true, () => false);
    const entries = await Promise.all((single ? [basename(dir)] : await readdir(dir)).map(async (entry) => {
      const file = single ? join(dir, "SKILL.md") : join(dir, entry, "SKILL.md");
      try { return { entry, file, text: await readFile(file, "utf8") }; } catch { return undefined; }
    }));
    for (const found of entries) {
      if (!found) continue;
      const { entry, file, text } = found;
      const { data } = parseFrontmatter(text);
      const own = data.name || entry;
      const name = prefix && prefix !== own ? `${prefix}:${own}` : own;
      byName.set(name, { name, description: data.description ?? "", path: dirname(file), source });
    }
  }
  return [...byName.values()].sort((a, b) => a.name.localeCompare(b.name));
}

export function createSkillLookup(skills: SkillSummary[]): SkillLookup {
  return {
    list: () => skills,
    async load(name) {
      const bare = name.split(":").pop();
      const summary =
        skills.find((s) => s.name === name) ??
        skills.find((s) => s.name.endsWith(`:${name}`) || basename(s.path) === name) ??
        skills.find((s) => s.name === bare);
      if (!summary) return undefined;
      const { body } = parseFrontmatter(await readFile(join(summary.path, "SKILL.md"), "utf8"));
      return { summary, body: body.trim() };
    }
  };
}

export interface MarkdownDefinition {
  name: string;
  description: string;
  body: string;
  data: Record<string, string>;
  source: string;
}

/** Lädt agents/*.md bzw. commands/*.md (Frontmatter + Body). */
export async function discoverMarkdownDefinitions(sources: SkillSource[]): Promise<MarkdownDefinition[]> {
  const byName = new Map<string, MarkdownDefinition>();
  for (const { dir, source } of sources) {
    if (!(await isDir(dir))) continue;
    for (const entry of await readdir(dir)) {
      if (!entry.endsWith(".md")) continue;
      const text = await readFile(join(dir, entry), "utf8");
      const { data, body } = parseFrontmatter(text);
      const name = data.name || entry.replace(/\.md$/, "");
      byName.set(name, { name, description: data.description ?? "", body: body.trim(), data, source });
    }
  }
  return [...byName.values()];
}
