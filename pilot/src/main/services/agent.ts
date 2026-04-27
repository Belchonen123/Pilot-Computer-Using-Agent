import { randomUUID } from 'node:crypto';

import type {
  BetaContentBlock,
  BetaImageBlockParam,
  BetaMessageParam,
  BetaToolResultBlockParam,
  BetaToolUseBlock,
} from '@anthropic-ai/sdk/resources/beta/messages/messages';
import { screen } from 'electron';

import { agentState } from '../agent-state';
import {
  consumePauseRequest,
  waitUntilResumedOrKilled,
} from '../agent-pause';
import { emitAgentEvent } from '../agent-bus';
import { getAnthropicRequestSignal } from '../anthropic-abort';
import { log, sanitizeForLog } from '../logger';
import type { AgentRunResult } from '../../shared/agent-run';
import type { Action } from '../../shared/types';
import { getAnthropicClient } from './anthropic';
import { execute, KillSwitchTriggered } from './executor';
import { getPilotSettings } from './pilot-settings';
import { saveSessionScreenshot } from './session-screenshots';
import {
  captureScreen,
  claudeResizeDimensions,
  resizeForClaude,
} from './screenshot';
import { buildSystemPrompt } from './system-prompt';
import { maybeCompactContext } from './conversation-compact';
import { writeSessionFile } from './session-messages-persistence';
import {
  PILOT_DEFAULT_MAX_AGENT_ITERATIONS,
  PILOT_DEFAULT_MODEL,
} from '../../shared/pilot-constants';
import type { PersistedChatEntry, PersistedSessionFileV1 } from '../../shared/persisted-session';
import {
  addSessionActions,
  ensureSessionRow,
  finalizeSession,
  recordUsageForSession,
} from './usage-db';
import { emitUsageSnapshotToRenderer } from './usage-events';
import {
  buildUserRejectedToolText,
  runActionConfirmIfNeeded,
} from './action-confirm';

const SCOPE = 'agent';

const RESUME_USER_NOTE =
  'The user paused you and may have made changes. Take a fresh screenshot and reassess before continuing.';

/**
 * `claude-sonnet-4-6` (and other 4.6-class models) require
 * `computer_20251124` + `computer-use-2025-11-24`, not `computer_20250124`.
 * @see https://docs.anthropic.com/en/docs/agents-and-tools/computer-use
 */
const COMPUTER_TOOL = {
  type: 'computer_20251124' as const,
  name: 'computer' as const,
};

const COMPUTER_BETAS = ['computer-use-2025-11-24'] as const;

const AGENT_MODEL = PILOT_DEFAULT_MODEL;

/**
 * Approximate Sonnet 4.x list pricing (USD per 1M tokens). For UI only; confirm on
 * https://docs.anthropic.com/en/docs/about-claude/pricing
 */
const SONNET_46_USD_PER_MILLION = { input: 3, output: 15 } as const;

export type AgentSessionOptions = {
  /** @default 8 — `PILOT_DEFAULT_MAX_AGENT_ITERATIONS` in `pilot-constants` */
  maxIterations?: number;
  /** When true, only "screenshot" actions are executed; other tool requests get an error tool_result. */
  onlyScreenshots?: boolean;
  /** Full override. If unset, `buildSystemPrompt` loads `prompts/system.md` and injects runtime context. */
  systemPrompt?: string;
  /** Reuse a session id (one conversation = one id until “New conversation”). */
  sessionId?: string;
};

function estimateCostUsdLegacy(inputTokens: number, outputTokens: number): number {
  return (
    (inputTokens / 1_000_000) * SONNET_46_USD_PER_MILLION.input +
    (outputTokens / 1_000_000) * SONNET_46_USD_PER_MILLION.output
  );
}

function getPrimaryDisplayPixelSize(): { width: number; height: number } {
  const d = screen.getPrimaryDisplay();
  if (process.platform === 'win32') {
    const r = screen.dipToScreenRect(null, d.bounds);
    return { width: r.width, height: r.height };
  }
  return { width: Math.round(d.size.width), height: Math.round(d.size.height) };
}

/**
 * The model uses the **Claude / tool** pixel grid (same as the downscaled image).
 * The executor (nut.js) uses **physical** display pixels. Map when the two differ.
 */
