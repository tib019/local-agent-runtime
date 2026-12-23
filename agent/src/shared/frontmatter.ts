/** Minimaler YAML-Frontmatter-Parser für SKILL.md, agents/*.md, commands/*.md (key: value, Block-Strings mit | oder >). */
export function parseFrontmatter(text: string): { data: Record<string, string>; body: string } {
  const match = /^---\r?\n([\s\S]*?)\r?\n---\r?\n?([\s\S]*)$/.exec(text);
  if (!match) return { data: {}, body: text };
  const data: Record<string, string> = {};
  const lines = match[1].split(/\r?\n/);
  for (let i = 0; i < lines.length; i += 1) {
    const kv = /^([A-Za-z0-9_-]+):\s*(.*)$/.exec(lines[i]);
    if (!kv) continue;
    let value = kv[2].trim();
    if (value === "|" || value === ">" || value === "|-" || value === ">-") {
      const block: string[] = [];
      while (i + 1 < lines.length && (/^\s+/.test(lines[i + 1]) || lines[i + 1] === "")) block.push(lines[(i += 1)].trim());
      value = block.join(value.startsWith("|") ? "\n" : " ").trim();
    }
    data[kv[1]] = value.replace(/^["'](.*)["']$/, "$1");
  }
  return { data, body: match[2] };
}
