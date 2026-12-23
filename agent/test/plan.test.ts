import { describe, expect, test } from "bun:test";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { missingCode, parsePlan, selectTasks } from "@/core/plan/parse";
import { inScope, runPlan, type AgentJob, type PlanDeps } from "@/core/plan/runner";
import { planTools } from "@/core/plan/tools";
import { bashTool, grepTool } from "@/runtime/tools";
import { runProcess } from "@/runtime/tools/core/util";
import { ctx, tempDir } from "./helpers";

const F = "```";
const PLAN = `# Plan
Regel: wörtlich übernehmen.
## Standard-Prüfung
${F}bash
npx vitest run   # alle Tests
npm install x
npx vitest run && echo boese
${F}

# T01 – Erste Datei
${F}bash
# T99 – nur ein Kommentar
${F}
## Schritt 1 – neue Datei
${F}ts
export const a = 1;
${F}
## Prüfung
Erwartet: Tests 2 passed
## Commit
${F}bash
git add src/a.ts
git commit -m "feat: a"
${F}
---
# T02 – Zweite Datei
Suche:
${F}ts
alter Code
${F}
Ersetze durch:
${F}ts
export const b = 2;
${F}
${F}bash
git add src/b.ts
git commit -m "feat: b"
${F}
`;

async function project() {
  const root = await tempDir();
  const repo = join(root, "app");
  await mkdir(join(repo, "src"), { recursive: true });
  await writeFile(join(root, "PLAN.md"), PLAN);
  await writeFile(join(repo, "README.md"), "x\n");
  const git = (...args: string[]) => runProcess("git", ["-C", repo, ...args]);
  await git("init", "-q"); await git("config", "user.name", "t"); await git("config", "user.email", "t@example.invalid"); await git("config", "core.autocrlf", "false");
  await git("add", "."); await git("commit", "-qm", "start");
  const log = async () => (await git("log", "--format=%s")).stdout.trim().split("\n");
  return { root, repo, git, log, options: { planPath: join(root, "PLAN.md"), cwd: root } };
}
function deps(agent: (job: AgentJob, n: number) => Promise<string> | string, tests = 2) {
  const jobs: AgentJob[] = [];
  const d: PlanDeps = {
    runAgent: async (job) => { jobs.push(job); return agent(job, jobs.filter((j) => j.role === job.role && j.taskId === job.taskId).length); },
    runCommand: async () => ({ ok: true, output: `      Tests  ${tests} passed (${tests})` }),
    log: () => undefined
  };
  return { d, jobs };
}
const code: Record<string, [string, string]> = { T01: ["src/a.ts", "export const a = 1;\n"], T02: ["src/b.ts", "export const b = 2;\n"] };
const write = (job: AgentJob, text = code[job.taskId][1]) => writeFile(join(job.repo, code[job.taskId][0]), text);

describe("Plan lesen", () => {
  test("Aufgaben, Dateien, Testzahl, geforderter Code; nur harmlose Prüfbefehle", () => {
    const plan = parsePlan(PLAN);
    expect(plan.tasks.map((t) => t.id)).toEqual(["T01", "T02"]);
    expect(plan.checks).toEqual(["npx vitest run"]);
    expect(plan.tasks[0]).toMatchObject({ files: ["src/a.ts"], commitMessage: "feat: a", expectedTests: 2, requiredCode: ["export const a = 1;"] });
    expect(plan.tasks[1].requiredCode).toEqual(["export const b = 2;"]);
    expect(selectTasks(plan.tasks, "T02").map((t) => t.id)).toEqual(["T02"]);
    expect(selectTasks(plan.tasks, "T01-T02")).toHaveLength(2);
  });
  test("Suchtext wird nie verlangt, auch mitten im Satz angekündigt", () => {
    const plan = parsePlan(`# T01 – x\n**2a** Neue Kategorien. Suche:\n${F}ts\nalt;\n${F}\nErsetze durch:\n${F}ts\nneu;\n${F}\nSuche (eine Zeile):\n${F}ts\nauch alt;\n${F}\nNeue Datei \`a.ts\`:\n${F}ts\nganz neu;\n${F}\n`);
    expect(plan.tasks[0].requiredCode).toEqual(["neu;", "ganz neu;"]);
  });
  test("abweichender Code fällt auf, Einrückung nicht", () => {
    expect(missingCode(["if (a) {\n  b();\n}"], ["x\r\n    if (a) {\r\n      b();\r\n    }\r\n"])).toEqual([]);
    expect(missingCode(["localDateISO()"], ["todayISO()"])).toHaveLength(1);
  });
});