function mapComputerActionToPhysical(
  a: Action,
  model: { w: number; h: number },
  phys: { w: number; h: number },
): Action {
  const mw = Math.max(1, model.w);
  const mh = Math.max(1, model.h);
  const sx = phys.w / mw;
  const sy = phys.h / mh;
  if (Math.abs(sx - 1) < 1e-9 && Math.abs(sy - 1) < 1e-9) {
    return a;
  }
  const p = (x: number, y: number): [number, number] => [
    Math.round(x * sx),
    Math.round(y * sy),
  ];
  const p4 = (r: [number, number, number, number]): [number, number, number, number] => [
    Math.round(r[0] * sx),
    Math.round(r[1] * sy),
    Math.round(r[2] * sx),
    Math.round(r[3] * sy),
  ];
  switch (a.action) {
    case 'screenshot':
    case 'type':
    case 'key':
    case 'hold_key':
    case 'wait':
      return a;
    case 'left_click':
    case 'right_click':
    case 'middle_click':
    case 'double_click':
    case 'triple_click': {
      const [x, y] = p(a.coordinate[0], a.coordinate[1]);
      return { ...a, coordinate: [x, y] };
    }
    case 'mouse_move': {
      const [x, y] = p(a.coordinate[0], a.coordinate[1]);
      return { ...a, coordinate: [x, y] };
    }
    case 'scroll': {
      const [x, y] = p(a.coordinate[0], a.coordinate[1]);
      return { ...a, coordinate: [x, y] };
    }
    case 'left_click_drag': {
      const s = p(a.start_coordinate[0], a.start_coordinate[1]);
      const e = p(a.coordinate[0], a.coordinate[1]);
      return {
        action: 'left_click_drag',
        start_coordinate: s,
        coordinate: e,
      };
    }
    case 'left_mouse_down':
    case 'left_mouse_up': {
      const [x, y] = p(a.coordinate[0], a.coordinate[1]);
      return { ...a, coordinate: [x, y] };
    }
    case 'zoom':
      return { action: 'zoom', region: p4(a.region) };
    default: {
      const _u: never = a;
      return _u;
    }
  }
}

function isRecord(x: unknown): x is Record<string, unknown> {
  return typeof x === 'object' && x !== null && !Array.isArray(x);
}

function num(x: unknown): x is number {
  return typeof x === 'number' && !Number.isNaN(x);
}

function coordPair(x: unknown): x is [number, number] {
  return Array.isArray(x) && x.length === 2 && num(x[0]) && num(x[1]);
}

function region4(x: unknown): x is [number, number, number, number] {
  return (
    Array.isArray(x) &&
    x.length === 4 &&
    num(x[0]) &&
    num(x[1]) &&
    num(x[2]) &&
    num(x[3])
  );
}

/**
 * Parse Anthropic `computer` tool_use `input` into our {@link Action} union; `null` if invalid.
 */
