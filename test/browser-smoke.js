// Browser smoke test for Focusyn. Drives the real app in an actual Chrome
// instance via Playwright, covering the DOM wiring / timer loop / CSS
// visibility states in site/js/app.js that test/core.test.js intentionally
// does not: core.js is pure logic (unit tested), app.js is browser glue
// (only verifiable by actually running a browser against it).
//
// Run: script/test-browser
// (spawns its own static file server and a headless Chrome, then tears
// both down — no need to have script/server already running)
//
// Takes ~65s, not milliseconds - it includes a real wall-clock wait to
// verify the reminder-chime repeat (see REMINDER_INTERVAL_MS in app.js).

import { chromium } from 'playwright-core';
import { spawn } from 'node:child_process';
import { mkdir } from 'node:fs/promises';
import assert from 'node:assert/strict';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const siteDir = path.join(__dirname, '..', 'site');
const screenshotDir = path.join(__dirname, 'browser-screenshots');
const PORT = 4173; // deliberately not 8000, so this can run alongside script/server
const BASE_URL = `http://localhost:${PORT}`;

function waitForServer(url, timeoutMs = 10000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    (async function poll() {
      try {
        const res = await fetch(url);
        if (res.ok) return resolve();
      } catch {
        // server not up yet
      }
      if (Date.now() - start > timeoutMs) return reject(new Error(`${url} did not respond in time`));
      setTimeout(poll, 200);
    })();
  });
}

/** Rewrites the persisted cycleEndAt so a check-in fires almost immediately,
 * instead of the test having to wait out a real multi-minute interval. */
async function forceImmediateCheckIn(page) {
  await page.evaluate(() => {
    const state = JSON.parse(localStorage.getItem('focusyn:v1'));
    state.cycleEndAt = Date.now() + 300;
    localStorage.setItem('focusyn:v1', JSON.stringify(state));
  });
  await page.reload();
  await page.waitForSelector('#checkin-overlay:not([hidden])', { timeout: 5000 });
}

async function main() {
  await mkdir(screenshotDir, { recursive: true });
  const server = spawn('python3', ['-m', 'http.server', String(PORT)], { cwd: siteDir, stdio: 'ignore' });

  try {
    await waitForServer(BASE_URL);

    const browser = await chromium.launch({ channel: 'chrome', headless: true });
    try {
      const page = await browser.newPage();
      const pageErrors = [];
      page.on('pageerror', (err) => pageErrors.push(err.message));

      // Count chimes via oscillator.start() (playChime creates 2 per call)
      // instead of needing real Notification permission, which headless
      // Chrome won't have granted.
      await page.addInitScript(() => {
        window.__chimeStarts = 0;
        const realStart = window.OscillatorNode && window.OscillatorNode.prototype.start;
        if (realStart) {
          window.OscillatorNode.prototype.start = function (...args) {
            window.__chimeStarts++;
            return realStart.apply(this, args);
          };
        }
      });

      // Setup form -> dashboard
      await page.goto(BASE_URL);
      await page.fill('#name-input', 'Smoke Test');
      await page.fill('#interval-input', '20');
      await page.click('#setup-form button[type=submit]');
      await page.waitForSelector('#dashboard-screen:not([hidden])');
      assert.equal(await page.textContent('#display-name'), 'Smoke Test');
      await page.screenshot({ path: path.join(screenshotDir, '1-dashboard.png') });

      // Check-in overlay appears. forceImmediateCheckIn reloads the page, so
      // this exercises the *returning session* boot path, not just the
      // fresh-setup gesture - that distinction mattered: the audio context
      // used to only ever get created on the setup form's submit click,
      // leaving the chime silently broken for the rest of any session that
      // survived a reload (see "eager AudioContext" note in CLAUDE.md).
      await forceImmediateCheckIn(page);
      await page.screenshot({ path: path.join(screenshotDir, '2-checkin.png') });

      const chimesAtTrigger = await page.evaluate(() => window.__chimeStarts);
      assert.equal(chimesAtTrigger, 2, 'the chime should play on trigger, even after a reload with no fresh gesture');

      // The reminder should re-alert roughly every REMINDER_INTERVAL_MS
      // (60s) while the check-in sits unanswered - this is a real wall-clock
      // wait, which is exactly why this test is local-only, not in CI.
      await page.waitForTimeout(61_000);
      const chimesAfterReminder = await page.evaluate(() => window.__chimeStarts);
      assert.equal(chimesAfterReminder, 4, 'the chime should repeat once more after ~60s of no answer');

      await page.click('#no-btn');
      await page.waitForSelector('#explanation-form:not([hidden])');
      assert.equal(await page.isHidden('#checkin-yesno'), true, 'Yes/No buttons should hide once No is clicked');
      await page.fill('#explanation-input', 'automated smoke test');
      await page.click('#explanation-form button[type=submit]');
      await page.waitForSelector('#joke-box:not([hidden])');
      const joke = await page.textContent('#joke-text');
      assert.ok(joke && joke.trim().length > 0, 'a joke should be shown after answering No');
      await page.screenshot({ path: path.join(screenshotDir, '3-joke.png') });

      await page.click('#joke-ok-btn');
      await page.waitForSelector('#checkin-overlay', { state: 'hidden' });

      // The reminder interval must actually be cleared on answer, not just
      // stop mattering - otherwise it leaks and keeps firing indefinitely.
      const chimesRightAfterAnswering = await page.evaluate(() => window.__chimeStarts);
      await page.waitForTimeout(2000);
      const chimesShortlyAfter = await page.evaluate(() => window.__chimeStarts);
      assert.equal(
        chimesShortlyAfter,
        chimesRightAfterAnswering,
        'no chime should fire in the seconds right after answering'
      );

      // Report card reflects the distraction
      const summary = await page.textContent('#focused-summary');
      assert.match(summary, /1 distraction/, `expected 1 distraction in summary, got: "${summary}"`);
      const distractions = await page.$$eval('#distraction-list li', (lis) => lis.map((li) => li.textContent));
      assert.ok(
        distractions.some((d) => d.includes('automated smoke test')),
        'distraction list should include the typed explanation'
      );
      await page.screenshot({ path: path.join(screenshotDir, '4-report.png') });

      // Pause freezes the countdown; Resume lets it continue
      await page.click('#pause-btn');
      assert.equal(await page.textContent('#pause-btn'), 'Resume');
      const beforeWait = await page.textContent('#countdown');
      await page.waitForTimeout(1200);
      const afterWait = await page.textContent('#countdown');
      assert.equal(afterWait, beforeWait, 'countdown should not move while paused');
      await page.click('#pause-btn');
      assert.equal(await page.textContent('#pause-btn'), 'Pause');

      assert.deepEqual(pageErrors, [], `page threw JS errors: ${pageErrors.join(', ')}`);

      console.log('✔ browser smoke test passed — screenshots in test/browser-screenshots/');
    } finally {
      await browser.close();
    }
  } finally {
    server.kill();
  }
}

main().catch((err) => {
  console.error('✘ browser smoke test failed:', err.message);
  process.exit(1);
});
