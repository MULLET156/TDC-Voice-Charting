> **Moved (2026-12-12):** this repo is now the folder [`modules/voice/`](https://github.com/MULLET156/dental-office-suite/tree/main/modules/voice) in **[MULLET156/dental-office-suite](https://github.com/MULLET156/dental-office-suite)**, with its full history. This repo is archived (read-only); its issues stay readable here. New work, issues and releases go there.

<p><picture><source media="(prefers-color-scheme: dark)" srcset="https://raw.githubusercontent.com/MULLET156/TDC-Office-Plan/main/brand/suite/logo-horizontal-dark.svg"><img src="https://raw.githubusercontent.com/MULLET156/TDC-Office-Plan/main/brand/suite/logo-horizontal.svg" alt="Dental Office Suite" height="56"></picture></p>

# TDC Voice Charting

Dictate a treatment plan or a clinical note, check Claude's draft, then tap **Confirm** to write it into Open Dental. Part of the TDC Office suite (the plan is in [TDC-Office-Plan](https://github.com/MULLET156/TDC-Office-Plan)).

**How it works for staff**

1. Open **Voice Charting** from the Dashboard and find the patient.
2. Choose **Treatment plan** or **Note**.
3. Tap the big box and dictate with **Wispr Flow** (or just type).
4. Tap **Draft**. Claude turns it into a draft in 10–30 seconds.
5. Check it. For a plan, each line shows the code, tooth, surfaces and priority, and can be changed or removed. For a note, the text can be edited, and you choose which of today's completed procedures it covers (or make it an addendum).
6. A doctor, hygienist or the owner taps **Confirm**. The module writes it to Open Dental, reads it back, and shows you what Open Dental now has, with fees.

Nothing is ever signed. Sign notes and plans in Open Dental as usual.

**Switching between the demo and your Open Dental** needs no restart: when you switch in Dashboard → Settings → Connections, Voice Charting forgets everything it remembered from the old database and checks the new one within 30 seconds.

**Office mic (speech to text on the office server):** besides Wispr Flow, Voice Charting has its own mic button. Speech is turned into text by [whisper.cpp](https://github.com/ggml-org/whisper.cpp) running inside the Voice Charting container, so **no audio leaves the building**, and the recording and text are never saved or logged.
1. Voice Charting → **Settings → Office mic**: choose **Fast** (60 MB download, quickest) or **Accurate** (190 MB, better with dental words), then **Save**. The model downloads once into Voice Charting's data folder and is checked before use.
2. On the dictation page, tap **Office mic**, speak, tap **Stop**. The text appears in the box; check it, then tap **Draft**.
3. The browser asks once to use the microphone: allow it.
While it listens it shows a timer and a level meter; each recording can be up to 3 minutes, and two can be turned into text at once. Office words from Settings and the dental word list help it spell dental terms.
4. **Settings → Office mic:** choose the processor threads (default 8 of the server's 32), and **Test the office mic** turns a built-in 11-second public sample into text and shows how long it took.
5. **The trial:** Settings → *Office mic or typing/Wispr* compares the last 30 days: drafts made with each, how many were written, how often the mic's text was changed before Draft, and how long speech to text took. No audio or text is kept.

**Real Claude check:** every change is also tested with one made-up dictation against the real Claude API (GitHub secret `ANTHROPIC_API_KEY`), so a change on Anthropic's side can't break Draft without anyone noticing.

**If Draft fails:** Voice Charting → Settings → **Test Claude** sends one short test message (no patient data) and shows Anthropic's own answer, for example that the account is out of credit.

**Notes from your Open Dental templates**

A note can start from the office's own templates instead of a blank page. Choose under **Start the note from** on the dictation page (the usual choice is in Voice Charting → Settings):

- **Auto Notes** (the default): Claude picks the Auto Note that fits what was dictated and fills in its prompts (shade, temp cement and so on).
- **Procedure default notes**: Claude starts from the default notes of today's completed procedures and fills in their blanks.
- **Either (Claude picks)**: Claude looks at both and uses the one that fits the visit better.
- **Only the dictation**: no template.

Anything the template asks for that wasn't dictated is left as a blank like `___(Shade)`. Confirm won't write until every blank is filled in or deleted. The draft shows what it started from. Settings → **Which notes work better** counts, for the last 90 days, how many notes from each kind were written, **used as drafted** (no changes) or discarded, so you can see which one works better. No note text is kept for this.

## Safety

- **Only Confirm writes.** Drafting only reads. Claude gets reading tools only (patient, chart, treatment plans, procedure codes, priorities), and only for the patient you picked. It can never write.
- **Who can Confirm:** doctor, hygienist, owner. Assistants can make and edit drafts; they wait in **Waiting for Confirm**.
- **Read-back:** every line is read back from Open Dental after writing. If anything doesn't match, the line says "Check in Open Dental".
- **No double writes:** if Open Dental stops part-way, the lines already written turn green and are never written again when you Confirm the rest. If Open Dental saved a line but the check after saving said no, Voice Charting finds that procedure on the chart instead of making a second one.
- **Findings are only conditions.** A finding such as decay on #4 is charted with status *Condition*. Voice Charting never charts anything *Complete*, so it never posts a fee.
- **Who Confirm can write to:** any patient (Ryan, 2026-12-02). To limit it, for example to the test patient **PatNum 8133** while trying a new change, set `WRITE_PATNUMS=8133`. On the demo database, any invented patient.
- **Demo or real:** every 5 minutes the module asks the gateway whether it's connected to the shared **demo Open Dental** or the practice's real one (the Dashboard shows a **Demo data** badge for the demo). On demo data, Confirm can write to any invented patient so you can try everything. On a laptop or in tests (`TDC_DEMO_ONLY=on`), patient pages switch off if the gateway is ever connected to real data. If no Open Dental is connected yet, pages say where to connect it.
- **The dictation isn't kept.** It goes to Claude and is dropped. Only the draft is kept, and only until Confirm or Discard (drafts nobody confirms are deleted after 3 days). History keeps who dictated, who confirmed, the patient number and codes, never the note text.
- **No browser speech recognition.** Chrome's built-in one sends audio to Google without a BAA, so it's never used. Spell-check is off in the dictation box for the same reason.

## Wispr Flow

Wispr Flow types into whatever box has focus, so there's nothing to connect: the dictation box is selected when the page opens. Typing works too.

- Before real patients: sign Wispr Flow's **HIPAA BAA** (it locks Privacy Mode on). Android tablets need a team account with the admin-signed BAA. (Anthropic's BAA for the Claude drafting is in place.)
- **Add these words to Wispr Flow's Dictionary** so they come out right:

  The full list (about 330 dental words in groups: charting shorthand, anesthetics and drugs, the office's own products from the supply list, dental terms, oral pathology and anatomy) is on Voice Charting's **Settings** page; it lives in `lib/words.js`. The office mic can only take about 90 words with each recording: your **Office words** from Settings first, then the hardest ones. Claude also fixes misheard dental words when it drafts.

  Add any other implant brands you use. The same list is on the module's **Settings** page.

**Tooth numbers:** Voice Charting shows, accepts and understands teeth the way your Open Dental shows them, Universal or FDI (Settings → Tooth numbers; you can also pick one by hand). Open Dental always receives them in its own form, so the chart is right either way. Until the Open Dental gateway can report that setting, "Match Open Dental" uses Universal.

Claude already understands dictation as people say it: "crown on thirty", "MOD composite on three", "bitewings", "phase two", tooth numbers as words, surfaces as letters. Anything it keeps getting wrong goes in **Settings → Office words**.

## How to try it with the demo database (easiest)

In the office install (`tdc-office.yaml`), choose **"Try it with the demo database"** in the setup wizard, or Settings → Connections → Demo database. The Dashboard shows a **Demo data** badge.

1. Dashboard → Settings → Modules: switch **Voice Charting** on. Its keys arrive by themselves.
2. Dashboard → Settings → Connections: enter the **Anthropic key**.
3. Open **Voice Charting**, find any demo patient, and dictate a plan ("Crown on thirty, MOD composite on three, phase two"). Tap **Draft**, check it, then **Confirm**. On demo data Confirm works for every patient, so you can try the whole flow. **Reset demo data** in the Dashboard puts it back.
4. When you switch to your real Open Dental, Confirm writes to any patient (set `WRITE_PATNUMS=8133` to limit it to the test patient).

## How to test on your Windows computer (demo Open Dental)

(For building. This uses the shared **demo Open Dental**: an invented practice behind the real gateway.)

You need **Node.js 20 or newer** (type `node -v` in a terminal; get it from nodejs.org). Three things run side by side, each in its own window.

1. **The demo Open Dental and the gateway.** Download [opendental-claude](https://github.com/MULLET156/opendental-claude) (Code → Download ZIP → Extract All) and double-click **start-demo.cmd** (or `npm run demo`). Leave the window open. It serves invented patients at `http://127.0.0.1:8787`.
2. **The Dashboard.** In your TDC-Dental-Dashboard folder, double-click **start.cmd** and log in.
   Go to **Settings → Modules → Add a module**: id `voice`, name `Voice Charting`, address `http://127.0.0.1:3103`, leave Secret empty, **Add module**. Copy the secret it shows.
3. **This module.** Download this repository the same way. In its folder, copy `.env.example` to `.env` and open `.env` in Notepad:
   - `TDC_DEMO_ONLY=on` (already there: only ever the demo)
   - `MODULE_SECRET=` paste the secret from step 2
   - `GATEWAY_KEY=odg_test_voice_key_0003` (the published test key; demo data only)
   - `ANTHROPIC_API_KEY=` your Anthropic key

   Save, then double-click **start.cmd**. It should say `Open Dental: the demo database.`
4. In the Dashboard, open **Voice Charting**:
   - Type a letter such as `a` and tap **Find**, then **Choose** one of the invented patients.
   - Leave **Treatment plan** selected, click in the big box and dictate (or type): *"Crown on thirty, MOD composite on three, phase two. Four bitewings."*
   - Tap **Draft**. Check the three lines: D2740 #30, D2393 #3 MOD, D0274, priority 2.
   - Tap **Confirm and write to Open Dental**. You'll see each line with **Read back** and its fee.
5. Try a note: **New dictation**, pick a patient, choose **Note** and **Auto Notes**, dictate *"Crown prep on thirty, temp with TempBond"*, Draft. Fill in the ___(Shade) blank, choose **Addendum** (or a group note if the patient has work completed today), then Confirm. It shows **Unsigned**.
6. Try an assistant: in the Dashboard add a staff member with only the **assistant** role, log in as them, and make a draft. There's no Confirm button; the draft waits under **Waiting for Confirm** for a doctor.
7. On the Dashboard home page you'll see the **My drafts waiting** and **Unsigned notes** tiles.

The demo keeps what you write until you start it with `npm run demo -- --fresh`.

**Automatic tests against the demo:** with the demo running, `set VOICE_DEMO_GATEWAY=http://127.0.0.1:8787` then `npm test` also runs `test/demo.test.js`. CI does this on every pull request.

## In the office (Docker on TrueNAS)

Voice Charting is part of the one-file install, `tdc-office.yaml`, from **TDC-Office-Installer** (see its INSTALL.md). It runs as the image `ghcr.io/mullet156/tdc-voice-charting`, listening only on `127.0.0.1:3103`, where only the Dashboard reaches it. To run it alone while building, use [truenas/compose.yaml](truenas/compose.yaml).

**Keys are never typed into a file:**
- **Module secret** and **gateway key**: added automatically when Voice Charting is switched on in Dashboard → Settings → Modules (the Dashboard makes the secret, the gateway the key).
- **Anthropic key**: Dashboard → Settings → Connections.

They land in `module.env` in the module's settings folder (`module-settings/voice` in the office data folder). Voice Charting checks that file every 30 seconds, so a new or changed key works without a restart. Its **Settings** page shows which keys are set (never the keys themselves).

**Updates:** every night at 3 am it installs a newer release from GitHub. The release is checked before use, and if it doesn't start, Voice Charting goes back to the version that was working. You can also **Update now**, **Roll back**, turn automatic updates off, or stay on one version from the Dashboard. `AUTO_UPDATE` or `UPDATE_PIN` in the YAML win over the Dashboard.

## Diagnosis on every planned line

Every planned line needs a diagnosis from the office's Open Dental diagnosis list (Caries, Cracked Tooth, Irreversible Pulpitis, Abscess and so on) before Confirm. Claude picks it from what was said; if nothing fits, the line shows **Needs a diagnosis** and a dropdown. The diagnosis is written to Open Dental with the procedure and read back. The owner can turn the rule off in Settings.

## Code bundles and findings (Settings page)

- **Code bundles:** one per line, `main code -> added codes`, for example `D2740 -> N4119` or `D6010 -> D6056, D6058`. When the main code is planned, the added codes go on the same tooth with the same priority. They show in the draft as "With D2740 (code bundle)" so you can remove one before Confirm. Codes are checked against Open Dental when you save.
- **Finding codes:** one per line, for example `decay = 15105`. When the dictation names a finding ("decay on four, DO"), Claude charts it with that condition code. Findings never go on a treatment plan. **Add a finding** on the draft adds one by hand.
- Surfaces are put in Open Dental's own order (DO is sent as OD).

## Settings

In the office these come from the YAML; keys from the Dashboard. On a laptop, put them in `.env`.

| Name | What |
|---|---|
| `TDC_DEMO_ONLY` | `on` on a laptop or in tests (only ever the demo Open Dental). Left out in the office. (`TDC_STAGE=design` still works for now.) |
| `PORT` | `3103` |
| `MODULE_SECRET`, `GATEWAY_KEY`, `ANTHROPIC_API_KEY` | Laptop only: in the office they come from the Dashboard |
| `GATEWAY_URL` | Default `http://127.0.0.1:8787` |
| `WRITE_PATNUMS` | Leave empty (or `all`) for any patient. Patient numbers, such as `8133`, limit Confirm to those patients on real Open Dental |
| `DRAFT_HOURS` | Unconfirmed drafts are deleted after this many hours (default 72) |
| `TZ` | Used until the Dashboard's Settings → Office time zone arrives |
| `AUTO_UPDATE`, `UPDATE_PIN`, `UPDATE_HOUR` | Office only: nightly updates `on`/`off`, stay on a version, the hour (default 3) |

Never put keys in email, chat or GitHub.

## Later (not built yet)

A built-in microphone button using **Whisper on the office server** (`127.0.0.1:3110`) for devices without Wispr Flow. The page is ready for a second way to fill the box; it'll be built when you ask.

## For developers

`npm test` runs the tests (made-up data only). No npm dependencies. Open Dental code is the shared `core/` from opendental-claude in `vendor/opendental-core/` (don't edit; update with `node scripts/sync-core.js <version>`). See [CLAUDE.md](CLAUDE.md).

## License

Copyright © 2026 Ryan A. Millet. **All rights reserved.** The code is public so it can be read, but it may not be copied, changed, sold or used without written permission. See [LICENSE](LICENSE).
