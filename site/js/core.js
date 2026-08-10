// Pure, framework-free logic for Focusyn. No DOM access here on purpose —
// everything in this file is unit tested directly (see test/core.test.js).
// DOM wiring and browser-only APIs (Notification, AudioContext, title/favicon
// flashing) live in app.js instead.

export const STORAGE_KEY = 'focusyn:v1';

export const DEFAULT_INTERVAL_MINUTES = 20;
export const MIN_INTERVAL_MINUTES = 1;
export const MAX_INTERVAL_MINUTES = 180;

export const MAX_NAME_LENGTH = 40;
export const MAX_EXPLANATION_LENGTH = 300;

/** Local (not UTC) YYYY-MM-DD key for "which day does this belong to". */
export function todayKey(date = new Date()) {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function formatMMSS(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const mm = Math.floor(s / 60);
  const ss = s % 60;
  return `${String(mm).padStart(2, '0')}:${String(ss).padStart(2, '0')}`;
}

export function formatHoursMinutes(totalSeconds) {
  const s = Math.max(0, Math.round(totalSeconds));
  const h = Math.floor(s / 3600);
  const m = Math.floor((s % 3600) / 60);
  return h === 0 ? `${m}m` : `${h}h ${m}m`;
}

export function formatClockTime(isoString, locale = undefined) {
  try {
    return new Date(isoString).toLocaleTimeString(locale, { hour: 'numeric', minute: '2-digit' });
  } catch {
    return '';
  }
}

export function clampInterval(minutesInput) {
  const n = Number(minutesInput);
  if (!Number.isFinite(n)) return DEFAULT_INTERVAL_MINUTES;
  return Math.min(MAX_INTERVAL_MINUTES, Math.max(MIN_INTERVAL_MINUTES, Math.round(n)));
}

export function sanitizeName(input) {
  return String(input ?? '').trim().slice(0, MAX_NAME_LENGTH);
}

export function sanitizeExplanation(input) {
  return String(input ?? '').trim().slice(0, MAX_EXPLANATION_LENGTH);
}

export function createEmptyLog(dateKey) {
  return { date: dateKey, focusedSeconds: 0, yesCount: 0, noCount: 0, distractions: [] };
}

export function createDefaultState() {
  return {
    name: '',
    intervalMinutes: DEFAULT_INTERVAL_MINUTES,
    cycleEndAt: null,
    paused: false,
    pausedRemainingSeconds: undefined,
    todayLog: createEmptyLog(todayKey()),
  };
}

/** Reads+parses state from a Storage-like object, tolerating missing/corrupt data. */
export function loadState(storage, now = new Date()) {
  let raw = null;
  try {
    raw = storage.getItem(STORAGE_KEY);
  } catch {
    raw = null;
  }
  if (!raw) return createDefaultState();

  let parsed;
  try {
    parsed = JSON.parse(raw);
  } catch {
    return createDefaultState();
  }
  if (!parsed || typeof parsed !== 'object') return createDefaultState();

  const state = { ...createDefaultState(), ...parsed };
  state.todayLog = { ...createEmptyLog(todayKey(now)), ...(parsed.todayLog || {}) };
  return rolloverIfNewDay(state, now);
}

export function saveState(storage, state) {
  try {
    storage.setItem(STORAGE_KEY, JSON.stringify(state));
  } catch {
    // Storage unavailable (private browsing quota, etc). App keeps working in-memory.
  }
}

/** Resets today's log if the wall-clock date has moved on since it was last touched. */
export function rolloverIfNewDay(state, now = new Date()) {
  const key = todayKey(now);
  if (state.todayLog.date === key) return state;
  return { ...state, todayLog: createEmptyLog(key) };
}

export function addFocusedCycle(state, cycleSeconds, answeredYes) {
  const log = state.todayLog;
  return {
    ...state,
    todayLog: {
      ...log,
      focusedSeconds: log.focusedSeconds + cycleSeconds,
      yesCount: log.yesCount + (answeredYes ? 1 : 0),
      noCount: log.noCount + (answeredYes ? 0 : 1),
    },
  };
}

export function addDistraction(state, explanation, now = new Date()) {
  const entry = { time: now.toISOString(), explanation: sanitizeExplanation(explanation) };
  return {
    ...state,
    todayLog: { ...state.todayLog, distractions: [entry, ...state.todayLog.distractions] },
  };
}

export function remainingSeconds(cycleEndAt, now = new Date()) {
  if (!cycleEndAt) return 0;
  return Math.max(0, (cycleEndAt - now.getTime()) / 1000);
}

export function startNewCycle(state, now = new Date()) {
  return { ...state, cycleEndAt: now.getTime() + state.intervalMinutes * 60 * 1000 };
}

export function pickJoke(jokes, randomFn = Math.random) {
  if (!jokes || jokes.length === 0) return '';
  const idx = Math.floor(randomFn() * jokes.length);
  return jokes[Math.min(idx, jokes.length - 1)];
}

/** Fills the {explanation} placeholder some joke templates use. */
export function renderJoke(template, explanation) {
  const text = explanation && explanation.trim() ? explanation : 'that mysterious something';
  return (template || '').replace(/\{explanation\}/g, text);
}
