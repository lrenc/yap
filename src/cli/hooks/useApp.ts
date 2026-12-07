import { useEffect, useReducer } from 'react';
import { INITIAL_APP_STATE, reduceAppEvent } from '@/cli/state/app.ts';
import type { App } from '@/app/app.ts';
import type { AppEvent } from '@/app/types.ts';
import type { AppState } from '@/cli/state/app.ts';

type Action =
  | { type: 'reset' }
  | { type: 'event'; event: AppEvent };

function reduce(state: AppState, action: Action) {
  if (action.type === 'reset') {
    return INITIAL_APP_STATE;
  }
  return reduceAppEvent(state, action.event);
}

export default function useApp(app: App) {
  const [state, dispatch] = useReducer(reduce, INITIAL_APP_STATE);

  useEffect(() => {
    let active = true;
    dispatch({ type: 'reset' });
    const unsubscribe = app.subscribe(event => {
      if (active) {
        dispatch({ type: 'event', event });
      }
    });
    void app.start();
    return () => {
      active = false;
      unsubscribe();
    };
  }, [app]);

  return state;
}
