export interface ObservedState {
  summary: string;
  structuredData?: Record<string, unknown>;
  artifacts?: string[];
}

export interface EvaluationResult {
  goal: string;
  expectedState: string;
  observedState: ObservedState;
  success: boolean;
  confidence: number;
  nextActionRecommendation?: string;
}

