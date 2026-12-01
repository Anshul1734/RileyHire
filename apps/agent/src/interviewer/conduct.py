"""Conduct guardrail: clear abuse aimed at the interviewer ends the interview immediately.

This deterministic layer runs on every finished candidate turn, before the LLM is asked
to reply, so it costs no tokens and cannot be talked out of. It only matches abuse that
is directed at the interviewer (insults, threats, sexual harassment). Casual profanity
("damn, I forgot the complexity") and quoted speech in a story ("my manager told me I
was useless") do not count. Subtler cases, such as hateful remarks or sustained
harassment, are left to the interviewer model, which is instructed to end the interview
with reason "conduct".
"""

from __future__ import annotations

import re

_YOU = r"(?:you|u|ya)"
_ARE = r"(?:\s*'?re|\s+are|r)"
_FILLER = r"(?:\s+(?:a|an|so|such|such\s+a|really|fucking|freaking|damn|absolute|complete|total|stupid|dumb))*"
_INSULT = (
    r"(?:idiot|stupid|moron|dumb(?:ass)?|useless|worthless|pathetic|bitch|bastard|asshole|dickhead|retard\w*"
    r"|loser|trash|garbage|piece\s+of\s+(?:shit|crap|junk)|shit)"
)

_PATTERNS: list[tuple[str, re.Pattern[str]]] = [
    # "fuck you", "fuck off", "screw you", "go to hell"
    ("insult", re.compile(rf"\bf+u+c*k+\s*(?:{_YOU}|off|yourself)\b|\bscrew\s+{_YOU}\b|\bgo\s+to\s+hell\b", re.I)),
    # "you're an idiot", "you are so useless", "you stupid bot"
    ("insult", re.compile(rf"\b{_YOU}{_ARE}{_FILLER}\s+{_INSULT}\b", re.I)),
    (
        "insult",
        re.compile(
            rf"\b{_YOU}\s+(?:stupid|dumb|useless|worthless|fucking|pathetic)\s+"
            r"(?:bot|machine|ai|robot|thing|idiot|bitch|piece\s+of\s+\w+)\b",
            re.I,
        ),
    ),
    # "I'll kill you", "I'm going to hurt you", "kill yourself", "kys"
    (
        "threat",
        re.compile(
            rf"\bi(?:'ll|\s+will|'m\s+going\s+to|\s+am\s+going\s+to|'m\s+gonna|\s+am\s+gonna|\s+gonna)\s+"
            rf"(?:kill|hurt|beat|stab|shoot|rape|find)\s+{_YOU}\b|\bkill\s+yourself\b|\bkys\b",
            re.I,
        ),
    ),
    # Explicit sexual harassment
    (
        "harassment",
        re.compile(r"\bsuck\s+my\b|\bsend\s+(?:me\s+)?nudes\b|\bshow\s+me\s+your\s+(?:body|boobs|tits)\b", re.I),
    ),
]

# A match right after one of these words is most likely quoted speech in the candidate's story.
_REPORTED_SPEECH = re.compile(
    r"\b(?:said|says|saying|told|tells|telling|called|calls|yelled|shouted|screamed|wrote|texted|replied|asked)\b"
    r"[^.!?]{0,40}$",
    re.I,
)


def detect_abuse(text: str) -> str | None:
    """Returns the category of abuse aimed at the interviewer ("insult", "threat", "harassment"), or None."""
    if not text:
        return None
    for category, pattern in _PATTERNS:
        for match in pattern.finditer(text):
            if _REPORTED_SPEECH.search(text[: match.start()]):
                continue
            return category
    return None
