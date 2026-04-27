import {
  Point,
  Button,
  getActiveWindow,
  centerOf,
  mouse,
  keyboard,
  Key,
} from '@nut-tree-fork/nut-js';
import { agentState } from '../agent-state';
import { log, sanitizeForLog } from '../logger';
import type { ExecutorTestKind } from '../../shared/computer-action';
import type { Action } from '../../shared/types';

const SCOPE = 'executor';

const MOUSE_SMOOTH_MS = 200;
const MOUSE_SMOOTH_STEPS = 10;
const TYPING_GAP_MS = 50;
const SLEEP_SLICE_MS = 30;

export class KillSwitchTriggered extends Error {
  override name = 'KillSwitchTriggered';
  constructor() {
    super('Kill switch triggered');
    Object.setPrototypeOf(this, new.target.prototype);
  }
}

function assertNotKilled(): void {
  if (agentState.isKilled()) {
    throw new KillSwitchTriggered();
  }
}

/** Interruptible: checks kill every ~SLEEP_SLICE_MS. */
export async function interruptibleSleep(ms: number): Promise<void> {
  if (ms <= 0) {
    return;
  }
  const start = Date.now();
  while (Date.now() - start < ms) {
    assertNotKilled();
    const left = ms - (Date.now() - start);
    if (left <= 0) {
      break;
    }
    // eslint-disable-next-line no-await-in-loop
    await new Promise((r) => {
      setTimeout(r, Math.min(SLEEP_SLICE_MS, left));
    });
  }
}

const LETTER: Readonly<Record<string, Key>> = {
  a: Key.A,
  b: Key.B,
  c: Key.C,
  d: Key.D,
  e: Key.E,
  f: Key.F,
  g: Key.G,
  h: Key.H,
  i: Key.I,
  j: Key.J,
  k: Key.K,
  l: Key.L,
  m: Key.M,
  n: Key.N,
  o: Key.O,
  p: Key.P,
  q: Key.Q,
  r: Key.R,
  s: Key.S,
  t: Key.T,
  u: Key.U,
  v: Key.V,
  w: Key.W,
  x: Key.X,
  y: Key.Y,
  z: Key.Z,
};

const DIGIT: Readonly<Record<string, Key>> = {
  '0': Key.Num0,
  '1': Key.Num1,
  '2': Key.Num2,
  '3': Key.Num3,
  '4': Key.Num4,
  '5': Key.Num5,
  '6': Key.Num6,
  '7': Key.Num7,
  '8': Key.Num8,
  '9': Key.Num9,
};

const NAMED: Readonly<Record<string, Key>> = {
  enter: Key.Enter,
  return: Key.Return,
  escape: Key.Escape,
  esc: Key.Escape,
  tab: Key.Tab,
  space: Key.Space,
  backspace: Key.Backspace,
  delete: Key.Delete,
  insert: Key.Insert,
  home: Key.Home,
  end: Key.End,
  pageup: Key.PageUp,
  pagedown: Key.PageDown,
  up: Key.Up,
  down: Key.Down,
  left: Key.Left,
  right: Key.Right,
  print: Key.Print,
  f1: Key.F1,
  f2: Key.F2,
  f3: Key.F3,
  f4: Key.F4,
  f5: Key.F5,
  f6: Key.F6,
  f7: Key.F7,
  f8: Key.F8,
  f9: Key.F9,
  f10: Key.F10,
  f11: Key.F11,
  f12: Key.F12,
  control: Key.LeftControl,
  ctrl: Key.LeftControl,
  shift: Key.LeftShift,
  alt: Key.LeftAlt,
  meta: Key.LeftMeta,
  win: Key.LeftWin,
  command: Key.LeftCmd,
  super: Key.LeftSuper,
};

function keyFromName(raw: string): Key {
  const t = raw.trim();
  if (t.length === 1) {
    const c = t.toLowerCase();
    if (c >= 'a' && c <= 'z') {
      const letter = LETTER[c];
      if (letter !== undefined) {
        return letter;
      }
    }
    const digit = DIGIT[t];
    if (digit !== undefined) {
      return digit;
    }
  }
  const lower = t.toLowerCase();
  const named = NAMED[lower];
  if (named !== undefined) {
    return named;
  }
  throw new Error(`Unknown key name: ${raw}`);
}

function runLogged<T>(name: string, params: unknown, fn: () => Promise<T>): Promise<T> {
  const t0 = new Date().toISOString();
  const safe = sanitizeForLog(params);
  log.scope(SCOPE).info('%s start ts=%s params=%j', name, t0, safe);
  const wall = Date.now();
  return (async () => {
    try {
      const result = await fn();
      const t1 = new Date().toISOString();
      log
        .scope(SCOPE)
        .info(
          '%s ok ts=%s durationMs=%d',
          name,
          t1,
          Date.now() - wall,
        );
      return result;
    } catch (err) {
      const t1 = new Date().toISOString();
      const message = err instanceof Error ? err.message : String(err);
      log
        .scope(SCOPE)
        .error(
          '%s fail ts=%s err=%s params=%j',
          name,
          t1,
          message,
          safe,
        );
      throw err;
    }
  })();
}

