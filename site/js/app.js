// DOM wiring + browser-only APIs (Notification, AudioContext, title/favicon
// flashing). All state logic lives in core.js and is unit tested there;
// this file is intentionally "dumb glue" and is verified by hand in a browser.
import * as core from './core.js';
import { JOKES } from './jokes.js';

const ORIGINAL_TITLE = document.title;

const els = {
  setupScreen: document.getElementById('setup-screen'),
  setupForm: document.getElementById('setup-form'),
  nameInput: document.getElementById('name-input'),
  intervalInput: document.getElementById('interval-input'),

  dashboardScreen: document.getElementById('dashboard-screen'),
  displayName: document.getElementById('display-name'),
  changeNameBtn: document.getElementById('change-name-btn'),

  countdown: document.getElementById('countdown'),
  progressBar: document.getElementById('progress-bar'),
  pauseBtn: document.getElementById('pause-btn'),
  settingsInterval: document.getElementById('settings-interval'),

  focusedSummary: document.getElementById('focused-summary'),
  distractionList: document.getElementById('distraction-list'),
  exportBtn: document.getElementById('export-btn'),
  importInput: document.getElementById('import-input'),

  favicon: document.getElementById('favicon'),
  checkinOverlay: document.getElementById('checkin-overlay'),
  checkinQuestion: document.getElementById('checkin-question'),
  checkinYesNo: document.getElementById('checkin-yesno'),
  yesBtn: document.getElementById('yes-btn'),
  noBtn: document.getElementById('no-btn'),
  explanationForm: document.getElementById('explanation-form'),
  explanationInput: document.getElementById('explanation-input'),
  jokeBox: document.getElementById('joke-box'),
  jokeText: document.getElementById('joke-text'),
  jokeOkBtn: document.getElementById('joke-ok-btn'),
};

const REMINDER_INTERVAL_MS = 60_000;

let state = core.loadState(localStorage);
let pendingCheckIn = false;
let tickTimer = null;
let titleFlashTimer = null;
let reminderTimer = null;
let audioCtx = null;

// ---- Browser-only "grab attention" helpers ----

function ensureAudioContext() {
  if (!audioCtx) {
    const AudioContextClass = window.AudioContext || window.webkitAudioContext;
    if (AudioContextClass) audioCtx = new AudioContextClass();
  }
  if (audioCtx && audioCtx.state === 'suspended') {
    audioCtx.resume().catch(() => {});
  }
}

function playChime() {
  if (!audioCtx) return;
  const noteDuration = 0.15;
  [880, 660].forEach((freq, i) => {
    const osc = audioCtx.createOscillator();
    const gain = audioCtx.createGain();
    osc.type = 'sine';
    osc.frequency.value = freq;
    gain.gain.value = 0.15;
    osc.connect(gain).connect(audioCtx.destination);
    const startAt = audioCtx.currentTime + i * noteDuration;
    osc.start(startAt);
    osc.stop(startAt + noteDuration);
  });
}

function requestNotificationPermission() {
  if (typeof Notification === 'undefined') return;
  if (Notification.permission === 'default') {
    Notification.requestPermission().catch(() => {});
  }
}

function notifyCheckIn(name) {
  if (typeof Notification === 'undefined' || Notification.permission !== 'granted') return;
  try {
    const n = new Notification('Focusyn check-in', {
      body: `${name}, are you staying focused?`,
      tag: 'focusyn-checkin',
      renotify: true, // otherwise repeat calls with the same tag replace silently, no re-alert
    });
    n.onclick = () => {
      window.focus();
      n.close();
    };
  } catch {
    // Notifications may be blocked by device/school policy - best effort only.
  }
}

function startTitleFlash() {
  stopTitleFlash();
  let on = false;
  titleFlashTimer = setInterval(() => {
    document.title = on ? ORIGINAL_TITLE : `⚠️ ${state.name}, focus check!`;
    on = !on;
  }, 1000);
}

function stopTitleFlash() {
  if (titleFlashTimer) clearInterval(titleFlashTimer);
  titleFlashTimer = null;
  document.title = ORIGINAL_TITLE;
}

function setFavicon(alert) {
  els.favicon.href = alert ? 'favicon-alert.svg' : 'favicon.svg';
}

// ---- Rendering ----

function showSetup() {
  els.setupScreen.hidden = false;
  els.dashboardScreen.hidden = true;
}

