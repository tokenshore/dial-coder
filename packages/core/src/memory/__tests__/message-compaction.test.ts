/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect } from 'vitest';
import { compactMessages } from '../message-compaction.js';
import type { Message } from '../../llm/types.js';

const estimateChars = (msgs: Message[]): number =>
  msgs.reduce((sum, m) => sum + m.content.length, 0);

function makeMessages(
  systemCount: number,
  userCount: number,
  size = 10,
): Message[] {
  const msgs: Message[] = [];
  for (let i = 0; i < systemCount; i++) {
    msgs.push({ role: 'system', content: `sys-${i}:${'S'.repeat(size)}` });
  }
  for (let i = 0; i < userCount; i++) {
    msgs.push({
      role: i % 2 === 0 ? 'user' : 'assistant',
      content: `msg-${i}:${'X'.repeat(size)}`,
    });
  }
  return msgs;
}

describe('compactMessages', () => {
  it('returns messages unchanged with tierApplied=null when under budget', () => {
    const msgs = makeMessages(1, 4, 10);
    const total = estimateChars(msgs);

    const result = compactMessages(msgs, estimateChars, total);

    expect(result.tierApplied).toBeNull();
    expect(result.messages).toBe(msgs);
    expect(result.tokensBefore).toBe(total);
    expect(result.tokensAfter).toBe(total);
  });

  it('applies snip tier first when halving non-system messages fits the budget', () => {
    // 1 system + 12 non-system messages; snip keeps 6 non-system (7 total)
    const msgs = makeMessages(1, 12, 10);
    const tokensBefore = estimateChars(msgs);
    const expectedSnipTokens = estimateChars([msgs[0], ...msgs.slice(-6)]);

    const result = compactMessages(msgs, estimateChars, expectedSnipTokens);

    expect(result.tierApplied).toBe('snip');
    expect(result.tokensBefore).toBe(tokensBefore);
    expect(result.tokensAfter).toBe(expectedSnipTokens);
    expect(result.messages).toEqual([msgs[0], ...msgs.slice(-6)]);
  });

  it('falls through to micro tier when snip is still over budget', () => {
    // 1 system + 12 non-system: snip keeps 6, micro keeps 4
    const msgs = makeMessages(1, 12, 10);
    const tokensBefore = estimateChars(msgs);
    const expectedMicroTokens = estimateChars([msgs[0], ...msgs.slice(-4)]);

    const result = compactMessages(msgs, estimateChars, expectedMicroTokens);

    expect(result.tierApplied).toBe('micro');
    expect(result.tokensBefore).toBe(tokensBefore);
    expect(result.tokensAfter).toBe(expectedMicroTokens);
    expect(result.messages).toEqual([msgs[0], ...msgs.slice(-4)]);
  });

  it('falls through to collapse tier when micro is still over budget', () => {
    // 1 system + 12 long non-system: snip keeps 6, micro keeps 4, collapse keeps 3 + summary
    const msgs = makeMessages(1, 12, 120);
    const tokensBefore = estimateChars(msgs);
    const microTokens = estimateChars([msgs[0], ...msgs.slice(-4)]);
    const collapseSummaryLen =
      '[1 earlier messages omitted for brevity. Key context preserved in system prompt.]'
        .length;
    const collapseTokens =
      estimateChars([msgs[0], ...msgs.slice(-3)]) + collapseSummaryLen;
    expect(collapseTokens).toBeLessThan(microTokens);

    const result = compactMessages(msgs, estimateChars, collapseTokens);

    expect(result.tierApplied).toBe('collapse');
    expect(result.tokensBefore).toBe(tokensBefore);
    expect(result.tokensAfter).toBe(collapseTokens);
    expect(result.messages[0]).toEqual(msgs[0]);
    expect(result.messages[1].content).toContain('1 earlier messages omitted');
    expect(result.messages.slice(2)).toEqual(msgs.slice(-3));
  });

  it('falls through to auto tier when collapse is still over budget', () => {
    const msgs = makeMessages(1, 12, 120);
    const tokensBefore = estimateChars(msgs);
    const autoSummaryLen =
      '[Session history compacted due to token limits. Refer to system prompt for context.]'
        .length;
    const autoTokens = msgs[0].content.length + autoSummaryLen;

    const result = compactMessages(msgs, estimateChars, autoTokens);

    expect(result.tierApplied).toBe('auto');
    expect(result.tokensBefore).toBe(tokensBefore);
    expect(result.tokensAfter).toBe(autoTokens);
    expect(result.messages).toHaveLength(2);
    expect(result.messages[0]).toEqual(msgs[0]);
    expect(result.messages[1].content).toContain('Session history compacted');
  });

  it('preserves all system messages in original order across every tier', () => {
    const sys1: Message = { role: 'system', content: 'sys-first' };
    const sys2: Message = { role: 'system', content: 'sys-second' };
    const sys3: Message = { role: 'system', content: 'sys-third' };
    const nonSys = Array.from({ length: 10 }, (_, i) => ({
      role: 'user' as const,
      content: `u-${i}:${'A'.repeat(100)}`,
    }));
    const msgs: Message[] = [
      sys1,
      nonSys[0],
      sys2,
      ...nonSys.slice(1, 5),
      sys3,
      ...nonSys.slice(5),
    ];

    for (const budget of [
      estimateChars([sys1, sys2, sys3, ...nonSys.slice(-5)]), // snip
      estimateChars([sys1, sys2, sys3, ...nonSys.slice(-4)]), // micro
      estimateChars([sys1, sys2, sys3, ...nonSys.slice(-3)]) + 85, // collapse
      0, // auto
    ]) {
      const result = compactMessages(msgs, estimateChars, budget);
      expect(result.tierApplied).not.toBeNull();
      const keptSystems = result.messages.filter((m) => m.role === 'system');
      expect(keptSystems).toEqual([sys1, sys2, sys3]);
    }
  });

  describe('edge cases', () => {
    it('handles an empty message list', () => {
      const result = compactMessages([], estimateChars, 100);
      expect(result.tierApplied).toBeNull();
      expect(result.messages).toEqual([]);
      expect(result.tokensBefore).toBe(0);
      expect(result.tokensAfter).toBe(0);
    });

    it('handles only system messages', () => {
      const msgs = makeMessages(2, 0, 50);
      const result = compactMessages(msgs, estimateChars, 10);

      expect(result.tierApplied).toBe('auto');
      expect(result.messages.filter((m) => m.role === 'system')).toEqual(msgs);
    });

    it('handles a single non-system message over budget', () => {
      const msgs: Message[] = [{ role: 'user', content: 'A'.repeat(200) }];
      const result = compactMessages(msgs, estimateChars, 100);

      expect(result.tierApplied).toBe('auto');
      expect(result.tokensBefore).toBe(200);
      expect(result.messages).toHaveLength(1);
      expect(result.messages[0].content).toContain('Session history compacted');
    });
  });
});
