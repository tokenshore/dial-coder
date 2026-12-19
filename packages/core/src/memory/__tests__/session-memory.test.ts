/**
 * @license
 * Copyright 2025 Google LLC
 * SPDX-License-Identifier: Apache-2.0
 */

import { describe, it, expect, beforeEach, afterEach, vi } from 'vitest';
import * as fs from 'fs/promises';
import * as path from 'path';
import * as os from 'os';
import { SessionMemory } from '../session-memory.js';
import type { TaskInfo } from '../types.js';

describe('SessionMemory', () => {
  let tempDir: string;

  beforeEach(async () => {
    tempDir = await fs.mkdtemp(path.join(os.tmpdir(), 'session-memory-test-'));
  });

  afterEach(async () => {
    vi.useRealTimers();
    await fs.rm(tempDir, { recursive: true, force: true });
  });

  it('initialize() creates the expected directory layout under getBaseDir()', async () => {
    const session = new SessionMemory(tempDir);
    await session.initialize();

    const baseDir = session.getBaseDir();
    expect(baseDir).toBe(
      path.join(tempDir, '.dial', 'sessions', session.getSessionId()),
    );

    const baseExists = await fs
      .access(baseDir)
      .then(() => true)
      .catch(() => false);

    expect(baseExists).toBe(true);
  });

  it('generates identical session IDs when two sessions are started in the same second', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date('2026-12-14T10:20:30.100Z'));
    const first = new SessionMemory(tempDir);

    vi.setSystemTime(new Date('2026-12-14T10:20:30.900Z'));
    const second = new SessionMemory(tempDir);

    expect(first.getSessionId()).toBe(second.getSessionId());
  });

  it('supports setTask() and getTaskInfo() round-trip', () => {
    const session = new SessionMemory(tempDir);
    expect(session.getTaskInfo()).toBeNull();

    const task: TaskInfo = {
      originalPrompt: 'Add unit tests for SessionMemory',
      interpretedGoal: 'Cover SessionMemory lifecycle and persistence',
      filesTouched: ['packages/core/src/memory/session-memory.ts'],
      scope: ['memory'],
    };

    session.setTask(task);
    expect(session.getTaskInfo()).toEqual(task);
  });

  it('complete() returns SessionSummaryData reflecting recorded rounds and writes it to disk', async () => {
    const session = new SessionMemory(tempDir);
    await session.initialize();

    const task: TaskInfo = {
      originalPrompt: 'Fix auth bug',
      interpretedGoal: 'Fix auth token expiration check',
      filesTouched: ['src/auth.ts'],
      scope: ['auth'],
    };
    session.setTask(task);

    const roundMemory = session.getRoundMemory();
    roundMemory.createRound('task-1', 1, {
      description: 'Check token expiry',
      constraints: [],
      filesInvolved: ['src/auth.ts'],
    });
    roundMemory.setOutcome(1, 'success');
    await roundMemory.saveRound(1);

    const summary = await session.complete();
    expect(summary.sessionId).toBe(session.getSessionId());
    expect(summary.task).toEqual(task);
    expect(summary.execution.roundsExecuted).toBe(1);
    expect(summary.execution.finalOutcome).toBe('success');

    const summaryPath = path.join(session.getBaseDir(), 'session_summary.json');
    const raw = await fs.readFile(summaryPath, 'utf-8');
    const persisted = JSON.parse(raw);
    expect(persisted.sessionId).toBe(session.getSessionId());
    expect(persisted.task).toEqual(task);
    expect(persisted.execution.roundsExecuted).toBe(1);
  });

  it('load(), listSessions(), and getRecentSessions() restore and return completed sessions', async () => {
    const session = new SessionMemory(tempDir);
    await session.initialize();

    const task: TaskInfo = {
      originalPrompt: 'Implement cache',
      interpretedGoal: 'Add in-memory cache',
      filesTouched: ['src/cache.ts'],
      scope: ['cache'],
    };
    session.setTask(task);
    await session.complete();

    const loaded = await SessionMemory.load(session.getSessionId(), tempDir);
    expect(loaded).not.toBeNull();
    expect(loaded?.getSessionId()).toBe(session.getSessionId());
    expect(loaded?.getTaskInfo()).toEqual(task);

    const listed = await SessionMemory.listSessions(tempDir);
    expect(listed).toContain(session.getSessionId());

    const recent = await SessionMemory.getRecentSessions(10, tempDir);
    expect(recent).toHaveLength(1);
    expect(recent[0].sessionId).toBe(session.getSessionId());
    expect(recent[0].task).toEqual(task);

    expect(await SessionMemory.load('nonexistent-session', tempDir)).toBeNull();
  });
});
