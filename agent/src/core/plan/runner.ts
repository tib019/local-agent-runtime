import { mkdir, readdir, readFile, rm, stat, writeFile } from "node:fs/promises";
import { dirname, isAbsolute, join, relative, resolve } from "node:path";
import { runProcess } from "@/runtime/tools/core/util";
import { missingCode, parsePlan, selectTasks, type PlanTask } from "./parse";

export interface AgentJob {
  role: "umsetzer" | "pruefer";
  taskId: string;
  prompt: string;
  repo: string;
  /** nur diese Pfade darf der Umsetzer ändern; leer = ganzes Repo */
  files: string[];
  runChecks: () => Promise<string>;
}
export interface PlanDeps {
  /** startet einen Agenten mit leerem Kontext und gibt seinen Bericht zurück */
  runAgent(job: AgentJob): Promise<string>;
  runCommand(command: string, cwd: string): Promise<{ ok: boolean; output: string }>;
  log(text: string): void;
  /** Freigabe für den ganzen Lauf; fehlt sie, gilt der Aufruf selbst als Freigabe */
  confirm?(summary: string): Promise<boolean>;
}
export interface PlanResult { ok: boolean; done: string[]; report: string }

/** Wie im Plan üblich: höchstens zwei Korrekturen, danach entscheidet ein Mensch. */
const MAX_FIXES = 2;
const MAX_DIFF_CHARS = 24_000;

const git = (repo: string, ...args: string[]) => runProcess("git", ["-C", repo, "-c", "core.quotepath=off", ...args], { timeoutMs: 60_000 });

/** Repo im Startordner, neben dem Plan oder als einziger Unterordner mit .git. */
export async function findRepo(cwd: string, planDir: string): Promise<string | undefined> {
  for (const dir of new Set([cwd, planDir])) {
    const top = await git(dir, "rev-parse", "--show-toplevel");
    if (top.code === 0) return resolve(top.stdout.trim());
    const children = await readdir(dir, { withFileTypes: true }).catch(() => []);
    const repos: string[] = [];
    for (const c of children) if (c.isDirectory() && (await stat(join(dir, c.name, ".git")).catch(() => undefined))) repos.push(join(dir, c.name));
    if (repos.length === 1) return repos[0];
  }
  return undefined;
}

/** Liegt ein Pfad in einem der erlaubten Dateien/Ordner (und nie in .git)? */
export function inScope(repo: string, path: string, files: string[]): boolean {
  const rel = relative(repo, isAbsolute(path) ? path : resolve(repo, path)).split("\\").join("/");
  if (!rel || rel === ".." || rel.startsWith("../") || isAbsolute(rel)) return false;
  if (/^(\.git|\.local-agent|node_modules)(\/|$)/i.test(rel)) return false;
  return files.length === 0 || files.some((f) => { const base = f.replace(/\/+$/, ""); return rel === base || rel.startsWith(`${base}/`); });
}

async function dirty(repo: string): Promise<string[]> {
  const r = await git(repo, "status", "--porcelain", "--untracked-files=all", "--", ".", ":(exclude).local-agent");
  return r.stdout.split("\n").map((l) => l.slice(3).trim()).filter(Boolean);
}

/** Stand aller offenen Dateien: Pfad und Inhalt. */
async function fingerprint(repo: string): Promise<string> {
  const files = (await dirty(repo)).map((f) => f.split(" -> ").pop()!.replace(/^"|"$/g, "")).sort();
  const parts = await Promise.all(files.map(async (f) => `${f}\0${await readFile(join(repo, f), "utf8").catch(() => "")}`));
  return parts.join("\0\0");
}

/** Merkt im .git-Ordner, welche Aufgabe gerade läuft. Nur so lässt sich eine halbe Aufgabe von fremden Änderungen unterscheiden. */
async function markerPath(repo: string): Promise<string> {
  return resolve(repo, (await git(repo, "rev-parse", "--git-path", "local-agent-plan.json")).stdout.trim());
}

async function interruptedTask(repo: string, head: string): Promise<string | undefined> {
  try {
    const m = JSON.parse(await readFile(await markerPath(repo), "utf8")) as { head?: string; task?: string };
    return m.head === head ? m.task : undefined;
  } catch { return undefined; }
}

