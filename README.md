# Smart Notes

Part of the Dental Office Suite for Toledo Dental Care. Smart Notes writes **every visit's clinical note**, faster than Auto Notes:

1. Open Smart Notes. **Today's patients** are listed by time. Tap **Start note** (or find any patient).
2. The note is **already drafted** from today's work: the procedures completed today (or, if nothing is marked complete yet, the work planned on today's appointment), the office's Auto Notes or procedure default notes, and clean professional wording.
3. Anything that changes from visit to visit is left as a blank, for example `___(Anesthetic: name, carpules, strength)` or `___(Shade)`. It's never filled in from habit.
4. **Add or correct** by speaking (Wispr Flow, or the office mic) or typing in plain words, for example *"two carps articaine 4% with epi, shade A2, tolerated well, PARQ given"*, then tap **Update the note**. Claude puts each piece in the right place and fills the matching blanks.
5. **Before you Confirm** shows what the Oregon Board of Dentistry and insurers expect but the note doesn't have yet: anesthetic name, amount and strength; consent; reasons for a crown, buildup or extraction; pocket depths for SRP. These are reminders, not blocks.
6. A doctor, hygienist or owner taps **Confirm**: the note is written as the visit's **group note** in Open Dental and read back.

**Coming next:** the unsigned-notes to-do list and **Sign** on the provider's own tap (needs a new Open Dental tool from the Connector, plan issue #399), completeness checks editable in Settings, and notes for comprehensive exams that use Treatment Planner's findings and options.

## Safety

- Claude only **reads** Open Dental. Only Confirm writes, and Smart Notes can write **notes only** (the visit's group note, or a line added to an earlier procedure's note). It can't plan or chart procedures.
- Every write is read back. A failed Confirm never writes the same note twice.
- What you say or type is sent to Claude and dropped. It's never stored or logged. The draft note waits in Smart Notes until Confirm or Discard.
- Assistants can start and edit notes; a doctor, hygienist or owner confirms.

## How to test (Windows)

1. Install Node.js 22 from nodejs.org.
2. Download this repo (Code → Download ZIP) and unzip it.
3. Open the folder, type `cmd` in the address bar, press Enter, then run `npm test`. Every test should pass. The tests use made-up patients only.
4. In the office it runs in Docker as part of the one-file install (`tdc-office.yaml` from the office installer repo), as module `notes` on port 3109. The Dashboard passes its pages through at `/m/notes/`.

## The office mic

Smart Notes uses the suite's shared speech service on the office server (`127.0.0.1:3110`). Until that is its own part of the suite, it runs inside Treatment Planner (Voice Charting): switch the office mic on there first, then in Smart Notes → Settings. Audio and text are never stored or logged. Never the browser's built-in speech (it sends audio to Google).
