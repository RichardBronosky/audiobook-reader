# Changelog

## Unreleased

- Export/import the complete reader library, including audio, transcripts, listening
  progress, highlights, print pages, history and settings, to another reader or localhost.

- Page lookup can match the first and last words of a print page, with a preview to
  confirm the match, so readers can locate a passage without scanning the whole page.

- Fix: Highlight preserves selected text and exact character boundaries instead of replacing
  the selection with the current sentence. Selecting text no longer starts word-tap playback.

- Chapters. Detected automatically from the transcript: opening and closing credits,
  spoken headings ("Chapter Seven", "Prologue"…), or estimated sections at long pauses
  when the book has no headings. Shown as headings in the text, the current chapter under
  the title, a chapter list with progress, tick marks on the slider, ⏮/⏭ buttons, and
  next/previous on the lock screen and headset. Chapter jumps are logged in History, and
  each History entry names its chapter.
- `tools/chapters.mjs` saves chapters into a transcript `.json`, using the audio file's chapter
  markers, your own `time title` list, or the same detection as the app.
- Books added before this version get chapters when next opened.
- Highlights. Pause and tap **Highlight** to mark the sentence (extendable) in yellow.
  **Find the page in my book** finds its page in your own printed edition: two one-time
  questions (where the story starts and ends), then interpolation search with galloping
  and bisection using Earlier / Yes / Later answers, which learns from every confirmed page.
  Highlights list with go to, change page, delete and copy all. Estimated print page in the header.
- **Find page** (in the header, and next to Highlight while paused) finds the print page of
  the passage you're on without making a highlight.
- Fix: the service worker could serve files up to 10 minutes stale after a deployment
  (GitHub Pages HTTP cache); it now revalidates every request. The build shows in the library footer.
- Fix: after an update, a browser could combine the new page with old cached JavaScript, so
  the app failed to start and the library looked empty (the data was safe). Asset URLs are
  now versioned per build (`tools/bump-build.sh`), and a startup failure shows a banner
  instead of an empty library.
- Text size is now a single **Aa** button that cycles sizes, making room for the highlights icon.

## 0.1.0 (2026-12-04)

First release.

- Library of books stored locally in the browser (IndexedDB); add with a file picker,
  remove per book. Nothing is uploaded.
- Reader with word-by-word highlighting and auto-scroll synced to the audio; tap a word
  to jump; manual scrolling pauses auto-scroll with a "Jump to current line" button.
- Transcript optional: add or replace it later from the library or the reader. Accepts
  JSON with word timings, or WebVTT / SRT with estimated word timing.
- Player controls: play/pause, ±15 s, seek slider, speed 0.75–2×, sleep timer
  (15/30/60 min), text size, keyboard shortcuts on desktop.
- Listening history per book: every play, pause, skip, seek, tap, speed and sleep-timer
  event with time, positions and a text snippet; Back to / Go to buttons; time since
  last listen and session length; Undo button after jumps of 20 s or more.
- Position saved per book; Media Session lock-screen/headset controls; screen wake lock
  while playing; installable PWA that works offline.
- `tools/transcribe.py`: local faster-whisper transcription with word timings
  (JSON + VTT output).
