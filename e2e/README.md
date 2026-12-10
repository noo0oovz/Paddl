# Browser checks

Checks that need a real browser: layout at a given width, focus, the service worker, two tabs. They drive the **built** app in Chrome with `puppeteer-core`.
They live in the repository so they cannot be lost; they are not part of the app and are not built into it.

All commands are run from the project folder (the one with `package.json`):

```
(cd e2e && npm install)          # once: puppeteer-core goes into e2e/node_modules (ignored by git)
npm run build                    # the checks drive dist/, so build first (and again after every change)
npm run preview -- --port 4173   # leave this running in another terminal
node e2e/run.mjs                 # every check (or just one: node e2e/pass5.mjs)
node e2e/invisible.mjs           # source files must not contain literal invisible characters
```

Chrome is looked for at the usual install paths; set `CHROME` to use another. Set `PADDL_URL` if the app is served somewhere else.

- `pass5.mjs`: one check per screen fix of the fifth end-to-end pass. Every number in it was a failure before the fix (it was run against the old build and failed 27 times).
- `update-tabs.mjs`: two tabs and one new version. It reads `dist/` itself (so `npm run build` must have run), serves it on port 4195 with `sw.js` changed in memory, and checks that a tab open since the first install can update, that the other tab is not reloaded behind the host's back, and that its own Update button then works.
- `fixtures/`: saved nights used by the checks (a night with four tied pairs and long names; a night in which everybody played exactly half the games).
- `lib.mjs`: helpers. `freshPage` gives every check its own browser profile and switches off the short tap delay (`paddl:test-no-arming`) so a script can tap at once.

A check that never fails proves nothing: when you add one, run it once against a build that still has the bug and see it fail.
