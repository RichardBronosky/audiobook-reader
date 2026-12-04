# /// script
# requires-python = ">=3.10"
# dependencies = ["faster-whisper>=1.1"]
# ///
"""Transcribe an audio file with word-level timestamps.

Writes <out>.json (segments with words) and <out>.vtt.
Usage: uv run tools/transcribe.py AUDIO OUT_BASENAME [--model distil-large-v3] [--limit SECONDS] [--title TITLE]
"""
import argparse, json, subprocess, sys, time
import numpy as np
from faster_whisper import WhisperModel

p = argparse.ArgumentParser()
p.add_argument("audio"); p.add_argument("out")
p.add_argument("--model", default="distil-large-v3")
p.add_argument("--limit", type=float, default=0)
p.add_argument("--title", default="", help="book title stored in the .json")
a = p.parse_args()

model = WhisperModel(a.model, device="cpu", compute_type="int8", cpu_threads=16)
kw = dict(language="en", word_timestamps=True, vad_filter=True, beam_size=5,
          condition_on_previous_text=False)
if a.limit:
    kw["clip_timestamps"] = [0, a.limit]
t0 = time.time()
# decode with system ffmpeg (avoids PyAV version issues)
pcm = subprocess.run(["ffmpeg", "-nostdin", "-v", "error", "-i", a.audio, "-ac", "1", "-ar", "16000",
                      "-f", "s16le", "-"], capture_output=True, check=True).stdout
audio = np.frombuffer(pcm, np.int16).astype(np.float32) / 32768.0
segs, info = model.transcribe(audio, **kw)
out = []
for s in segs:
    out.append({"start": round(s.start, 2), "end": round(s.end, 2), "text": s.text.strip(),
                "words": [[round(w.start, 2), round(w.end, 2), w.word] for w in (s.words or [])]})
    print(f"[{s.end/60:6.1f} min / {info.duration/60:.1f}] {time.time()-t0:6.0f}s  {s.text.strip()[:70]}", flush=True)

def ts(x):
    h, r = divmod(x, 3600); m, s = divmod(r, 60)
    return f"{int(h):02d}:{int(m):02d}:{s:06.3f}"

json.dump({"title": a.title, "model": a.model, "duration": info.duration, "segments": out}, open(a.out + ".json", "w"))
with open(a.out + ".vtt", "w") as f:
    f.write("WEBVTT\n\n")
    for s in out:
        f.write(f"{ts(s['start'])} --> {ts(s['end'])}\n{s['text']}\n\n")
print(f"done in {time.time()-t0:.0f}s", file=sys.stderr)