describe("Plan abarbeiten", () => {
  test("je Aufgabe frischer Umsetzer und Prüfer, dann ein Commit", async () => {
    const p = await project();
    const { d, jobs } = deps(async (job) => { if (job.role === "umsetzer") { await write(job); return "ok"; } return "gut\nURTEIL: OK"; });
    const r = await runPlan(p.options, d);
    expect(r.done).toEqual(["T01", "T02"]);
    expect(await p.log()).toEqual(["feat: b", "feat: a", "start"]);
    expect(jobs.map((j) => `${j.taskId} ${j.role}`)).toEqual(["T01 umsetzer", "T01 pruefer", "T02 umsetzer", "T02 pruefer"]);
    expect(jobs[2].prompt).toContain("export const b = 2;");
    expect(jobs[2].prompt).not.toContain("export const a = 1;");
    expect((await runPlan(p.options, d)).report).toContain("schon committet");
  }, 30_000);
  test("grüne Tests reichen nicht: abweichender Code wird mit Begründung zurückgegeben", async () => {
    const p = await project();
    const { d, jobs } = deps(async (job, n) => { if (job.role === "umsetzer") { await write(job, n === 1 ? "export const eigeneIdee = 1;\n" : undefined); return "fertig"; } return "URTEIL: OK"; });
    expect((await runPlan({ ...p.options, range: "T01" }, d)).ok).toBe(true);
    expect(jobs.filter((j) => j.role === "umsetzer")).toHaveLength(2);
    expect(jobs[1].prompt).toContain("fehlt oder weicht ab");
  }, 30_000);
  test("lehnt der Prüfer dauerhaft ab, wird gestoppt und nichts committet", async () => {
    const p = await project();
    const { d, jobs } = deps(async (job) => { if (job.role === "umsetzer") { await write(job); return ""; } return "Serie steigt nicht mehr.\nURTEIL: NACHBESSERN"; });
    const r = await runPlan(p.options, d);
    expect(r.ok).toBe(false);
    expect(r.report).toContain("Serie steigt nicht mehr");
    expect(await p.log()).toEqual(["start"]);
    expect(jobs.filter((j) => j.role === "umsetzer")).toHaveLength(3);
    expect(jobs.some((j) => j.taskId === "T02")).toBe(false);
  }, 30_000);
  test("falsche Testzahl stoppt, fremde offene Änderungen verhindern den Start", async () => {
    const p = await project();
    const wrong = deps(async (job) => { if (job.role === "umsetzer") await write(job); return "URTEIL: OK"; }, 1);
    expect((await runPlan({ ...p.options, range: "T01" }, wrong.d)).report).toContain("erwartet 2 Tests");
    const again = deps(() => "");
    expect((await runPlan(p.options, again.d)).report).toContain("nicht committete Änderungen");
    expect(again.jobs).toHaveLength(0);
  }, 30_000);
  test("was die Prüfbefehle anlegen (test-results/), blockiert weder Aufgabe noch nächsten Start", async () => {
    const p = await project();
    const { d } = deps(async (job) => { if (job.role === "umsetzer") { await write(job); return ""; } return "URTEIL: OK"; });
    d.runCommand = async (_c, cwd) => {
      await mkdir(join(cwd, "test-results"), { recursive: true });
      await writeFile(join(cwd, "test-results", ".last-run.json"), "{}");
      return { ok: true, output: "      Tests  2 passed (2)" };
    };
    expect((await runPlan({ ...p.options, range: "T01" }, d)).done).toEqual(["T01"]);
    expect((await runPlan({ ...p.options, range: "T02" }, d)).done).toEqual(["T02"]);
    expect((await p.git("status", "--porcelain")).stdout.trim()).toBe("");
    expect((await p.git("ls-files")).stdout).not.toContain("test-results");
  }, 30_000);
  test("run_checks ohne Änderung dazwischen prüft nicht noch einmal", async () => {
    const p = await project();
    const reports: string[] = [];
    const { d } = deps(async (job) => {
      if (job.role !== "umsetzer") return "URTEIL: OK";
      reports.push(await job.runChecks(), await job.runChecks());
      await write(job);
      reports.push(await job.runChecks());
      return "";
    });
    let runs = 0;
    const inner = d.runCommand;
    d.runCommand = async (c, cwd) => { runs += 1; return inner(c, cwd); };
    expect((await runPlan({ ...p.options, range: "T01" }, d)).done).toEqual(["T01"]);
    expect(reports[1]).toStartWith("UNVERÄNDERT");
    expect(reports[2]).toBe("Alle Prüfungen bestanden.");
    expect(runs).toBe(3); // zweimal für den Umsetzer, einmal die Prüfung des Runners
  }, 30_000);
});

