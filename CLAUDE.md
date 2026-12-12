# Smart Notes — notes for agents

Read the shared plan first: **MULLET156/TDC-Office-Plan** (README, PLAN, CONTRACT, DESIGN, SITE-OUTLINE, STATUS) and the kickoff `prompts/13-smart-notes.md`. Follow CONTRACT.md exactly; propose changes as an issue there titled `Contract change: ...` and wait for Ryan.

Module id `notes`, port 3109. Writes **clinical notes only** (the visit's group note, or appending to a procedure note): `lib/od.js` `WRITE_TOOLS`. Started from Voice Charting 0.7.1 (now Treatment Planner); its plan code is dormant here and will be removed.

## Rules
- Node.js 20+ built-ins only. No npm dependencies.
- Pull `main` and check open PRs and branches first. Work on a short branch, open a PR, and **merge it yourself** when CI is green on Windows and Linux and your checks pass (Ryan, 2026-11-16). Still: contract changes need Ryan's OK; **changes that write to Open Dental are tested on PatNum 8133 before merging**; `main` publishes the image `ghcr.io/mullet156/smart-notes:latest` (and a release when `package.json` has a new version), so check the Release workflow right after merging and revert at once if it broke.
- No patient data in code, tests, issues, logs or screenshots, not even from the office system (test only with PatNum 8133). Tests use made-up data (`test/helpers.js`).
- Never print or commit secrets. `.env` and `data/` are git-ignored.
- Open Dental only through the gateway with this module's key, using `vendor/opendental-core/` (never edit it; `node scripts/sync-core.js <version>`). No hand-written Open Dental calls. Need a report? Open `Report request: <name>` in opendental-claude and build against fake data meanwhile. Only the Connector agent changes opendental-claude.
- Every page follows DESIGN.md with the Dashboard's `/shared/tdc.css` and `shell.js`. `public/notes.css` is layout only. No inline scripts.
- README and PR descriptions in plain language, Windows first, with "How to test".
- Update only the Smart Notes row in TDC-Office-Plan/STATUS.md, by PR there.

## Safety design (keep it)
- Claude gets **reading** tools only (`lib/drafting.js` `claudeTools`), always pinned to the picked patient. Write tools live in `lib/od.js` `WRITE_TOOLS` and are used only by `lib/writer.js` after Confirm.
- Confirm: doctor, hygienist, owner. Assistants draft. Real Open Dental: any patient when `WRITE_PATNUMS` is empty or `all` (Ryan, 2026-12-02, #22); a list such as `8133` limits Confirm (use it to test a new write change); the demo Open Dental (`"opendental": "demo"`): any invented patient.
- Demo or real (CONTRACT §1): `openDentalKind()` in `lib/od.js` reads the gateway's `/health` (`opendental`, falling back to `stage`/`fake`). `TDC_DEMO_ONLY=on` (laptops, tests, CI) pauses patient pages unless it's the demo; `not-set` pauses everywhere. Any pause or demo↔real switch clears what was remembered. The Dashboard's `/config/shared/recheck` file (CONTRACT §8) is handled by `lib/recheck.js` → `app.recheck()`, then deleted. `TDC_STAGE` is retired (design = demo only).
- Every write is read back; a failed Confirm never writes twice. Signing comes later and only on the note's own provider's tap (Ryan, 2026-12-12, plan #398/#399).
- The dictation is never stored or logged. Drafts live in `data/drafts.json` until Confirm/Discard (pruned after `DRAFT_HOURS`). History holds PatNum, codes, ProcNums, who dictated/confirmed — no note text, no names.
- Never the browser Web Speech API. The office mic is the suite's shared `speech` service on 127.0.0.1:3110 (CONTRACT §1): `lib/whisper.js` with `external: true` only checks it answers and sends WAV to it. This image has no speech server. Audio and text are never stored or logged. Browser records 16 kHz WAV (`public/notes.js`) → `POST /transcribe`.
- Smart Notes flow: today's patients (`od_get_appointments`) → POST /draft with nothing dictated drafts from today's completed work, else the work planned on today's appointment (`todaysVisit` in `lib/drafting.js`) → **Update the note** (`reviseNote`, one Claude call, no tools; additions never stored) → `lib/checks.js` board/insurance reminders → Confirm (group note).

## Docker and the Dashboard (CONTRACT §8, §10)
- Runs as `node runner.js /config` (`lib/runner.js`, same design as the Dashboard's and gateway's runners): restarts, nightly self-update from GitHub releases with checksum, `server.js --check`, health check and rollback.
- Keys (`MODULE_SECRET` from the Dashboard, `GATEWAY_KEY` from the gateway when the module is switched on, `ANTHROPIC_API_KEY` from Settings → Connections, optional `GATEWAY_URL`) come from `/config/shared/module.env` (host: `${TDC_DATA}/module-settings/notes`, read-write; never write `module.env`), re-read every 30 s and winning over `.env` (`lib/shared-config.js`). Nothing else may come from that file. Never log or show values.
- The runner reads `/config/shared/update.json` (`autoUpdate`, `pin`, `request`), acts on a request once, clears it and writes `version.json`. `AUTO_UPDATE`/`UPDATE_PIN` in the YAML win. Don't set `AUTO_UPDATE` in the Dockerfile.
- Manifest declares `"opendental": "write"` (§4).
- The office time zone comes from the `X-TDC-Office` header (`officeFromHeaders` in `lib/tdc-verify.js`).

## Map
- `server.js` start-up and settings (`--check`). `runner.js` + `lib/runner.js` Docker entry and updates. `lib/shared-config.js` module.env. `lib/app.js` routes, stage guard, tiles. `lib/pages.js` HTML.
- `lib/templates.js` Auto Notes / default notes parsing, blanks `___(X)` (Confirm refuses a note with blanks). Notes start from `autonote` (default), `default`, `both` or `dictation`; history keeps only the source type, names and whether the text was edited.
- `lib/drafting.js` Claude prompt, tools and draft clean-up; findings (kind `finding`, charted as conditions only via `od_chart_procedure`, which `lib/od.js` refuses for any other status) and code bundles (`lib/bundles.js`, Settings). Surfaces go out in Open Dental's order (`SURF_ORDER`); `lib/writer.js` adopts a procedure that was saved but failed the core's check, so it is never written twice (#38). `lib/claude.js` Messages API with fetch. `lib/writer.js` Confirm.
- `lib/od.js` gateway client + core tools. `lib/store.js` the module's own records. `lib/tdc-verify.js` copied from the Dashboard's hello module.
- `test/` — `node --test`, fake gateway and fake Claude in `test/helpers.js`; `test/demo.test.js` runs against the shared demo Open Dental (`NOTES_DEMO_GATEWAY`, CI job `demo`).
