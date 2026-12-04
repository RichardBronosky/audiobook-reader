# Audiobook Reader

Listen to an audiobook and read along: the transcript scrolls in sync with the audio and
each word is highlighted as it is spoken. Built for phones (Android Chrome, installable as
an app) and works on desktop browsers too.

**Live:** https://bronosky.com/audiobook-reader/ · **Version:** 0.1.0 ([changelog](CHANGELOG.md))

- Word-by-word highlighting with smooth auto-scroll; tap any word to jump there
- Chapters: from the audio file, a list you write, or detected automatically
- Highlights, with the page number in *your* printed edition, found in one or two questions
- Works with audio only; add a transcript now or later
- Full listening history with one-tap recovery from accidental skips
- Speed control, ±15 s, sleep timer, adjustable text size, light and dark themes
- Lock-screen and headset controls, screen kept awake while playing, works offline
- A local transcription tool (Whisper) that produces word-level timings

## Your books stay on your device

The website is only the player. It never receives your audio or text: you pick the files
on your device and they are stored in that browser's local storage (IndexedDB). Nothing is
uploaded anywhere, so the public site can be used with audiobooks you own without
redistributing them. Please only use it with recordings you have the right to use, and
don't commit book audio or transcripts to this repository (`.gitignore` excludes them).

## Quick start

