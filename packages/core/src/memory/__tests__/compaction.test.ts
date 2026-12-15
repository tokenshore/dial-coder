/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, afterEach } from 'vitest';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { ProjectMemory } from '../project-memory.js';
import { MemoryCompactor } from '../compaction.js';
import type { SessionDecision } from '../types.js';

function daysAgoIso(days: number): string {
  const date = new Date();
  date.setDate(date.getDate() - days);
  return date.toISOString();
}

describe('MemoryCompactor', () => {
  let tempDir: string;
  let projectMemory: ProjectMemory;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(
      path.join(os.tmpdir(), 'memory-compactor-test-'),
    );
    projectMemory = new ProjectMemory(tempDir);
    await projectMemory.initialize();
  });

  afterEach(async () => {
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  describe('compactProject - stale decision removal', () => {
    it('removes old unreferenced non-high-confidence decisions while keeping referenced, high-confidence, and recent ones', async () => {
      const inputs: SessionDecision[] = [
        {
          scope: 'auth',
          type: 'pattern',
          summary: 'Stale unreferenced medium decision',
          reasoning: 'Should be removed',
          confidence: 'medium',
        },
        {
          scope: 'auth',
          type: 'pattern',
          summary: 'Old referenced low decision',
          reasoning: 'Should be kept because referenced',
          confidence: 'low',
        },
        {
          scope: 'auth',
          type: 'invariant',
          summary: 'Old unreferenced high confidence decision',
          reasoning: 'Should be kept because high confidence',
          confidence: 'high',
        },
        {
          scope: 'auth',
          type: 'pattern',
          summary: 'Recent unreferenced low decision',
          reasoning: 'Should be kept because recent',
          confidence: 'low',
        },
      ];

      for (const item of inputs) {
        await projectMemory.addDecision(item, 'session-001');
      }

      const decisions = await projectMemory.loadDecisions();
      const oldDate = daysAgoIso(60);
      const recentDate = daysAgoIso(2);

      decisions[0].source.date = oldDate;
      decisions[0].metadata.timesReferenced = 0;

      decisions[1].source.date = oldDate;
      decisions[1].metadata.timesReferenced = 2;

      decisions[2].source.date = oldDate;
      decisions[2].metadata.timesReferenced = 0;

      decisions[3].source.date = recentDate;
      decisions[3].metadata.timesReferenced = 0;

      await projectMemory.rewriteDecisions(decisions);

      const compactor = new MemoryCompactor(projectMemory, {
        staleThresholdDays: 30,
      });
      const result = await compactor.compactProject();

      expect(result.decisionsRemoved).toBe(1);
      expect(result.decisionsMerged).toBe(0);

      const remaining = await projectMemory.loadDecisions();
      const summaries = remaining.map((d) => d.summary);
      expect(summaries).not.toContain('Stale unreferenced medium decision');
      expect(summaries).toContain('Old referenced low decision');
      expect(summaries).toContain('Old unreferenced high confidence decision');
      expect(summaries).toContain('Recent unreferenced low decision');
      expect(remaining).toHaveLength(3);
    });
  });

  describe('compactProject - merging similar decisions', () => {
    it('does not merge decisions when a scope has 5 or fewer decisions', async () => {
      for (let i = 0; i < 5; i++) {
        await projectMemory.addDecision(
          {
            scope: 'api',
            type: 'pattern',
            summary: 'Validate request payload schema before persistence',
            reasoning: `Reason ${i}`,
            confidence: 'high',
          },
          'session-001',
        );
      }

      const compactor = new MemoryCompactor(projectMemory);
      const result = await compactor.compactProject();

      expect(result.decisionsMerged).toBe(0);
      expect(await projectMemory.loadDecisions()).toHaveLength(5);
    });

    it('merges near-duplicate decisions when a scope has more than 5 decisions', async () => {
      const summaries = [
        'Validate request payload schema before database persistence',
        'Validate request payload schema before persistence layer',
        'Validate request payload schema before saving',
        'Use structured JSON logging for HTTP endpoints',
        'Enforce rate limiting on public authentication routes',
        'Cache read-heavy configuration lookups in memory',
      ];

      for (let i = 0; i < summaries.length; i++) {
        await projectMemory.addDecision(
          {
            scope: 'api',
            type: 'pattern',
            summary: summaries[i],
            reasoning: `Reason ${i}`,
            confidence: 'high',
          },
          `session-00${i + 1}`,
        );
      }

      const compactor = new MemoryCompactor(projectMemory);
      const result = await compactor.compactProject();

      expect(result.decisionsRemoved).toBe(0);
      expect(result.decisionsMerged).toBe(2);

      const remaining = await projectMemory.loadDecisions();
      expect(remaining).toHaveLength(4);
    });
  });
});
