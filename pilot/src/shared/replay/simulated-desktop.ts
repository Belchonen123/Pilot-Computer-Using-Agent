import type { Action } from '../types';

import type { SimElement, SimulatedDesktopState } from './replay-types';

export type ApplyResult = {
  state: SimulatedDesktopState;
  ok: boolean;
  message?: string;
};

export function cloneDesktop(s: SimulatedDesktopState): SimulatedDesktopState {
  return {
    ...s,
    cursor: [s.cursor[0], s.cursor[1]],
    elements: s.elements.map((e) => ({
      ...e,
      rect: [e.rect[0], e.rect[1], e.rect[2], e.rect[3]],
    })),
    values: { ...s.values },
    committed: { ...s.committed },
  };
}

function elementAt(
  s: SimulatedDesktopState,
  [x, y]: [number, number],
): SimElement | undefined {
  return s.elements.find((e) => {
    const [ex, ey, ew, eh] = e.rect;
    return x >= ex && x <= ex + ew && y >= ey && y <= ey + eh;
  });
}

function inBounds(s: SimulatedDesktopState, [x, y]: [number, number]): boolean {
  return x >= 0 && y >= 0 && x <= s.width && y <= s.height;
}

/**
 * Apply one recorded computer action to the simulated desktop.
 * Pure: the input state is not modified and nothing outside it is read or written.
 */
export function applyAction(
  prev: SimulatedDesktopState,
  action: Action,
): ApplyResult {
  const state = cloneDesktop(prev);
  switch (action.action) {
    case 'screenshot':
    case 'wait':
      return { state, ok: true };
    case 'mouse_move': {
      if (!inBounds(state, action.coordinate)) {
        return { state: prev, ok: false, message: 'Pointer target is off the simulated screen' };
      }
      state.cursor = [action.coordinate[0], action.coordinate[1]];
      return { state, ok: true };
    }
    case 'left_click': {
      if (!inBounds(state, action.coordinate)) {
        return { state: prev, ok: false, message: 'Click target is off the simulated screen' };
      }
      state.cursor = [action.coordinate[0], action.coordinate[1]];
      const hit = elementAt(state, action.coordinate);
      if (hit == null) {
        state.focusedId = null;
        return { state, ok: true };
      }
      if (hit.kind === 'input') {
        state.focusedId = hit.id;
        return { state, ok: true };
      }
      state.focusedId = null;
      const source = hit.commitsInputId;
      state.committed[hit.id] = source != null ? state.values[source] ?? '' : '';
      return { state, ok: true };
    }
    case 'type': {
      const target = state.focusedId;
      if (target == null) {
        return { state: prev, ok: false, message: 'Nothing is focused, so the text went nowhere' };
      }
      state.values[target] = (state.values[target] ?? '') + action.text;
      return { state, ok: true };
    }
    default:
      return {
        state: prev,
        ok: false,
        message: `"${action.action}" is not supported by the simulated desktop`,
      };
  }
}
