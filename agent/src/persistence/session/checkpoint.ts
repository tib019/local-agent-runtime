import type { AppRuntime } from "@/core/app/runtime";

export async function checkpointRuntime(runtime: AppRuntime): Promise<void> {
  await runtime.stateRepository.saveAppState(runtime.appStore.getState());
  await runtime.stateRepository.saveSessionState(runtime.sessionStore.getState());
}
