import { marked, type Token, type Tokens } from "marked";

/** Gemeinsames Zwischenformat, damit Word und PDF denselben Inhalt zeigen. */
export interface Run { text: string; bold?: boolean; italic?: boolean; code?: boolean; link?: string; br?: boolean }
export type Block =
  | { type: "heading"; level: number; runs: Run[] }
  | { type: "paragraph"; runs: Run[] }
  | { type: "list"; ordered: boolean; items: Run[][] }
  | { type: "table"; rows: Run[][][] }
  | { type: "rule" };

/** Kürzer als umbrochener Fließtext: Zeilen eines Adress- oder Grußblocks bleiben einzeln stehen. */
const SHORT_LINE = 60;

function decode(text: string): string {
  return text.replace(/&lt;/g, "<").replace(/&gt;/g, ">").replace(/&quot;/g, '"').replace(/&#39;/g, "'").replace(/&amp;/g, "&");
}

function inline(tokens: Token[] | undefined, keepBreaks: boolean, style: Partial<Run> = {}): Run[] {
  const runs: Run[] = [];
  const text = (raw: string) => {
    const lines = decode(raw).split("\n");
    lines.forEach((line, i) => {
      if (i > 0) runs.push(keepBreaks ? { text: "", br: true } : { ...style, text: " " });
      if (line) runs.push({ ...style, text: line });
    });
  };
  for (const token of tokens ?? []) {
    const nested = (token as Tokens.Generic).tokens as Token[] | undefined;
    if (token.type === "strong") runs.push(...inline(nested, keepBreaks, { ...style, bold: true }));
    else if (token.type === "em") runs.push(...inline(nested, keepBreaks, { ...style, italic: true }));
    else if (token.type === "link") runs.push(...inline(nested, keepBreaks, { ...style, link: (token as Tokens.Link).href }));
    else if (token.type === "codespan") runs.push({ ...style, code: true, text: decode((token as Tokens.Codespan).text) });
    else if (token.type === "br") runs.push({ text: "", br: true });
    else if (nested?.length) runs.push(...inline(nested, keepBreaks, style));
    // HTML wird nie ausgeführt, sondern als Text gezeigt – auch Platzhalter wie <Datum>
    else text("text" in token && token.type !== "html" ? String(token.text) : token.raw);
  }
  return runs;
}

export function parseMarkdown(markdown: string): Block[] {
  const source = markdown.replace(/^\uFEFF/, "").replace(/\r\n/g, "\n").replace(/^---\n[\s\S]*?\n---\n/, "");
  const blocks: Block[] = [];
  const walk = (tokens: Token[]) => {
    for (const token of tokens) {
      if (token.type === "heading") {
        const t = token as Tokens.Heading;
        blocks.push({ type: "heading", level: t.depth, runs: inline(t.tokens, false) });
      } else if (token.type === "paragraph" || token.type === "text") {
        const lines = token.raw.trim().split("\n");
        blocks.push({ type: "paragraph", runs: inline((token as Tokens.Paragraph).tokens, lines.length > 1 && lines.every((l) => l.length <= SHORT_LINE)) });
      } else if (token.type === "list") {
        const t = token as Tokens.List;
        blocks.push({ type: "list", ordered: t.ordered, items: t.items.map((item) => inline(item.tokens, false)) });
      } else if (token.type === "table") {
        const t = token as Tokens.Table;
        blocks.push({ type: "table", rows: [t.header, ...t.rows].map((row) => row.map((cell) => inline(cell.tokens, false))) });
      } else if (token.type === "hr") blocks.push({ type: "rule" });
      else if (token.type === "blockquote") walk((token as Tokens.Blockquote).tokens);
      else if (token.type === "code") blocks.push({ type: "paragraph", runs: (token as Tokens.Code).text.split("\n").flatMap((l, i) => [...(i ? [{ text: "", br: true }] : []), { text: l, code: true }]) });
      else if (token.type === "html") blocks.push({ type: "paragraph", runs: [{ text: token.raw.trim() }] });
    }
  };
  walk(marked.lexer(source, { gfm: true }));
  return blocks.filter((b) => !("runs" in b) || b.runs.some((r) => r.text.trim()));
}

export function plainText(blocks: Block[]): string {
  const join = (runs: Run[]) => runs.map((r) => (r.br ? "\n" : r.text)).join("");
  return blocks.map((b) => {
    if (b.type === "rule") return "";
    if (b.type === "list") return b.items.map(join).join("\n");
    if (b.type === "table") return b.rows.map((row) => row.map(join).join(" ")).join("\n");
    return join(b.runs);
  }).join("\n\n");
}

/** Vergessene Platzhalter sind in einer Bewerbung peinlicher als jeder Tippfehler. */
export function findPlaceholders(text: string): string[] {
  const hits = text.match(/<[^<>\n]{2,60}>|\[[^\[\]\n]{2,60}\]|\{\{[^}\n]+\}\}|\b(?:TODO|TBD|XXX+)\b/g) ?? [];
  return [...new Set(hits.filter((h) => !/^<(https?:|mailto:|[^\s@]+@)/.test(h)))];
}
