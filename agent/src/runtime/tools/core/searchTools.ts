import { readdir, readFile, stat } from "node:fs/promises";
import { basename, join, relative } from "node:path";
import type { ToolDefinition, ToolInvocationContext } from "@/runtime/tools/contracts";
import { fail, globToRegExp, ok, requireString, resolvePath, runProcess, truncate } from "./util";

const SKIP_DIRS = new Set([".git", "node_modules", ".venv", "venv", "__pycache__", ".local-agent", "dist", "build", ".next", ".cache"]);
const MAX_RESULTS = 200;

let ripgrepAvailable: boolean | undefined;
async function hasRipgrep(): Promise<boolean> {
  if (ripgrepAvailable === undefined) {
    const r = await runProcess("rg", ["--version"], { timeoutMs: 5000 });
    ripgrepAvailable = r.code === 0;
  }
  return ripgrepAvailable;
}

async function* walk(root: string): AsyncGenerator<string> {
  // Auch eine einzelne Datei ist ein gültiger Suchort
  if ((await stat(root).catch(() => undefined))?.isFile()) { yield root; return; }
  let entries;
  try { entries = await readdir(root, { withFileTypes: true }); } catch { return; }
  for (const entry of entries) {
    const full = join(root, entry.name);
    if (entry.isDirectory()) {
      if (!SKIP_DIRS.has(entry.name)) yield* walk(full);
    } else if (entry.isFile()) yield full;
  }
}

function searchRoot(input: Record<string, unknown>, context: ToolInvocationContext): string {
  const p = requireString(input, "path");
  return p ? resolvePath(context.cwd, p) : context.cwd;
}

export const globTool: ToolDefinition = {
  name: "glob",
  description: "Findet Dateien per Glob-Muster (z. B. \"**/*.ts\", \"src/**/*.{py,md}\"). Ergebnis nach Änderungszeit sortiert, neueste zuerst.",
  dangerLevel: "low",
  readOnly: true,
  inputSchema: {
    type: "object",
    properties: { pattern: { type: "string" }, path: { type: "string", description: "Startverzeichnis" } },
    required: ["pattern"]
  },
  permissionTarget: (input, context) => searchRoot(input, context),
  async execute(input, context) {
    const pattern = requireString(input, "pattern");
    if (!pattern) return fail("Parameter pattern fehlt.");
    const root = searchRoot(input, context);
    const re = globToRegExp(pattern.includes("/") || pattern.startsWith("**") ? pattern : `**/${pattern}`);
    const hits: Array<{ path: string; m: number }> = [];
    for await (const file of walk(root)) {
      if (re.test(relative(root, file).split("\\").join("/"))) {
        hits.push({ path: file, m: (await stat(file)).mtimeMs });
        if (hits.length > 5000) break;
      }
    }
    hits.sort((a, b) => b.m - a.m);
    if (hits.length === 0) return ok("Keine Treffer.");
    const shown = hits.slice(0, MAX_RESULTS).map((h) => h.path);
    return ok(shown.join("\n") + (hits.length > MAX_RESULTS ? `\n[${hits.length - MAX_RESULTS} weitere]` : ""));
  }
};

