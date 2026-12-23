import type { ProviderAdapter } from "@/provider/core/contracts";

export interface ProviderRegistry {
  get(providerId: string): ProviderAdapter;
  list(): ProviderAdapter[];
}

export function createProviderRegistry(adapters: ProviderAdapter[]): ProviderRegistry {
  const map = new Map(adapters.map((adapter) => [adapter.id, adapter]));

  return {
    get(providerId: string): ProviderAdapter {
      const adapter = map.get(providerId);

      if (!adapter) {
        throw new Error(`Unknown provider adapter: ${providerId}`);
      }

      return adapter;
    },
    list(): ProviderAdapter[] {
      return [...map.values()];
    }
  };
}
