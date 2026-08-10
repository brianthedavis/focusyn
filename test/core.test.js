import { describe, it, expect, vi } from 'vitest';
import * as core from '../site/js/core.js';

function createMemoryStorage(initial = {}) {
  const map = new Map(Object.entries(initial));
  return {
    getItem: (k) => (map.has(k) ? map.get(k) : null),
    setItem: (k, v) => map.set(k, String(v)),
    removeItem: (k) => map.delete(k),
  };
}

describe('formatMMSS', () => {
  it('pads minutes and seconds to two digits', () => {
    expect(core.formatMMSS(5)).toBe('00:05');
    expect(core.formatMMSS(65)).toBe('01:05');
    expect(core.formatMMSS(20 * 60)).toBe('20:00');
  });

  it('never goes negative', () => {
    expect(core.formatMMSS(-30)).toBe('00:00');
  });
});

describe('formatHoursMinutes', () => {
  it('omits hours when under 60 minutes', () => {
    expect(core.formatHoursMinutes(45 * 60)).toBe('45m');
  });

  it('includes hours once over 60 minutes', () => {
    expect(core.formatHoursMinutes(90 * 60)).toBe('1h 30m');
  });

  it('handles zero', () => {
    expect(core.formatHoursMinutes(0)).toBe('0m');
  });
});

describe('clampInterval', () => {
  it('falls back to the default for garbage input', () => {
    expect(core.clampInterval('banana')).toBe(core.DEFAULT_INTERVAL_MINUTES);
    expect(core.clampInterval(undefined)).toBe(core.DEFAULT_INTERVAL_MINUTES);
    expect(core.clampInterval(NaN)).toBe(core.DEFAULT_INTERVAL_MINUTES);
  });

  it('clamps to the allowed range', () => {
    expect(core.clampInterval(0)).toBe(core.MIN_INTERVAL_MINUTES);
    expect(core.clampInterval(-5)).toBe(core.MIN_INTERVAL_MINUTES);
    expect(core.clampInterval(9999)).toBe(core.MAX_INTERVAL_MINUTES);
  });

  it('rounds fractional values', () => {
    expect(core.clampInterval(20.6)).toBe(21);
  });
});

describe('sanitizeName / sanitizeExplanation', () => {
  it('trims whitespace', () => {
    expect(core.sanitizeName('  Alice  ')).toBe('Alice');
  });

  it('truncates to the max length', () => {
    const longName = 'x'.repeat(200);
    expect(core.sanitizeName(longName).length).toBe(core.MAX_NAME_LENGTH);
    const longExplanation = 'y'.repeat(1000);
    expect(core.sanitizeExplanation(longExplanation).length).toBe(core.MAX_EXPLANATION_LENGTH);
  });

  it('coerces nullish input to an empty string', () => {
    expect(core.sanitizeName(null)).toBe('');
    expect(core.sanitizeExplanation(undefined)).toBe('');
  });
});

describe('todayKey', () => {
  it('formats using local date parts, not UTC', () => {
    const date = new Date(2026, 0, 5); // Jan 5, 2026 local time
    expect(core.todayKey(date)).toBe('2026-01-05');
  });
});

describe('rolloverIfNewDay', () => {
  it('keeps the log untouched when the date has not changed', () => {
    const state = core.createDefaultState();
    state.todayLog.focusedSeconds = 120;
    const now = new Date(`${state.todayLog.date}T12:00:00`);
    const result = core.rolloverIfNewDay(state, now);
    expect(result.todayLog.focusedSeconds).toBe(120);
  });

  it('resets the log when the date has changed', () => {
    const state = core.createDefaultState();
    state.todayLog.focusedSeconds = 120;
    state.todayLog.distractions.push({ time: new Date().toISOString(), explanation: 'test' });
    const tomorrow = new Date(Date.now() + 25 * 60 * 60 * 1000);
    const result = core.rolloverIfNewDay(state, tomorrow);
    expect(result.todayLog.focusedSeconds).toBe(0);
    expect(result.todayLog.distractions).toHaveLength(0);
    expect(result.todayLog.date).toBe(core.todayKey(tomorrow));
  });
});

describe('addFocusedCycle', () => {
  it('accumulates seconds and yes/no counts independently', () => {
    let state = core.createDefaultState();
    state = core.addFocusedCycle(state, 1200, true);
    state = core.addFocusedCycle(state, 1200, false);
    expect(state.todayLog.focusedSeconds).toBe(2400);
    expect(state.todayLog.yesCount).toBe(1);
    expect(state.todayLog.noCount).toBe(1);
  });
});

