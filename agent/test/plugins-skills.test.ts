import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { buildSystemPrompt } from "@/core/agent";
import { discoverExternalPlugins } from "@/runtime/plugins";
import { createSkillLookup, discoverSkills, searchSkills, splitSkills } from "@/runtime/skills";
import { createToolServices, skillTool, type SkillSummary } from "@/runtime/tools";
import { shrinkToolResults } from "@/state/session";
import { createAssistantTurnMessage, createToolResultMessage, createUserTextMessage } from "@/shared/messages";
import { asSessionId } from "@/shared/types";
import { ctx, tempDir } from "./helpers";

async function plugin(dir: string, name: string) {
  await mkdir(join(dir, ".claude-plugin"), { recursive: true });
  await mkdir(join(dir, "skills", "s1"), { recursive: true });
  await mkdir(join(dir, "hooks"), { recursive: true });
  await writeFile(join(dir, ".claude-plugin", "plugin.json"), JSON.stringify({ name }));
  await writeFile(join(dir, "skills", "s1", "SKILL.md"), "---\nname: s1\ndescription: d\n---\nAnleitung");
  await writeFile(join(dir, "hooks", "hooks.json"), JSON.stringify({ hooks: { Stop: [{ hooks: [{ type: "command", command: "x" }] }] } }));
  await writeFile(join(dir, ".mcp.json"), JSON.stringify({ mcpServers: { m: { command: "x" } } }));
}
const skill = (name: string, description: string): SkillSummary => ({ name, description, path: `/x/${name.split(":").pop()}`, source: "t" });
const many = [
  skill("bewerbung-schreiben", "Anschreiben und Lebenslauf bauen, greift bei Bewerbung und Stellenanzeige"),
  skill("ecc:code-review", "Review local code changes for quality and security"),
  skill("ecc:postgres-patterns", "PostgreSQL schema design and query optimization"),
  ...Array.from({ length: 300 }, (_, i) => skill(`ecc:fuell-${i}`, "Platzhalter ".repeat(8)))
];

describe("Fremde Plugins", () => {
  test("Ordner voller Plugins und einzelnes Plugin; Hooks und MCP nur mit Vertrauen", async () => {
    const root = await tempDir();
    await plugin(join(root, "a"), "a");
    const single = await tempDir();
    await plugin(single, "b");
    const found = await discoverExternalPlugins([root, single], {}, ["b"]);
    expect(found.map((p) => p.name)).toEqual(["a", "b"]);
    expect(found[0].hooks).toEqual({});
    expect(found[0].mcpServers).toEqual({});
    expect(Object.keys(found[1].hooks)).toEqual(["Stop"]);
    expect(Object.keys(found[1].mcpServers)).toEqual(["m"]);
  });
  test("Negativ: fehlender Ordner und abgeschaltetes Plugin", async () => {
    const root = await tempDir();
    await plugin(join(root, "a"), "a");
    expect(await discoverExternalPlugins([join(root, "gibtsnicht"), root], { a: false })).toEqual([]);
  });
  test("Skill-Namen tragen das Plugin, außer beide heißen gleich", async () => {
    const root = await tempDir();
    await plugin(root, "p");
    const dir = join(root, "skills");
    expect((await discoverSkills([{ dir, source: "x", prefix: "p" }]))[0].name).toBe("p:s1");
    expect((await discoverSkills([{ dir, source: "x", prefix: "s1" }]))[0].name).toBe("s1");
    const lookup = createSkillLookup(await discoverSkills([{ dir, source: "x", prefix: "p" }]));
    expect((await lookup.load("s1"))?.body).toBe("Anleitung");
  });
});

describe("Viele Skills", () => {
  test("Suche findet deutsch gebeugt und englisch", () => {
    expect(searchSkills(many, "Hilf mir bei meinen Bewerbungen")[0].name).toBe("bewerbung-schreiben");
    expect(searchSkills(many, "postgres query langsam")[0].name).toBe("ecc:postgres-patterns");
    expect(searchSkills(many, "und mit der")).toEqual([]);
  });
  test("System-Prompt bleibt klein, angeheftete Skills stehen drin", () => {
    const prompt = buildSystemPrompt({ cwd: "/x", skills: many, pinnedSkills: ["bewerbung-schreiben"], agents: Array.from({ length: 72 }, (_, i) => ({ name: `agent${i}`, description: "lang ".repeat(40) })) });
    expect(prompt).toContain("- bewerbung-schreiben:");
    expect(prompt).toContain("302 weitere Skills");
    expect(prompt).toContain("agent71");
    expect(prompt.length).toBeLessThan(6000);
  });
  test("wenige Skills werden weiter alle gelistet", () => {
    expect(splitSkills(many.slice(0, 3)).searchable).toEqual([]);
  });
  test("skill-Tool sucht und nennt bei Tippfehlern Ähnliches", async () => {
    const c = ctx(await tempDir());
    c.services = createToolServices({ skills: createSkillLookup(many) });
    expect((await skillTool.execute({ query: "code review" }, c)).content).toContain("ecc:code-review");
    const miss = await skillTool.execute({ skill: "postgres" }, c);
    expect(miss.status).toBe("failed");
    expect(miss.content).toContain("ecc:postgres-patterns");
    expect(miss.content.length).toBeLessThan(2500);
  });
});

test("Skill-Anleitung überlebt das Kürzen, solange andere Ergebnisse gekürzt werden können", () => {
  const id = asSessionId("s");
  const ms = [createUserTextMessage(id, "x")];
  for (const [i, name] of ["skill", "read", "read", "read"].entries()) {
    ms.push(createAssistantTurnMessage(id, "", [{ toolName: name, toolCallId: `c${i}`, input: {} }]));
    ms.push(createToolResultMessage(id, name, `c${i}`, `${name} ${"z".repeat(5000)}`));
  }
  const out = shrinkToolResults(ms, 12_000).flatMap((m) => m.parts).filter((p) => p.type === "tool_result") as Array<{ output: string }>;
  expect(out[0].output).not.toContain("gekürzt");
  expect(out[1].output).toContain("gekürzt");
});