function parseComputerToolInput(raw: unknown): Action | null {
  if (!isRecord(raw)) {
    return null;
  }
  const action = raw.action;
  if (typeof action !== 'string') {
    return null;
  }
  switch (action) {
    case 'screenshot':
      return { action: 'screenshot' };
    case 'wait': {
      const duration = raw.duration;
      return num(duration) ? { action: 'wait', duration } : null;
    }
    case 'left_click':
    case 'right_click':
    case 'middle_click':
    case 'double_click':
    case 'triple_click':
    case 'mouse_move': {
      if (!coordPair(raw.coordinate)) {
        return null;
      }
      const text = raw.text;
      const base = { coordinate: raw.coordinate } as const;
      if (action === 'mouse_move') {
        return { action: 'mouse_move', coordinate: base.coordinate };
      }
      if (action === 'left_click') {
        return typeof text === 'string'
          ? { action: 'left_click', coordinate: base.coordinate, text }
          : { action: 'left_click', coordinate: base.coordinate };
      }
      if (action === 'right_click') {
        return typeof text === 'string'
          ? { action: 'right_click', coordinate: base.coordinate, text }
          : { action: 'right_click', coordinate: base.coordinate };
      }
      if (action === 'middle_click') {
        return { action: 'middle_click', coordinate: base.coordinate };
      }
      if (action === 'double_click') {
        return typeof text === 'string'
          ? { action: 'double_click', coordinate: base.coordinate, text }
          : { action: 'double_click', coordinate: base.coordinate };
      }
      return { action: 'triple_click', coordinate: base.coordinate };
    }
    case 'type': {
      const t = raw.text;
      return typeof t === 'string' ? { action: 'type', text: t } : null;
    }
    case 'key': {
      const t = raw.text;
      return typeof t === 'string' ? { action: 'key', text: t } : null;
    }
    case 'hold_key': {
      const t = raw.text;
      const duration = raw.duration;
      return typeof t === 'string' && num(duration)
        ? { action: 'hold_key', text: t, duration }
        : null;
    }
    case 'scroll': {
      if (!coordPair(raw.coordinate)) {
        return null;
      }
      const sd = raw.scroll_direction;
      const sa = raw.scroll_amount;
      const text = raw.text;
      if (
        sd !== 'up' &&
        sd !== 'down' &&
        sd !== 'left' &&
        sd !== 'right'
      ) {
        return null;
      }
      if (!num(sa)) {
        return null;
      }
      return typeof text === 'string'
        ? {
            action: 'scroll',
            coordinate: raw.coordinate,
            scroll_direction: sd,
            scroll_amount: sa,
            text,
          }
        : {
            action: 'scroll',
            coordinate: raw.coordinate,
            scroll_direction: sd,
            scroll_amount: sa,
          };
    }
    case 'left_click_drag': {
      if (!coordPair(raw.start_coordinate) || !coordPair(raw.coordinate)) {
        return null;
      }
      return {
        action: 'left_click_drag',
        start_coordinate: raw.start_coordinate,
        coordinate: raw.coordinate,
      };
    }
    case 'left_mouse_down':
    case 'left_mouse_up': {
      if (!coordPair(raw.coordinate)) {
        return null;
      }
      return action === 'left_mouse_down'
        ? { action: 'left_mouse_down', coordinate: raw.coordinate }
        : { action: 'left_mouse_up', coordinate: raw.coordinate };
    }
    case 'zoom': {
      if (!region4(raw.region)) {
        return null;
      }
      return { action: 'zoom', region: raw.region };
    }
    default:
      return null;
  }
}

function extractVisibleTextFromAssistantContent(
  content: Array<BetaContentBlock>,
): string {
  const parts: string[] = [];
  for (const block of content) {
    if (block.type === 'text' && 'text' in block && typeof block.text === 'string') {
      parts.push(block.text);
    }
  }
  return parts.join('\n').trim();
}

function formatBlocksSummary(content: Array<BetaContentBlock>): string {
  return content
    .map((b) => {
      if (b.type === 'text' && 'text' in b) {
        return (b as { text?: string }).text?.slice(0, 200) ?? '';
      }
      if (b.type === 'tool_use') {
        return `[tool ${(b as { name?: string }).name ?? '?'}]`;
      }
      if (b.type === 'thinking' && 'thinking' in b) {
        return '[thinking]';
      }
      return `[${b.type}]`;
    })
    .filter(Boolean)
    .join(' ')
    .slice(0, 500);
}

function makeImageResultBlock(base64: string): BetaImageBlockParam {
  return {
    type: 'image',
    source: { type: 'base64', media_type: 'image/png', data: base64 },
  };
}

/**
 * The main computer-use session: screenshots → Claude (beta) → tool execution → tool_result with new image.
 */
export class AgentSession {
  readonly id: string;

  /**
   * Messages sent to the Messages API (user/assistant), built incrementally. Starts empty; each
   * `runTask` appends a new user turn and continues the loop (same conversation = same `id`).
   */
  messages: BetaMessageParam[] = [];

  private readonly maxIterations: number;

  private readonly onlyScreenshots: boolean;

  /** Set from `buildSystemPrompt` each run (unless a full custom prompt was passed in the constructor). */
  private systemPrompt: string;

  private readonly hasCustomSystemPrompt: boolean;

  /** 1-based counter for `sessions/<id>/screenshots/NNN.png` and `screenshot_taken.sequence`. */
  private sessionScreenshotCount = 0;

  private persisted: PersistedSessionFileV1 | null = null;