1. **Get a transcript** (optional, see [Making a transcript](#making-a-transcript)).
   You can skip this and add one later.
2. **Copy the files to your phone**: the audio file and, if you have it, the `.json`
   (or `.vtt` / `.srt`) transcript.
3. **Open the site** in Chrome on the phone and use **Add a book**: choose the audio,
   optionally the transcript, and a title (otherwise taken from the file).
4. *(Optional)* Chrome menu → **Add to Home screen** to install it as an app. After the
   first visit it opens without a network connection.

Adding a book copies it into browser storage, so you can delete the original files from
your Downloads afterwards. Each device and browser has its own library.

## Making a transcript

`tools/transcribe.py` runs [faster-whisper](https://github.com/SYSTRAN/faster-whisper)
on the CPU and writes word-level timings. Requirements: [uv](https://docs.astral.sh/uv/)
and `ffmpeg` on the `PATH`; uv installs the Python dependencies on first run, and the
model downloads automatically (about 1.5 GB for the default).

```sh
# Whole book: writes media/book.json (word timings, best) and media/book.vtt (plain subtitles)
uv run tools/transcribe.py "Book.m4b" media/book --title "Book Title"

# Try the first 2 minutes before committing to a full run
uv run tools/transcribe.py "Book.m4b" media/test --limit 120
```

| Option | Default | Meaning |
|---|---|---|
| `--model` | `distil-large-v3` | Any faster-whisper model name, e.g. `small.en` (faster), `large-v3` (more accurate, slower) |
| `--limit SECONDS` | whole file | Only transcribe the start of the file |
| `--title TITLE` | empty | Stored in the `.json`; used as the book's title when you add it |

Speed on a modern 8-core laptop CPU is roughly 7–8× realtime with the default model, so a
2.5-hour book takes around 20 minutes. Progress is printed as it goes. Expect a few
mistakes with names, foreign words and homophones.

### Adding chapters

The app finds chapters by itself when a transcript has none, so this step is optional. Use
`tools/chapters.mjs` (Node 18+, no dependencies) to save them into the `.json`, or to
use better sources than detection:

```sh
node tools/chapters.mjs media/book.json                         # detect and save
node tools/chapters.mjs media/book.json --audio "Book.m4b"      # use the file's chapter markers (ffprobe)
node tools/chapters.mjs media/book.json --list chapters.txt     # use your own list
node tools/chapters.mjs media/book.json --dry-run               # just print what it would save
```

A chapter list has one `time title` per line, for example `0:00 Prologue` or
`1:02:03 Chapter Seven`; blank lines and lines starting with `#` are ignored.

Detection, which is the same code in the app and the tool (`docs/chapters.js`), works in this order:

1. **Opening and closing credits**: "… presents … read by …" at the start and "This has
   been …", "… was produced by …" at the end, each separated from the story by a clear pause.
2. **Spoken headings**: "Chapter Seven", "Part Two", "Book 3", "Prologue", "Epilogue" and
   similar, said right after a pause. A short spoken subtitle ("Chapter Three. The Return.")
   becomes part of the title. Used when at least two are found.
3. **Estimated sections**: if there are no headings, as in a novel without chapters, the
   story is split at its longest pauses into sections of roughly 5–10 minutes, named
   *Section 1, 2, …*. Only pauses between Whisper segments count, because a gap inside a
   segment can be words Whisper skipped rather than silence.

### Shrinking the audio for a phone

Speech sounds fine at 32 kbps mono Opus, which makes a 2.5-hour book about 36 MB:

```sh
ffmpeg -i "Book.m4b" -vn -ac 1 -c:a libopus -b:a 32k -application voip media/book.webm
```

Any format the phone's browser can play works (MP3, M4A/M4B, Opus/WebM, Ogg, …).
`media/` is ignored by git and is a convenient place to keep these files.

### Transcript formats

The player accepts:

- **JSON from `tools/transcribe.py`** (recommended): word-by-word timing.
  ```json
  { "title": "Book Title",
    "segments": [ { "start": 0.0, "end": 4.2, "text": "He was an old man…",
                    "words": [[0.0, 0.31, " He"], [0.31, 0.52, " was"], …] } ] }
  ```
  `words` may also be objects `{ "start", "end", "word" }`, and a bare array of
  segments is accepted. Optional `"chapters": [{ "start": 0, "title": "Prologue" }, …]` and
  `"chaptersSource"` (`manual`, `metadata` or `detected`) are written by `tools/chapters.mjs`. Segments without `words` fall back to estimated timing.
- **WebVTT (`.vtt`) or SubRip (`.srt`)**: any subtitle file. Word timing is estimated by
  spreading each cue's duration across its words, so highlighting is approximate.

Paragraphs are inferred: a new paragraph starts after a pause of more than one second at
the end of a sentence (or after about 150 words).

## Using the player

**Library**: lists your books with progress. **Add transcript** appears on books without
one; the trash icon removes a book (and its position and history) from this device.

**Reader**:

| Control | What it does |
|---|---|
| Tap a word | Jump to that word and play |
| Scroll by hand | Pauses auto-scroll; **Jump to current line** resumes it |
| Slider | Seek anywhere; tick marks show chapter starts |
| Chapter name under the title | Opens the chapter list: title, start, length, first words and progress; tap to jump |
| ⏮ / ⏭ | Previous chapter (or the start of this one) / next chapter |
| Chapter heading in the text | Jump to the start of that chapter |
| ↺15 / ↻15 | Back / forward 15 seconds |
| `1×` | Cycle speed: 0.75, 1, 1.25, 1.5, 1.75, 2 |
| `Zz` | Sleep timer: cycles off → 15 → 30 → 60 minutes |
| Clock icon | Listening history (below) |
| Page-plus icon | Add or replace this book's transcript |
| Highlighter icon | Your highlights: page, time, chapter; go to, find/change page, delete, copy all |
| Aa | Text size (cycles through six sizes) |

On desktop: <kbd>Space</kbd> play/pause, <kbd>←</kbd>/<kbd>→</kbd> skip 5 seconds.

Your position is saved continuously per book. Lock-screen, notification and headset
buttons work through the Media Session API; their next/previous buttons move by chapter. The screen is kept on while audio is playing so
you can read along (released when paused).

### Highlights and print page numbers

**To find the page you're on**, tap **Find page** in the header (under the title), or
**Find page** next to **Highlight** while paused. It asks the questions below for the
passage you're paused on and tells you the page, with an option to highlight it too. Once
your edition is set up, the header shows the estimated page instead (*p. ≈53*); tap it to
pin down the exact page.

When playback is paused, a yellow **Highlight** button appears. It selects the sentence
you're paused on; **+ sentence before / after** widen it. Then either save it, or tap
**Find the page in my book** to get its page number in the printed copy you own.

Page numbers depend on the edition, and there's no public data mapping this text to
pages, so the app learns your edition from you:

1. **Once per book, two questions:** the page where the story begins and the page where it
   ends (it shows you the first and last words). Either can be skipped.
2. **For each passage:** it predicts the page and asks *"Does this passage start on page 52?"*
   Answer **Earlier page**, **Yes** or **Later page**, or type the page if you already see it.

How it predicts and narrows down:

- **Prediction:** word position → page, interpolated linearly between the pages you've
  confirmed. Pages hold about the same number of words, so this is accurate to a page or
  two.
- **Narrowing down:** interpolation search with an exponential (galloping) fallback. It
  asks about the predicted page first. On "earlier" or "later" it steps 1, 2, 4, 8… pages
  that way until the page is boxed in, then bisects. It never asks about a page that a
  confirmed page already rules out, since an earlier passage can't be on a later page.
- **Learning:** every page you confirm becomes another reference point, so predictions keep
  improving. If an answer contradicts an older one, the newer answer wins.

In a simulation with pages of 160–260 words, after the two setup questions every page was
found correctly in at most 2 questions (1.3 on average, counting the final "yes").
Without the setup it takes about 5 questions at first, falling to 1–2 as it learns.

If scanning a page is difficult, choose **Enter the first words of the page** in the
page questions. Enter the page number and a few words from both its beginning and end.
Confirm the matched text to locate the passage or narrow the search. If the words occur
more than once, add more words to identify the page.

The header shows the estimated page of what's playing (*p. ≈53*) once page numbers are set
up. **Copy all** in the highlights list copies them as text with pages and times. Creating a
highlight is logged in History. To mark an exact passage, select its text before tapping
**Highlight**. The preview and saved mark preserve the selected characters, even inside a
word. Without a selection, Highlight starts with the current sentence.

### Listening history

Every action that changes playback is logged per book: open, play, pause, skip, word tap,
slider drag, chapter jump, lock-screen/headset seek, keyboard skip, speed change, sleep timer, transcript
change, and reaching the end. The **History** sheet shows them newest first, each with:

- the time of day (and date, if not today) and what happened, including where a play or
  pause came from (button, lock screen / headset, sleep timer, system);
- the position, or *from → to* for jumps, the chapter, and a few words of the text at that point;
- **Back to** (where you were before a jump) and **Go to** (where it took you) buttons.

Listening sessions are summarized inline: each play shows **how long since you last
listened**, each pause or stop shows **how long you listened** and which stretch of the
book that covered, and a session in progress shows at the top as **Playing now**.

Any jump of 20 seconds or more also shows an **Undo jump** button for 8 seconds. Undoing and
jumping from history are logged too, so they can be undone the same way. The last 1,000
events per book are kept.

## Where data is stored

Everything is local to the browser profile on that device:

| What | Where |
|---|---|
| Books (audio file, transcript with chapters, title, duration) | IndexedDB database `audiobook-reader`, store `books` |
| Playback position | `localStorage` key `pos:<book id>` |
| Listening history | `localStorage` key `hist:<book id>` |
| Highlights | `localStorage` key `hl:<book id>` |
| Confirmed print pages | `localStorage` key `pages:<book id>` |
| Speed and text size | `localStorage` key `prefs` |
| The app itself (for offline use) | Service worker cache `abr-v*` |

The app asks the browser for persistent storage so books aren't evicted when space is
low. Clearing the site's data in browser settings removes everything.

## Move your library to another reader

In the library screen, choose **Export reader data** to download a single `.abr` file.
It includes every book’s audio and transcript, listening position, exact highlights,
confirmed print pages, listening history, and reader settings. Nothing is uploaded.
Open another reader (including `http://localhost:8000`) and choose **Import reader data**.
The import adds books and asks before replacing books with matching IDs. Other books stay
in the destination reader. Keep the backup until you have checked the imported library.

For local development, export once from your regular reader, start the server below,
and import the file there. Reloads keep the local reader’s data; no deployment is needed
to try changes. Keep using the same hostname and port, since browser storage belongs to
each site address. Audio is included, so the backup can be as large as your library.

## Project layout

```
docs/                  the web app, served by GitHub Pages (no build step)
  index.html           markup for the library and reader views
  app.js               all behaviour: storage, parsing, sync, controls, chapters UI, history
  chapters.js          chapter detection, shared with tools/chapters.mjs
  pages.js             print-page estimation and the yes/earlier/later page search
  style.css            styles (dark and light follow the system theme)
  sw.js                service worker: network first, cached copy when offline
  manifest.webmanifest PWA manifest, icon.svg app icon
tools/transcribe.py    Whisper transcription with word timings (uv script)
tools/chapters.mjs     add chapters to a transcript .json (Node)
media/                 your local audio and transcripts (git-ignored)
```

## Development

To see which version a device is running, check the build shown at the bottom of the library
screen. The service worker revalidates every file with the server, so a normal reload picks up
a new deployment as soon as GitHub Pages has published it (about a minute after pushing).

There are no dependencies or build step. Serve `docs/` and open it:

```sh
python3 -m http.server -d docs 8000    # then open http://localhost:8000
```

The service worker registers only over HTTPS, so local testing always gets fresh files.
**After changing anything in `docs/`, run `tools/bump-build.sh` before committing.** It
stamps a new build id into the asset URLs in `index.html` (`app.js?v=…`), the footer and the
service worker's cache name. Without it, a browser can pair the new page with old cached
JavaScript, and the app fails to start. Your data is unaffected, but the library looks
empty. If startup does fail, the page shows a red banner saying so, with a Reload button.

**Deploying**: GitHub Pages publishes the `docs/` folder of `main`; pushing to `main` is
the deployment. In a fork, enable it under *Settings → Pages → Deploy from a branch →
`main` / `docs`*.

## Browser support

Built for current Chrome on Android and tested in desktop Chromium; other modern browsers
should work. It needs IndexedDB, Blob URLs and `<audio>`; Media Session, Wake Lock and the service worker are used when
available. iOS Safari should work but is untested, and its storage limits may be too
small for long books.

## License

[MIT](LICENSE). The license covers this code only, not any audiobook you use with it.
