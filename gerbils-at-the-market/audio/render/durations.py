"""Write durations.json: {clip id: seconds} for every web/audio/*.mp3, read with ffprobe (no audio is played).
speech.js clipLength(id) reads it. Run after any render:  python3 web/audio/render/durations.py

--check: write nothing; exit 1 if any quoted NEW clip id literal in web/js/ (an id with "5_", or ending "5"/"5b", e.g.
'o5_buy', 'egg5', 'pouch5b'; the templated p5_tag_<id> expands over the eight boss ids) has no mp3 (docs/SIMPLE.md section 7)."""
import json, re, subprocess, sys
from pathlib import Path
here = Path(__file__).resolve().parent; audio = here.parent; js = audio.parent / "js"
if "--check" in sys.argv:
    have = {p.stem for p in audio.glob("*.mp3")}
    bosses = [b["id"] for b in json.loads((audio.parent / "data" / "billionaires.json").read_text())["bosses"]]
    ids = set()
    for f in list(js.glob("*.js")) + list(js.glob("look/*.js")):
        ids |= set(re.findall(r"""['"`]([a-z]+[0-9]*5(?:_[a-z0-9_]+|b)?)['"`]""", f.read_text()))
        if re.search(r"p5_tag_\$\{", f.read_text()): ids |= {f"p5_tag_{b}" for b in bosses}
    ids = {i for i in ids if re.search(r"5(_|b?$)", i)}
    missing = sorted(i for i in ids if i not in have)
    print(f"durations --check: {len(ids)} NEW ids referenced, {len(missing)} without an mp3" + (": " + ", ".join(missing) if missing else ""))
    sys.exit(1 if missing else 0)
out = {}
for p in sorted(audio.glob("*.mp3")):
    r = subprocess.run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=nw=1:nk=1", str(p)],
                       capture_output=True, text=True, check=True)
    out[p.stem] = round(float(r.stdout.strip()), 3)
(here / "durations.json").write_text(json.dumps(out, indent=0, sort_keys=True) + "\n")
print(f"durations.json: {len(out)} clips")
