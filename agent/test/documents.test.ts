import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import JSZip from "jszip";
import { findPlaceholders, parseMarkdown, plainText } from "@/runtime/documents/model";
import { findBrowser, renderHtml } from "@/runtime/documents/render";
import { discoverSkills } from "@/runtime/skills";
import { exportDocumentTool } from "@/runtime/tools";
import { ctx, tempDir } from "./helpers";

const LETTER = `Erika Muster\nBeispielweg 1\n20095 Hamburg\n\n**Bewerbung als Entwickler**\n\nSehr geehrte Frau Muster,\n
dieser Absatz ist im Markdown von Hand umbrochen und muss im Dokument als ein
durchgehender Absatz mit Umlauten wie äöüß erscheinen, sonst sieht er zerrissen aus.

- Python\n- Docker & Tests\n\nMit freundlichen Grüßen\nMax Beispiel\n`;

async function docxText(path: string) {
  return (await JSZip.loadAsync(await Bun.file(path).arrayBuffer())).file("word/document.xml")!.async("string");
}

describe("Markdown → Blöcke", () => {
  test("Adresszeilen bleiben getrennt, Fließtext wird zusammengezogen", () => {
    const text = plainText(parseMarkdown(LETTER));
    expect(text).toContain("Erika Muster\nBeispielweg 1\n20095 Hamburg");
    expect(text).toContain("als ein durchgehender Absatz");
    expect(text).toContain("Mit freundlichen Grüßen\nMax Beispiel");
  });
  test("HTML wird Text, nie ausgeführt", () => {
    const html = renderHtml(parseMarkdown("Hallo <script>alert(1)</script> [x](javascript:alert(1))\n\n<img src=x onerror=y>"), "t");
    expect(html).not.toContain("<script>");
    expect(html).not.toContain("<img");
    expect(html).not.toContain("href=\"javascript");
  });
  test("offene Platzhalter, aber keine Links", () => {
    expect(findPlaceholders("Frist <aus dem Vertrag>, [Datum], TODO, <https://x.de>, <a@b.de>")).toEqual(["<aus dem Vertrag>", "[Datum]", "TODO"]);
  });
});

describe("export_document", () => {
  test("Word-Datei enthält den Text und warnt vor Platzhaltern", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "brief.md"), `${LETTER}\nKündigungsfrist: <aus dem Vertrag>\n`);
    const r = await exportDocumentTool.execute({ file_path: "brief.md", formats: ["docx"] }, ctx(dir));
    expect(r.status).toBe("completed");
    expect(r.content).toContain("offene Platzhalter");
    const xml = await docxText(join(dir, "brief.docx"));
    expect(xml).toContain("Docker &amp; Tests");
    expect(xml).toContain("äöüß");
    expect(xml).toContain("&lt;aus dem Vertrag&gt;");
  });
  test("Negativ: überschreibt nur auf Wunsch, lehnt falsche Eingaben ab", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "a.md"), "Text");
    await writeFile(join(dir, "a.docx"), "von Hand bearbeitet");
    expect((await exportDocumentTool.execute({ file_path: "a.md", formats: ["docx"] }, ctx(dir))).status).toBe("failed");
    expect(await Bun.file(join(dir, "a.docx")).text()).toBe("von Hand bearbeitet");
    expect((await exportDocumentTool.execute({ file_path: "a.md", formats: ["docx"], overwrite: true }, ctx(dir))).status).toBe("completed");
    expect((await exportDocumentTool.execute({ file_path: "a.docx" }, ctx(dir))).status).toBe("failed");
    expect((await exportDocumentTool.execute({ file_path: "a.md", formats: ["exe"] }, ctx(dir))).status).toBe("failed");
  });
  test.if(Boolean(findBrowser()))("PDF über den Browser, mit Seitenzahl", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "kurz.md"), LETTER);
    const r = await exportDocumentTool.execute({ file_path: "kurz.md", formats: ["pdf"] }, ctx(dir));
    expect(r.content).toContain("(1 Seite)");
    expect((await Bun.file(join(dir, "kurz.pdf")).text()).startsWith("%PDF-")).toBe(true);
    await writeFile(join(dir, "lang.md"), Array(120).fill("Ein Absatz mit etwas Text.").join("\n\n"));
    expect((await exportDocumentTool.execute({ file_path: "lang.md", formats: ["pdf"] }, ctx(dir))).content).toMatch(/\([2-9] Seiten\)/);
  }, 60_000);
});

test("einzelner Skill-Ordner über skillDirs", async () => {
  const dir = join(await tempDir(), "pdf");
  await mkdir(dir);
  await writeFile(join(dir, "SKILL.md"), "---\nname: pdf\ndescription: d\n---\nx");
  expect((await discoverSkills([{ dir, source: "x" }])).map((s) => s.name)).toEqual(["pdf"]);
});
