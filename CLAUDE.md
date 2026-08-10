# CLAUDE.md — Focusyn

Guidance for future Claude Code (or human) sessions working on this repo.

## What this is

A single-page, browser-only focus check-in timer, originally built for a kid
with ADHD to use on a school-managed Chromebook (locked down, no browser
extensions allowed). It's a public repo — nothing in here should ever contain
real names, school info, or other personal details. The app itself asks the
*user* for a name at runtime, but that's typed in by whoever uses it and only
ever stored in their own browser.

Core loop: enter your name → every N minutes (default 20, configurable) the
app interrupts you with "\<name\>, are you staying focused? Yes or No" →
"No" prompts for a short explanation → app shows a canned joke → timer
restarts. A report card at the bottom shows total focused time today and the
list of logged distractions, resetting automatically at local midnight.

## Architecture

```
site/                   <- the entire deployed app (uploaded to GitHub Pages as-is)
  index.html            <- structure, CSP meta tag, no inline <script>
  css/style.css
  js/core.js            <- ALL state logic. Pure functions only. Unit tested.
  js/jokes.js           <- the joke bank (array of strings)
  js/app.js             <- DOM wiring + browser APIs (Notification, AudioContext,
                           title/favicon flashing). Deliberately "dumb glue" —
                           not unit tested with Vitest, covered instead by the
                           Playwright browser smoke test (see below).
  favicon.svg / favicon-alert.svg

test/core.test.js        <- Vitest tests against site/js/core.js only
test/browser-smoke.js    <- Playwright smoke test that drives app.js in a
                             real Chrome instance (see "Browser smoke testing")

script/bootstrap          <- npm install
script/test                <- bootstrap + run Vitest suite (also what CI calls)
script/test-browser         <- bootstrap + run the Playwright smoke test (local only)
script/server               <- serves site/ locally with `python3 -m http.server`

.github/workflows/ci-cd.yml <- test job (push+PR) then deploy job (push to
                                main only) that publishes site/ to GitHub Pages
```

The hard split is: **core.js has zero DOM/browser API access and is the only
file with tests. app.js has zero business logic** — it just calls core.js
functions and pushes the results into the DOM. If you're adding a feature,
put the "what happens" logic in core.js (and add tests) and the "how it's
displayed" in app.js.

## Key design decisions (and why)

