export interface Store<TState> {
  getState(): TState;
  setState(next: TState): void;
  updateState(updater: (prev: TState) => TState): void;
}

export function createStore<TState>(initialState: TState): Store<TState> {
  let state = initialState;

  return {
    getState() {
      return state;
    },
    setState(next) {
      state = next;
    },
    updateState(updater) {
      state = updater(state);
    }
  };
}

