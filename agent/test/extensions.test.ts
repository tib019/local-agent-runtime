import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { createSkillLookup, discoverMarkdownDefinitions, discoverSkills } from "@/runtime/skills";
import { discoverPlugins } from "@/runtime/plugins";
import { HookEngine } from "@/runtime/hooks";
import { McpClient } from "@/runtime/mcp";
import { parseFrontmatter } from "@/shared/frontmatter";
import { tempDir } from "./helpers";

describe("Skills", () => {
  test("SKILL.md mit Frontmatter, Projekt überschreibt Nutzer", async () => {
    const user = await tempDir();
    const project = await tempDir();
    for (const [root, text] of [[user, "Nutzer"], [project, "Projekt"]] as const) {
      await mkdir(join(root, "deploy"), { recursive: true });
      await writeFile(join(root, "deploy", "SKILL.md"), `---\nname: deploy\ndescription: ${text}-Deploy\n---\n# ${text}\nSchritte`);
    }
    const skills = await discoverSkills([{ dir: user, source: "user" }, { dir: project, source: "project" }]);
    expect(skills).toHaveLength(1);
    expect(skills[0].description).toBe("Projekt-Deploy");
    const loaded = await createSkillLookup(skills).load("deploy");
    expect(loaded?.body).toContain("# Projekt");
  });

  test("Frontmatter mit Block-String", () => {
    const { data } = parseFrontmatter("---\nname: x\ndescription: >\n  zwei\n  Zeilen\n---\nBody");
    expect(data.description).toBe("zwei Zeilen");
  });
});

describe("Plugins", () => {
  test("plugin.json mit Skills, Hooks (${CLAUDE_PLUGIN_ROOT}) und Agents", async () => {
    const dir = await tempDir();
    const root = join(dir, "mein-plugin");
    await mkdir(join(root, ".claude-plugin"), { recursive: true });
    await mkdir(join(root, "skills", "s1"), { recursive: true });
    await mkdir(join(root, "hooks"), { recursive: true });
    await mkdir(join(root, "agents"), { recursive: true });
    await writeFile(join(root, ".claude-plugin", "plugin.json"), JSON.stringify({ name: "mein-plugin", version: "1.0.0" }));
    await writeFile(join(root, "skills", "s1", "SKILL.md"), "---\nname: s1\ndescription: d\n---\nx");
    await writeFile(join(root, "agents", "reviewer.md"), "---\nname: reviewer\ndescription: prüft Code\ntools: Read, Grep\n---\nDu prüfst.");
    await writeFile(join(root, "hooks", "hooks.json"), JSON.stringify({
      hooks: { PreToolUse: [{ matcher: "bash", hooks: [{ type: "command", command: "echo \"$CLAUDE_PLUGIN_ROOT\" > ${CLAUDE_PLUGIN_ROOT}/ran" }] }] }
    }));
    const [plugin] = await discoverPlugins([dir]);
    expect(plugin.name).toBe("mein-plugin");
    expect((await discoverSkills([{ dir: plugin.skillsDir, source: "plugin" }]))[0].name).toBe("s1");
    const agents = await discoverMarkdownDefinitions([{ dir: plugin.agentsDir, source: "plugin" }]);
    expect(agents[0].data.tools).toBe("Read, Grep");

    const hooks = new HookEngine();
    for (const [e, m] of Object.entries(plugin.hooks)) hooks.add(e as never, m!);
    await hooks.run("PreToolUse", { session_id: "s", cwd: dir, tool_name: "bash", tool_input: {} }, "bash");
    expect((await Bun.file(join(root, "ran")).text()).trim()).toBe(root);
  });

  test("Negativ: abgeschaltetes Plugin wird nicht geladen", async () => {
    const dir = await tempDir();
    await mkdir(join(dir, "p", ".claude-plugin"), { recursive: true });
    await writeFile(join(dir, "p", ".claude-plugin", "plugin.json"), JSON.stringify({ name: "p" }));
    expect(await discoverPlugins([dir], { p: false })).toHaveLength(0);
  });
});

describe("MCP (stdio)", () => {
  test("initialize, tools/list, tools/call gegen einen Minimal-Server", async () => {
    const dir = await tempDir();
    const server = join(dir, "server.mjs");
    await writeFile(server, `
import { createInterface } from "node:readline";
const rl = createInterface({ input: process.stdin });
const send = (m) => process.stdout.write(JSON.stringify(m) + "\\n");
rl.on("line", (line) => {
  const msg = JSON.parse(line);
  if (msg.method === "initialize") send({ jsonrpc: "2.0", id: msg.id, result: { protocolVersion: "2025-06-18", capabilities: { tools: {} }, serverInfo: { name: "t", version: "1" } } });
  else if (msg.method === "tools/list") send({ jsonrpc: "2.0", id: msg.id, result: { tools: [{ name: "echo", description: "Echo", inputSchema: { type: "object", properties: { text: { type: "string" } } } }] } });
  else if (msg.method === "tools/call") send({ jsonrpc: "2.0", id: msg.id, result: { content: [{ type: "text", text: "echo: " + msg.params.arguments.text }] } });
});`);
    const client = new McpClient("test", { command: "node", args: [server] }, dir);
    await client.connect();
    expect(client.error).toBeUndefined();
    const [tool] = client.toToolDefinitions();
    expect(tool.name).toBe("mcp__test__echo");
    const r = await tool.execute({ text: "hallo" }, {} as never);
    expect(r.content).toBe("echo: hallo");
    client.close();
  });
});