  constructor(options: AgentSessionOptions = {}) {
    this.id = options.sessionId ?? randomUUID();
    this.maxIterations =
      options.maxIterations ?? PILOT_DEFAULT_MAX_AGENT_ITERATIONS;
    this.onlyScreenshots = options.onlyScreenshots ?? false;
    this.hasCustomSystemPrompt = options.systemPrompt != null;
    this.systemPrompt =
      options.systemPrompt ??
      buildSystemPrompt({ onlyScreenshots: this.onlyScreenshots });
  }

  private ensurePersistedForTask(task: string): void {
    if (this.persisted) {
      return;
    }
    const at = new Date().toISOString();
    this.persisted = {
      version: 1,
      sessionId: this.id,
      createdAt: at,
      updatedAt: at,
      firstUserMessage: task,
      entries: [],
    };
  }

  private appendPersisted(entry: PersistedChatEntry): void {
    if (!this.persisted) {
      return;
    }
    this.persisted.entries.push(entry);
    this.persisted.updatedAt = new Date().toISOString();
    writeSessionFile(this.persisted);
  }

  private emitStatus(
    next: 'idle' | 'running' | 'paused' | 'killed',
    previous?: 'idle' | 'running' | 'paused' | 'killed',
  ): void {
    emitAgentEvent({
      type: 'status_changed',
      id: randomUUID(),
      status: next,
      previous,
      timestamp: new Date().toISOString(),
    });
  }