async function checkTask(task: PlanTask, commands: string[], repo: string, deps: PlanDeps): Promise<string[]> {
  const problems: string[] = [];
  const changed = await dirty(repo);
  if (changed.length === 0) problems.push("Es wurde keine Datei geändert.");
  for (const f of changed) if (!inScope(repo, f.split(" -> ").pop()!.replace(/^"|"$/g, ""), task.files)) problems.push(`Datei gehört nicht zur Aufgabe: ${f}`);

  if (task.files.length) {
    const tracked = (await git(repo, "ls-files", "--cached", "--others", "--exclude-standard", "--", ...task.files)).stdout.split("\n").filter(Boolean);
    const contents = await Promise.all(tracked.map((f) => readFile(join(repo, f), "utf8").catch(() => "")));
    for (const code of missingCode(task.requiredCode, contents)) problems.push(`Dieser Code aus der Aufgabe fehlt oder weicht ab. Wörtlich übernehmen:\n\`\`\`\n${code.slice(0, 1500)}\n\`\`\``);
  }
  const before = new Set(changed);
  for (const command of commands) {
    const r = await deps.runCommand(command, repo);
    if (!r.ok) problems.push(`Prüfung fehlgeschlagen: ${command}\n${r.output.slice(-2500)}`);
    const counted = /Tests\s+(?:\d+ \w+ \| )*(\d+) passed/.exec(r.output.replace(/\u001b\[[0-9;]*m/g, ""))?.[1];
    if (r.ok && counted && task.expectedTests !== undefined && Number(counted) !== task.expectedTests) problems.push(`Der Plan erwartet ${task.expectedTests} Tests, gelaufen sind ${counted}.`);
  }
  await excludeArtifacts(repo, task, before, deps);
  return problems;
}

/**
 * Was erst die Prüfbefehle anlegen (Playwright schreibt test-results/), ist kein Werk des Umsetzers.
 * Solche neuen, ungetrackten Pfade kommen in .git/info/exclude: lokal, nichts am Repo ändert sich.
 */
async function excludeArtifacts(repo: string, task: PlanTask, before: Set<string>, deps: PlanDeps): Promise<void> {
  const r = await git(repo, "status", "--porcelain", "--untracked-files=normal", "--", ".", ":(exclude).local-agent");
  const fresh = r.stdout.split("\n").filter((l) => l.startsWith("?? ")).map((l) => l.slice(3).trim().replace(/^"|"$/g, ""))
    .filter((f) => f && ![...before].some((b) => b === f || b.startsWith(f)) && !inScope(repo, f, task.files));
  if (fresh.length === 0) return;
  const path = resolve(repo, (await git(repo, "rev-parse", "--git-path", "info/exclude")).stdout.trim());
  const old = await readFile(path, "utf8").catch(() => "");
  const lines = fresh.map((f) => `/${f}`).filter((l) => !old.split(/\r?\n/).includes(l));
  if (lines.length === 0) return;
  await mkdir(dirname(path), { recursive: true });
  await writeFile(path, `${old}${old && !old.endsWith("\n") ? "\n" : ""}# von Prüfbefehlen angelegt (local-agent --plan)\n${lines.join("\n")}\n`);
  deps.log(`  ℹ Von Prüfbefehlen angelegt, lokal ausgeblendet: ${lines.join(", ")}`);
}

async function stagedDiff(repo: string, task: PlanTask): Promise<string> {
  const files = (await dirty(repo)).map((f) => f.split(" -> ").pop()!.replace(/^"|"$/g, "")).filter((f) => inScope(repo, f, task.files));
  if (files.length) await git(repo, "add", "--", ...files);
  return (await git(repo, "diff", "--cached")).stdout;
}

const implementPrompt = (rules: string, task: PlanTask, problems: string[]) => [
  "Setze genau EINE Aufgabe aus einem Plan um. Du arbeitest im Wurzelordner des Repos, Pfade sind relativ dazu.",
  "Committe nichts. Befehle kannst du nicht ausführen; die Prüfungen des Plans startest du mit run_checks.",
  rules ? `# Regeln des Plans\n${rules}` : "",
  `# Deine Aufgabe (vollständig, Code wörtlich übernehmen)\n${task.body}`,
  problems.length ? `# Nachbessern\nEin früherer Versuch liegt schon in den Dateien. Lies sie und behebe nur diese Punkte:\n${problems.map((p, i) => `${i + 1}. ${p}`).join("\n")}` : "",
  "Schlägt ein bestehender Test fehl, ist deine Änderung verdächtig: Tests nur ändern, wenn die Aufgabe es ausdrücklich verlangt. Schließe mit zwei Sätzen: was geändert ist, was run_checks meldet."
].filter(Boolean).join("\n\n");

const reviewPrompt = (task: PlanTask, diff: string) => [
  "Du prüfst die Arbeit eines anderen Agenten. Vergleiche die Änderung Schritt für Schritt mit der Aufgabe. Die Tests sind schon gelaufen und grün; das allein beweist nichts.",
  "Beanstande nur echte Fehler: Schritt vergessen oder anders umgesetzt, Verhalten kaputt (verfolge betroffene Werte durch den umgebenden Code, lies dazu die Dateien), bestehender Test an einen Fehler angepasst. Keine Stilfragen, keine Wünsche über die Aufgabe hinaus.",
  `# Aufgabe\n${task.body}`,
  `# Änderung\n\`\`\`diff\n${diff.length > MAX_DIFF_CHARS ? `${diff.slice(0, MAX_DIFF_CHARS)}\n[gekürzt, Rest in den Dateien lesen]` : diff}\n\`\`\``,
  "Letzte Zeile genau eines von beiden:\nURTEIL: OK\nURTEIL: NACHBESSERN\nBei NACHBESSERN davor jeden Fehler mit Datei und Begründung nennen."
].join("\n\n");

function interrupted(task: PlanTask, error: unknown, done: string[]): string {
  return `■ Unterbrochen bei ${task.id}: ${error instanceof Error ? error.message : String(error)}\nFertig: ${done.join(", ") || "keine"}. Denselben Befehl noch einmal starten, dann geht es bei ${task.id} weiter.`;
}

export async function runPlan(options: { planPath: string; cwd: string; range?: string }, deps: PlanDeps): Promise<PlanResult> {
  const done: string[] = [];
  const stop = (report: string): PlanResult => { deps.log(report); return { ok: false, done, report }; };
  const markdown = await readFile(options.planPath, "utf8").catch(() => undefined);
  if (markdown === undefined) return stop(`Plan nicht gefunden: ${options.planPath}`);
  const plan = parsePlan(markdown);
  const selected = selectTasks(plan.tasks, options.range);
  if (selected.length === 0) return stop(`Keine passende Aufgabe im Plan${options.range ? ` für ${options.range}` : ""}. Erwartet werden Überschriften wie „# T01 – Titel“.`);
  const repo = await findRepo(options.cwd, resolve(options.planPath, ".."));
  if (!repo) return stop("Kein eindeutiges Git-Repository gefunden. Im Projektordner starten.");
  const subjects = new Set((await git(repo, "log", "--format=%s", "-500")).stdout.split("\n"));
  const tasks = selected.filter((t) => !(t.commitMessage && subjects.has(t.commitMessage)));
  if (tasks.length === 0) {
    const report = "Alle gewählten Aufgaben sind schon committet.";
    deps.log(report);
    return { ok: true, done, report };
  }
  const headOf = async () => (await git(repo, "rev-parse", "HEAD")).stdout.trim();
  const open = await dirty(repo);
  // Eine unterbrochene Aufgabe wird fortgesetzt, aber nur, wenn alles Offene zu ihr gehört
  const resuming = open.length > 0 && (await interruptedTask(repo, await headOf())) === tasks[0].id &&
    open.every((f) => inScope(repo, f.split(" -> ").pop()!.replace(/^"|"$/g, ""), tasks[0].files));
  if (open.length && !resuming) return stop(`Im Repo liegen nicht committete Änderungen, darauf baue ich nicht auf:\n${open.slice(0, 15).map((f) => `- ${f}`).join("\n")}\nErst committen oder mit git stash -u beiseitelegen.`);
  if (resuming) deps.log(`${tasks[0].id} wurde unterbrochen und wird fortgesetzt.`);
  const commandsFor = (t: PlanTask) => [...new Set([...plan.checks, ...t.checks])];
  const commands = [...new Set(tasks.flatMap(commandsFor))];
  const summary = `Plan: ${tasks.length} Aufgabe(n) ${tasks[0].id}${tasks.length > 1 ? ` bis ${tasks.at(-1)!.id}` : ""} in ${repo}\nPrüfbefehle: ${commands.join(" · ") || "keine"}\nJede bestandene Aufgabe wird lokal committet, nichts wird gepusht.`;
  deps.log(summary);
  if (deps.confirm && !(await deps.confirm(summary))) return { ok: false, done, report: "Plan nicht freigegeben." };

  for (const task of tasks) {
    const started = Date.now();
    const checks = commandsFor(task);
    let problems: string[] = resuming && task === tasks[0]
      ? ["Der letzte Lauf wurde mitten in dieser Aufgabe unterbrochen. Stelle zuerst fest, welche Schritte schon in den Dateien stehen, und setze die fehlenden um."]
      : [];
    let passed = false;
    await writeFile(await markerPath(repo), JSON.stringify({ head: await headOf(), task: task.id }));
    for (let attempt = 0; attempt <= MAX_FIXES && !passed; attempt += 1) {
      deps.log(`▶ ${task.id} ${task.title}${attempt ? ` · Korrektur ${attempt}/${MAX_FIXES}` : ""}`);
      // Ohne Änderung an den Dateien käme dasselbe heraus; ein erneuter Lauf (z. B. alle E2E-Tests) kostet nur Zeit
      let last: { print: string; report: string } | undefined;
      const runChecks = async () => {
        const print = await fingerprint(repo);
        if (last && last.print === print) return `UNVERÄNDERT: Seit dem letzten run_checks hat sich an den Dateien nichts geändert, das Ergebnis bleibt:\n${last.report}\nLiegt der Fehler nicht in deinen Dateien, höre auf und beschreibe ihn in deinem Bericht.`;
        const p = await checkTask(task, checks, repo, deps);
        const report = p.length ? `NICHT BESTANDEN\n${p.join("\n\n")}` : "Alle Prüfungen bestanden.";
        last = { print: await fingerprint(repo), report };
        return report;
      };
      try {
        await deps.runAgent({ role: "umsetzer", taskId: task.id, prompt: implementPrompt(plan.rules, task, problems), repo, files: task.files, runChecks });
      } catch (error) { return stop(interrupted(task, error, done)); }
      // Maßgeblich ist die eigene Prüfung, nicht der Bericht des Agenten
      problems = await checkTask(task, checks, repo, deps);
      if (problems.length) { deps.log(`  ✗ ${task.id}: ${problems.length} Punkt(e) offen: ${problems[0].split("\n")[0]}`); continue; }
      deps.log(`  ✓ Prüfungen grün, ${task.id} geht an den Prüfer`);
      const prompt = reviewPrompt(task, await stagedDiff(repo, task));
      let review = "";
      let verdict: string | undefined;
      for (let tries = 0; tries < 2 && !verdict; tries += 1) {
        try { review = await deps.runAgent({ role: "pruefer", taskId: task.id, prompt, repo, files: [], runChecks }); }
        catch (error) { return stop(interrupted(task, error, done)); }
        verdict = [...review.matchAll(/URTEIL:\**\s*(OK|NACHBESSERN)/gi)].at(-1)?.[1].toUpperCase();
      }
      if (verdict === "OK") passed = true;
      else { problems = [verdict ? `Einwand des Prüfers:\n${review.slice(-3000)}` : "Der Prüfer hat kein klares Urteil abgegeben."]; deps.log(`  ✗ ${task.id}: Prüfer beanstandet`); }
    }
    if (!passed) {
      // Hier entscheidet ein Mensch: ohne Merker baut der nächste Start nicht stillschweigend darauf auf
      await rm(await markerPath(repo), { force: true });
      return stop(`■ Gestoppt bei ${task.id} nach ${MAX_FIXES} Korrekturen. Nichts davon ist committet, die Änderungen liegen im Repo.\n\n${problems.join("\n\n")}\n\nFertig: ${done.join(", ") || "keine"}`);
    }
    const left = (await dirty(repo)).filter((f) => !inScope(repo, f.split(" -> ").pop()!.replace(/^"|"$/g, ""), task.files));
    if (left.length) return stop(`■ Gestoppt bei ${task.id}: fremde Dateien geändert: ${left.join(", ")}`);
    await stagedDiff(repo, task);
    const commit = await git(repo, "commit", "-m", task.commitMessage ?? `feat: ${task.id} ${task.title}`);
    if (commit.code !== 0) return stop(`■ ${task.id} bestanden, aber der Commit schlug fehl: ${commit.stderr.trim() || commit.stdout.trim()}`);
    done.push(task.id);
    await rm(await markerPath(repo), { force: true });
    deps.log(`✔ ${task.id} committet (${Math.round((Date.now() - started) / 1000)} s)`);
  }
  const report = `Fertig: ${done.join(", ")}. Alles geprüft und lokal committet, nichts gepusht.`;
  deps.log(report);
  return { ok: true, done, report };
}
