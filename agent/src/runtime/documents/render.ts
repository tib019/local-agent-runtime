import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { mkdtemp, readFile, rm, stat, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import {
  AlignmentType, BorderStyle, Document, ExternalHyperlink, HeadingLevel, LevelFormat, Packer, Paragraph,
  Table, TableCell, TableRow, TextRun, WidthType, type ParagraphChild
} from "docx";
import type { Block, Run } from "./model";

const FONT = "Calibri";
/** Twips: A4 mit 2,5 cm links und 2 cm sonst */
const PAGE = { size: { width: 11906, height: 16838 }, margin: { top: 1134, bottom: 1134, left: 1417, right: 1134 } };
const TEXT_WIDTH = PAGE.size.width - PAGE.margin.left - PAGE.margin.right;

function docxRuns(runs: Run[]): ParagraphChild[] {
  return runs.map((r) => {
    if (r.br) return new TextRun({ break: 1 });
    const options = { text: r.text, bold: r.bold, italics: r.italic, font: r.code ? "Consolas" : undefined };
    return r.link ? new ExternalHyperlink({ link: r.link, children: [new TextRun({ ...options, style: "Hyperlink" })] }) : new TextRun(options);
  });
}

export async function renderDocx(blocks: Block[], title: string): Promise<Buffer> {
  const headings = [HeadingLevel.HEADING_1, HeadingLevel.HEADING_2, HeadingLevel.HEADING_3];
  let orderedLists = 0;
  const children = blocks.flatMap((b): Array<Paragraph | Table> => {
    if (b.type === "heading") return [new Paragraph({ heading: headings[Math.min(b.level, 3) - 1], children: docxRuns(b.runs) })];
    if (b.type === "paragraph") return [new Paragraph({ children: docxRuns(b.runs), spacing: { after: 160 } })];
    if (b.type === "rule") return [new Paragraph({ children: [], spacing: { after: 120 }, border: { bottom: { style: BorderStyle.SINGLE, size: 4, color: "999999", space: 1 } } })];
    if (b.type === "list") {
      if (b.ordered) orderedLists += 1;
      return b.items.map((item) => new Paragraph({
        children: docxRuns(item), spacing: { after: 60 },
        numbering: { reference: b.ordered ? "nummern" : "punkte", level: 0, instance: b.ordered ? orderedLists : 0 }
      }));
    }
    const columns = Math.max(...b.rows.map((r) => r.length));
    const width = Math.floor(TEXT_WIDTH / columns);
    return [
      new Table({
        columnWidths: Array<number>(columns).fill(width),
        width: { size: width * columns, type: WidthType.DXA },
        rows: b.rows.map((row, i) => new TableRow({
          children: row.map((cell) => new TableCell({
            width: { size: width, type: WidthType.DXA },
            margins: { top: 60, bottom: 60, left: 100, right: 100 },
            children: [new Paragraph({ children: docxRuns(i === 0 ? cell.map((r) => ({ ...r, bold: true })) : cell) })]
          }))
        }))
      }),
      new Paragraph({ children: [], spacing: { after: 80 } })
    ];
  });
  const heading = (size: number, before: number) => ({ run: { font: FONT, size, bold: true, color: "1F1F1F" }, paragraph: { spacing: { before, after: 80 }, keepNext: true } });
  const level = (format: (typeof LevelFormat)[keyof typeof LevelFormat], text: string) =>
    [{ level: 0, format, text, alignment: AlignmentType.LEFT, style: { paragraph: { indent: { left: 360, hanging: 260 } } } }];
  const document = new Document({
    title,
    styles: { default: { document: { run: { font: FONT, size: 22 }, paragraph: { spacing: { line: 264 } } }, heading1: heading(32, 0), heading2: heading(26, 220), heading3: heading(23, 160) } },
    numbering: { config: [{ reference: "punkte", levels: level(LevelFormat.BULLET, "•") }, { reference: "nummern", levels: level(LevelFormat.DECIMAL, "%1.") }] },
    sections: [{ properties: { page: PAGE }, children }]
  });
  return Packer.toBuffer(document);
}

const escape = (s: string) => s.replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;");

function htmlRuns(runs: Run[]): string {
  return runs.map((r) => {
    if (r.br) return "<br>";
    let html = escape(r.text);
    if (r.code) html = `<code>${html}</code>`;
    if (r.italic) html = `<em>${html}</em>`;
    if (r.bold) html = `<strong>${html}</strong>`;
    return r.link && /^(https?:|mailto:|tel:)/i.test(r.link) ? `<a href="${escape(r.link)}">${html}</a>` : html;
  }).join("");
}

export function renderHtml(blocks: Block[], title: string): string {
  const body = blocks.map((b) => {
    if (b.type === "heading") { const n = Math.min(b.level, 3); return `<h${n}>${htmlRuns(b.runs)}</h${n}>`; }
    if (b.type === "paragraph") return `<p>${htmlRuns(b.runs)}</p>`;
    if (b.type === "rule") return "<hr>";
    if (b.type === "list") { const tag = b.ordered ? "ol" : "ul"; return `<${tag}>${b.items.map((i) => `<li>${htmlRuns(i)}</li>`).join("")}</${tag}>`; }
    return `<table>${b.rows.map((row, i) => `<tr>${row.map((c) => `<${i ? "td" : "th"}>${htmlRuns(c)}</${i ? "td" : "th"}>`).join("")}</tr>`).join("")}</table>`;
  }).join("\n");
  return `<!doctype html><html lang="de"><head><meta charset="utf-8"><meta http-equiv="Content-Security-Policy" content="default-src 'none'; style-src 'unsafe-inline'"><title>${escape(title)}</title><style>
@page { size: A4; margin: 2cm 2cm 2cm 2.5cm; }
body { font: 11pt/1.2 ${FONT}, Carlito, Arial, sans-serif; color: #111; margin: 0; }
p { margin: 0 0 8pt; orphans: 2; widows: 2; }
h1 { font-size: 16pt; margin: 0 0 4pt; } h2 { font-size: 13pt; margin: 11pt 0 4pt; } h3 { font-size: 11.5pt; margin: 8pt 0 4pt; }
h1, h2, h3 { break-after: avoid; } ul, ol { margin: 0 0 8pt; padding-left: 16pt; } li { margin-bottom: 3pt; }
a { color: #0b57d0; text-decoration: none; } code { font-family: Consolas, monospace; font-size: 10pt; }
hr { border: 0; border-top: 0.5pt solid #999; margin: 8pt 0; } table { border-collapse: collapse; width: 100%; margin-bottom: 8pt; }
td, th { border: 0.5pt solid #999; padding: 3pt 5pt; text-align: left; vertical-align: top; }
</style></head><body>${body}</body></html>`;
}

export function findBrowser(): string | undefined {
  const dirs = [process.env.ProgramFiles, process.env["ProgramFiles(x86)"], process.env.LOCALAPPDATA].filter((d): d is string => Boolean(d));
  return [
    process.env.LOCAL_AGENT_BROWSER,
    ...dirs.map((d) => join(d, "Google", "Chrome", "Application", "chrome.exe")),
    ...dirs.map((d) => join(d, "Microsoft", "Edge", "Application", "msedge.exe")),
    "/usr/bin/google-chrome", "/usr/bin/chromium", "/usr/bin/chromium-browser", "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
  ].find((p): p is string => Boolean(p) && existsSync(p!));
}

/** Druckt über einen vorhandenen Chrome/Edge/Chromium; eigenes Profil, damit ein offener Browser nicht stört. */
export async function renderPdf(html: string): Promise<{ pdf: Buffer; pages: number }> {
  const browser = findBrowser();
  if (!browser) throw new Error("Kein Chrome, Edge oder Chromium gefunden. Pfad in LOCAL_AGENT_BROWSER setzen oder nur docx erzeugen.");
  const dir = await mkdtemp(join(tmpdir(), "plm-pdf-"));
  try {
    const source = join(dir, "dokument.html");
    const target = join(dir, "dokument.pdf");
    await writeFile(source, html, "utf8");
    const code = await new Promise<number | null>((done, fail) => {
      const child = spawn(browser, ["--headless=new", "--disable-gpu", "--no-first-run", `--user-data-dir=${join(dir, "profil")}`, "--no-pdf-header-footer", `--print-to-pdf=${target}`, pathToFileURL(source).href], { stdio: "ignore" });
      const timer = setTimeout(() => child.kill("SIGKILL"), 60_000);
      child.on("error", (e) => { clearTimeout(timer); fail(e); });
      child.on("close", (c) => { clearTimeout(timer); done(c); });
    });
    if (!(await stat(target).catch(() => undefined))) throw new Error(`Der Browser hat kein PDF erzeugt (Exit-Code ${code}).`);
    const pdf = await readFile(target);
    return { pdf, pages: (pdf.toString("latin1").match(/\/Type\s*\/Page(?![a-zA-Z])/g) ?? []).length };
  } finally {
    await rm(dir, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 }).catch(() => { /* Profil noch gesperrt */ });
  }
}