  /**
   * Appends a user task (with fresh screenshot) and runs until completion, kill, or iteration cap.
   * The same `AgentSession` can be `runTask`’d again to continue the same conversation.
   */
  async runTask(task: string): Promise<AgentRunResult> {
    const tStart = Date.now();
    let inputTokens = 0;
    let outputTokens = 0;
    let runCostCents = 0;
    let actionsTaken = 0;

    if (agentState.isKilled()) {
      return this.emitRunComplete({
        sessionId: this.id,
        status: 'error',
        summary:
          'Agent is in the killed state. Choose Reset to idle in the UI, then try again.',
        actionsTaken: 0,
        durationMs: Date.now() - tStart,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
      });
    }

    const previous = agentState.getStatus();
    agentState.setStatus('running');
    this.emitStatus('running', previous);

    const client = (() => {
      try {
        return getAnthropicClient();
      } catch (e) {
        const message = e instanceof Error ? e.message : String(e);
        log.scope(SCOPE).error('no Anthropic client: %s', sanitizeForLog(message));
        this.emitError('missing_key', message);
        this.finishRunningToIdle();
        return null;
      }
    })();
    if (!client) {
      return this.emitRunComplete({
        sessionId: this.id,
        status: 'error',
        summary: 'ANTHROPIC_API_KEY is missing or invalid.',
        actionsTaken: 0,
        durationMs: Date.now() - tStart,
        inputTokens: 0,
        outputTokens: 0,
        estimatedCostUsd: 0,
      });
    }

    ensureSessionRow(this.id, task);
    this.ensurePersistedForTask(task);

    const { newMessages, statusLine, addedCostCents } = await maybeCompactContext(
      client,
      this.messages,
      this.id,
    );
    runCostCents += addedCostCents;
    this.messages = newMessages;
    if (statusLine) {
      const noteId = randomUUID();
      const at = new Date().toISOString();
      emitAgentEvent({
        type: 'session_note',
        id: noteId,
        text: statusLine,
        timestamp: at,
      });
      this.appendPersisted({
        type: 'status',
        id: noteId,
        text: statusLine,
        at,
        tone: 'info',
      });
    }

    let iteration = 0;
    let lastText = '';
    let stopSummary = 'Completed.';

    try {
      // User turn for this request: text + one screenshot. Tool + system use the
      // **resized** image pixel grid so they match the base64 the model reasons over.
      const firstBuffer = await captureScreen();
      const physDisplay = getPrimaryDisplayPixelSize();
      const modelDisplay = await claudeResizeDimensions(firstBuffer);
      if (!this.hasCustomSystemPrompt) {
        this.systemPrompt = buildSystemPrompt({
          onlyScreenshots: this.onlyScreenshots,
          screenSize: { width: modelDisplay.width, height: modelDisplay.height },
        });
      }
      const display_width_px = modelDisplay.width;
      const display_height_px = modelDisplay.height;
      const tools: [
        {
          type: 'computer_20251124';
          name: 'computer';
          display_width_px: number;
          display_height_px: number;
          /** Leave false until executor fully supports `zoom` (see `executor.ts`). */
          enable_zoom?: boolean;
        },
      ] = [
        {
          ...COMPUTER_TOOL,
          display_width_px,
          display_height_px,
          enable_zoom: false,
        },
      ];
      const firstB64 = await resizeForClaude(firstBuffer);
      const userTurnAt = new Date().toISOString();
      const userTurnId = randomUUID();
      this.messages.push({
        role: 'user',
        content: [
          { type: 'text', text: task },
          makeImageResultBlock(firstB64),
        ],
      });
      this.appendPersisted({
        type: 'user',
        id: userTurnId,
        text: task,
        at: userTurnAt,
      });
      this.emitSessionScreenshot(firstBuffer, 'initial');
      log.scope(SCOPE).info(
        'session %s: user turn screenshot ok (claude bytes=%d, model/tool %d×%d, physical %d×%d)',
        this.id,
        firstB64.length,
        display_width_px,
        display_height_px,
        physDisplay.width,
        physDisplay.height,
      );

      while (iteration < this.maxIterations) {
        if (agentState.isKilled()) {
          stopSummary = 'Stopped by kill switch.';
          this.emitKilled();
          return this.endRunWithDb(
            this.buildResult('killed', stopSummary, actionsTaken, tStart, inputTokens, outputTokens, runCostCents),
            'killed',
          );
        }

        if (consumePauseRequest()) {
          const pausedAt = new Date().toISOString();
          agentState.enterPaused(pausedAt);
          this.emitStatus('paused', 'running');
          // eslint-disable-next-line no-await-in-loop
          const outcome = await waitUntilResumedOrKilled();
          if (outcome === 'killed') {
            stopSummary = 'Stopped by kill switch.';
            this.emitKilled();
            return this.endRunWithDb(
              this.buildResult('killed', stopSummary, actionsTaken, tStart, inputTokens, outputTokens, runCostCents),
              'killed',
            );
          }
          if (outcome === 'aborted') {
            return this.endRunWithDb(
              this.buildResult(
                'error',
                'Session ended (reset to idle while paused).',
                actionsTaken,
                tStart,
                inputTokens,
                outputTokens,
                runCostCents,
              ),
              'error',
            );
          }
          agentState.resumeToRunning();
          this.emitStatus('running', 'paused');
          // eslint-disable-next-line no-await-in-loop
          const postResumeBuf = await captureScreen();
          // eslint-disable-next-line no-await-in-loop
          const postResumeB64 = await resizeForClaude(postResumeBuf);
          this.emitSessionScreenshot(postResumeBuf, 'after-pause');
          const resumeUserAt = new Date().toISOString();
          const resumeUserId = randomUUID();
          this.messages.push({
            role: 'user',
            content: [
              { type: 'text', text: RESUME_USER_NOTE },
              makeImageResultBlock(postResumeB64),
            ],
          });
          this.appendPersisted({
            type: 'user',
            id: resumeUserId,
            text: RESUME_USER_NOTE,
            at: resumeUserAt,
          });
        }

        let message: Awaited<
          ReturnType<typeof client.beta.messages.create>
        >;
        try {
          // Non-streaming beta message; 2025-11-24 beta matches computer_20251124 tool.
          message = await client.beta.messages.create(
            {
              model: AGENT_MODEL,
              max_tokens: 8096,
              betas: [...COMPUTER_BETAS],
              system: this.systemPrompt,
              // SDK tool union is version-narrow; shape matches `computer_20251124`
              // eslint-disable-next-line @typescript-eslint/no-explicit-any, @typescript-eslint/no-unsafe-assignment -- see above
              tools: tools as any,
              messages: this.messages,
            },
            { signal: getAnthropicRequestSignal() },
          );
        } catch (e) {
          const messageText = e instanceof Error ? e.message : String(e);
          log.scope(SCOPE).error('API error: %s', sanitizeForLog(messageText));
          this.emitError('api_error', messageText);
          return this.endRunWithDb(
            this.buildResult('error', messageText, actionsTaken, tStart, inputTokens, outputTokens, runCostCents),
            'error',
          );
        }

        if (message.usage) {
          inputTokens += message.usage.input_tokens ?? 0;
          outputTokens += message.usage.output_tokens ?? 0;
          const { costCents: apiCents } = recordUsageForSession(
            this.id,
            AGENT_MODEL,
            message.usage,
          );
          runCostCents += apiCents;
          emitUsageSnapshotToRenderer(this.id);
        }

        for (const block of message.content) {
          if (block.type === 'thinking' && 'thinking' in block) {
            const prev = (block as { thinking?: string }).thinking ?? '';
            emitAgentEvent({
              type: 'claude_thinking',
              id: randomUUID(),
              preview: prev.slice(0, 800),
              timestamp: new Date().toISOString(),
            });
          } else if (block.type === 'redacted_thinking') {
            emitAgentEvent({
              type: 'claude_thinking',
              id: randomUUID(),
              preview: '[redacted thinking]',
              timestamp: new Date().toISOString(),
            });
          }
        }

        const text = extractVisibleTextFromAssistantContent(message.content);
        if (text) {
          lastText = text;
        }
        const blockSummary = formatBlocksSummary(message.content);
        const summaryText = text
          ? String(sanitizeForLog(text.slice(0, 400)))
          : String(sanitizeForLog(blockSummary));
        const claudeT = new Date().toISOString();
        const claudeId = randomUUID();
        emitAgentEvent({
          type: 'claude_responded',
          id: claudeId,
          summary: summaryText,
          timestamp: claudeT,
        });
        this.appendPersisted({
          type: 'assistant',
          id: claudeId,
          text: summaryText,
          at: claudeT,
        });

        const toolUses = message.content.filter(
          (b): b is BetaToolUseBlock => b.type === 'tool_use',
        );
        if (toolUses.length === 0) {
          stopSummary = lastText || 'Model finished with no tool calls.';
          return this.endRunWithDb(
            this.buildResult('completed', stopSummary, actionsTaken, tStart, inputTokens, outputTokens, runCostCents),
            'completed',
          );
        }

        this.messages.push({
          role: 'assistant',
          // Response blocks are a superset of assistant input params for the next request.
          content: message.content as BetaMessageParam['content'],
        });

        const toolResultBlocks: BetaToolResultBlockParam[] = [];
        for (const tu of toolUses) {
          if (agentState.isKilled()) {
            stopSummary = 'Stopped by kill switch.';
            this.emitKilled();
            return this.endRunWithDb(
            this.buildResult('killed', stopSummary, actionsTaken, tStart, inputTokens, outputTokens, runCostCents),
            'killed',
          );
          }
          if (tu.name !== 'computer') {
            toolResultBlocks.push({
              type: 'tool_result',
              tool_use_id: tu.id,
              is_error: true,
              content: 'Only the built-in "computer" tool is supported in Pilot.',
            });
            continue;
          }

          const parsed = parseComputerToolInput(tu.input);
          if (parsed === null) {
            toolResultBlocks.push({
              type: 'tool_result',
              tool_use_id: tu.id,
              is_error: true,
              content: 'Invalid or unsupported tool input for the computer tool.',
            });
            continue;
          }

          if (this.onlyScreenshots && parsed.action !== 'screenshot') {
            log.scope(SCOPE).info(
              'skipping disallowed action in screenshot-only mode: %s',
              parsed.action,
            );
            // eslint-disable-next-line no-await-in-loop
            const b = await captureScreen();
            // eslint-disable-next-line no-await-in-loop
            const b64 = await resizeForClaude(b);
            toolResultBlocks.push({
              type: 'tool_result',
              tool_use_id: tu.id,
              is_error: true,
              content: [
                {
                  type: 'text',
                  text: 'This test run is restricted to screenshots only. The requested action was not executed. Current screen capture:',
                },
                makeImageResultBlock(b64),
              ],
            });
            const rejectAxId = randomUUID();
            const rejectAt = new Date().toISOString();
            const rejectPath = this.emitSessionScreenshot(
              b,
              `reject-${tu.id.slice(0, 8)}`,
            );
            this.appendPersisted({
              type: 'action',
              id: rejectAxId,
              planId: `${this.id}-reject-${tu.id.slice(0, 8)}`,
              action: parsed,
              success: false,
              errorMessage: 'Screenshot-only mode: action not executed',
              screenshotPath: rejectPath,
              at: rejectAt,
            });
            continue;
          }

          const planId = `${this.id}-${iteration}-${tu.id.slice(0, 8)}`;
          emitAgentEvent({
            type: 'action_planned',
            id: randomUUID(),
            planId,
            action: parsed,
            timestamp: new Date().toISOString(),
          });

          // eslint-disable-next-line no-await-in-loop
          const confirmStep = await runActionConfirmIfNeeded({
            planId,
            action: parsed,
            toolUseId: tu.id,
          });
          if (confirmStep === 'killed') {
            stopSummary = 'Stopped by kill switch while awaiting action approval.';
            this.emitKilled();
            return this.endRunWithDb(
              this.buildResult(
                'killed',
                stopSummary,
                actionsTaken,
                tStart,
                inputTokens,
                outputTokens,
                runCostCents,
              ),
              'killed',
            );
          }
          if (confirmStep !== 'proceed') {
            const rj = confirmStep;
            const msg = buildUserRejectedToolText(rj.userReason);
            const rxId = randomUUID();
            const rxAt = new Date().toISOString();
            toolResultBlocks.push({
              type: 'tool_result',
              tool_use_id: tu.id,
              is_error: true,
              content: msg,
            });
            emitAgentEvent({
              type: 'action_executed',
              id: rxId,
              planId,
              action: parsed,
              success: false,
              errorMessage: 'User rejected this action',
              timestamp: rxAt,
            });
            this.appendPersisted({
              type: 'action',
              id: rxId,
              planId,
              action: parsed,
              success: false,
              errorMessage: 'User rejected this action',
              at: rxAt,
            });
            continue;
          }

          if (parsed.action === 'screenshot') {
            // No executor call: a new capture is the tool result the model expects.
            // eslint-disable-next-line no-await-in-loop
            const shotBuf = await captureScreen();
            // eslint-disable-next-line no-await-in-loop
            const shotB64 = await resizeForClaude(shotBuf);
            const axId = randomUUID();
            const axAt = new Date().toISOString();
            emitAgentEvent({
              type: 'action_executed',
              id: axId,
              planId,
              action: parsed,
              success: true,
              timestamp: axAt,
            });
            toolResultBlocks.push({
              type: 'tool_result',
              tool_use_id: tu.id,
              content: [makeImageResultBlock(shotB64)],
            });
            const shotPath = this.emitSessionScreenshot(
              shotBuf,
              `screenshot-tool-${tu.id.slice(0, 8)}`,
            );
            this.appendPersisted({
              type: 'action',
              id: axId,
              planId,
              action: parsed,
              success: true,
              screenshotPath: shotPath,
              at: axAt,
            });
            continue;
          }

          let execOk = true;
          let execError: string | undefined;
          const toExecute = mapComputerActionToPhysical(
            parsed,
            { w: display_width_px, h: display_height_px },
            { w: physDisplay.width, h: physDisplay.height },
          );
          try {
            // eslint-disable-next-line no-await-in-loop
            await execute(toExecute);
            actionsTaken += 1;
          } catch (e) {
            if (e instanceof KillSwitchTriggered) {
              this.emitKilled();
              return this.endRunWithDb(
                this.buildResult(
                  'killed',
                  'Stopped by kill switch during execution.',
                  actionsTaken,
                  tStart,
                  inputTokens,
                  outputTokens,
                  runCostCents,
                ),
                'killed',
              );
            }
            execOk = false;
            execError = e instanceof Error ? e.message : String(e);
          }
          const exId = randomUUID();
          const exAt = new Date().toISOString();
          emitAgentEvent({
            type: 'action_executed',
            id: exId,
            planId,
            action: toExecute,
            success: execOk,
            errorMessage: execError,
            timestamp: exAt,
          });
          if (!execOk) {
            toolResultBlocks.push({
              type: 'tool_result',
              tool_use_id: tu.id,
              is_error: true,
              content: execError ?? 'Action failed',
            });
            this.appendPersisted({
              type: 'action',
              id: exId,
              planId,
              action: toExecute,
              success: false,
              errorMessage: execError,
              at: exAt,
            });
            continue;
          }

          // eslint-disable-next-line no-await-in-loop
          const shotBuf = await captureScreen();
          // eslint-disable-next-line no-await-in-loop
          const shotB64 = await resizeForClaude(shotBuf);
          toolResultBlocks.push({
            type: 'tool_result',
            tool_use_id: tu.id,
            content: [makeImageResultBlock(shotB64)],
          });
          const postPath = this.emitSessionScreenshot(shotBuf, `post-${tu.id.slice(0, 8)}`);
          this.appendPersisted({
            type: 'action',
            id: exId,
            planId,
            action: toExecute,
            success: true,
            screenshotPath: postPath,
            at: exAt,
          });
        }

        this.messages.push({ role: 'user', content: toolResultBlocks });
        iteration += 1;
      }

      return this.endRunWithDb(
        this.buildResult(
          'max_iterations',
          `Stopped after ${String(this.maxIterations)} iterations (safety cap). Last model text: ${lastText.slice(0, 200)}`,
          actionsTaken,
          tStart,
          inputTokens,
          outputTokens,
          runCostCents,
        ),
        'max_iterations',
      );
    } finally {
      this.finishRunningToIdle();
    }
  }