describe("Grenzen des Umsetzers", () => {
  test("keine Shell, nur Dateien der Aufgabe; Prüfer kann nur lesen", async () => {
    const repo = await tempDir();
    await mkdir(join(repo, "src"));
    const job: AgentJob = { role: "umsetzer", taskId: "T01", prompt: "", repo, files: ["src"], runChecks: async () => "Alle Prüfungen bestanden." };
    const tools = planTools(job);
    expect(tools.some((t) => ["bash", "task", "web_fetch"].includes(t.name))).toBe(false);
    const writer = tools.find((t) => t.name === "write")!;
    expect((await writer.execute({ file_path: "package.json", content: "x" }, ctx(repo))).status).toBe("blocked");
    expect((await writer.execute({ file_path: "src/../../x.ts", content: "x" }, ctx(repo))).status).toBe("blocked");
    expect((await writer.execute({ file_path: "src/a.ts", content: "x" }, ctx(repo))).status).toBe("completed");
    expect(planTools({ ...job, role: "pruefer" }).map((t) => t.name)).toEqual(["read", "grep", "glob", "ls"]);
    expect(inScope(repo, ".git/config", [])).toBe(false);
  });
});

describe("Werkzeugfehler aus dem echten Lauf", () => {
  test("grep durchsucht auch eine einzelne Datei und meldet falsche Pfade", async () => {
    const dir = await tempDir();
    await writeFile(join(dir, "a.ts"), "eins\nzwei toISOString\ndrei\n");
    expect((await grepTool.execute({ pattern: "toISOString", path: "a.ts", output_mode: "content" }, ctx(dir))).content).toContain("toISOString");
    expect((await grepTool.execute({ pattern: "x", path: "fehlt.ts" }, ctx(dir))).status).toBe("failed");
  });
  test.if(process.platform === "win32")("npx startet, ein unbekannter Befehl ist kein Erfolg", async () => {
    const c = ctx(await tempDir());
    const npx = await bashTool.execute({ command: "npx --version" }, c);
    expect(npx.status).toBe("completed");
    expect(npx.content).toMatch(/^\d+\.\d+/);
    expect((await bashTool.execute({ command: "gibtsnicht-xyz" }, c)).status).toBe("failed");
    expect((await bashTool.execute({ command: "Get-Item fehlt.txt -ErrorAction SilentlyContinue; 'weiter'" }, c)).status).toBe("completed");
  }, 30_000);
});
