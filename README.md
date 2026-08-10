# Focusyn

A tiny, browser-only focus check-in timer. Type your name, pick how often you
want to be checked on, and Focusyn interrupts you at that interval to ask:
**"\<name\>, are you staying focused?"** Answer "No" and it asks what pulled
you away, then hits you with a canned, gentle-but-snarky joke before sending
you back to work. A running report card at the bottom tracks how long you've
been focused today and lists every distraction you admitted to.

No account, no server, no browser extension — it's one static HTML page.
Everything is stored in your browser's `localStorage`, and the daily report
resets automatically at local midnight. Your name and preferred interval are
remembered from day to day.

**Live app:** https://brianthedavis.github.io/focusyn/ — deploys automatically
on every push to `main` (Settings → Pages → Source is set to "GitHub Actions").

## Running locally

```sh
script/server        # serves site/ at http://localhost:8000
```

Then open the printed URL in a browser.

## Running tests

```sh
script/test          # unit tests (Vitest) — also what CI runs
script/test-browser  # Playwright smoke test in a real Chrome — local only
```

`script/test` installs dependencies (if needed) and runs the unit test suite
once. It's what runs in CI on every push and pull request
(`.github/workflows/ci-cd.yml`).

`script/test-browser` drives the actual app in headless Chrome to cover the
DOM/timer behavior the unit tests can't reach. It needs a local Chrome
install and isn't run in CI — see [CLAUDE.md](CLAUDE.md) for why and how it
works.

## How it's built

- `site/` — the actual deployed app: plain HTML/CSS/JS, no build step, no
  external dependencies loaded at runtime.
- `test/` — unit tests for the pure logic in `site/js/core.js`, plus a
  Playwright browser smoke test for everything else.
- No framework, no bundler. `site/` is uploaded to GitHub Pages as-is.

See [CLAUDE.md](CLAUDE.md) for the full architecture write-up, design
decisions, and how to add/edit the jokes.

## Privacy

Focusyn makes no network requests (`connect-src 'none'` in its Content
Security Policy). Your name, interval, and distraction log never leave your
browser.

## License

MIT — see [LICENSE](LICENSE).
