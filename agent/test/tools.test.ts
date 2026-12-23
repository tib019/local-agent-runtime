import { describe, expect, test } from "bun:test";
import { mkdir, readFile, utimes, writeFile } from "node:fs/promises";
import { join } from "node:path";
import {
  bashOutputTool, bashTool, editTool, globTool, grepTool, killShellTool, lsTool,
  multiEditTool, notebookEditTool, readTool, todoWriteTool, writeTool, globToRegExp
} from "@/runtime/tools";
import { ctx, tempDir } from "./helpers";

describe("read / write / edit", () => {
  test("read nummeriert Zeilen und respektiert offset/limit", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "a.txt"), "eins\nzwei\ndrei\nvier");
    const r = await readTool.execute({ file_path: "a.txt", offset: 2, limit: 2 }, ctx(dir));
    expect(r.content).toContain("2\tzwei");
    expect(r.content).toContain("3\tdrei");
    expect(r.content).not.toContain("eins");
  });

  test("write auf bestehende Datei ohne vorheriges read wird abgelehnt", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "a.txt"), "alt");
    const r = await writeTool.execute({ file_path: "a.txt", content: "neu" }, ctx(dir));
    expect(r.status).toBe("failed");
    expect(await readFile(join(dir, "a.txt"), "utf8")).toBe("alt");
  });

  test("write legt neue Datei samt Verzeichnissen an (Negativtest: kein read nötig)", async () => {
    const dir = await tempDir();
    const r = await writeTool.execute({ file_path: "x/y/neu.txt", content: "hallo" }, ctx(dir));
    expect(r.status).toBe("completed");
    expect(await readFile(join(dir, "x/y/neu.txt"), "utf8")).toBe("hallo");
  });

  test("edit verlangt eindeutigen old_string, replace_all ersetzt alle", async () => {
    const dir = await tempDir();
    const c = ctx(dir);
    await writeFile(join(dir, "f.ts"), "a = 1\na = 1\n");
    await readTool.execute({ file_path: "f.ts" }, c);
    const ambiguous = await editTool.execute({ file_path: "f.ts", old_string: "a = 1", new_string: "a = 2" }, c);
    expect(ambiguous.status).toBe("failed");
    const all = await editTool.execute({ file_path: "f.ts", old_string: "a = 1", new_string: "a = 2", replace_all: true }, c);
    expect(all.status).toBe("completed");
    expect(await readFile(join(dir, "f.ts"), "utf8")).toBe("a = 2\na = 2\n");
  });

  test("edit erkennt Änderung von außen seit dem Lesen", async () => {
    const dir = await tempDir();
    const c = ctx(dir);
    const file = join(dir, "f.txt");
    await writeFile(file, "x");
    await readTool.execute({ file_path: file }, c);
    await writeFile(file, "y");
    const later = new Date(Date.now() + 5000);
    await utimes(file, later, later);
    const r = await editTool.execute({ file_path: file, old_string: "y", new_string: "z" }, c);
    expect(r.status).toBe("failed");
    expect(r.content).toContain("verändert");
  });

  test("multi_edit ist atomar", async () => {
    const dir = await tempDir();
    const c = ctx(dir);
    await writeFile(join(dir, "m.txt"), "foo bar");
    await readTool.execute({ file_path: "m.txt" }, c);
    const bad = await multiEditTool.execute({ file_path: "m.txt", edits: [
      { old_string: "foo", new_string: "FOO" }, { old_string: "fehlt", new_string: "x" }
    ] }, c);
    expect(bad.status).toBe("failed");
    expect(await readFile(join(dir, "m.txt"), "utf8")).toBe("foo bar");
    const good = await multiEditTool.execute({ file_path: "m.txt", edits: [
      { old_string: "foo", new_string: "FOO" }, { old_string: "bar", new_string: "BAR" }
    ] }, c);
    expect(good.status).toBe("completed");
    expect(await readFile(join(dir, "m.txt"), "utf8")).toBe("FOO BAR");
  });

  test("notebook_edit ersetzt und fügt Zellen ein", async () => {
    const dir = await tempDir();
    const c = ctx(dir);
    const nb = { cells: [{ id: "c1", cell_type: "code", source: "print(1)", metadata: {}, outputs: [] }], metadata: {}, nbformat: 4, nbformat_minor: 5 };
    await writeFile(join(dir, "n.ipynb"), JSON.stringify(nb));
    await readTool.execute({ file_path: "n.ipynb" }, c);
    await notebookEditTool.execute({ notebook_path: "n.ipynb", cell_id: "c1", new_source: "print(2)" }, c);
    await notebookEditTool.execute({ notebook_path: "n.ipynb", cell_number: 0, new_source: "# Titel", cell_type: "markdown", edit_mode: "insert" }, c);
    const out = JSON.parse(await readFile(join(dir, "n.ipynb"), "utf8"));
    expect(out.cells[0].source).toBe("print(2)");
    expect(out.cells[1].cell_type).toBe("markdown");
  });
});

