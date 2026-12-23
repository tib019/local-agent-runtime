import { mkdir, readFile, writeFile } from "node:fs/promises";
import { join } from "node:path";
import type { AppState } from "@/state/app";
import type { SessionState } from "@/state/session";
import type { PersistencePaths } from "./paths";

async function ensureDirectory(path: string): Promise<void> {
  await mkdir(path, { recursive: true });
}

async function readJsonFile<T>(path: string): Promise<T | null> {
  try {
    const content = await readFile(path, "utf8");
    return JSON.parse(content) as T;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code === "ENOENT") {
      return null;
    }

    throw error;
  }
}

async function writeJsonFile(path: string, value: unknown): Promise<void> {
  await writeFile(path, `${JSON.stringify(value, null, 2)}\n`, "utf8");
}

export class LocalStateRepository {
  constructor(private readonly paths: PersistencePaths) {}

  get rootDir(): string {
    return this.paths.rootDir;
  }

  async ensureReady(): Promise<void> {
    await ensureDirectory(this.paths.rootDir);
    await ensureDirectory(this.paths.sessionsDir);
  }

  async loadAppState(): Promise<AppState | null> {
    await this.ensureReady();
    return readJsonFile<AppState>(this.paths.appStateFile);
  }

  async saveAppState(appState: AppState): Promise<void> {
    await this.ensureReady();
    await writeJsonFile(this.paths.appStateFile, appState);
  }

  async loadSessionState(sessionId: string): Promise<SessionState | null> {
    await this.ensureReady();
    return readJsonFile<SessionState>(join(this.paths.sessionsDir, `${sessionId}.json`));
  }

  async saveSessionState(sessionState: SessionState): Promise<void> {
    await this.ensureReady();
    await writeJsonFile(join(this.paths.sessionsDir, `${sessionState.id}.json`), sessionState);
  }
}
