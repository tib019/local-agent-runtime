import { readFile, stat, writeFile } from "node:fs/promises";
import { basename, extname } from "node:path";
import type { ToolDefinition } from "@/runtime/tools/contracts";
import { findPlaceholders, parseMarkdown, plainText } from "@/runtime/documents/model";
import { fail, ok, requireString, resolvePath } from "./util";

const FORMATS = ["docx", "pdf"] as const;
type Format = (typeof FORMATS)[number];

export const exportDocumentTool: ToolDefinition = {
  name: "export_document",
  description:
    "Macht aus einer Markdown- oder Textdatei ein fertiges Word-Dokument und/oder PDF (A4, einspaltig, maschinenlesbar), " +
    "z. B. für Anschreiben, Lebenslauf, Bericht. Text zuerst mit write als .md anlegen. Dafür kein eigenes Programm schreiben. " +
    "Meldet Seitenzahl und offene Platzhalter.",
  dangerLevel: "medium",
  inputSchema: {
    type: "object",
    properties: {
      file_path: { type: "string", description: "Quelldatei (.md oder .txt)" },
      formats: { type: "array", items: { type: "string", enum: [...FORMATS] }, description: "Standard: beide" },
      overwrite: { type: "boolean", description: "Vorhandene Ausgabedateien ersetzen" }
    },
    required: ["file_path"]
  },
  permissionTarget: (input, context) => (typeof input.file_path === "string" ? resolvePath(context.cwd, input.file_path) : undefined),
  async execute(input, context) {
    const raw = requireString(input, "file_path");
    if (!raw) return fail("Parameter file_path fehlt.");
    const source = resolvePath(context.cwd, raw);
    const extension = extname(source).toLowerCase();
    if (![".md", ".markdown", ".txt"].includes(extension)) return fail("Quelldatei muss .md oder .txt sein.");
    const formats = Array.isArray(input.formats) && input.formats.length ? (input.formats as string[]) : [...FORMATS];
    const unknown = formats.filter((f) => !FORMATS.includes(f as Format));
    if (unknown.length) return fail(`Unbekanntes Format: ${unknown.join(", ")}. Möglich: ${FORMATS.join(", ")}`);

    let markdown: string;
    try { markdown = await readFile(source, "utf8"); } catch { return fail(`Datei nicht gefunden: ${source}`); }
    const blocks = parseMarkdown(markdown);
    if (blocks.length === 0) return fail("Die Datei enthält keinen Text.");

    const base = source.slice(0, -extension.length);
    const targets = [...new Set(formats)].map((format) => ({ format: format as Format, path: `${base}.${format}` }));
    if (input.overwrite !== true) {
      for (const { path } of targets) {
        if (await stat(path).catch(() => undefined)) return fail(`${path} gibt es schon. Mit overwrite=true ersetzen oder die Quelldatei anders nennen.`);
      }
    }

    // Erst laden, wenn gebraucht: die docx-Bibliothek würde sonst jeden Start bremsen
    const { renderDocx, renderHtml, renderPdf } = await import("@/runtime/documents/render");
    const title = basename(base);
    const lines: string[] = [];
    const written: string[] = [];
    let failed = false;
    for (const { format, path } of targets) {
      try {
        if (format === "docx") {
          await writeFile(path, await renderDocx(blocks, title));
          lines.push(`Word: ${path}`);
        } else {
          const { pdf, pages } = await renderPdf(renderHtml(blocks, title));
          await writeFile(path, pdf);
          lines.push(`PDF: ${path} (${pages} Seite${pages === 1 ? "" : "n"})`);
        }
        written.push(path);
      } catch (error) {
        failed = true;
        lines.push(`${format} fehlgeschlagen: ${error instanceof Error ? error.message : String(error)}`);
      }
    }
    const text = plainText(blocks);
    lines.push(`Umfang: ${text.split(/\s+/).filter(Boolean).length} Wörter`);
    const open = findPlaceholders(text);
    if (open.length) lines.push(`ACHTUNG, offene Platzhalter vor dem Versenden ersetzen: ${open.join(", ")}`);
    return failed ? { ...fail(lines.join("\n")), artifacts: written } : ok(lines.join("\n"), { artifacts: written });
  }
};