export const grepTool: ToolDefinition = {
  name: "grep",
  description:
    "Durchsucht Dateiinhalte per Regex (ripgrep). output_mode: files_with_matches (Standard), content (mit -n, -A/-B/-C), count. " +
    "Filter über glob (\"*.ts\") oder type (\"py\", \"js\", …).",
  dangerLevel: "low",
  readOnly: true,
  inputSchema: {
    type: "object",
    properties: {
      pattern: { type: "string" },
      path: { type: "string" },
      glob: { type: "string" },
      type: { type: "string" },
      output_mode: { type: "string", enum: ["content", "files_with_matches", "count"] },
      "-i": { type: "boolean" },
      "-n": { type: "boolean" },
      "-A": { type: "number" },
      "-B": { type: "number" },
      "-C": { type: "number" },
      multiline: { type: "boolean" },
      head_limit: { type: "number" }
    },
    required: ["pattern"]
  },
  permissionTarget: (input, context) => searchRoot(input, context),
  async execute(input, context) {
    const pattern = requireString(input, "pattern");
    if (!pattern) return fail("Parameter pattern fehlt.");
    const root = searchRoot(input, context);
    const info = await stat(root).catch(() => undefined);
    if (!info) return fail(`Pfad nicht gefunden: ${root}`);
    const mode = (input.output_mode as string) ?? "files_with_matches";
    const head = typeof input.head_limit === "number" ? input.head_limit : MAX_RESULTS;

    if (await hasRipgrep()) {
      const args = ["--color=never", "--hidden", "--glob", "!.git"];
      if (mode === "files_with_matches") args.push("-l");
      else if (mode === "count") args.push("-c");
      else {
        if (input["-n"] !== false) args.push("-n");
        for (const flag of ["-A", "-B", "-C"] as const) {
          if (typeof input[flag] === "number") args.push(flag, String(input[flag]));
        }
      }
      if (input["-i"] === true) args.push("-i");
      if (input.multiline === true) args.push("-U", "--multiline-dotall");
      if (typeof input.glob === "string") args.push("--glob", input.glob);
      if (typeof input.type === "string") args.push("--type", input.type);
      args.push("--", pattern, root);
      const r = await runProcess("rg", args, { timeoutMs: 60_000 });
      if (r.code === 1) return ok("Keine Treffer.");
      if (r.code !== 0) return fail(r.stderr || `rg Exit-Code ${r.code}`);
      const lines = r.stdout.trimEnd().split("\n");
      return ok(truncate(lines.slice(0, head).join("\n")) + (lines.length > head ? `\n[${lines.length - head} weitere Zeilen]` : ""));
    }

    // Fallback ohne ripgrep
    let re: RegExp;
    try { re = new RegExp(pattern, input["-i"] === true ? "i" : ""); } catch (e) { return fail(`Ungültiger Regex: ${e instanceof Error ? e.message : e}`); }
    const around = (flag: "-A" | "-B") => Number(input[flag] ?? input["-C"] ?? 0) || 0;
    const globRe = typeof input.glob === "string" ? globToRegExp(`**/${input.glob}`) : undefined;
    const out: string[] = [];
    for await (const file of walk(root)) {
      if (globRe && !globRe.test((info.isFile() ? basename(file) : relative(root, file)).split("\\").join("/"))) continue;
      let text: string;
      try { text = await readFile(file, "utf8"); } catch { continue; }
      const lines = text.split("\n");
      const matches = lines.map((l, i) => (re.test(l) ? i : -1)).filter((i) => i >= 0);
      if (matches.length === 0) continue;
      if (mode === "files_with_matches") out.push(file);
      else if (mode === "count") out.push(`${file}:${matches.length}`);
      else {
        const shown = new Set(matches.flatMap((i) => Array.from({ length: around("-B") + around("-A") + 1 }, (_, k) => i - around("-B") + k)));
        for (const i of [...shown].filter((n) => n >= 0 && n < lines.length).sort((a, b) => a - b)) out.push(`${file}:${i + 1}:${lines[i].replace(/\r$/, "")}`);
      }
      if (out.length >= head) break;
    }
    return ok(out.length ? truncate(out.join("\n")) : "Keine Treffer.");
  }
};

export const lsTool: ToolDefinition = {
  name: "ls",
  description: "Listet ein Verzeichnis (Ordner mit /). Optional ignore: Glob-Muster, die ausgelassen werden.",
  dangerLevel: "low",
  readOnly: true,
  inputSchema: {
    type: "object",
    properties: { path: { type: "string" }, ignore: { type: "array", items: { type: "string" } } },
    required: []
  },
  permissionTarget: (input, context) => searchRoot(input, context),
  async execute(input, context) {
    const root = searchRoot(input, context);
    const ignore = Array.isArray(input.ignore) ? (input.ignore as string[]).map((g) => globToRegExp(g)) : [];
    let entries;
    try { entries = await readdir(root, { withFileTypes: true }); } catch { return fail(`Verzeichnis nicht lesbar: ${root}`); }
    const lines = entries
      .filter((e) => !ignore.some((re) => re.test(e.name)))
      .sort((a, b) => Number(b.isDirectory()) - Number(a.isDirectory()) || a.name.localeCompare(b.name))
      .map((e) => (e.isDirectory() ? `${e.name}/` : e.name));
    return ok(`${root}\n${lines.slice(0, 1000).join("\n") || "(leer)"}`);
  }
};
