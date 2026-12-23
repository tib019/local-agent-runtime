import { mkdir, readFile, stat, writeFile } from "node:fs/promises";
import { dirname, extname } from "node:path";
import type { ToolDefinition, ToolInvocationContext } from "@/runtime/tools/contracts";
import { fail, ok, requireString, resolvePath } from "./util";

const DEFAULT_LINE_LIMIT = 2000;
const MAX_LINE_CHARS = 2000;
const BINARY_EXT = new Set([".png", ".jpg", ".jpeg", ".gif", ".webp", ".bmp", ".ico", ".pdf", ".zip", ".gz", ".tar", ".so", ".bin", ".exe", ".gguf", ".safetensors"]);

function pathTarget(input: Record<string, unknown>, context: ToolInvocationContext): string | undefined {
  const p = input.file_path ?? input.notebook_path ?? input.path;
  return typeof p === "string" ? resolvePath(context.cwd, p) : undefined;
}

/** Nur durchgehend mit CRLF geschriebene Dateien; gemischte bleiben, wie sie sind. */
function usesCrlf(text: string): boolean {
  return /\r\n/.test(text) && !/(^|[^\r])\n/.test(text);
}

const toLf = (text: string) => text.replace(/\r\n/g, "\n");
const toCrlf = (text: string) => toLf(text).replace(/\n/g, "\r\n");

async function mtime(path: string): Promise<number | undefined> {
  try { return (await stat(path)).mtimeMs; } catch { return undefined; }
}

/** Claude-Code-Regel: Bestehende Dateien erst lesen, dann ändern — und nur, wenn sie seitdem niemand verändert hat. */
async function checkFreshRead(path: string, context: ToolInvocationContext): Promise<string | undefined> {
  const current = await mtime(path);
  if (current === undefined) return undefined; // neue Datei
  const seen = context.services.readFiles.get(path);
  if (seen === undefined) return `Datei ${path} wurde in dieser Sitzung noch nicht gelesen. Erst read aufrufen.`;
  if (current > seen + 1) return `Datei ${path} wurde seit dem Lesen verändert. Erneut read aufrufen.`;
  return undefined;
}

async function markWritten(path: string, context: ToolInvocationContext): Promise<void> {
  const m = await mtime(path);
  if (m !== undefined) context.services.readFiles.set(path, m);
}

export const readTool: ToolDefinition = {
  name: "read",
  description:
    "Liest eine Datei (absoluter oder relativer Pfad, ~ erlaubt). Ausgabe mit Zeilennummern (cat -n). " +
    "Standard bis 2000 Zeilen; mit offset/limit Abschnitte lesen. Jupyter-Notebooks werden zellenweise ausgegeben.",
  dangerLevel: "low",
  readOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      file_path: { type: "string" },
      offset: { type: "number", description: "Startzeile (1-basiert)" },
      limit: { type: "number", description: "Anzahl Zeilen" }
    },
    required: ["file_path"]
  },
  permissionTarget: pathTarget,
  async execute(input, context) {
    const raw = requireString(input, "file_path");
    if (!raw) return fail("Parameter file_path fehlt.");
    const path = resolvePath(context.cwd, raw);
    let info;
    try { info = await stat(path); } catch { return fail(`Datei nicht gefunden: ${path}`); }
    if (info.isDirectory()) return fail(`${path} ist ein Verzeichnis. ls verwenden.`);
    if (BINARY_EXT.has(extname(path).toLowerCase())) {
      context.services.readFiles.set(path, info.mtimeMs);
      return ok(`Binärdatei (${extname(path)}), ${info.size} Bytes. Inhalt nicht als Text lesbar.`);
    }
    const text = await readFile(path, "utf8");
    context.services.readFiles.set(path, info.mtimeMs);

    if (extname(path) === ".ipynb") {
      try {
        const nb = JSON.parse(text) as { cells?: Array<{ id?: string; cell_type: string; source: string | string[] }> };
        const rendered = (nb.cells ?? []).map((cell, i) => {
          const src = Array.isArray(cell.source) ? cell.source.join("") : cell.source;
          return `--- Zelle ${i}${cell.id ? ` (id ${cell.id})` : ""} [${cell.cell_type}] ---\n${src}`;
        });
        return ok(rendered.join("\n\n") || "(leeres Notebook)");
      } catch { /* als Text weiter */ }
    }

    if (text.length === 0) return ok("(Datei ist leer)");
    const lines = text.split(/\r?\n/);
    const offset = Math.max(1, typeof input.offset === "number" ? Math.floor(input.offset) : 1);
    const limit = typeof input.limit === "number" ? Math.floor(input.limit) : DEFAULT_LINE_LIMIT;
    const slice = lines.slice(offset - 1, offset - 1 + limit);
    const width = String(offset + slice.length).length;
    const body = slice
      .map((line, i) => {
        const clipped = line.length > MAX_LINE_CHARS ? `${line.slice(0, MAX_LINE_CHARS)}…` : line;
        return `${String(offset + i).padStart(width)}\t${clipped}`;
      })
      .join("\n");
    const rest = lines.length - (offset - 1 + slice.length);
    return ok(rest > 0 ? `${body}\n\n[${rest} weitere Zeilen, mit offset/limit weiterlesen]` : body, { artifacts: [path] });
  }
};