- **Cycle length vs. "productive time" accounting.** A cycle is
  `intervalMinutes` long. The instant Yes or No is clicked, `core.js`
  immediately adds that full interval to `focusedSeconds` and starts a new
  cycle — the "restart the counter" behavior happens on the click itself, not
  after the explanation/joke is dismissed. This means typing an explanation
  doesn't eat into the next cycle's time. Both "Yes" and "No" add the full
  interval; a "No" just also logs a distraction. This is intentional — the
  app tracks *monitored/on-task session time*, not a stopwatch that pauses on
  admitted distractions (we have no way to know how long the distraction
  actually lasted, so we don't pretend to).
- **Timer pauses while the question is unanswered.** The countdown freezes at
  `00:00` and stays there until Yes/No is clicked — it does not go negative
  or silently keep ticking in the background pre-answer.
- **Persisted `cycleEndAt` timestamp, not just a countdown int.** State stores
  the absolute epoch ms the current cycle ends at, so a page reload (Chromebook
  memory-saving tab discards, etc.) resumes the correct countdown instead of
  resetting to a full interval. If the stored `cycleEndAt` has already passed
  by the time the page reloads, a check-in triggers immediately.
- **Daily rollover checked on every tick, not just on load.** If the tab is
  left open across local midnight, `core.rolloverIfNewDay` fires mid-session
  (checked once a second in `app.js`'s `tick()`), so the report card clears
  itself without needing a reload. `todayKey()` uses local date parts
  (`getFullYear/getMonth/getDate`), deliberately not UTC.
- **Name and interval persist indefinitely; only `todayLog` resets daily.**
  Single `localStorage` key (`focusyn:v1`, see `core.STORAGE_KEY`) holds
  everything as one JSON blob.
- **Single profile per browser**, by design — not per-name multi-profile
  switching. If a sibling wants to use it on the same Chromebook, "Change
  name" wipes the stored state and starts fresh. Multi-profile support was
  considered and deliberately deferred as unnecessary complexity; revisit
  only if actually needed.
- **Export/import is JSON, manual, no backend.** There is no sync — this is a
  local-only tool. Export downloads the current `{name, intervalMinutes,
  todayLog}` as a file; import overwrites current state after a confirm()
  dialog, with defensive validation on every imported field (see below).
- **Attention mechanism is a combination, since no browser extension is
  allowed on school Chromebooks:** full-screen overlay + a Web Audio beep,
  document.title flashing, favicon swap to a red alert icon, and a best-effort
  `Notification` API call (silently no-ops if permission was never granted —
  schools often block this, so nothing depends on it working). The overlay,
  title flash, and favicon persist indefinitely until answered (`tick()`
  just stops advancing while `pendingCheckIn` is true — no timeout, no
  auto-answer). The chime and `Notification` are otherwise one-shot events,
  so on top of that a `setInterval` in `triggerCheckIn` (`REMINDER_INTERVAL_MS`,
  currently 60s) re-fires both every minute until answered, so missing the
  initial alert doesn't mean silence until someone happens to glance at the
  tab. The `Notification` call reuses the same `tag` across repeats so the OS
  doesn't stack up duplicates — that requires `renotify: true`, otherwise a
  same-tag replacement is silent (no re-alert sound/vibration) by spec
  default.
- **Pause/Resume button** exists for legitimate breaks (bathroom, lunch) so
  the check-in cadence doesn't fire during intentional non-use.

## Security conventions (please keep these intact)

- **Never use `innerHTML`/`outerHTML` with user-supplied data.** All rendering
  of the name, explanations, and imported JSON uses `textContent` or
  `createElement` + `textContent`. There is no templating step that
  concatenates user input into markup anywhere in `app.js` — keep it that way.
- **CSP is set via a `<meta>` tag in `index.html`:**
  `default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline';
  img-src 'self' data:; connect-src 'none'; object-src 'none'; base-uri
  'none'; form-action 'none';`
  - `script-src 'self'` with no `unsafe-inline`/`unsafe-eval` is the important
    one — there is no inline `<script>` anywhere in `index.html`, only the
    single `<script type="module" src="js/app.js">`. Keep all JS in files.
  - `style-src` allows `unsafe-inline` because `app.js` sets
    `element.style.width` directly for the progress bar. This is a deliberate,
    low-risk relaxation (inline *styles* are not the XSS vector; inline
    *scripts* are, and those stay locked down).
  - `connect-src 'none'` because this app should never make network requests.
    If you ever add a `fetch()` call, you need to loosen this deliberately and
    should ask why the app needs a network call at all — it's meant to be 100%
    offline-capable.
- **Input length limits** (`MAX_NAME_LENGTH`, `MAX_EXPLANATION_LENGTH` in
  `core.js`) exist to keep `localStorage` from growing unbounded and to bound
  what gets rendered — not primarily an XSS defense (textContent already
  handles that), just good hygiene.
- **Imported JSON is validated field-by-field** on the way in
  (`els.importInput` handler in `app.js`) — numbers are coerced with
  `Number(...) || 0`, arrays are filtered/mapped to the exact expected shape,
  strings go through `sanitizeName`/`sanitizeExplanation`. Never trust an
  imported file's shape directly.

## Browser smoke testing (Playwright)

`test/core.test.js` only exercises pure logic — it never renders `index.html`
or touches `app.js`. That gap is real: the CSS/DOM-visibility bug described
below shipped straight through a fully green Vitest run and was only caught
by actually loading the page in a browser. `test/browser-smoke.js` exists to
catch that class of bug on future changes to `app.js`, `index.html`, or
`style.css`.

**Run it:** `script/test-browser` (or `npm run test:browser` after
`script/bootstrap`). It spawns its own static file server on port 4173 (so it
won't collide with `script/server` on 8000), launches headless Chrome via
Playwright, drives the full check-in flow, asserts on the results, and exits
non-zero on failure. Screenshots land in `test/browser-screenshots/`
(gitignored) — look at them when debugging a failure, they're often more
informative than the assertion message. Takes about a minute, not
milliseconds - it includes a real ~60s wall-clock wait to verify the
reminder-chime repeat (see the "Attention mechanism" bullet under Key design
decisions above), which is exactly why this stays out of the fast Vitest
suite.

**What it covers:** the setup form → dashboard flow, forcing an immediate
check-in via a reload (see below - this exercises the *returning session*
boot path, not just the fresh-setup gesture), the chime actually firing on
trigger and repeating once more after ~60s, the full "No" → explanation →
joke → dismiss sequence and the report card updating afterward, the reminder
timer not leaking after an answer, and Pause/Resume actually freezing and
resuming the countdown. It also fails on any uncaught `pageerror`. It is
intentionally not exhaustive — extend it as you touch more of `app.js`,
rather than trying to cover everything up front. It counts chimes by
spying on `OscillatorNode.prototype.start()` via `page.addInitScript` rather
than checking real OS notifications, since headless Chrome won't have
`Notification` permission granted.

**Why local-only, not in CI:** it launches via `{ channel: 'chrome' }` against
whatever Chrome is already installed on the machine, rather than downloading
Playwright's bundled Chromium (`playwright install`), to keep `npm install`
fast and avoid a ~300MB download for a project this small. That means it
depends on the machine having Chrome installed, which isn't guaranteed on a
GitHub Actions runner without extra setup — so `ci-cd.yml` only runs
`script/test` (Vitest). If this ever needs to run in CI too, switch to the
full `playwright` package and add a `playwright install --with-deps chromium`
step.

**The "force an immediate check-in" trick:** waiting out a real 20-minute
interval in a test is a non-starter. Instead, after landing on the dashboard,
the script reaches into `localStorage`, rewrites the persisted
`focusyn:v1.cycleEndAt` to a few hundred ms in the future, and reloads the
page — `app.js`'s boot logic sees the expired cycle and triggers the check-in
immediately. Reuse this pattern (see `forceImmediateCheckIn` in the test) for
any new scenario that needs a check-in to fire without a real wait.

**The bug this setup was built to catch:** early on, the check-in overlay and
"No" explanation form had `hidden` set correctly in the DOM, but were still
rendering and intercepting clicks. Root cause: an author stylesheet's
`display` rule (e.g. `#checkin-overlay { display: flex }`) always overrides
the browser's built-in `[hidden] { display: none }` rule from the UA
stylesheet, regardless of selector specificity — origin (author vs.
user-agent) beats specificity in the cascade. The fix was a single global
`[hidden] { display: none !important; }` rule in `style.css`. If you ever see
a `hidden`-toggled element that still visually renders or blocks clicks in a
Playwright run (Playwright's own error usually says "subtree intercepts
pointer events" and names the element), suspect this exact issue first.

## Adding or editing jokes

Edit `site/js/jokes.js` — it's just an exported array of strings. A joke may
contain the literal placeholder `{explanation}`, which `core.renderJoke()`
replaces with whatever the person typed (or "that mysterious something" if
they left it blank). No code changes needed elsewhere; `pickJoke()` picks
uniformly at random from the whole array each time. Keep the tone
playful/sarcastic-but-affectionate, never actually mean — this is meant to be
usable by any kid, not just the original one it was built for.

## Running things

```sh
script/server        # local dev server for site/, http://localhost:8000
script/test          # installs deps (if needed) + runs the Vitest suite once
script/test-browser  # installs deps (if needed) + runs the Playwright smoke test
```

## Deployment

`.github/workflows/ci-cd.yml` runs on every push/PR to `main`:
1. `test` job: runs `script/test`. Uses `node-version: lts/*` in
   `actions/setup-node` for the *project's* Node runtime, so this doesn't
   need a manual bump every LTS rollover.
2. `deploy` job (push to `main` only, after `test` passes): uploads `site/`
   as a Pages artifact and deploys it via `actions/deploy-pages`.

**Keep the pinned action versions reasonably current** (`actions/checkout`,
`actions/setup-node`, `actions/configure-pages`,
`actions/upload-pages-artifact`, `actions/deploy-pages`). This is a different
concern from #1 above: each of these actions is itself implemented in Node
and declares which Node runtime *it* needs in its own `action.yml` — that's
independent of the `node-version` we pick for our own `script/test` step.
When GitHub deprecates a Node runtime on its hosted runners (Node 20 was
deprecated in 2026), any action version still built against it prints
"Node.js 20 is deprecated ... forced to run on Node.js 24" even though our
workflow's own `node-version: lts/*` is fine. The fix is bumping to a newer
major of the action (check its release notes for breaking changes first —
these five have historically been pure runtime/dependency bumps with no
input/output changes), not touching `node-version`.

**One-time manual step (already done for this repo)**: Settings → Pages →
"Source" must be set to "GitHub Actions" (not "Deploy from a branch") before
the first deploy — GitHub Actions cannot enable Pages on a repo by itself.
Live at https://brianthedavis.github.io/focusyn/.

**Gotcha: the `github-pages` environment has its own branch allowlist**,
separate from repo branch protection. Enabling Pages auto-creates a
`github-pages` deployment environment with a `deployment_branch_policy`
restricting which branch is allowed to deploy to it. If that allowlist ever
points at a branch that gets renamed or deleted (this happened once, when
`initial_start` was renamed to `main`), the `deploy` job fails with "Branch
'main' is not allowed to deploy to github-pages due to environment
protection rules" even though the workflow YAML and Pages source settings
look completely correct. Fix by checking/updating the allowlist directly:

```sh
gh api repos/<owner>/<repo>/environments/github-pages/deployment-branch-policies
gh api -X POST repos/<owner>/<repo>/environments/github-pages/deployment-branch-policies -f name=main
```

**Gotcha: rerunning a failed `deploy` job can poison that run's artifacts.**
`deploy` uploads the `site/` artifact and deploys it in the same job. If
`actions/deploy-pages` fails or times out (it happened for real: stuck at
`purging_cdn`, then a run reporting a blank status, for the full 10-minute
default timeout - twice, on an otherwise-unmodified pipeline that had just
deployed a different PR successfully seconds earlier - check
githubstatus.com, but don't assume it's current, it can lag a real incident
by several minutes), re-running that job (`gh run rerun <id> --failed`, or
GitHub's "Re-run failed jobs" button) re-executes the *entire* job, including
`upload-pages-artifact`. That adds a second same-named `github-pages`
artifact to the same run without removing the first, and `deploy-pages`
refuses to pick between them: "Multiple artifacts named 'github-pages' were
unexpectedly found for this workflow run." Each further rerun adds yet
another one. Fix: delete *all* `github-pages` artifacts for that run before
rerunning, so the rerun's single fresh upload is the only one present:

```sh
gh api repos/<owner>/<repo>/actions/runs/<run-id>/artifacts --jq '.artifacts[].id'
gh api -X DELETE repos/<owner>/<repo>/actions/artifacts/<artifact-id>   # repeat per id
gh run rerun <run-id> --failed
```

If it keeps failing after that with no artifact-count error, it's the
underlying GitHub Pages backend issue, not this - retrying harder won't
help; wait a while and try again.

## Things intentionally out of scope

- No backend, no accounts, no cross-device sync — this is a local, offline,
  single-browser tool by design.
- No multi-profile support (see above).
- No mobile-app wrapper — it's a website on purpose, so it works on a locked
  Chromebook without installing anything.
- No analytics/tracking of any kind (and the CSP's `connect-src 'none'`
  enforces that nothing could phone home even by accident).
