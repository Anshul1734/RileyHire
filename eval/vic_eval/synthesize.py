"""Turns scripted candidate lines into 16-bit mono PCM, cached on disk.

Providers: OpenAI TTS (OPENAI_API_KEY) or Deepgram Aura (DEEPGRAM_API_KEY). Or
skip synthesis and record yourself: put WAV files in --audio-dir named
<scenario>-<step>-<segment>.wav (16-bit mono, any sample rate).

Use a different voice/provider from the interviewer's TTS so the agent's STT is
not transcribing its own voice family.
"""

from __future__ import annotations

import hashlib
import os
import wave
from pathlib import Path

import httpx

ROOT = Path(__file__).resolve().parents[2]
CACHE = ROOT / "eval/.cache/tts"
SAMPLE_RATE = 24_000


class Synthesizer:
    def __init__(self, provider: str | None = None, voice: str | None = None, audio_dir: Path | None = None) -> None:
        self.audio_dir = audio_dir
        self.provider = provider or ("openai" if os.environ.get("OPENAI_API_KEY") else "deepgram")
        self.voice = voice or ("alloy" if self.provider == "openai" else "aura-2-orion-en")
        CACHE.mkdir(parents=True, exist_ok=True)

    async def pcm(self, text: str, *, key: str | None = None) -> tuple[bytes, int]:
        if self.audio_dir and key:
            wav = self.audio_dir / f"{key}.wav"
            if wav.exists():
                return read_wav(wav)
        digest = hashlib.sha1(f"{self.provider}|{self.voice}|{text}".encode()).hexdigest()
        cached = CACHE / f"{digest}.pcm"
        if cached.exists():
            return cached.read_bytes(), SAMPLE_RATE
        data = await (self._openai(text) if self.provider == "openai" else self._deepgram(text))
        cached.write_bytes(data)
        return data, SAMPLE_RATE

    async def _openai(self, text: str) -> bytes:
        async with httpx.AsyncClient(timeout=60) as c:
            res = await c.post(
                "https://api.openai.com/v1/audio/speech",
                headers={"authorization": f"Bearer {os.environ['OPENAI_API_KEY']}"},
                json={"model": "gpt-4o-mini-tts", "voice": self.voice, "input": text, "response_format": "pcm"},
            )
            res.raise_for_status()
            return res.content  # 24 kHz, 16-bit little-endian mono

    async def _deepgram(self, text: str) -> bytes:
        key = os.environ.get("DEEPGRAM_API_KEY")
        if not key:
            raise RuntimeError("Set OPENAI_API_KEY or DEEPGRAM_API_KEY to synthesize scenario audio, or pass --audio-dir")
        async with httpx.AsyncClient(timeout=60) as c:
            res = await c.post(
                "https://api.deepgram.com/v1/speak",
                params={"model": self.voice, "encoding": "linear16", "sample_rate": SAMPLE_RATE, "container": "none"},
                headers={"authorization": f"Token {key}"},
                json={"text": text},
            )
            res.raise_for_status()
            return res.content


def read_wav(path: Path) -> tuple[bytes, int]:
    with wave.open(str(path), "rb") as w:
        if w.getsampwidth() != 2 or w.getnchannels() != 1:
            raise ValueError(f"{path}: expected 16-bit mono WAV")
        return w.readframes(w.getnframes()), w.getframerate()