describe("glob / grep / ls", () => {
  test("glob findet rekursiv und lässt node_modules aus", async () => {
    const dir = await tempDir();
    await mkdir(join(dir, "src/deep"), { recursive: true });
    await mkdir(join(dir, "node_modules/x"), { recursive: true });
    await writeFile(join(dir, "src/deep/a.ts"), "");
    await writeFile(join(dir, "node_modules/x/b.ts"), "");
    const r = await globTool.execute({ pattern: "**/*.ts" }, ctx(dir));
    expect(r.content).toContain("a.ts");
    expect(r.content).not.toContain("b.ts");
  });

  test("globToRegExp", () => {
    expect(globToRegExp("src/**/*.{ts,tsx}").test("src/a/b/c.tsx")).toBe(true);
    expect(globToRegExp("src/**/*.ts").test("src/c.ts")).toBe(true);
    expect(globToRegExp("*.ts").test("a/b.ts")).toBe(false);
  });

  test("grep content-Modus mit Zeilennummer", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "a.py"), "x = 1\ndef foo():\n  pass\n");
    const r = await grepTool.execute({ pattern: "def \\w+", output_mode: "content" }, ctx(dir));
    expect(r.content).toMatch(/2:def foo/);
    const none = await grepTool.execute({ pattern: "gibtsnicht" }, ctx(dir));
    expect(none.content).toBe("Keine Treffer.");
  });

  test("ls zeigt Ordner mit /", async () => {
    const dir = await tempDir();
    await mkdir(join(dir, "sub"));
    await writeFile(join(dir, "f"), "");
    const r = await lsTool.execute({}, ctx(dir));
    expect(r.content).toContain("sub/");
    expect(r.content).toContain("\nf");
  });
});

describe("bash", () => {
  test("Arbeitsverzeichnis bleibt zwischen Aufrufen erhalten", async () => {
    const dir = await tempDir();
    await mkdir(join(dir, "inner"));
    const c = ctx(dir);
    await bashTool.execute({ command: "cd inner" }, c);
    const r = await bashTool.execute({ command: "pwd" }, c);
    expect(r.content.trim().endsWith("inner")).toBe(true);
  });

  test("Exit-Code ≠ 0 → failed mit Ausgabe", async () => {
    const r = await bashTool.execute({ command: "echo kaputt; exit 3" }, ctx(await tempDir()));
    expect(r.status).toBe("failed");
    expect(r.content).toContain("kaputt");
    expect(r.content).toContain("Exit-Code 3");
  });

  test("Timeout bricht ab", async () => {
    const r = await bashTool.execute({ command: "sleep 5", timeout: 300 }, ctx(await tempDir()));
    expect(r.status).toBe("failed");
    expect(r.content).toContain("Abbruch");
  });

  test("Hintergrund-Shell: starten, Ausgabe lesen, beenden", async () => {
    const c = ctx(await tempDir());
    const start = await bashTool.execute({ command: "echo start; sleep 60", run_in_background: true }, c);
    const id = (start.structuredData as { bash_id: string }).bash_id;
    // Auf die Ausgabe warten, nicht auf die Uhr: unter Last braucht PowerShell länger zum Starten
    let out = await bashOutputTool.execute({ bash_id: id }, c);
    for (const end = Date.now() + 15_000; !out.content.includes("start") && Date.now() < end; ) {
      await Bun.sleep(50);
      out = await bashOutputTool.execute({ bash_id: id }, c);
    }
    expect(out.content).toContain("start");
    expect(out.content).toContain("läuft");
    const kill = await killShellTool.execute({ shell_id: id }, c);
    expect(kill.status).toBe("completed");
  }, 20_000);
});

test("todo_write ersetzt die Liste", async () => {
  const c = ctx(await tempDir());
  await todoWriteTool.execute({ todos: [{ content: "A", status: "in_progress" }, { content: "B", status: "pending" }] }, c);
  expect(c.services.todos).toHaveLength(2);
  expect(c.services.todos[0].status).toBe("in_progress");
});
