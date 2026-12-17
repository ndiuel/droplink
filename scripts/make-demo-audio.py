#!/usr/bin/env python3
"""Generate natural-sounding narration WAVs for the hosted DropLink demo video.

Uses Microsoft Edge neural TTS (via the free, no-account `edge-tts` package) and
ffmpeg for WAV conversion, then writes docs/demo/durations.json.

Requirements:
  python -m pip install --user edge-tts
  ffmpeg + ffprobe available on PATH

Usage:
  python scripts/make-demo-audio.py
Optional:
  DEMO_VOICE=en-US-AvaNeural   (default: en-US-AvaNeural, natural female)
  DEMO_RATE=+0%
  DEMO_PITCH=+0Hz
"""

from __future__ import annotations

import asyncio
import json
import os
import subprocess
import sys
from pathlib import Path

try:
    import edge_tts
except ImportError:
    sys.stderr.write("Missing dependency: run `python -m pip install --user edge-tts`\n")
    raise

ROOT = Path(__file__).resolve().parent.parent
DEMO_DIR = ROOT / "docs" / "demo"
AUDIO_DIR = DEMO_DIR / "audio"
VOICE = os.environ.get("DEMO_VOICE", "en-US-AvaNeural")
RATE = os.environ.get("DEMO_RATE", "+0%")
PITCH = os.environ.get("DEMO_PITCH", "+0Hz")


def run(cmd: list[str]) -> str:
    result = subprocess.run(cmd, check=True, capture_output=True, text=True)
    return result.stdout.strip()


async def synthesize(text: str, mp3_path: Path) -> None:
    communicate = edge_tts.Communicate(text=text, voice=VOICE, rate=RATE, pitch=PITCH)
    await communicate.save(str(mp3_path))


async def main() -> None:
    AUDIO_DIR.mkdir(parents=True, exist_ok=True)
    segments = json.loads((DEMO_DIR / "narration.json").read_text(encoding="utf-8"))
    durations: dict[str, int] = {}

    for segment in segments:
        seg_id = segment["id"]
        text = segment["text"]
        mp3_path = AUDIO_DIR / f"{seg_id}.mp3"
        wav_path = AUDIO_DIR / f"{seg_id}.wav"

        for attempt in range(3):
            try:
                await synthesize(text, mp3_path)
                break
            except Exception as exc:  # noqa: BLE001 - retry transient network errors
                if attempt == 2:
                    raise
                print(f"[tts] retry {seg_id} after error: {exc}", file=sys.stderr)
                await asyncio.sleep(2)

        run(["ffmpeg", "-y", "-loglevel", "error", "-i", str(mp3_path), "-ar", "44100", "-ac", "1", str(wav_path)])
        duration = float(
            run(["ffprobe", "-v", "error", "-show_entries", "format=duration", "-of", "default=noprint_wrappers=1:nokey=1", str(wav_path)])
        )
        durations[seg_id] = int(round(duration * 1000))
        mp3_path.unlink(missing_ok=True)
        print(f"{seg_id}: {durations[seg_id]} ms")

    (DEMO_DIR / "durations.json").write_text(json.dumps(durations, indent=2, sort_keys=True) + "\n", encoding="utf-8")
    print(f"Voice: {VOICE} | wrote {DEMO_DIR / 'durations.json'}")


if __name__ == "__main__":
    asyncio.run(main())
