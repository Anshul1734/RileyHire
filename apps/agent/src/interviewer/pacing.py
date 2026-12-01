"""Interview pacing: opening, a target number of main questions, closing, hard stop."""

from __future__ import annotations

import time
from collections.abc import Callable
from dataclasses import dataclass, field

from .contracts import Phase


@dataclass
class Pacer:
    time_limit_sec: int
    target_main_questions: int
    started_at_epoch_s: float
    wrap_up_seconds: int = 90
    main_questions_asked: int = 0
    phase: Phase = "opening"
    clock: Callable[[], float] = field(default=time.time, repr=False)

    def elapsed_s(self) -> float:
        return max(0.0, self.clock() - self.started_at_epoch_s)

    def remaining_s(self) -> float:
        return self.time_limit_sec - self.elapsed_s()

    def on_main_question(self, total_asked: int) -> None:
        self.main_questions_asked = total_asked
        if self.phase == "opening":
            self.phase = "main"

    def should_wrap_up(self) -> bool:
        """True once, when it is time to move to the closing (time nearly up or enough questions asked)."""
        if self.phase in ("closing", "ended"):
            return False
        return self.remaining_s() <= self.wrap_up_seconds

    def enough_questions(self) -> bool:
        return self.main_questions_asked >= self.target_main_questions

    def may_finish(self) -> bool:
        """Whether the interviewer may end the interview on its own.

        Only once the closing has started, enough main questions were asked, or under 90 s remain.
        Without this, a model that misfires its end_interview tool (seen once, on the opening turn)
        would end a real session before the candidate said a word.
        """
        return self.phase in ("closing", "ended") or self.enough_questions() or self.remaining_s() <= 90

    def time_up(self) -> bool:
        return self.remaining_s() <= 0

    def begin_closing(self) -> None:
        if self.phase != "ended":
            self.phase = "closing"

    def end(self) -> None:
        self.phase = "ended"

    def status_line(self) -> str:
        minutes = max(0, round(self.remaining_s() / 60))
        left = "under a minute" if self.remaining_s() < 60 else f"about {minutes} minute{'s' if minutes != 1 else ''}"
        return (
            f"Interview status: {left} left; main questions asked {self.main_questions_asked} "
            f"of {self.target_main_questions}."
        )
