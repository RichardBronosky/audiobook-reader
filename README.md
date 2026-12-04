# Audiobook Reader

A small web app that plays an audiobook and scrolls its transcript in sync,
highlighting each word as it's spoken. It works on Android (installable as an
app from Chrome's menu) and on desktop.

Live: https://richardbronosky.github.io/audiobook-reader/

The site holds only the player. Audio and transcripts are added on each device
with a file picker and stored in that browser's IndexedDB, so no book
content is ever uploaded or committed here.

## Making a transcript

`tools/transcribe.py` runs [faster-whisper](https://github.com/SYSTRAN/faster-whisper)
on the CPU and writes word-level timings (`.json`, which the player prefers) plus a
plain `.vtt`:

```sh
uv run tools/transcribe.py "Book.m4b" media/book          # -> media/book.json, media/book.vtt
uv run tools/transcribe.py "Book.m4b" media/test --limit 120   # first 2 minutes only
```

Needs `ffmpeg` on the PATH. Speed is roughly 7× realtime on a Ryzen 9 7940HS.

To shrink the audio for a phone (speech sounds fine at 32 kbps mono Opus):

```sh
ffmpeg -i "Book.m4b" -vn -ac 1 -c:a libopus -b:a 32k -application voip media/book.webm
```

Then copy both files to the phone, open the site, and add them under **Add a book**.

## Using the player

- Tap any word to jump there.
- Scrolling by hand pauses auto-scroll; **Jump to current line** resumes it.
- Speed (0.75–2×), ±15 s, sleep timer (15/30/60 min), text size A−/A+.
- Position is saved per book. Lock-screen and headset controls work via Media Session.
- The screen stays on while playing (Wake Lock).
