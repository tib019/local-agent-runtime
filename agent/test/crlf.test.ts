import { describe, expect, test } from "bun:test";
import { readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { editTool, multiEditTool, readTool, writeTool } from "@/runtime/tools";
import { ctx, tempDir } from "./helpers";

describe("Dateien mit Windows-Zeilenenden", () => {
  test("mehrzeilige Änderung greift, Zeilenenden bleiben CRLF", async () => {
    const dir = await tempDir();
    const file = join(dir, "a.ts");
    await writeFile(file, "eins\r\nzwei\r\ndrei\r\nvier\r\n");
    const c = ctx(dir);
    expect((await readTool.execute({ file_path: "a.ts" }, c)).content).not.toContain("\r");
    expect((await editTool.execute({ file_path: "a.ts", old_string: "zwei\ndrei", new_string: "2\n2b\n3" }, c)).status).toBe("completed");
    expect((await multiEditTool.execute({ file_path: "a.ts", edits: [{ old_string: "eins\n2", new_string: "1\n2" }, { old_string: "3\nvier", new_string: "3\n4" }] }, c)).status).toBe("completed");
    expect(await readFile(file, "utf8")).toBe("1\r\n2\r\n2b\r\n3\r\n4\r\n");
  });
  test("write behält die Zeilenenden einer bestehenden Datei", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "a.ts"), "a\r\nb\r\n");
    const c = ctx(dir);
    await readTool.execute({ file_path: "a.ts" }, c);
    await writeTool.execute({ file_path: "a.ts", content: "x\ny\n" }, c);
    expect(await readFile(join(dir, "a.ts"), "utf8")).toBe("x\r\ny\r\n");
  });
  test("Negativ: LF-Dateien bleiben LF, gemischte Dateien werden nicht umgeschrieben", async () => {
    const dir = await tempDir();
    const c = ctx(dir);
    await writeFile(join(dir, "lf.ts"), "a\nb\n");
    await readTool.execute({ file_path: "lf.ts" }, c);
    await editTool.execute({ file_path: "lf.ts", old_string: "a\nb", new_string: "a\nc" }, c);
    expect(await readFile(join(dir, "lf.ts"), "utf8")).toBe("a\nc\n");
    await writeFile(join(dir, "mix.ts"), "a\r\nb\nc\n");
    await readTool.execute({ file_path: "mix.ts" }, c);
    await editTool.execute({ file_path: "mix.ts", old_string: "b\nc", new_string: "b\nd" }, c);
    expect(await readFile(join(dir, "mix.ts"), "utf8")).toBe("a\r\nb\nd\n");
  });
});
