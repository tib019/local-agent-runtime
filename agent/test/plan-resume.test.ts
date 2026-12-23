import { describe, expect, test } from "bun:test";
import { mkdir, writeFile } from "node:fs/promises";
import { join } from "node:path";
import { QueryEngine } from "@/core/agent";
import { runPlan, type AgentJob, type PlanDeps } from "@/core/plan/runner";
import type { ProviderAdapter, ProviderStreamEvent } from "@/provider/core/contracts";
import { createToolRegistry, createToolServices } from "@/runtime/tools";
import { runProcess } from "@/runtime/tools/core/util";
import { createAppState } from "@/state/app";
import { createSessionState } from "@/state/session";
import { createStore } from "@/state/store";
import { asSessionId } from "@/shared/types";
import { tempDir } from "./helpers";

const F = "```";
const PLAN = `# T01 – Datei\n${F}ts\nexport const a = 1;\n${F}\n${F}bash\ngit add src\ngit commit -m "feat: a"\n${F}\n`;

async function project() {
  const repo = await tempDir();
  await mkdir(join(repo, "src"));
  await writeFile(join(repo, "PLAN.md"), PLAN);
  const git = (...args: string[]) => runProcess("git", ["-C", repo, ...args]);
  await git("init", "-q"); await git("config", "user.name", "t"); await git("config", "user.email", "t@example.invalid"); await git("config", "core.autocrlf", "false");
  await git("add", "."); await git("commit", "-qm", "start");
  const subjects = async () => (await git("log", "--format=%s")).stdout.trim().split("\n");
  return { repo, git, subjects, options: { planPath: join(repo, "PLAN.md"), cwd: repo } };
}
const deps = (runAgent: PlanDeps["runAgent"]): PlanDeps => ({ runAgent, runCommand: async () => ({ ok: true, output: "" }), log: () => undefined });
const finish = async (job: AgentJob) => { if (job.role === "umsetzer") await writeFile(join(job.repo, "src/a.ts"), "export const a = 1;\n"); return "URTEIL: OK"; };

describe("Unterbrochener Plan", () => {
  test("Absturz mitten in der Aufgabe endet sauber, der nächste Start macht dort weiter", async () => {
    const p = await project();
    const crash = await runPlan(p.options, deps(async (job) => { await writeFile(join(job.repo, "src/a.ts"), "halb"); throw new Error("The operation timed out."); }));
    expect(crash.ok).toBe(false);
    expect(crash.report).toContain("Unterbrochen bei T01");
    const prompts: string[] = [];
    const again = await runPlan(p.options, deps((job) => { prompts.push(job.prompt); return finish(job); }));
    expect(again.done).toEqual(["T01"]);
    expect(prompts[0]).toContain("unterbrochen");
    expect(await p.subjects()).toEqual(["feat: a", "start"]);
  }, 30_000);
  test("Negativ: fremde Änderungen oder ein anderer Stand werden nicht als Fortsetzung genommen", async () => {
    const p = await project();
    await runPlan(p.options, deps(async (job) => { await writeFile(join(job.repo, "src/a.ts"), "halb"); throw new Error("x"); }));
    await writeFile(join(p.repo, "notiz.txt"), "vom Nutzer");
    expect((await runPlan(p.options, deps(finish))).report).toContain("nicht committete Änderungen");
    const q = await project();
    await writeFile(join(q.repo, "src/a.ts"), "vom Nutzer");
    expect((await runPlan(q.options, deps(finish))).report).toContain("nicht committete Änderungen");
  }, 30_000);
});

describe("Verbindung zum Modell", () => {
  const engine = (fail: number, message: string) => {
    let calls = 0;
    const notices: string[] = [];
    const provider: ProviderAdapter = { id: "x", capabilities: { supported: [] }, async *stream(): AsyncIterable<ProviderStreamEvent> { calls += 1; if (calls <= fail) yield { type: "error", message }; else yield { type: "text_delta", text: "da" }; } };
    const e = new QueryEngine({ provider, toolRegistry: createToolRegistry([]), appStore: createStore(createAppState()), sessionStore: createStore(createSessionState(asSessionId("s"), "/")), runtimeContext: { cwd: "/", isGitRepository: false }, services: createToolServices(), retryDelayMs: 1, events: { onNotice: (t) => notices.push(t) } });
    return { e, notices, calls: () => calls };
  };
  test("kurzer Ausfall wird überbrückt", async () => {
    const { e, notices } = engine(2, "The operation timed out.");
    expect((await e.runTurn({ prompt: "x" })).assistantText).toBe("da");
    expect(notices).toHaveLength(2);
  });
  test("Negativ: dauerhafter Ausfall und andere Fehler werden gemeldet", async () => {
    expect(engine(9, "ECONNREFUSED").e.runTurn({ prompt: "x" })).rejects.toThrow("ECONNREFUSED");
    const other = engine(9, "model not found");
    expect(other.e.runTurn({ prompt: "x" })).rejects.toThrow("model not found");
    expect(other.calls()).toBe(1);
  });
});