export const writeTool: ToolDefinition = {
  name: "write",
  description: "Schreibt eine Datei komplett (legt Verzeichnisse an). Bestehende Dateien müssen vorher mit read gelesen sein. Für Änderungen edit bevorzugen.",
  dangerLevel: "medium",
  inputSchema: {
    type: "object",
    properties: { file_path: { type: "string" }, content: { type: "string" } },
    required: ["file_path", "content"]
  },
  permissionTarget: pathTarget,
  async execute(input, context) {
    const raw = requireString(input, "file_path");
    if (!raw || typeof input.content !== "string") return fail("Parameter file_path und content sind Pflicht.");
    const path = resolvePath(context.cwd, raw);
    const stale = await checkFreshRead(path, context);
    if (stale) return fail(stale);
    await mkdir(dirname(path), { recursive: true });
    // Bestehende Zeilenenden behalten: das Modell schreibt immer LF, Git legt unter Windows oft CRLF ab
    const previous = await readFile(path, "utf8").catch(() => "");
    await writeFile(path, usesCrlf(previous) ? toCrlf(input.content) : input.content, "utf8");
    await markWritten(path, context);
    return ok(`Geschrieben: ${path} (${input.content.split("\n").length} Zeilen)`, { artifacts: [path] });
  }
};

interface EditSpec { old_string: string; new_string: string; replace_all?: boolean }

function applyEdit(text: string, edit: EditSpec, label: string): { text?: string; error?: string } {
  if (edit.old_string === edit.new_string) return { error: `${label}: old_string und new_string sind gleich.` };
  if (edit.old_string === "") return { error: `${label}: old_string ist leer. Für neue Dateien write verwenden.` };
  const count = text.split(edit.old_string).length - 1;
  if (count === 0) return { error: `${label}: old_string nicht gefunden. Exakt mit Einrückung kopieren.` };
  if (count > 1 && !edit.replace_all) {
    return { error: `${label}: old_string kommt ${count}-mal vor. Mehr Kontext angeben oder replace_all=true.` };
  }
  return { text: edit.replace_all ? text.split(edit.old_string).join(edit.new_string) : text.replace(edit.old_string, () => edit.new_string) };
}

async function editFile(path: string, edits: EditSpec[], context: ToolInvocationContext) {
  const stale = await checkFreshRead(path, context);
  if (stale) return fail(stale);
  let text: string;
  try { text = await readFile(path, "utf8"); } catch { return fail(`Datei nicht gefunden: ${path}`); }
  const crlf = usesCrlf(text);
  if (crlf) text = toLf(text);
  for (let i = 0; i < edits.length; i += 1) {
    const edit = crlf ? { ...edits[i], old_string: toLf(edits[i].old_string), new_string: toLf(edits[i].new_string) } : edits[i];
    const result = applyEdit(text, edit, edits.length > 1 ? `Edit ${i + 1}` : "Edit");
    if (result.error) return fail(`${result.error} Keine Änderung geschrieben.`);
    text = result.text!;
  }
  await writeFile(path, crlf ? toCrlf(text) : text, "utf8");
  await markWritten(path, context);
  return ok(`Geändert: ${path} (${edits.length} Ersetzung${edits.length === 1 ? "" : "en"})`, { artifacts: [path] });
}

