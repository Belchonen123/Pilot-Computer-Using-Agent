import type { BetaMessageParam } from '@anthropic-ai/sdk/resources/beta/messages/messages';
import type Anthropic from '@anthropic-ai/sdk';

import { log } from '../logger';
import { emitUsageSnapshotToRenderer } from './usage-events';
import { recordUsageForSessionStandard } from './usage-db';
import { PILOT_SUMMARY_MODEL } from '../../shared/pilot-constants';

const MAX_MESSAGES = 50;
const MAX_TOK_EST = 100_000;
const KEEP_RECENT = 20;

const SCOPE = 'compact';

function roughTokenEst(messages: BetaMessageParam[]): number {
  return Math.ceil(JSON.stringify(messages).length / 4);
}

/**
 * Strips image/tool blobs to short labels for the summarizer.
 */
function messagesToTextForSummary(msgs: BetaMessageParam[]): string {
  const lines: string[] = [];
  for (const m of msgs) {
    if (typeof m.content === 'string') {
      lines.push(`${m.role}: ${m.content}`);
      continue;
    }
    if (!Array.isArray(m.content)) {
      continue;
    }
    const parts: string[] = [];
    for (const b of m.content) {
      if (b.type === 'text' && 'text' in b) {
        const t = (b as { text?: string }).text;
        if (typeof t === 'string') {
          parts.push(t);
        }
      } else if (b.type === 'image') {
        parts.push('[image]');
      } else if (b.type === 'tool_use' && 'name' in b) {
        const n = (b as { name?: string }).name;
        parts.push(`[tool_use ${n ?? '?'}]`);
      } else if (b.type === 'tool_result') {
        parts.push('[tool_result]');
      } else {
        parts.push(`[${b.type}]`);
      }
    }
    lines.push(`${m.role}: ${parts.join(' ')}`);
  }
  return lines.join('\n\n');
}

/**
 * Chose how many API messages to keep at the end; ensure `old` is non-empty when possible.
 */
function splitOldAndRecent(msgs: BetaMessageParam[]): {
  old: BetaMessageParam[];
  recent: BetaMessageParam[];
} {
  if (msgs.length < 2) {
    return { old: [], recent: msgs };
  }
  let keepN = Math.min(KEEP_RECENT, msgs.length - 1);
  if (keepN < 1) {
    return { old: [], recent: msgs };
  }
  if (msgs.length > MAX_MESSAGES) {
    keepN = Math.min(KEEP_RECENT, msgs.length - 1);
  } else {
    // token overflow, few message slots: still keep a small recent tail
    keepN = Math.min(keepN, Math.max(3, Math.floor(msgs.length / 2)));
  }
  const recent = msgs.slice(-keepN);
  let old = msgs.slice(0, -keepN);
  while (recent.length > 0 && recent[0]?.role === 'assistant') {
    const shift = recent.shift();
    if (shift) {
      old = [...old, shift];
    }
  }
  if (recent.length === 0) {
    return { old: [], recent: msgs };
  }
  return { old, recent };
}

/**
 * Replaces a prefix of `messages` with one synthetic `user` turn when over limits.
 * Returns a short status line for the UI/audit log, or `null` if no change.
 */
export async function maybeCompactContext(
  client: Anthropic,
  messages: BetaMessageParam[],
  sessionId: string,
): Promise<{
  newMessages: BetaMessageParam[];
  statusLine: string | null;
  addedCostCents: number;
}> {
  const est = roughTokenEst(messages);
  if (messages.length <= MAX_MESSAGES && est <= MAX_TOK_EST) {
    return { newMessages: messages, statusLine: null, addedCostCents: 0 };
  }
  if (messages.length === 0) {
    return { newMessages: messages, statusLine: null, addedCostCents: 0 };
  }

  const { old, recent } = splitOldAndRecent(messages);
  if (old.length === 0 || recent.length === 0) {
    log
      .scope(SCOPE)
      .warn('could not split messages for compact (est=%d, len=%d)', est, messages.length);
    return { newMessages: messages, statusLine: null, addedCostCents: 0 };
  }

  const text = messagesToTextForSummary(old);
  log
    .scope(SCOPE)
    .info('compacting: old=%d recent=%d est=%d', old.length, recent.length, est);

  const resp = await client.messages.create({
    model: PILOT_SUMMARY_MODEL,
    max_tokens: 2048,
    messages: [
      {
        role: 'user',
        content: `Summarize the following prior conversation and tool-use history for context. Be concrete (file names, apps, what was done). Max ~800 words, plain text only.\n\n${text.slice(0, 120_000)}`,
      },
    ],
  });
  const block = resp.content[0];
  const summaryText =
    block?.type === 'text' && 'text' in block
      ? (block as { text: string }).text
      : 'Prior tasks were completed; context was not summarized.';

  const newMessages: BetaMessageParam[] = [
    {
      role: 'user',
      content: `Earlier in this conversation:\n${summaryText}`,
    },
    ...recent,
  ];

  let addedCostCents = 0;
  if (resp.usage) {
    const { costCents } = recordUsageForSessionStandard(
      sessionId,
      PILOT_SUMMARY_MODEL,
      resp.usage,
    );
    addedCostCents = costCents;
    emitUsageSnapshotToRenderer(sessionId);
  }

  return {
    newMessages,
    statusLine: 'Context was summarized to stay within size limits (earlier steps compressed).',
    addedCostCents,
  };
}
