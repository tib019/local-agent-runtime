export interface RuntimeContext {
  cwd: string;
  projectRoot?: string;
  isGitRepository: boolean;
}

