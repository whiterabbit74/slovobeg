# usage: XI_KEY=... python3 gen.py jobs.json   (jobs: [[out_path, text, voice_id], ...]); skips files that exist, never retries
import json, os, sys, urllib.request
key = os.environ["XI_KEY"]; jobs = json.load(open(sys.argv[1])); chars = 0
for out, text, voice in jobs:
    if os.path.exists(out) and os.path.getsize(out) > 1000: continue
    os.makedirs(os.path.dirname(out), exist_ok=True)
    body = json.dumps({"text": text, "model_id": "eleven_multilingual_v2",
        "voice_settings": {"stability": 0.55, "similarity_boost": 0.8, "style": 0.25, "use_speaker_boost": True}}).encode()
    req = urllib.request.Request(f"https://api.elevenlabs.io/v1/text-to-speech/{voice}?output_format=mp3_44100_64", data=body,
        headers={"xi-api-key": key, "Content-Type": "application/json", "Accept": "audio/mpeg"})
    try:
        with urllib.request.urlopen(req, timeout=60) as r: open(out, "wb").write(r.read())
        chars += len(text); print("ok", out.split("/voice/")[-1], len(text))
    except urllib.error.HTTPError as e:
        print("FAIL", out, e.code, e.read()[:300]); break
print("chars spent:", chars)