describe('addDistraction', () => {
  it('prepends new entries so the newest is first', () => {
    let state = core.createDefaultState();
    state = core.addDistraction(state, 'first', new Date('2026-01-01T10:00:00'));
    state = core.addDistraction(state, 'second', new Date('2026-01-01T10:05:00'));
    expect(state.todayLog.distractions).toHaveLength(2);
    expect(state.todayLog.distractions[0].explanation).toBe('second');
  });

  it('sanitizes the explanation text', () => {
    let state = core.createDefaultState();
    state = core.addDistraction(state, '  playing games  ');
    expect(state.todayLog.distractions[0].explanation).toBe('playing games');
  });
});

describe('remainingSeconds / startNewCycle', () => {
  it('computes remaining time from now until cycleEndAt', () => {
    const now = new Date('2026-01-01T10:00:00');
    const cycleEndAt = now.getTime() + 90_000;
    expect(core.remainingSeconds(cycleEndAt, now)).toBe(90);
  });

  it('never returns negative remaining time', () => {
    const now = new Date('2026-01-01T10:00:00');
    const cycleEndAt = now.getTime() - 5000;
    expect(core.remainingSeconds(cycleEndAt, now)).toBe(0);
  });

  it('returns 0 when there is no active cycle', () => {
    expect(core.remainingSeconds(null)).toBe(0);
  });

  it('sets cycleEndAt intervalMinutes in the future', () => {
    const state = { ...core.createDefaultState(), intervalMinutes: 5 };
    const now = new Date('2026-01-01T10:00:00');
    const result = core.startNewCycle(state, now);
    expect(result.cycleEndAt).toBe(now.getTime() + 5 * 60 * 1000);
  });
});

describe('pickJoke', () => {
  it('is deterministic given a stubbed random function', () => {
    const jokes = ['a', 'b', 'c'];
    expect(core.pickJoke(jokes, () => 0)).toBe('a');
    expect(core.pickJoke(jokes, () => 0.5)).toBe('b');
    expect(core.pickJoke(jokes, () => 0.999)).toBe('c');
  });

  it('returns an empty string for an empty list', () => {
    expect(core.pickJoke([], Math.random)).toBe('');
  });
});

describe('renderJoke', () => {
  it('substitutes the {explanation} placeholder', () => {
    expect(core.renderJoke("You said '{explanation}'.", 'watching videos')).toBe(
      "You said 'watching videos'."
    );
  });

  it('falls back to a generic phrase for empty explanations', () => {
    expect(core.renderJoke("You said '{explanation}'.", '')).toBe(
      "You said 'that mysterious something'."
    );
  });

  it('is a no-op for templates without a placeholder', () => {
    expect(core.renderJoke('Just a joke.', 'anything')).toBe('Just a joke.');
  });
});

describe('loadState / saveState', () => {
  it('returns default state when storage is empty', () => {
    const storage = createMemoryStorage();
    const state = core.loadState(storage);
    expect(state.name).toBe('');
    expect(state.intervalMinutes).toBe(core.DEFAULT_INTERVAL_MINUTES);
  });

  it('returns default state when storage has corrupt JSON', () => {
    const storage = createMemoryStorage({ [core.STORAGE_KEY]: '{not valid json' });
    const state = core.loadState(storage);
    expect(state.name).toBe('');
  });

  it('round-trips a saved state', () => {
    const storage = createMemoryStorage();
    const now = new Date('2026-01-01T10:00:00');
    let state = { ...core.createDefaultState(), name: 'Alice', intervalMinutes: 15 };
    state.todayLog = core.createEmptyLog(core.todayKey(now));
    core.saveState(storage, state);
    const loaded = core.loadState(storage, now);
    expect(loaded.name).toBe('Alice');
    expect(loaded.intervalMinutes).toBe(15);
  });

  it('rolls over the log on load if the stored date has passed', () => {
    const storage = createMemoryStorage();
    const yesterday = new Date('2026-01-01T10:00:00');
    let state = { ...core.createDefaultState(), name: 'Alice' };
    state.todayLog = core.createEmptyLog(core.todayKey(yesterday));
    state.todayLog.focusedSeconds = 500;
    core.saveState(storage, state);

    const today = new Date('2026-01-02T09:00:00');
    const loaded = core.loadState(storage, today);
    expect(loaded.todayLog.focusedSeconds).toBe(0);
    expect(loaded.todayLog.date).toBe(core.todayKey(today));
    expect(loaded.name).toBe('Alice');
  });

  it('does not throw when storage.getItem throws', () => {
    const storage = {
      getItem: () => {
        throw new Error('blocked');
      },
      setItem: vi.fn(),
    };
    expect(() => core.loadState(storage)).not.toThrow();
  });
});
