"""Transcribe the Dutch clips and list those that don't match their text.
  python tools/check_audio.py pim|ronnie [ID-PREFIX]     (needs faster-whisper)
Clips are joined into chunks of about 28 s, so one model pass covers many."""
import difflib, importlib.util, pathlib, re, subprocess, sys
import numpy as np
from faster_whisper import WhisperModel
spec = importlib.util.spec_from_file_location("bc", pathlib.Path(__file__).with_name("build_content.py"))
bc = importlib.util.module_from_spec(spec); spec.loader.exec_module(bc)
v = sys.argv[1]; SR = 16000
norm = lambda s: re.sub(r"[^a-z0-9 ]", "", s.lower().replace("é", "e").replace("-", " ")).strip()
items = bc.items_for(v)
if len(sys.argv) > 2: items = [i for i in items if i["id"].startswith(sys.argv[2])]
def pcm(i):
    r = subprocess.run(["ffmpeg", "-v", "error", "-i", str(bc.ASSETS / "audio" / v / f"{i['id']}.ogg"), "-ac", "1", "-ar", str(SR), "-f", "s16le", "-"], capture_output=True, check=True)
    return np.frombuffer(r.stdout, np.int16).astype(np.float32) / 32768
chunks, cur, n = [], [], 0
for i in items:
    a = pcm(i)
    if n + len(a) + SR > 28 * SR: chunks.append(cur); cur, n = [], 0
    cur.append((i, n, n + len(a), a)); n += len(a) + SR
chunks.append(cur)
m = WhisperModel("small", device="cpu", compute_type="int8", cpu_threads=3)
flag = 0
for ch in chunks:
    buf = np.zeros(ch[-1][2] + SR, np.float32)
    for _, s, e, a in ch: buf[s:e] = a
    segs, _ = m.transcribe(buf, language="nl", beam_size=2, word_timestamps=True, condition_on_previous_text=False)
    words = [w for s in segs for w in s.words]
    for i, s, e, _ in ch:
        got = " ".join(w.word.strip() for w in words if s / SR - .5 <= (w.start + w.end) / 2 < e / SR + .5)
        r = difflib.SequenceMatcher(None, norm(i["nl"]), norm(got)).ratio()
        if r < .85: flag += 1; print(f"{r:.2f} {i['id']}: {i['nl']}  ->  {got}", flush=True)
print(f"{v}: {len(items)} checked, {flag} to listen to")
