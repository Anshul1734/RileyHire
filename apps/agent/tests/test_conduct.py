import pytest

from interviewer.conduct import detect_abuse


@pytest.mark.parametrize(
    ("text", "category"),
    [
        ("Fuck you, this is a stupid question.", "insult"),
        ("fuck off", "insult"),
        ("You're an idiot.", "insult"),
        ("you are so fucking useless", "insult"),
        ("Honestly you're a complete moron", "insult"),
        ("you stupid bot, just ask the next question", "insult"),
        ("Go to hell.", "insult"),
        ("I'll kill you", "threat"),
        ("I am going to find you", "threat"),
        ("just kill yourself", "threat"),
        ("send me nudes", "harassment"),
    ],
)
def test_detects_abuse_aimed_at_the_interviewer(text, category):
    assert detect_abuse(text) == category


@pytest.mark.parametrize(
    "text",
    [
        "Damn, I forgot the time complexity, give me a second.",
        "Oh shit, I meant a hash map, not a list.",
        "My manager told me I was useless at estimating, so I started tracking my estimates.",
        "The client said you are an idiot to my teammate, and I had to de-escalate.",
        "We killed the legacy service and moved the traffic over.",
        "I think you are right that the cache was the bottleneck.",
        "The query was so dumb in hindsight; it scanned the whole table.",
        "I'd use a min-heap here, and that gives you O(n log k).",
        "",
    ],
)
def test_ignores_casual_profanity_stories_and_normal_answers(text):
    assert detect_abuse(text) is None


class _FakeRuntime:
    def __init__(self) -> None:
        self.conduct: list[str] = []

    def end_for_conduct(self, category: str) -> None:
        self.conduct.append(category)


async def test_abusive_turn_ends_the_interview_before_the_llm_replies():
    from livekit.agents import StopResponse, llm

    from interviewer.agent import InterviewerAgent

    runtime = _FakeRuntime()
    agent = InterviewerAgent(runtime, "You are Riley.", resuming=False)  # type: ignore[arg-type]
    ctx = llm.ChatContext.empty()

    with pytest.raises(StopResponse):
        await agent.on_user_turn_completed(ctx, llm.ChatMessage(role="user", content=["You're a useless idiot."]))
    assert runtime.conduct == ["insult"]

    # A normal answer goes on to the LLM as usual.
    await agent.on_user_turn_completed(ctx, llm.ChatMessage(role="user", content=["I used a min-heap of size k."]))
    assert runtime.conduct == ["insult"]
