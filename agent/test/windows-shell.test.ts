import { describe, expect, test } from "bun:test";
import { writeFile } from "node:fs/promises";
import { join } from "node:path";
import { bashTool } from "@/runtime/tools";
import { ctx, tempDir } from "./helpers";

describe.if(process.platform === "win32")("bash-Tool unter Windows", () => {
  test("Objekt-Ausgaben kommen an", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "sichtbar.txt"), "x");
    const r = await bashTool.execute({ command: "Get-ChildItem" }, ctx(dir));
    expect(r.content).toContain("sichtbar.txt");
  });
  test("Umlaute bleiben lesbar, Kommentar am Ende stört nicht", async () => {
    const r = await bashTool.execute({ command: "Write-Output 'äöü ß' # Kommentar" }, ctx(await tempDir()));
    expect(r.content).toBe("äöü ß");
  });
  test("Exit-Code eines Programms bleibt erhalten", async () => {
    const r = await bashTool.execute({ command: "cmd /c \"echo kaputt& exit 4\"" }, ctx(await tempDir()));
    expect(r.status).toBe("failed");
    expect(r.content).toContain("kaputt");
    expect(r.content).toContain("Exit-Code 4");
  });
  test("Timeout beendet auch Kindprozesse", async () => {
    const dir = await tempDir();
    const script = "setTimeout(() => require('fs').writeFileSync('lebt.txt', 'x'), 4000)";
    await writeFile(join(dir, "kind.js"), script);
    const r = await bashTool.execute({ command: "node kind.js", timeout: 1500 }, ctx(dir));
    expect(r.content).toContain("Abbruch");
    await Bun.sleep(4000);
    expect(await Bun.file(join(dir, "lebt.txt")).exists()).toBe(false);
  }, 15_000);
});