  private finishRunningToIdle(): void {
    if (agentState.isKilled()) {
      return;
    }
    const s = agentState.getStatus();
    if (s === 'running' || s === 'paused') {
      agentState.setStatus('idle');
      this.emitStatus('idle', s);
    }
  }

  /** @returns File path if screenshots are saved to disk, else `undefined`. */
  private emitSessionScreenshot(
    buffer: Buffer,
    label?: string,
  ): string | undefined {
    this.sessionScreenshotCount += 1;
    const seq = this.sessionScreenshotCount;
    const persist = getPilotSettings().saveScreenshots;
    const { filePath } = saveSessionScreenshot(
      buffer,
      this.id,
      seq,
      persist,
    );
    emitAgentEvent({
      type: 'screenshot_taken',
      id: randomUUID(),
      label,
      filePath: filePath ?? undefined,
      sequence: seq,
      timestamp: new Date().toISOString(),
    });
    return filePath ?? undefined;
  }

  private emitRunComplete(result: AgentRunResult): AgentRunResult {
    emitAgentEvent({
      type: 'agent_run_complete',
      id: randomUUID(),
      result,
      timestamp: new Date().toISOString(),
    });
    return result;
  }

  private endRunWithDb(
    result: AgentRunResult,
    dbStatus: 'completed' | 'error' | 'killed' | 'max_iterations',
  ): AgentRunResult {
    addSessionActions(this.id, result.actionsTaken);
    finalizeSession(this.id, dbStatus);
    emitUsageSnapshotToRenderer(this.id);
    return this.emitRunComplete(result);
  }

