import { INITIAL_APP_STATE, reduceAppEvent } from '@/cli/state/app.ts';
import type { App } from '@/app/app.ts';
import type { AppState } from '@/cli/state/app.ts';

export function observe(app: App): {
  state: AppState;
  stop(): void;
} {
  let state = INITIAL_APP_STATE;
  const unsubscribe = app.subscribe(event => {
    state = reduceAppEvent(state, event);
  });
  return {
    get state() {
      return state;
    },
    stop: unsubscribe,
  };
}