/**
 * Core smooth move; no per-action log (used inside `click` and `moveMouse`).
 */
async function moveMouseSmooth(x: number, y: number): Promise<void> {
  assertNotKilled();
  const from = await mouse.getPosition();
  const target = new Point(x, y);
  if (from.x === target.x && from.y === target.y) {
    return;
  }
  const stepCount = Math.max(1, MOUSE_SMOOTH_STEPS);
  for (let i = 1; i <= stepCount; i += 1) {
    assertNotKilled();
    const t = i / stepCount;
    const px = new Point(
      Math.round(from.x + (x - from.x) * t),
      Math.round(from.y + (y - from.y) * t),
    );
    // eslint-disable-next-line no-await-in-loop
    await mouse.setPosition(px);
    if (i < stepCount) {
      // eslint-disable-next-line no-await-in-loop
      await interruptibleSleep(MOUSE_SMOOTH_MS / stepCount);
    }
  }
}

/**
 * Move pointer along a line to (x, y) over ~200ms; checks kill between steps.
 */
export async function moveMouse(x: number, y: number): Promise<void> {
  return runLogged('moveMouse', { x, y }, async () => {
    assertNotKilled();
    await moveMouseSmooth(x, y);
  });
}

async function moveTo(
  x: number,
  y: number,
  opts: { useSmooth: boolean },
): Promise<void> {
  if (opts.useSmooth) {
    assertNotKilled();
    await moveMouseSmooth(x, y);
  } else {
    assertNotKilled();
    await mouse.setPosition(new Point(x, y));
  }
}

function buttonFromName(b: 'left' | 'right' | 'middle'): Button {
  if (b === 'right') {
    return Button.RIGHT;
  }
  if (b === 'middle') {
    return Button.MIDDLE;
  }
  return Button.LEFT;
}

/**
 * Move to (x, y) with the same 200ms path as `moveMouse`, then click.
 */
export async function click(
  x: number,
  y: number,
  button: 'left' | 'right' | 'middle' = 'left',
): Promise<void> {
  return runLogged('click', { x, y, button }, async () => {
    assertNotKilled();
    await moveTo(x, y, { useSmooth: true });
    assertNotKilled();
    await mouse.click(buttonFromName(button));
  });
}

export async function doubleClick(x: number, y: number): Promise<void> {
  return runLogged('doubleClick', { x, y }, async () => {
    assertNotKilled();
    await moveTo(x, y, { useSmooth: true });
    assertNotKilled();
    await mouse.doubleClick(Button.LEFT);
  });
}

export async function rightClick(x: number, y: number): Promise<void> {
  return runLogged('rightClick', { x, y }, async () => {
    assertNotKilled();
    await moveTo(x, y, { useSmooth: true });
    assertNotKilled();
    await mouse.rightClick();
  });
}

/**
 * Type text with ~50ms between characters; interruptible.
 */
export async function typeText(text: string): Promise<void> {
  return runLogged('typeText', { charCount: text.length }, async () => {
    assertNotKilled();
    const str = String(text);
    const arr = Array.from(str);
    for (let i = 0; i < arr.length; i += 1) {
      assertNotKilled();
      const ch = arr[i];
      if (ch === undefined) {
        break;
      }
      // eslint-disable-next-line no-await-in-loop
      await keyboard.type(ch);
      if (i < arr.length - 1) {
        // eslint-disable-next-line no-await-in-loop
        await interruptibleSleep(TYPING_GAP_MS);
      }
    }
  });
}

/** Press and release a single key (e.g. Enter, Escape, or a letter). */
export async function pressKey(key: string): Promise<void> {
  return runLogged('pressKey', { key }, async () => {
    assertNotKilled();
    const k = keyFromName(key);
    assertNotKilled();
    await keyboard.pressKey(k);
    assertNotKilled();
    await keyboard.releaseKey(k);
  });
}

/**
 * Chord: press all keys in order, then release in reverse (nut.js ordering).
 */
export async function keyCombo(...keys: string[]): Promise<void> {
  return runLogged('keyCombo', { keys }, async () => {
    assertNotKilled();
    const resolved = keys.map((s) => keyFromName(s));
    if (resolved.length === 0) {
      return;
    }
    assertNotKilled();
    await keyboard.pressKey(...resolved);
    assertNotKilled();
    await keyboard.releaseKey(...[...resolved].reverse());
  });
}

/**
 * Move to optional coordinate, else center of the active window, then scroll.
 */
export async function scroll(
  direction: 'up' | 'down' | 'left' | 'right',
  amount: number,
  coordinate?: [number, number],
): Promise<void> {
  return runLogged('scroll', { direction, amount, coordinate }, async () => {
    assertNotKilled();
    if (coordinate) {
      const [sx, sy] = coordinate;
      await moveTo(sx, sy, { useSmooth: true });
    } else {
      const w = await getActiveWindow();
      const reg = await w.getRegion();
      const c = await centerOf(reg);
      assertNotKilled();
      await mouse.setPosition(c);
    }
    assertNotKilled();
    const a = Math.max(0, Math.round(amount));
    if (direction === 'up') {
      await mouse.scrollUp(a);
    } else if (direction === 'down') {
      await mouse.scrollDown(a);
    } else if (direction === 'left') {
      await mouse.scrollLeft(a);
    } else {
      await mouse.scrollRight(a);
    }
  });
}