export const editTool: ToolDefinition = {
  name: "edit",
  description:
    "Ersetzt exakt old_string durch new_string in einer Datei. old_string muss eindeutig sein (sonst replace_all=true). " +
    "Datei vorher mit read lesen. Einrückung exakt übernehmen, ohne die Zeilennummern-Präfixe von read.",
  dangerLevel: "medium",
  inputSchema: {
    type: "object",
    properties: {
      file_path: { type: "string" },
      old_string: { type: "string" },
      new_string: { type: "string" },
      replace_all: { type: "boolean" }
    },
    required: ["file_path", "old_string", "new_string"]
  },
  permissionTarget: pathTarget,
  async execute(input, context) {
    const raw = requireString(input, "file_path");
    if (!raw || typeof input.old_string !== "string" || typeof input.new_string !== "string") {
      return fail("Parameter file_path, old_string, new_string sind Pflicht.");
    }
    return editFile(resolvePath(context.cwd, raw), [{
      old_string: input.old_string, new_string: input.new_string, replace_all: input.replace_all === true
    }], context);
  }
};

export const multiEditTool: ToolDefinition = {
  name: "multi_edit",
  description: "Mehrere edit-Ersetzungen in einer Datei, nacheinander und atomar: schlägt eine fehl, wird nichts geschrieben.",
  dangerLevel: "medium",
  inputSchema: {
    type: "object",
    properties: {
      file_path: { type: "string" },
      edits: {
        type: "array",
        items: {
          type: "object",
          properties: { old_string: { type: "string" }, new_string: { type: "string" }, replace_all: { type: "boolean" } },
          required: ["old_string", "new_string"]
        }
      }
    },
    required: ["file_path", "edits"]
  },
  permissionTarget: pathTarget,
  async execute(input, context) {
    const raw = requireString(input, "file_path");
    if (!raw || !Array.isArray(input.edits) || input.edits.length === 0) return fail("Parameter file_path und edits sind Pflicht.");
    return editFile(resolvePath(context.cwd, raw), input.edits as EditSpec[], context);
  }
};

export const notebookEditTool: ToolDefinition = {
  name: "notebook_edit",
  description: "Bearbeitet eine Zelle eines Jupyter-Notebooks: replace (Standard), insert (nach cell_number bzw. am Anfang) oder delete.",
  dangerLevel: "medium",
  inputSchema: {
    type: "object",
    properties: {
      notebook_path: { type: "string" },
      cell_id: { type: "string" },
      cell_number: { type: "number", description: "0-basierter Index, falls keine cell_id" },
      new_source: { type: "string" },
      cell_type: { type: "string", enum: ["code", "markdown"] },
      edit_mode: { type: "string", enum: ["replace", "insert", "delete"] }
    },
    required: ["notebook_path"]
  },
  permissionTarget: pathTarget,
  async execute(input, context) {
    const raw = requireString(input, "notebook_path");
    if (!raw) return fail("Parameter notebook_path fehlt.");
    const path = resolvePath(context.cwd, raw);
    const stale = await checkFreshRead(path, context);
    if (stale) return fail(stale);
    type Cell = { id?: string; cell_type: string; source: string | string[]; metadata?: object; outputs?: unknown[]; execution_count?: number | null };
    let nb: { cells: Cell[] };
    try { nb = JSON.parse(await readFile(path, "utf8")); } catch { return fail(`Kein gültiges Notebook: ${path}`); }
    const mode = (input.edit_mode as string) ?? "replace";
    let index = typeof input.cell_id === "string"
      ? nb.cells.findIndex((c) => c.id === input.cell_id)
      : typeof input.cell_number === "number" ? input.cell_number : -1;
    const source = typeof input.new_source === "string" ? input.new_source : "";
    const cellType = (input.cell_type as string) ?? "code";

    if (mode === "insert") {
      const cell: Cell = { id: crypto.randomUUID().slice(0, 8), cell_type: cellType, source, metadata: {} };
      if (cellType === "code") { cell.outputs = []; cell.execution_count = null; }
      nb.cells.splice(index + 1, 0, cell);
    } else {
      if (index < 0 || index >= nb.cells.length) return fail("Zelle nicht gefunden.");
      if (mode === "delete") nb.cells.splice(index, 1);
      else {
        nb.cells[index].source = source;
        if (input.cell_type) nb.cells[index].cell_type = cellType;
      }
    }
    await writeFile(path, `${JSON.stringify(nb, null, 1)}\n`, "utf8");
    await markWritten(path, context);
    index = Math.max(index, 0);
    return ok(`Notebook ${path}: ${mode} bei Zelle ${mode === "insert" ? index + 1 : index}.`);
  }
};