function showDashboard() {
  els.setupScreen.hidden = true;
  els.dashboardScreen.hidden = false;
  els.displayName.textContent = state.name;
  els.settingsInterval.value = state.intervalMinutes;
  els.pauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
  renderReport();
}

function renderReport() {
  const log = state.todayLog;
  const totalCheckIns = log.yesCount + log.noCount;
  els.focusedSummary.textContent =
    `${state.name} has focused for ${core.formatHoursMinutes(log.focusedSeconds)} today ` +
    `across ${totalCheckIns} check-in${totalCheckIns === 1 ? '' : 's'} ` +
    `(${log.noCount} distraction${log.noCount === 1 ? '' : 's'}).`;

  els.distractionList.textContent = '';
  if (log.distractions.length === 0) {
    const li = document.createElement('li');
    li.textContent = 'No distractions logged yet today. Nice.';
    els.distractionList.appendChild(li);
    return;
  }
  for (const d of log.distractions) {
    const li = document.createElement('li');
    li.textContent = `${core.formatClockTime(d.time)} — ${d.explanation}`;
    els.distractionList.appendChild(li);
  }
}

function renderTimer() {
  const totalSeconds = state.intervalMinutes * 60;
  const remaining = state.paused
    ? state.pausedRemainingSeconds ?? totalSeconds
    : core.remainingSeconds(state.cycleEndAt);
  els.countdown.textContent = core.formatMMSS(remaining);
  const pct = totalSeconds > 0 ? (remaining / totalSeconds) * 100 : 0;
  els.progressBar.style.width = `${Math.max(0, Math.min(100, pct))}%`;
}

// ---- Timer loop ----

function startTickLoop() {
  if (tickTimer) clearInterval(tickTimer);
  tick();
  tickTimer = setInterval(tick, 1000);
}

function tick() {
  const now = new Date();
  if (state.todayLog.date !== core.todayKey(now)) {
    state = core.rolloverIfNewDay(state, now);
    core.saveState(localStorage, state);
    renderReport();
  }

  if (state.paused || pendingCheckIn) {
    renderTimer();
    return;
  }

  const remaining = core.remainingSeconds(state.cycleEndAt, now);
  renderTimer();
  if (remaining <= 0) {
    triggerCheckIn();
  }
}

// ---- Check-in flow ----

function triggerCheckIn() {
  if (pendingCheckIn) return;
  pendingCheckIn = true;
  els.checkinQuestion.textContent = `${state.name}, are you staying focused? Yes or No?`;
  els.checkinYesNo.hidden = false;
  els.explanationForm.hidden = true;
  els.jokeBox.hidden = true;
  els.explanationInput.value = '';
  els.checkinOverlay.hidden = false;
  startTitleFlash();
  setFavicon(true);
  playChime();
  notifyCheckIn(state.name);

  // Missing the first chime/notification shouldn't mean silence until
  // someone happens to glance at the tab - keep re-alerting until answered.
  reminderTimer = setInterval(() => {
    playChime();
    notifyCheckIn(state.name);
  }, REMINDER_INTERVAL_MS);
}

function closeCheckIn() {
  pendingCheckIn = false;
  els.checkinOverlay.hidden = true;
  if (reminderTimer) clearInterval(reminderTimer);
  reminderTimer = null;
}

function handleAnswer(isYes) {
  const cycleSeconds = state.intervalMinutes * 60;
  state = core.addFocusedCycle(state, cycleSeconds, isYes);
  state = core.startNewCycle(state);
  core.saveState(localStorage, state);
  renderReport();
  renderTimer();
  stopTitleFlash();
  setFavicon(false);

  if (isYes) {
    closeCheckIn();
    return;
  }
  els.checkinYesNo.hidden = true;
  els.explanationForm.hidden = false;
  els.explanationInput.focus();
}

els.yesBtn.addEventListener('click', () => handleAnswer(true));
els.noBtn.addEventListener('click', () => handleAnswer(false));

els.explanationForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const explanation = core.sanitizeExplanation(els.explanationInput.value);
  state = core.addDistraction(state, explanation);
  core.saveState(localStorage, state);
  renderReport();

  const joke = core.renderJoke(core.pickJoke(JOKES), explanation);
  els.jokeText.textContent = joke;
  els.explanationForm.hidden = true;
  els.jokeBox.hidden = false;
});

els.jokeOkBtn.addEventListener('click', () => {
  closeCheckIn();
});

// ---- Pause / resume ----

