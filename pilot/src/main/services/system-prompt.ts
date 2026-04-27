import { readFileSync, existsSync } from 'node:fs';
import path from 'node:path';

import { app, screen } from 'electron';

import { log } from '../logger';

const SCOPE = 'system-prompt';

/**
 * Appended in screenshot-only (e.g. Prompt 11) runs so the model describes the screen
 * without other automation.
 */
const SCREENSHOT_ONLY_TEST_APPEND = `

---

## Screenshot-only test mode (diagnostic)

This run is restricted: the user asked only to **see and describe** the screen. Do **not** move the mouse, click, type keys, scroll the UI, or otherwise automate input except the **screenshot** action on the computer tool if you truly need a fresh capture. When you have enough context, **stop calling tools** and answer in **plain text** with your description.`;

const FALLBACK_SYSTEM_BODY = `You are Pilot, an AI agent on a Windows 11 development machine with access to Cursor, terminals, and browsers. Use the **computer** tool; coordinates are in pixels on the primary display ({{PRIMARY_DISPLAY_WIDTH_PX}}×{{PRIMARY_DISPLAY_HEIGHT_PX}}). The user can press **Ctrl+Alt+Esc** to stop you. Screenshot when context is new; explain significant steps; prefer keyboard shortcuts in Cursor (Ctrl+P file picker, Ctrl+L chat, Ctrl+I Composer, Ctrl+\` terminal). One shell command at a time; send Enter as its own action in terminals. If unsure, say so. Never invent commands. When done, stop calling tools and give a plain-text summary. Before destructive operations, state intent and wait one turn. Do not quote secrets from the screen. Current time: {{NOW_LOCAL}} (UTC: {{NOW_ISO}}).`;

function getPrimaryDisplayPixelSize(): { width: number; height: number } {
  const d = screen.getPrimaryDisplay();
  if (process.platform === 'win32') {
    const r = screen.dipToScreenRect(null, d.bounds);
    return { width: r.width, height: r.height };
  }
  return { width: Math.round(d.size.width), height: Math.round(d.size.height) };
}

/**
 * @returns Path to the loaded `system.md` (for logging). Prefer packaged copy, else dev tree.
 */
export function resolveSystemPromptMarkdownPath(): string | null {
  const fromResources = path.join(process.resourcesPath, 'prompts', 'system.md');
  const fromSrc = path.join(
    app.getAppPath(),
    'src',
    'main',
    'services',
    'prompts',
    'system.md',
  );
  if (app.isPackaged && existsSync(fromResources)) {
    return fromResources;
  }
  if (existsSync(fromSrc)) {
    return fromSrc;
  }
  if (existsSync(fromResources)) {
    return fromResources;
  }
  return null;
}

/**
 * Read `system.md` from disk when present; otherwise a minimal inline fallback.
 * In development, editing `src/main/services/prompts/system.md` is picked up on the next
 * `buildSystemPrompt()` call (no rebuild required to change wording).
 */
function readSystemMarkdownOrFallback(): string {
  const resolved = resolveSystemPromptMarkdownPath();
  if (resolved) {
    return readFileSync(resolved, 'utf8');
  }
  log
    .scope(SCOPE)
    .warn(
      'system.md not on disk; using minimal fallback. Add src/main/services/prompts/system.md (dev) or ship resources/prompts (packaged).',
    );
  return FALLBACK_SYSTEM_BODY;
}

function injectRuntimePlaceholders(
  template: string,
  w: number,
  h: number,
  now: Date,
): string {
  const nowIso = now.toISOString();
  const nowLocal = now.toLocaleString(undefined, {
    dateStyle: 'full',
    timeStyle: 'long',
  });
  return template
    .replaceAll('{{PRIMARY_DISPLAY_WIDTH_PX}}', String(w))
    .replaceAll('{{PRIMARY_DISPLAY_HEIGHT_PX}}', String(h))
    .replaceAll('{{NOW_ISO}}', nowIso)
    .replaceAll('{{NOW_LOCAL}}', nowLocal);
}

export type BuildSystemPromptOptions = {
  /**
   * When true (e.g. Prompt 11 agent test), append strict screenshot-only rules.
   */
  onlyScreenshots?: boolean;
  /** For tests; defaults to `new Date()`. */
  now?: Date;
  /** Defaults to primary monitor physical pixels. */
  screenSize?: { width: number; height: number };
};

/**
 * Build the system prompt: load `prompts/system.md` when available, inject screen size
 * and current time, optionally append the screenshot-only test block.
 */
export function buildSystemPrompt(
  options: BuildSystemPromptOptions = {},
): string {
  const { width, height } = options.screenSize ?? getPrimaryDisplayPixelSize();
  const now = options.now ?? new Date();
  const raw = readSystemMarkdownOrFallback();
  let out = injectRuntimePlaceholders(raw, width, height, now);
  if (options.onlyScreenshots) {
    out += SCREENSHOT_ONLY_TEST_APPEND;
  }
  return out.trim();
}