  private buildResult(
    status: AgentRunResult['status'],
    summary: string,
    actionsTaken: number,
    tStart: number,
    inputTokens: number,
    outputTokens: number,
    runCostCents: number,
  ): AgentRunResult {
    const estimated =
      runCostCents > 0
        ? runCostCents / 100
        : estimateCostUsdLegacy(inputTokens, outputTokens);
    return {
      sessionId: this.id,
      status,
      summary,
      actionsTaken,
      durationMs: Date.now() - tStart,
      inputTokens,
      outputTokens,
      estimatedCostUsd: estimated,
    };
  }

  private emitError(code: string, message: string): void {
    emitAgentEvent({
      type: 'error',
      id: randomUUID(),
      code,
      message: String(sanitizeForLog(message)),
      timestamp: new Date().toISOString(),
    });
  }

  private emitKilled(): void {
    emitAgentEvent({
      type: 'killed',
      id: randomUUID(),
      reason: 'kill_switch',
      timestamp: new Date().toISOString(),
    });
  }
}

const DEFAULT_TEST_TASK =
  "Take a screenshot and describe what's on the screen.";

/**
 * Test entry point: one session with **screenshot-only** execution (no mouse/keyboard),
 * for the "Test Agent" button in the renderer.
 */
export async function runAgentTest(
  task: string = DEFAULT_TEST_TASK,
): Promise<AgentRunResult> {
  const session = new AgentSession({
    onlyScreenshots: true,
    maxIterations: PILOT_DEFAULT_MAX_AGENT_ITERATIONS,
  });
  return session.runTask(task);
}