/**
 * Sleep with kill checks; **always** use this for delays (not raw `setTimeout` / nut `sleep`).
 */
export async function wait(ms: number): Promise<void> {
  return runLogged('wait', { ms }, async () => {
    assertNotKilled();
    await interruptibleSleep(ms);
  });
}

/**
 * Dispatch a computer-use {@link Action} (see Anthropic computer tool) to the executor helpers.
 */
export async function execute(action: Action): Promise<void> {
  const name = 'execute';
  const t0 = new Date().toISOString();
  const safe = sanitizeForLog(action);
  log.scope(SCOPE).info('%s start ts=%s action=%j', name, t0, safe);
  const wall = Date.now();
  try {
    assertNotKilled();
    await dispatchAction(action);
    const t1 = new Date().toISOString();
    log
      .scope(SCOPE)
      .info(
        '%s ok ts=%s durationMs=%d',
        name,
        t1,
        Date.now() - wall,
      );
  } catch (err) {
    const t1 = new Date().toISOString();
    const message = err instanceof Error ? err.message : String(err);
    log
      .scope(SCOPE)
      .error('%s fail ts=%s err=%s action=%j', name, t1, message, safe);
    throw err;
  }
}

function notImplemented(a: string): never {
  const err = new Error(`Not implemented: ${a}`);
  log.scope(SCOPE).warn(String(err.message));
  throw err;
}

async function dispatchAction(a: Action): Promise<void> {
  switch (a.action) {
    case 'mouse_move': {
      assertNotKilled();
      const [mx, my] = a.coordinate;
      await moveMouse(mx, my);
      return;
    }
    case 'left_click': {
      if (a.text) {
        log
          .scope(SCOPE)
          .warn('left_click: modifier "text" not yet supported; clicking without hold');
      }
      const p = new Point(a.coordinate[0], a.coordinate[1]);
      await click(p.x, p.y, 'left');
      return;
    }
    case 'right_click': {
      if (a.text) {
        log
          .scope(SCOPE)
          .warn('right_click: modifier "text" not yet supported; clicking without hold');
      }
      const p = new Point(a.coordinate[0], a.coordinate[1]);
      await rightClick(p.x, p.y);
      return;
    }
    case 'middle_click':
      return notImplemented('middle_click');
    case 'double_click': {
      if (a.text) {
        log
          .scope(SCOPE)
          .warn('double_click: modifier "text" not yet supported');
      }
      const p = new Point(a.coordinate[0], a.coordinate[1]);
      await doubleClick(p.x, p.y);
      return;
    }
    case 'triple_click':
      return notImplemented('triple_click');
    case 'type':
      assertNotKilled();
      await typeText(a.text);
      return;
    case 'key':
      assertNotKilled();
      await pressKey(a.text);
      return;
    case 'scroll': {
      if (a.text) {
        log
          .scope(SCOPE)
          .warn('scroll: modifier "text" not yet supported');
      }
      assertNotKilled();
      await scroll(a.scroll_direction, a.scroll_amount, a.coordinate);
      return;
    }
    case 'left_click_drag':
      return notImplemented('left_click_drag');
    case 'left_mouse_down':
      return notImplemented('left_mouse_down');
    case 'left_mouse_up':
      return notImplemented('left_mouse_up');
    case 'hold_key':
      return notImplemented('hold_key');
    case 'wait': {
      assertNotKilled();
      await wait(Math.round(a.duration * 1000));
      return;
    }
    case 'screenshot': {
      log
        .scope(SCOPE)
        .info('execute: screenshot is handled outside the input executor; skipping');
      return;
    }
    case 'zoom':
      return notImplemented('zoom');
    default: {
      const _x: never = a;
      throw new Error(`Unknown computer action: ${JSON.stringify(_x)}`);
    }
  }
}

/**
 * Hardcoded integration tests (renderer "Test Executor" panel).
 * **waitLong** is for kill-switch: press Control+Alt+Escape mid-wait to verify stop.
 */
export async function runExecutorSelfTest(kind: ExecutorTestKind): Promise<void> {
  switch (kind) {
    case 'moveMouse':
      await moveMouse(420, 320);
      return;
    case 'clickLeft':
      await click(500, 400, 'left');
      return;
    case 'rightClick':
      await rightClick(500, 400);
      return;
    case 'doubleClick':
      await doubleClick(240, 220);
      return;
    case 'typeText':
      await typeText('hello world');
      return;
    case 'pressKey':
      await pressKey('Escape');
      return;
    case 'keyCombo':
      await keyCombo('Control', 'Shift', 'P');
      return;
    case 'scroll':
      await scroll('down', 3);
      return;
    case 'waitLong':
      await wait(10_000);
      return;
    default: {
      const _ex: never = kind;
      throw new Error(`Unknown executor self-test kind: ${String(_ex)}`);
    }
  }
}
