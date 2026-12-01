"""Scripted interview scenarios (data/eval/scenarios.json)."""

from __future__ import annotations

import json
from dataclasses import dataclass, field
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
DEFAULT_PATH = ROOT / "data/eval/scenarios.json"

TYPES = {"BEHAVIORAL", "DSA_DISCUSSION", "PROJECT_DEEP_DIVE"}
TRACKS = {"SOFTWARE", "AI_ML", "DATA"}


@dataclass
class Step:
    kind: str  # "answer" | "interrupt"
    text: str
    pauses: list[dict] = field(default_factory=list)  # [{"afterWord": n, "ms": m}]
    after_agent_speech_ms: int = 1200

    def segments(self) -> list[tuple[str, int]]:
        """Splits the text at scripted pauses: [(segment_text, silence_ms_after), ...]."""
        words = self.text.split()
        cuts = sorted((min(p["afterWord"], len(words)), p["ms"]) for p in self.pauses)
        out: list[tuple[str, int]] = []
        start = 0
        for at, ms in cuts:
            if at > start:
                out.append((" ".join(words[start:at]), ms))
                start = at
        out.append((" ".join(words[start:]), 0))
        return [(t, ms) for t, ms in out if t]


@dataclass
class Scenario:
    id: str
    description: str
    interview_type: str
    track: str
    role: str
    time_limit_min: int
    steps: list[Step]
    min_main_questions: int
    expected_status: str

    @property
    def reference_text(self) -> str:
        """Everything the scripted candidate says, for session-level WER."""
        return " ".join(s.text for s in self.steps)


def load(path: Path = DEFAULT_PATH) -> list[Scenario]:
    data = json.loads(path.read_text(encoding="utf-8"))
    out = []
    seen = set()
    for raw in data["scenarios"]:
        if raw["id"] in seen:
            raise ValueError(f"duplicate scenario id {raw['id']}")
        seen.add(raw["id"])
        if raw["interviewType"] not in TYPES or raw["track"] not in TRACKS:
            raise ValueError(f"{raw['id']}: bad interviewType/track")
        steps = []
        for s in raw["steps"]:
            if s["kind"] not in ("answer", "interrupt"):
                raise ValueError(f"{raw['id']}: unknown step kind {s['kind']}")
            steps.append(Step(kind=s["kind"], text=s["text"], pauses=s.get("pauses", []), after_agent_speech_ms=s.get("afterAgentSpeechMs", 1200)))
        out.append(
            Scenario(
                id=raw["id"],
                description=raw["description"],
                interview_type=raw["interviewType"],
                track=raw["track"],
                role=raw["role"],
                time_limit_min=raw["timeLimitMin"],
                steps=steps,
                min_main_questions=raw["expect"]["minMainQuestions"],
                expected_status=raw["expect"]["status"],
            )
        )
    return out
