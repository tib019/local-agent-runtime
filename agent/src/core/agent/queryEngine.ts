import { runQueryLoop } from "./queryLoop";
import type { AgentExecutionContext, AgentTurnInput, AgentTurnResult } from "./types";

export class QueryEngine {
  constructor(private readonly context: AgentExecutionContext) {}

  async runTurn(input: AgentTurnInput): Promise<AgentTurnResult> {
    return runQueryLoop(this.context, input);
  }
}