function togglePause() {
  if (state.paused) {
    const remaining = state.pausedRemainingSeconds ?? state.intervalMinutes * 60;
    state = {
      ...state,
      paused: false,
      pausedRemainingSeconds: undefined,
      cycleEndAt: Date.now() + remaining * 1000,
    };
  } else {
    state = {
      ...state,
      paused: true,
      pausedRemainingSeconds: core.remainingSeconds(state.cycleEndAt),
      cycleEndAt: null,
    };
  }
  core.saveState(localStorage, state);
  els.pauseBtn.textContent = state.paused ? 'Resume' : 'Pause';
  renderTimer();
}

els.pauseBtn.addEventListener('click', togglePause);

// ---- Settings ----

els.settingsInterval.addEventListener('change', () => {
  const minutes = core.clampInterval(els.settingsInterval.value);
  els.settingsInterval.value = minutes;
  state = { ...state, intervalMinutes: minutes };
  if (!state.paused && !pendingCheckIn) {
    state = core.startNewCycle(state);
  }
  core.saveState(localStorage, state);
  renderTimer();
});

els.changeNameBtn.addEventListener('click', () => {
  const confirmed = window.confirm(
    "Start a new profile? This clears your saved name, interval, and today's log from this browser."
  );
  if (!confirmed) return;
  localStorage.removeItem(core.STORAGE_KEY);
  window.location.reload();
});

// ---- Export / import ----

els.exportBtn.addEventListener('click', () => {
  const payload = { name: state.name, intervalMinutes: state.intervalMinutes, todayLog: state.todayLog };
  const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `focusyn-report-${state.todayLog.date}.json`;
  a.click();
  URL.revokeObjectURL(url);
});

els.importInput.addEventListener('change', () => {
  const file = els.importInput.files && els.importInput.files[0];
  if (!file) return;

  const reader = new FileReader();
  reader.onload = () => {
    try {
      const parsed = JSON.parse(String(reader.result));
      if (!parsed || typeof parsed !== 'object') throw new Error('Invalid report file');
      const confirmed = window.confirm("Import this report? This replaces your current data for today.");
      if (!confirmed) return;

      const importedLog = parsed.todayLog || {};
      state = {
        ...state,
        name: core.sanitizeName(parsed.name ?? state.name),
        intervalMinutes: core.clampInterval(parsed.intervalMinutes ?? state.intervalMinutes),
        todayLog: {
          date: core.todayKey(),
          focusedSeconds: Number(importedLog.focusedSeconds) || 0,
          yesCount: Number(importedLog.yesCount) || 0,
          noCount: Number(importedLog.noCount) || 0,
          distractions: Array.isArray(importedLog.distractions)
            ? importedLog.distractions
                .filter((d) => d && typeof d.explanation === 'string' && typeof d.time === 'string')
                .map((d) => ({ time: d.time, explanation: core.sanitizeExplanation(d.explanation) }))
            : [],
        },
      };
      core.saveState(localStorage, state);
      showDashboard();
      renderTimer();
    } catch {
      window.alert('That file could not be read as a Focusyn report.');
    } finally {
      els.importInput.value = '';
    }
  };
  reader.readAsText(file);
});

// ---- Setup form ----

els.setupForm.addEventListener('submit', (event) => {
  event.preventDefault();
  const name = core.sanitizeName(els.nameInput.value);
  if (!name) return;
  const interval = core.clampInterval(els.intervalInput.value);

  state = { ...core.createDefaultState(), name, intervalMinutes: interval };
  state = core.startNewCycle(state);
  core.saveState(localStorage, state);

  ensureAudioContext();
  requestNotificationPermission();
  showDashboard();
  startTickLoop();
});

// ---- Boot ----

function boot() {
  // Browsers only let a suspended AudioContext resume() during a user
  // gesture. The setup form's submit click covers a brand-new profile, but a
  // returning session (page load/reload with a name already saved) has no
  // gesture yet - without this, the chime would stay silently suspended for
  // the whole session, including the very first check-in. Creating it here
  // is harmless even while suspended; the listener below resumes it on
  // whatever gesture happens first (a click on Pause, the interval field,
  // anywhere).
  ensureAudioContext();
  document.addEventListener('pointerdown', ensureAudioContext, { once: true });
  document.addEventListener('keydown', ensureAudioContext, { once: true });

  if (!state.name) {
    showSetup();
    return;
  }
  if (!state.cycleEndAt && !state.paused) {
    state = core.startNewCycle(state);
    core.saveState(localStorage, state);
  }
  showDashboard();
  startTickLoop();
}

boot();
